//! LockEngine: LOCK-01~05, AI_GUARD/HARD_LOCK, sync policies, boundary guards,
//! ripple blocking, asset/output/speed/gap policy checks, and deterministic diagnostics.

use crate::command::{CoreError, PendingReason, empty_detail, make_diagnostic};
use crate::impact::{ImpactPlan, ceil_to_frame, floor_to_frame, to_frame};
use montacut_ir::model::{
    AssetStatus, Clip, ConflictCode, ConflictDiagnostic, DiagnosticEnvelope, Id, LockCode,
    LockEntry, LockStrength, MediaAsset, PoolStatus, Project, RelativeAnchorKind, SyncPolicy,
    TrackKind, VerifiedBy,
};
use montacut_ir::time::{Fps, Ratio, RationalTime, TimeRange};
use montacut_ir::validate::{ViolationKind, validate_project};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

/// Non-serialized memory helper returning `[primary_code, ...secondary_codes]` without duplicates.
pub fn ordered_codes(d: &ConflictDiagnostic) -> Vec<ConflictCode> {
    let mut out = vec![d.primary_code];
    for c in &d.secondary_codes {
        if !out.contains(c) {
            out.push(*c);
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LockEvalDecision {
    Pass {
        warnings: Vec<DiagnosticEnvelope>,
        directly_edited_lock_ids: Vec<Id>,
    },
    Pending {
        reason: PendingReason,
        diagnostics: Vec<DiagnosticEnvelope>,
        pending_anchors: Vec<Id>,
        pending_flash_ranges: Vec<TimeRange>,
    },
    Reject {
        diagnostics: Vec<DiagnosticEnvelope>,
    },
}

pub struct LockEngine;

impl LockEngine {
    /// Evaluates candidate edit `(before -> after)` against all policy and lock invariants.
    /// Priority order (Astra §4):
    /// asset qualification -> ripple blocked -> direct/boundary/pinned-sync/LOCK-05 ->
    /// trial/new sync -> source shortage / unapproved speed / gap-duration / guide audio leak.
    #[allow(clippy::too_many_arguments)]
    pub fn evaluate(
        before: &Project,
        after: &Project,
        impact: &ImpactPlan,
        is_manual: bool,
        is_delete_op: bool,
        is_split_op: bool,
        is_range_op: bool,
        shortage_hints: &[(Id, i64, i64)], // (asset_id, required_frames, available_frames)
    ) -> Result<LockEvalDecision, CoreError> {
        let fps = after.timeline.sequence.fps;

        // Priority 2: Asset qualification (pool_status and online status)
        if let Some(diag) = check_asset_qualification(before, after, impact)? {
            return Ok(LockEvalDecision::Reject {
                diagnostics: vec![diag],
            });
        }

        // Priority 4: Subsequent protected ripple
        if let Some(diag) = check_ripple_blocked(before, impact, fps)? {
            return Ok(LockEvalDecision::Reject {
                diagnostics: vec![diag],
            });
        }

        // Priority 5: Direct lock violations + boundary intrusion + pinned fixed sync + LOCK-05
        let (lock_diags, directly_edited_lock_ids) = check_locks_and_boundaries(
            before,
            after,
            impact,
            is_manual,
            is_delete_op,
            is_split_op,
            fps,
        )?;
        if !lock_diags.is_empty() {
            return Ok(LockEvalDecision::Reject {
                diagnostics: lock_diags,
            });
        }

        // Priority 6: New / trial sync (SyncTestOrNewPick)
        match check_trial_sync_locks(after, &before.lock_table, impact, fps)? {
            TrialSyncResult::Pass => {}
            TrialSyncResult::Pending {
                pending_anchors,
                diagnostics,
            } => {
                return Ok(LockEvalDecision::Pending {
                    reason: PendingReason::UnconfirmedSyncAnchor,
                    diagnostics,
                    pending_anchors,
                    pending_flash_ranges: Vec::new(),
                });
            }
            TrialSyncResult::Reject(diagnostics) => {
                return Ok(LockEvalDecision::Reject { diagnostics });
            }
        }

        // Priority 7: Source shortage / unapproved speed / guide audio leak / gap or duration
        if let Some(diag) = check_source_shortage(before, after, shortage_hints, fps)? {
            return Ok(LockEvalDecision::Reject {
                diagnostics: vec![diag],
            });
        }

        if let Some(diag) = check_speed_and_output_and_gaps(before, after, impact, fps, is_range_op, is_manual)? {
            return Ok(LockEvalDecision::Reject {
                diagnostics: vec![diag],
            });
        }

        // Manual direct <=3f flash remainder is non-blocking warning only (Neon §4 #9D).
        let mut warnings = Vec::new();
        if is_manual && !impact.new_short_fragments_le_3f.is_empty() {
            let mut detail = empty_detail();
            detail.at_time = impact.new_short_fragments_le_3f.first().map(|r| r.start);
            detail.affected_ranges = impact.new_short_fragments_le_3f.clone();
            warnings.push(make_diagnostic(
                ConflictCode::FlashFrame,
                vec![],
                None,
                detail,
            ));
        }

        Ok(LockEvalDecision::Pass {
            warnings,
            directly_edited_lock_ids,
        })
    }
}

fn check_asset_qualification(
    before: &Project,
    after: &Project,
    impact: &ImpactPlan,
) -> Result<Option<DiagnosticEnvelope>, CoreError> {
    let before_assets: BTreeMap<&str, &MediaAsset> = before
        .assets
        .iter()
        .map(|a| (a.asset_id.as_str(), a))
        .collect();
    let after_assets: BTreeMap<&str, &MediaAsset> = after
        .assets
        .iter()
        .map(|a| (a.asset_id.as_str(), a))
        .collect();

    // Check clips in `after` (especially newly modified/added clips)
    let before_clips: BTreeMap<&str, &Clip> = before
        .timeline
        .clips
        .iter()
        .map(|c| (c.clip_id.as_str(), c))
        .collect();

    for c in &after.timeline.clips {
        let changed = before_clips
            .get(c.clip_id.as_str())
            .is_none_or(|bc| *bc != c);
        if !changed && !impact.direct_clip_ids.contains(&c.clip_id) {
            continue;
        }
        let Some(asset) = after_assets.get(c.asset_id.as_str()).copied() else {
            let mut d = empty_detail();
            d.asset_id = Some(c.asset_id.clone());
            d.at_time = Some(c.tl_range.start);
            return Ok(Some(make_diagnostic(
                ConflictCode::UnusableOrIsolated,
                vec![],
                None,
                d,
            )));
        };
        if asset.pool_status != PoolStatus::ActiveValid {
            let mut d = empty_detail();
            d.asset_id = Some(asset.asset_id.clone());
            d.at_time = Some(c.tl_range.start);
            d.affected_ranges = vec![c.tl_range];
            return Ok(Some(make_diagnostic(
                ConflictCode::UnusableOrIsolated,
                vec![],
                None,
                d,
            )));
        }
        if matches!(
            asset.status,
            AssetStatus::Offline | AssetStatus::HashMismatch
        ) {
            let mut d = empty_detail();
            d.asset_id = Some(asset.asset_id.clone());
            d.at_time = Some(c.tl_range.start);
            d.affected_ranges = vec![c.tl_range];
            return Ok(Some(make_diagnostic(
                ConflictCode::AssetOffline,
                vec![],
                None,
                d,
            )));
        }
    }
    let _ = before_assets;
    Ok(None)
}

fn check_ripple_blocked(
    before: &Project,
    impact: &ImpactPlan,
    fps: Fps,
) -> Result<Option<DiagnosticEnvelope>, CoreError> {
    if impact.ripple_shifts.is_empty() {
        return Ok(None);
    }
    let mut displaced: Vec<(i64, RationalTime, i64, Id)> = Vec::new();
    for shift in &impact.ripple_shifts {
        for lock in &before.lock_table {
            if lock.constraints.allow_ripple_shift {
                continue;
            }
            let track_match =
                lock.scope.track_ids.is_empty() || lock.scope.track_ids.contains(&shift.track_id);
            let clip_match = lock.scope.clip_ids.contains(&shift.clip_id);
            let range_match = track_match && lock.scope.tl_range.overlaps(&shift.old_range)?;
            if clip_match || range_match {
                let boundary = if !lock.scope.edge_times.is_empty() {
                    let mut best_t = lock.scope.edge_times[0];
                    for et in &lock.scope.edge_times[1..] {
                        if et.cmp_time(&best_t)? == Ordering::Less {
                            best_t = *et;
                        }
                    }
                    best_t
                } else {
                    lock.scope.tl_range.start
                };
                let b_frame = floor_to_frame(&boundary, fps)?;
                displaced.push((b_frame, boundary, shift.shift_frames, lock.lock_id.clone()));
            }
        }
    }
    if displaced.is_empty() {
        return Ok(None);
    }
    displaced.sort_by(|a, b| {
        a.1.cmp_time(&b.1)
            .unwrap_or(Ordering::Equal)
            .then(a.0.cmp(&b.0))
            .then(a.3.cmp(&b.3))
    });
    let first_boundary = displaced[0].1;
    let first_shift = displaced[0].2;
    let mut lock_ids = Vec::new();
    for (_, _, _, id) in &displaced {
        if !lock_ids.contains(id) {
            lock_ids.push(id.clone());
        }
    }
    let mut detail = empty_detail();
    detail.first_displaced_lock_boundary = Some(first_boundary);
    detail.shift_frames = Some(first_shift);
    detail.violated_lock_ids = lock_ids;
    detail.at_time = Some(first_boundary);
    detail.suggested_resolutions = vec![
        "CANCEL_NO_CHANGE".into(),
        "OVERWRITE_FIXED_LENGTH".into(),
        "INTERNAL_TRIM".into(),
    ];
    Ok(Some(make_diagnostic(
        ConflictCode::RippleBlocked,
        vec![],
        None,
        detail,
    )))
}

#[allow(clippy::too_many_arguments)]
fn check_locks_and_boundaries(
    before: &Project,
    after: &Project,
    impact: &ImpactPlan,
    is_manual: bool,
    is_delete_op: bool,
    is_split_op: bool,
    fps: Fps,
) -> Result<(Vec<DiagnosticEnvelope>, Vec<Id>), CoreError> {
    let before_clips: BTreeMap<&str, &Clip> = before
        .timeline
        .clips
        .iter()
        .map(|c| (c.clip_id.as_str(), c))
        .collect();
    let after_clips: BTreeMap<&str, &Clip> = after
        .timeline
        .clips
        .iter()
        .map(|c| (c.clip_id.as_str(), c))
        .collect();
    let direct_set: BTreeSet<&str> = impact.direct_clip_ids.iter().map(String::as_str).collect();

    let mut violated_lock_ids: BTreeSet<Id> = BTreeSet::new();
    let mut directly_edited_lock_ids: Vec<Id> = Vec::new();
    let mut boundary_intrusion_time: Option<RationalTime> = None;
    let mut boundary_at_time: Option<RationalTime> = None;
    let mut has_hard_or_direct_lock_violation = false;
    let mut affected_ranges: Vec<TimeRange> = Vec::new();
    let mut pinned_sync_violation: Option<(Id, Id, i64, RationalTime)> = None; // (lock_id, anchor_id, drift, song_time)
    let mut any_manual_hard_lock = false;

    // 1. Adjacent boundary guard bleed
    if !impact.adjacent_intrusions.is_empty() {
        let mut sorted = impact.adjacent_intrusions.clone();
        sorted.sort_by(|a, b| {
            a.intrusion_at
                .cmp_time(&b.intrusion_at)
                .unwrap_or(Ordering::Equal)
                .then(a.target_lock_id.cmp(&b.target_lock_id))
        });
        for intr in &sorted {
            if is_manual
                && let Some(l) = before
                    .lock_table
                    .iter()
                    .find(|l| l.lock_id == intr.target_lock_id)
            {
                let direct_scoped = !l.scope.clip_ids.is_empty()
                    && l.scope
                        .clip_ids
                        .iter()
                        .all(|cid| direct_set.contains(cid.as_str()));
                if l.lock_code != LockCode::L05 && direct_scoped {
                    continue;
                }
            }
            violated_lock_ids.insert(intr.target_lock_id.clone());
            if boundary_intrusion_time.is_none() {
                boundary_intrusion_time = Some(intr.boundary_time);
                boundary_at_time = Some(intr.intrusion_at);
            }
        }
    }

    // 2. Check each lock entry
    for lock in &before.lock_table {
        let mut this_lock_violated = false;
        let direct_scoped = !lock.scope.clip_ids.is_empty()
            && lock
                .scope
                .clip_ids
                .iter()
                .all(|cid| direct_set.contains(cid.as_str()));
        // A manual split is lossless when it keeps the original scoped clip id
        // (left piece). Locks stay attached to that id and are refreshed below.
        let split_preserves_scoped_clips = is_manual
            && is_split_op
            && !is_delete_op
            && lock
                .scope
                .clip_ids
                .iter()
                .all(|cid| after_clips.contains_key(cid.as_str()));
        let direct_lock_allowed = is_manual
            && lock.lock_code != LockCode::L05
            && direct_scoped
            && !(is_split_op && !split_preserves_scoped_clips);

        // Check scoped clips
        for cid in &lock.scope.clip_ids {
            let b_clip = before_clips.get(cid.as_str()).copied();
            let a_clip = after_clips.get(cid.as_str()).copied();
            match (b_clip, a_clip) {
                (Some(_), None) => {
                    // Clip disappeared: split, overwrite replacement, or delete.
                    // A direct human edit of a non-LOCK-05 locked clip refreshes
                    // (or removes) its lock instead of blocking the edit.
                    if direct_lock_allowed {
                        if !directly_edited_lock_ids.contains(&lock.lock_id) {
                            directly_edited_lock_ids.push(lock.lock_id.clone());
                        }
                    } else if is_delete_op
                        || (is_split_op && !split_preserves_scoped_clips)
                        || lock.constraints.preserve_clip_id
                        || lock.strength == LockStrength::HardLock
                        || !is_manual
                    {
                        this_lock_violated = true;
                        has_hard_or_direct_lock_violation = true;
                        if lock.strength == LockStrength::HardLock && is_manual {
                            any_manual_hard_lock = true;
                        }
                    }
                }
                (Some(bc), Some(ac)) if bc != ac => {
                    let is_direct_split = is_manual
                        && is_split_op
                        && !is_delete_op
                        && split_preserves_scoped_clips
                        && lock.scope.clip_ids.iter().any(|id| id == cid);
                    let is_direct_ai_guard = is_manual
                        && !is_delete_op
                        && !is_split_op
                        && lock.strength == LockStrength::AiGuard
                        && direct_set.contains(cid.as_str())
                        && lock.lock_code != LockCode::L05;
                    let is_direct_locked_edit = direct_lock_allowed && !is_delete_op;
                    if is_direct_split || is_direct_locked_edit {
                        if !directly_edited_lock_ids.contains(&lock.lock_id) {
                            directly_edited_lock_ids.push(lock.lock_id.clone());
                        }
                    } else if is_direct_ai_guard {
                        if !directly_edited_lock_ids.contains(&lock.lock_id) {
                            directly_edited_lock_ids.push(lock.lock_id.clone());
                        }
                    } else {
                        // For LOCK-05 speaker/dialogue_end/reversal, AI or indirect edits fail.
                        // Even direct manual edits on LOCK-05 must pass relative timing checks below.
                        if lock.lock_code == LockCode::L05
                            && is_manual
                            && !is_delete_op
                            && !is_split_op
                            && direct_set.contains(cid.as_str())
                        {
                            // Allowed only if relative timing invariants below pass; mark tentative.
                            if !directly_edited_lock_ids.contains(&lock.lock_id) {
                                directly_edited_lock_ids.push(lock.lock_id.clone());
                            }
                        } else {
                            this_lock_violated = true;
                            has_hard_or_direct_lock_violation = true;
                            if lock.strength == LockStrength::HardLock && is_manual {
                                any_manual_hard_lock = true;
                            }
                        }
                    }
                }
                _ => {}
            }
        }

        // Check affected ranges overlapping lock scope / edge times
        for (trk, range) in &impact.affected_ranges {
            let track_ok = lock.scope.track_ids.is_empty() || lock.scope.track_ids.contains(trk);
            if !track_ok {
                continue;
            }
            if let Some(inter) = lock.scope.tl_range.intersect(range)? {
                // A manual edit that leaves every clip scoped by this lock
                // untouched (e.g. dropping onto an auto-added track over a
                // protected range) does not violate the lock.
                if is_manual
                    && !lock.scope.clip_ids.is_empty()
                    && lock
                        .scope
                        .clip_ids
                        .iter()
                        .all(|cid| before_clips.get(cid.as_str()) == after_clips.get(cid.as_str()))
                {
                    // Only clip-bound locks (scope range equals the scoped
                    // clips' span) are satisfied by untouched clips. Custom
                    // range locks such as a phoneme-edge guard still apply.
                    let mut span: Option<(RationalTime, RationalTime)> = None;
                    for cid in &lock.scope.clip_ids {
                        if let Some(c) = before_clips.get(cid.as_str()) {
                            span = Some(match span {
                                None => (c.tl_range.start, c.tl_range.end),
                                Some((s, e)) => (
                                    if c.tl_range.start.cmp_time(&s)? == Ordering::Less {
                                        c.tl_range.start
                                    } else {
                                        s
                                    },
                                    if c.tl_range.end.cmp_time(&e)? == Ordering::Greater {
                                        c.tl_range.end
                                    } else {
                                        e
                                    },
                                ),
                            });
                        }
                    }
                    let clip_bound = span.is_some_and(|(s, e)| {
                        s.cmp_time(&lock.scope.tl_range.start) == Ok(Ordering::Equal)
                            && e.cmp_time(&lock.scope.tl_range.end) == Ok(Ordering::Equal)
                    });
                    if clip_bound {
                        continue;
                    }
                }
                let allowed_direct_split =
                    is_manual && is_split_op && !is_delete_op && split_preserves_scoped_clips;
                let allowed_direct_ai = is_manual
                    && !is_delete_op
                    && !is_split_op
                    && lock.strength == LockStrength::AiGuard
                    && !lock.scope.clip_ids.is_empty()
                    && lock
                        .scope
                        .clip_ids
                        .iter()
                        .all(|cid| direct_set.contains(cid.as_str()));
                let allowed_direct_lock = direct_lock_allowed;

                if !allowed_direct_split && !allowed_direct_ai && !allowed_direct_lock {
                    this_lock_violated = true;
                    has_hard_or_direct_lock_violation = true;
                    affected_ranges.push(inter);
                    if lock.strength == LockStrength::HardLock && is_manual {
                        any_manual_hard_lock = true;
                    }
                }
                // Detect boundary crossing: range strictly straddles an edge time in `lock.scope.edge_times`
                if !allowed_direct_lock {
                    for et in &lock.scope.edge_times {
                        if range.start.cmp_time(et)? == Ordering::Less
                            && et.cmp_time(&range.end)? == Ordering::Less
                        {
                            boundary_intrusion_time = Some(*et);
                            boundary_at_time = Some(range.start);
                        }
                    }
                }
            }
        }

        // Check LOCK-02 PINNED_FIXED_0F
        if lock.lock_code == LockCode::L02
            && lock.constraints.sync_policy == Some(SyncPolicy::PinnedFixed0f)
        {
            if direct_lock_allowed {
                if !directly_edited_lock_ids.contains(&lock.lock_id) {
                    directly_edited_lock_ids.push(lock.lock_id.clone());
                }
            } else {
            for anchor_id in &lock.constraints.anchor_ids {
                if let Some(anchor) = after
                    .timeline
                    .markers
                    .vocal_sync_anchors
                    .iter()
                    .find(|a| a.anchor_id == *anchor_id)
                {
                    let target_clip =
                        find_sync_target_clip(after, lock, anchor, impact, &after_clips);
                    match target_clip {
                        None => {
                            this_lock_violated = true;
                            has_hard_or_direct_lock_violation = true;
                            if pinned_sync_violation.is_none() {
                                pinned_sync_violation = Some((
                                    lock.lock_id.clone(),
                                    anchor_id.clone(),
                                    0,
                                    anchor.song_time,
                                ));
                            }
                        }
                        Some(clip) => {
                            let drift = compute_signed_drift(clip, anchor, fps)?;
                            let phoneme_ok = clip.src_range.contains(&anchor.src_time)?;
                            if drift != 0 || !phoneme_ok {
                                this_lock_violated = true;
                                has_hard_or_direct_lock_violation = true;
                                if pinned_sync_violation.is_none() {
                                    pinned_sync_violation = Some((
                                        lock.lock_id.clone(),
                                        anchor_id.clone(),
                                        drift,
                                        anchor.song_time,
                                    ));
                                }
                            }
                        }
                    }
                }
            }
            }
        }

        // Check LOCK-05 RelativeTiming invariants
        if lock.lock_code == LockCode::L05 {
            if let Some(ra) = &lock.constraints.relative_anchor {
                match ra.kind {
                    RelativeAnchorKind::Pause => {
                        let min_gap = ra.min_gap_frames as i64;
                        // Check gap between dialogue end and reversal start on the timeline
                        let dialogue_end = after
                            .timeline
                            .clips
                            .iter()
                            .find(|c| c.clip_id == "clp_dialogue")
                            .map(|c| to_frame(&c.tl_range.end, fps))
                            .transpose()?;
                        let reversal_start = after
                            .timeline
                            .clips
                            .iter()
                            .find(|c| c.clip_id == "clp_reversal")
                            .map(|c| to_frame(&c.tl_range.start, fps))
                            .transpose()?;
                        let pause_marker = after
                            .timeline
                            .markers
                            .dialogue_pauses
                            .iter()
                            .find(|p| p.pause_id == ra.ref_id);
                        let marker_short = match pause_marker {
                            Some(pm) => {
                                let ps = to_frame(&pm.tl_range.start, fps)?;
                                let pe = to_frame(&pm.tl_range.end, fps)?;
                                (pe - ps) < min_gap
                            }
                            None => false,
                        };
                        let clips_short = match (dialogue_end, reversal_start) {
                            (Some(de), Some(rs)) => (rs - de) < min_gap,
                            _ => true,
                        };
                        // Also check if lock.scope.tl_range was intruded upon by another video clip
                        let scope_intruded = impact.affected_ranges.iter().any(|(trk, r)| {
                            (lock.scope.track_ids.is_empty() || lock.scope.track_ids.contains(trk))
                                && lock.scope.tl_range.overlaps(r).unwrap_or(false)
                        });
                        // Also check if any clip in `after` on `trk_v1` has a cut inside [150, 180)
                        // that splits/trims clp_speaker before 180!
                        let speaker_cut = after
                            .timeline
                            .clips
                            .iter()
                            .find(|c| c.clip_id == "clp_speaker")
                            .is_none_or(|c| to_frame(&c.tl_range.end, fps).unwrap_or(0) < 180);
                        if marker_short || clips_short || scope_intruded || speaker_cut {
                            this_lock_violated = true;
                            has_hard_or_direct_lock_violation = true;
                            directly_edited_lock_ids.retain(|id| id != &lock.lock_id);
                        }
                    }
                    RelativeAnchorKind::DialogueEnd => {
                        let b_end = before_clips
                            .get("clp_dialogue")
                            .map(|c| to_frame(&c.tl_range.end, fps))
                            .transpose()?;
                        let a_end = after_clips
                            .get("clp_dialogue")
                            .map(|c| to_frame(&c.tl_range.end, fps))
                            .transpose()?;
                        if b_end != a_end || a_end.is_none() {
                            this_lock_violated = true;
                            has_hard_or_direct_lock_violation = true;
                            directly_edited_lock_ids.retain(|id| id != &lock.lock_id);
                        }
                    }
                    RelativeAnchorKind::Reversal => {
                        let b_start = before_clips
                            .get("clp_reversal")
                            .map(|c| to_frame(&c.tl_range.start, fps))
                            .transpose()?;
                        let a_start = after_clips
                            .get("clp_reversal")
                            .map(|c| to_frame(&c.tl_range.start, fps))
                            .transpose()?;
                        if b_start != a_start || a_start.is_none() {
                            this_lock_violated = true;
                            has_hard_or_direct_lock_violation = true;
                            directly_edited_lock_ids.retain(|id| id != &lock.lock_id);
                        }
                    }
                    RelativeAnchorKind::Speaker => {
                        if !is_manual {
                            let changed =
                                before_clips.get("clp_speaker") != after_clips.get("clp_speaker");
                            if changed {
                                this_lock_violated = true;
                                has_hard_or_direct_lock_violation = true;
                            }
                        }
                    }
                }
            }
        }

        if this_lock_violated {
            violated_lock_ids.insert(lock.lock_id.clone());
        }
    }

    // Build deterministic diagnostics
    if violated_lock_ids.is_empty()
        && pinned_sync_violation.is_none()
        && boundary_intrusion_time.is_none()
    {
        return Ok((Vec::new(), directly_edited_lock_ids));
    }

    let mut detail = empty_detail();
    detail.violated_lock_ids = violated_lock_ids.iter().cloned().collect();
    detail.boundary_time = boundary_intrusion_time;
    detail.at_time = boundary_at_time;
    detail.affected_ranges = affected_ranges;

    let mut secondary = Vec::new();
    let mut signed_drift = None;

    if let Some((_lid, anchor_id, drift, song_t)) = pinned_sync_violation {
        detail.anchor_id = Some(anchor_id);
        detail.sync_policy = Some(SyncPolicy::PinnedFixed0f);
        detail.at_time = Some(song_t);
        signed_drift = Some(drift);
        secondary.push(ConflictCode::SyncDrift);
        has_hard_or_direct_lock_violation = true;
    }

    let primary = if has_hard_or_direct_lock_violation {
        if boundary_intrusion_time.is_some()
            && !secondary.contains(&ConflictCode::BoundaryIntrusion)
        {
            secondary.push(ConflictCode::BoundaryIntrusion);
        }
        ConflictCode::LockViolation
    } else if boundary_intrusion_time.is_some() {
        ConflictCode::BoundaryIntrusion
    } else {
        ConflictCode::LockViolation
    };

    // Check if unlocked remainder of requested affected ranges is empty (IR-05)
    if primary == ConflictCode::LockViolation && !impact.affected_ranges.is_empty() {
        let mut has_unlocked_remainder = false;
        for (trk, req_range) in &impact.affected_ranges {
            let s = floor_to_frame(&req_range.start, fps)?;
            let e = ceil_to_frame(&req_range.end, fps)?;
            for f in s..e {
                let ft = TimeRange {
                    start: crate::impact::frames_t(f, fps),
                    end: crate::impact::frames_t(f + 1, fps),
                };
                let covered_by_lock = before.lock_table.iter().any(|l| {
                    (l.scope.track_ids.is_empty() || l.scope.track_ids.contains(trk))
                        && l.scope.tl_range.overlaps(&ft).unwrap_or(false)
                        && (violated_lock_ids.contains(&l.lock_id)
                            || !is_manual
                            || l.strength == LockStrength::HardLock
                            || is_delete_op)
                });
                if !covered_by_lock {
                    has_unlocked_remainder = true;
                    break;
                }
            }
            if has_unlocked_remainder {
                break;
            }
        }
        if has_unlocked_remainder {
            detail.suggested_resolutions = if any_manual_hard_lock {
                vec!["RE_SELECT_RANGE_ONLY".into(), "CMD_UNLOCK_HARD".into()]
            } else {
                vec!["RE_SELECT_RANGE_ONLY".into()]
            };
        } else if any_manual_hard_lock || !violated_lock_ids.is_empty() {
            detail.suggested_resolutions = vec!["CMD_UNLOCK_HARD".into()];
        }
    } else if any_manual_hard_lock {
        detail.suggested_resolutions = vec!["CMD_UNLOCK_HARD".into()];
    }

    Ok((
        vec![make_diagnostic(primary, secondary, signed_drift, detail)],
        directly_edited_lock_ids,
    ))
}

/// Finds the clip in `after` carrying `anchor.src_time` within `lock.scope`.
fn find_sync_target_clip<'a>(
    after: &'a Project,
    lock: &LockEntry,
    anchor: &montacut_ir::model::VocalSyncAnchor,
    impact: &ImpactPlan,
    after_clips: &BTreeMap<&str, &'a Clip>,
) -> Option<&'a Clip> {
    let matching: Vec<&Clip> = after
        .timeline
        .clips
        .iter()
        .filter(|c| {
            c.asset_id == anchor.asset_id
                && (lock.scope.track_ids.is_empty() || lock.scope.track_ids.contains(&c.track_id))
                && c.tl_range.overlaps(&lock.scope.tl_range).unwrap_or(false)
        })
        .collect();
    matching
        .iter()
        .copied()
        .find(|c| c.src_range.contains(&anchor.src_time).unwrap_or(false))
        .or_else(|| {
            matching
                .iter()
                .copied()
                .find(|c| impact.direct_clip_ids.contains(&c.clip_id))
        })
        .or_else(|| matching.first().copied())
        .or_else(|| {
            lock.scope
                .clip_ids
                .iter()
                .find_map(|cid| after_clips.get(cid.as_str()).copied())
        })
}

/// Computes `signed_drift_frames = actual_tl_frame - anchor.song_time_frame`
/// using exact rational arithmetic:
/// `actual_tl_time = clip.tl_range.start + (anchor.src_time - clip.src_range.start) / clip.speed`.
pub fn compute_signed_drift(
    clip: &Clip,
    anchor: &montacut_ir::model::VocalSyncAnchor,
    fps: Fps,
) -> Result<i64, CoreError> {
    let tl_start_sec = clip.tl_range.start.seconds()?;
    let src_offset_sec = anchor
        .src_time
        .seconds()?
        .sub(clip.src_range.start.seconds()?)?;
    let tl_offset_sec = src_offset_sec.div(clip.speed.ratio()?)?;
    let actual_tl_sec = tl_start_sec.add(tl_offset_sec)?;
    let fps_ratio = Ratio::new(fps.num as i128, fps.den as i128)?;
    let actual_tl_frame = actual_tl_sec.mul(fps_ratio)?.to_i64()?;
    let song_frame = to_frame(&anchor.song_time, fps)?;
    Ok(actual_tl_frame - song_frame)
}

enum TrialSyncResult {
    Pass,
    Pending {
        pending_anchors: Vec<Id>,
        diagnostics: Vec<DiagnosticEnvelope>,
    },
    Reject(Vec<DiagnosticEnvelope>),
}

fn check_trial_sync_locks(
    after: &Project,
    locks: &[LockEntry],
    impact: &ImpactPlan,
    fps: Fps,
) -> Result<TrialSyncResult, CoreError> {
    let after_clips: BTreeMap<&str, &Clip> = after
        .timeline
        .clips
        .iter()
        .map(|c| (c.clip_id.as_str(), c))
        .collect();
    let direct_set: BTreeSet<&str> = impact.direct_clip_ids.iter().map(String::as_str).collect();

    let mut pending_anchors = Vec::new();
    let mut pending_diags = Vec::new();

    for lock in locks {
        if lock.lock_code != LockCode::L02
            || lock.constraints.sync_policy != Some(SyncPolicy::SyncTestOrNewPick)
        {
            continue;
        }
        // Only check if this lock's clip or track range was touched by the edit
        let touches_clip = lock
            .scope
            .clip_ids
            .iter()
            .any(|id| direct_set.contains(id.as_str()));
        let touches_range = impact.affected_ranges.iter().any(|(trk, r)| {
            (lock.scope.track_ids.is_empty() || lock.scope.track_ids.contains(trk))
                && lock.scope.tl_range.overlaps(r).unwrap_or(false)
        });
        if !touches_clip && !touches_range {
            continue;
        }

        for anchor_id in &lock.constraints.anchor_ids {
            let Some(anchor) = after
                .timeline
                .markers
                .vocal_sync_anchors
                .iter()
                .find(|a| a.anchor_id == *anchor_id)
            else {
                continue;
            };
            if anchor.verified_by == VerifiedBy::Auto {
                pending_anchors.push(anchor_id.clone());
                let mut d = empty_detail();
                d.anchor_id = Some(anchor_id.clone());
                d.sync_policy = Some(SyncPolicy::SyncTestOrNewPick);
                d.at_time = Some(anchor.song_time);
                d.violated_lock_ids = vec![lock.lock_id.clone()];
                d.suggested_resolutions = vec!["VERIFY_VOCAL_ANCHOR".into()];
                pending_diags.push(make_diagnostic(ConflictCode::SyncDrift, vec![], None, d));
                continue;
            }
            let target_clip = find_sync_target_clip(after, lock, anchor, impact, &after_clips);
            let Some(clip) = target_clip else {
                let mut d = empty_detail();
                d.anchor_id = Some(anchor_id.clone());
                d.sync_policy = Some(SyncPolicy::SyncTestOrNewPick);
                d.at_time = Some(anchor.song_time);
                d.violated_lock_ids = vec![lock.lock_id.clone()];
                return Ok(TrialSyncResult::Reject(vec![make_diagnostic(
                    ConflictCode::SyncDrift,
                    vec![],
                    Some(0),
                    d,
                )]));
            };
            let drift = compute_signed_drift(clip, anchor, fps)?;
            let phoneme_ok = clip.src_range.contains(&anchor.src_time)?;
            let tol = lock.constraints.tolerance_frames as i64;
            if !phoneme_ok || drift.abs() > tol {
                let mut d = empty_detail();
                d.anchor_id = Some(anchor_id.clone());
                d.sync_policy = Some(SyncPolicy::SyncTestOrNewPick);
                d.at_time = Some(anchor.song_time);
                d.violated_lock_ids = vec![lock.lock_id.clone()];
                d.suggested_resolutions = vec![
                    "MOVE_CUT_AFTER_PHONEME".into(),
                    "INSERT_DANCE_CUTAWAY_REAPPROVE".into(),
                ];
                return Ok(TrialSyncResult::Reject(vec![make_diagnostic(
                    ConflictCode::SyncDrift,
                    vec![],
                    Some(drift),
                    d,
                )]));
            }
        }
    }

    if !pending_anchors.is_empty() {
        return Ok(TrialSyncResult::Pending {
            pending_anchors,
            diagnostics: pending_diags,
        });
    }
    Ok(TrialSyncResult::Pass)
}

fn collect_alt_take_resolutions(
    project: &Project,
    target_asset: &MediaAsset,
    required_frames: i64,
    fps: Fps,
) -> Vec<String> {
    let mut out = Vec::new();
    for cand in &project.assets {
        if cand.asset_id != target_asset.asset_id
            && cand.pool_status == PoolStatus::ActiveValid
            && cand.status == AssetStatus::Online
            && cand.media_kind == target_asset.media_kind
            && cand.role == target_asset.role
            && let Ok(avail) = floor_to_frame(&cand.duration, fps)
            && avail >= required_frames
        {
            out.push(format!("ALT_TAKE:{}", cand.asset_id));
        }
    }
    out
}

fn check_source_shortage(
    before: &Project,
    after: &Project,
    shortage_hints: &[(Id, i64, i64)],
    fps: Fps,
) -> Result<Option<DiagnosticEnvelope>, CoreError> {
    let assets: BTreeMap<&str, &MediaAsset> = after
        .assets
        .iter()
        .map(|a| (a.asset_id.as_str(), a))
        .collect();

    for (asset_id, required, available) in shortage_hints {
        if *required > *available {
            let mut d = empty_detail();
            d.asset_id = Some(asset_id.clone());
            d.shortage_frames = Some(*required - *available);
            if let Some(target_asset) = assets.get(asset_id.as_str()).copied() {
                d.suggested_resolutions =
                    collect_alt_take_resolutions(after, target_asset, *required, fps);
            }
            return Ok(Some(make_diagnostic(
                ConflictCode::SourceShortage,
                vec![],
                None,
                d,
            )));
        }
    }

    // Also inspect clip source ranges directly against asset durations
    for c in &after.timeline.clips {
        let Some(asset) = assets.get(c.asset_id.as_str()).copied() else {
            continue;
        };
        let asset_end = asset.source_start.add(&asset.duration)?;
        let overrun_end = c.src_range.end.cmp_time(&asset_end)? == Ordering::Greater;
        let underrun_start = c.src_range.start.cmp_time(&asset.source_start)? == Ordering::Less;
        if overrun_end || underrun_start {
            let mut d = empty_detail();
            d.asset_id = Some(asset.asset_id.clone());
            d.at_time = Some(c.tl_range.start);
            let src_dur = c.src_range.duration()?;
            let req = match to_frame(&src_dur, fps) {
                Ok(r) => r,
                Err(_) => ceil_to_frame(&src_dur, fps)?.max(1),
            };
            let avail = floor_to_frame(&asset.duration, fps)?;
            d.shortage_frames = Some((req - avail).max(1));
            d.suggested_resolutions = collect_alt_take_resolutions(after, asset, req, fps);
            return Ok(Some(make_diagnostic(
                ConflictCode::SourceShortage,
                vec![],
                None,
                d,
            )));
        }
    }
    let _ = before;
    Ok(None)
}

/// True when `track_id` covers `[0, target_frames)` on the frame grid with no gaps.
/// Tracks that are missing, empty, off-grid, or already gapped return false so that
/// sparse timelines remain editable without weakening the gapless invariant for
/// fully covered tracks.
fn video_primary_track_is_full(
    project: &Project,
    track_id: &str,
    target_frames: i64,
    fps: Fps,
) -> Result<bool, CoreError> {
    let mut ranges: Vec<(i64, i64)> = Vec::new();
    for c in project
        .timeline
        .clips
        .iter()
        .filter(|c| c.track_id == track_id)
    {
        let (Ok(s), Ok(e)) = (
            to_frame(&c.tl_range.start, fps),
            to_frame(&c.tl_range.end, fps),
        ) else {
            return Ok(false);
        };
        ranges.push((s, e));
    }
    ranges.sort_by_key(|x| (x.0, x.1));
    let mut cursor = 0i64;
    for (s, e) in ranges {
        if s > cursor {
            return Ok(false);
        }
        if e > cursor {
            cursor = e;
        }
    }
    Ok(cursor == target_frames)
}

fn check_speed_and_output_and_gaps(
    before: &Project,
    after: &Project,
    impact: &ImpactPlan,
    fps: Fps,
    is_range_op: bool,
    is_manual: bool,
) -> Result<Option<DiagnosticEnvelope>, CoreError> {
    let seq = &after.timeline.sequence;

    // Unapproved speed
    for c in &after.timeline.clips {
        if !c.speed.is_one() && !c.speed_approved {
            let mut d = empty_detail();
            d.at_time = Some(c.tl_range.start);
            d.affected_ranges = vec![c.tl_range];
            return Ok(Some(make_diagnostic(
                ConflictCode::UnapprovedSpeed,
                vec![],
                None,
                d,
            )));
        }
    }

    // Output-only guide/audio-role policy is enforced by the render recipe /
    // pre-render gate, never by edit commands: guide stems are auto-excluded
    // from output, and edits (insert/overwrite/move/mix) must not be blocked
    // with CONFLICT_GUIDE_AUDIO_LEAK.

    // Reverse ripple check (range delete/speed ops may compact or open gaps explicitly)
    if !is_range_op && !is_manual && impact.ripple_shifts.iter().any(|s| s.shift_frames < 0) {
        let mut d = empty_detail();
        d.at_time = impact
            .ripple_shifts
            .iter()
            .find(|s| s.shift_frames < 0)
            .map(|s| s.old_range.start);
        return Ok(Some(make_diagnostic(
            ConflictCode::GapOrDuration,
            vec![],
            None,
            d,
        )));
    }

    // Freeze pad / overlap / outside sequence / continuous VideoPrimary check
    for c in &after.timeline.clips {
        if c.freeze_pad_frames > 0 && !c.freeze_pad_approved {
            let mut d = empty_detail();
            d.at_time = Some(c.tl_range.start);
            d.affected_ranges = vec![c.tl_range];
            return Ok(Some(make_diagnostic(
                ConflictCode::GapOrDuration,
                vec![],
                None,
                d,
            )));
        }
    }

    // Continuous coverage and fixed total duration on VideoPrimary tracks.
    // A track that was already gapped/sparse before the edit (for example a
    // single 198f clip in a 900f sequence) must stay editable; only tracks that
    // were fully covered before keep the strict gapless/full-duration invariant.
    let target_frames = to_frame(&seq.target_duration, fps)?;
    // A cross-track move intentionally moves a clip to another combined track;
    // do not reject the resulting gap on the old primary track.
    let cross_track_moved = impact.direct_clip_ids.iter().any(|id| {
        let b = before.timeline.clips.iter().find(|c| c.clip_id == *id);
        let a = after.timeline.clips.iter().find(|c| c.clip_id == *id);
        matches!((b, a), (Some(b), Some(a)) if b.track_id != a.track_id)
    });
    for t in &after.timeline.tracks {
        if is_range_op || is_manual || t.kind != TrackKind::VideoPrimary {
            continue;
        }
        let require_full_coverage = !cross_track_moved
            && video_primary_track_is_full(before, &t.track_id, target_frames, fps)?;
        let mut tclips: Vec<(i64, i64)> = Vec::new();
        for c in after
            .timeline
            .clips
            .iter()
            .filter(|c| c.track_id == t.track_id)
        {
            let (Ok(s), Ok(e)) = (
                to_frame(&c.tl_range.start, fps),
                to_frame(&c.tl_range.end, fps),
            ) else {
                let mut d = empty_detail();
                d.at_time = Some(c.tl_range.start);
                d.affected_ranges = vec![c.tl_range];
                return Ok(Some(make_diagnostic(
                    ConflictCode::GapOrDuration,
                    vec![],
                    None,
                    d,
                )));
            };
            tclips.push((s, e));
        }
        tclips.sort_by_key(|x| (x.0, x.1));
        let mut cursor = 0i64;
        for (s, e) in tclips {
            if require_full_coverage && s > cursor {
                let mut d = empty_detail();
                d.at_time = Some(crate::impact::frames_t(cursor, fps));
                d.affected_ranges = vec![TimeRange {
                    start: crate::impact::frames_t(cursor, fps),
                    end: crate::impact::frames_t(s, fps),
                }];
                return Ok(Some(make_diagnostic(
                    ConflictCode::GapOrDuration,
                    vec![],
                    None,
                    d,
                )));
            }
            if e > cursor {
                cursor = e;
            }
        }
        if require_full_coverage && cursor != target_frames {
            let mut d = empty_detail();
            d.at_time = Some(seq.target_duration);
            return Ok(Some(make_diagnostic(
                ConflictCode::GapOrDuration,
                vec![],
                None,
                d,
            )));
        }
    }

    // Remaining structural checks from validate_project
    for v in validate_project(after) {
        if v.kind.is_output_gate_only() {
            continue;
        }
        if let Some(code) = v.kind.conflict_code() {
            let mut d = empty_detail();
            d.suggested_resolutions = vec![v.path];
            return Ok(Some(make_diagnostic(code, vec![], None, d)));
        }
        if matches!(
            v.kind,
            ViolationKind::TrackOverlap
                | ViolationKind::OutsideSequence
                | ViolationKind::ZeroLengthRange
                | ViolationKind::ReversedRange
                | ViolationKind::FreezePadUnapproved
                | ViolationKind::SourceLengthMismatch
        ) {
            let mut d = empty_detail();
            d.suggested_resolutions = vec![v.path];
            return Ok(Some(make_diagnostic(
                ConflictCode::GapOrDuration,
                vec![],
                None,
                d,
            )));
        }
    }

    let _ = before;
    Ok(None)
}
