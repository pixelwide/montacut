//! `DiffEngine`: independent before/after project diff, `PRESERVED_BY_SPLIT` 8-condition check,
//! all 15 `InvariantsCheck` fields, and deterministic `FirstMismatch`.

use crate::command::CoreError;
use crate::impact::{
    ceil_ratio_to_i64, ceil_to_frame, detect_new_short_fragments_le_3f, frames_t, to_frame,
};
use montacut_ir::framemap::is_video_kind;
use montacut_ir::model::{
    AssetStatus, Clip, CreatedBy, DiffOp, DiffOpKind, DiffReport, FirstMismatch, Id,
    InvariantsCheck, LockCode, LockConstraints, LockStrength, PoolStatus, Project,
    QualityGateCheck, SpeedRamp, TrackKind, Transform, Transition,
};
use montacut_ir::time::{Ratio, RationalTime, Speed, TimeError, TimeRange};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DiffError {
    Time(TimeError),
    Core(String),
    UnknownClip(Id),
}

impl fmt::Display for DiffError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DiffError::Time(e) => write!(f, "time error: {e}"),
            DiffError::Core(m) => write!(f, "diff error: {m}"),
            DiffError::UnknownClip(id) => write!(f, "unknown clip: {id}"),
        }
    }
}

impl std::error::Error for DiffError {}

impl From<TimeError> for DiffError {
    fn from(e: TimeError) -> Self {
        DiffError::Time(e)
    }
}

impl From<CoreError> for DiffError {
    fn from(e: CoreError) -> Self {
        DiffError::Core(e.to_string())
    }
}

/// All 8 conditions of `PRESERVED_BY_SPLIT` (IR §5.1) plus locked clip ID invariant.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreservedSplitCheck {
    pub locked_clip_id_preserved: bool,
    pub cond1_same_asset: bool,
    pub cond2_exact_src_frames: bool,
    pub cond3_speed_and_freeze_zero: bool,
    pub cond4_transform_equal: bool,
    pub cond5_audio_link_equal: bool,
    pub cond6_sync_parent_equal: bool,
    pub cond7_locks_equal: bool,
    pub cond8_adjacent_effects_equal: bool,
}

impl PreservedSplitCheck {
    pub fn all_preserved(&self) -> bool {
        self.locked_clip_id_preserved
            && self.cond1_same_asset
            && self.cond2_exact_src_frames
            && self.cond3_speed_and_freeze_zero
            && self.cond4_transform_equal
            && self.cond5_audio_link_equal
            && self.cond6_sync_parent_equal
            && self.cond7_locks_equal
            && self.cond8_adjacent_effects_equal
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct LockSignature {
    lock_id: Id,
    lock_code: LockCode,
    strength: LockStrength,
    constraints: LockConstraints,
}

fn locks_overlapping_range(
    p: &Project,
    track_id: &str,
    range: &TimeRange,
) -> Result<Vec<LockSignature>, DiffError> {
    let mut out = Vec::new();
    for l in &p.lock_table {
        let trk_ok =
            l.scope.track_ids.is_empty() || l.scope.track_ids.iter().any(|t| t == track_id);
        if trk_ok && l.scope.tl_range.overlaps(range)? {
            out.push(LockSignature {
                lock_id: l.lock_id.clone(),
                lock_code: l.lock_code,
                strength: l.strength,
                constraints: l.constraints.clone(),
            });
        }
    }
    out.sort_by(|a, b| a.lock_id.cmp(&b.lock_id));
    Ok(out)
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct AdjacentEffectSignature {
    transitions_in: Vec<(Id, Transition)>,
    transitions_out: Vec<(Id, Transition)>,
    audio_spills: Vec<(Id, RationalTime, Option<TimeRange>)>,
    speed_ramps: Vec<(Id, SpeedRamp)>,
}

fn adjacent_effects_overlapping(
    p: &Project,
    track_id: &str,
    range: &TimeRange,
) -> Result<AdjacentEffectSignature, DiffError> {
    let fps = p.timeline.sequence.fps;
    let mut transitions_in = Vec::new();
    let mut transitions_out = Vec::new();
    let mut audio_spills = Vec::new();
    let mut speed_ramps = Vec::new();

    for c in &p.timeline.clips {
        if c.track_id != track_id {
            continue;
        }
        if let Some(tr) = &c.transition_in {
            let span = frames_t(tr.spans_adjacent_frames as i64, fps);
            let eff = TimeRange {
                start: c.tl_range.start.sub(&span)?,
                end: c.tl_range.start.add(&tr.duration)?,
            };
            if eff.check().is_ok() && eff.overlaps(range)? {
                transitions_in.push((c.clip_id.clone(), tr.clone()));
            }
        }
        if let Some(tr) = &c.transition_out {
            let span = frames_t(tr.spans_adjacent_frames as i64, fps);
            let eff = TimeRange {
                start: c.tl_range.end.sub(&tr.duration)?,
                end: c.tl_range.end.add(&span)?,
            };
            if eff.check().is_ok() && eff.overlaps(range)? {
                transitions_out.push((c.clip_id.clone(), tr.clone()));
            }
        }
        if c.audio_link.l_cut_offset.num != 0 || c.audio_link.audio_tail_range.is_some() {
            let overlaps_tail = c
                .audio_link
                .audio_tail_range
                .as_ref()
                .is_some_and(|t| t.overlaps(range).unwrap_or(false));
            let eff_lcut = if c.audio_link.l_cut_offset.num < 0 {
                let r = TimeRange {
                    start: c.tl_range.start.add(&c.audio_link.l_cut_offset)?,
                    end: c.tl_range.start,
                };
                r.overlaps(range)?
            } else if c.audio_link.l_cut_offset.num > 0 {
                let r = TimeRange {
                    start: c.tl_range.end,
                    end: c.tl_range.end.add(&c.audio_link.l_cut_offset)?,
                };
                r.overlaps(range)?
            } else {
                false
            };
            if overlaps_tail || eff_lcut {
                audio_spills.push((
                    c.clip_id.clone(),
                    c.audio_link.l_cut_offset,
                    c.audio_link.audio_tail_range,
                ));
            }
        }
        if let Some(sr) = &c.speed_ramp {
            if sr.tl_range.overlaps(range)? {
                speed_ramps.push((c.clip_id.clone(), sr.clone()));
            }
        }
    }

    transitions_in.sort_by(|a, b| a.0.cmp(&b.0));
    transitions_out.sort_by(|a, b| a.0.cmp(&b.0));
    audio_spills.sort_by(|a, b| a.0.cmp(&b.0));
    speed_ramps.sort_by(|a, b| a.0.cmp(&b.0));

    Ok(AdjacentEffectSignature {
        transitions_in,
        transitions_out,
        audio_spills,
        speed_ramps,
    })
}

/// Checks all 8 conditions of `PRESERVED_BY_SPLIT` (IR §5.1) for `before_clip_id -> after_clip_id`.
pub fn check_preserved_by_split(
    before: &Project,
    after: &Project,
    before_clip_id: &str,
    after_clip_id: &str,
) -> Result<PreservedSplitCheck, DiffError> {
    let old = before
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == before_clip_id)
        .ok_or_else(|| DiffError::UnknownClip(before_clip_id.to_string()))?;
    let new = after
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == after_clip_id)
        .ok_or_else(|| DiffError::UnknownClip(after_clip_id.to_string()))?;

    let fps = after.timeline.sequence.fps;
    let range = new.tl_range;

    let locked_preserve = before.lock_table.iter().any(|l| {
        l.constraints.preserve_clip_id && l.scope.clip_ids.iter().any(|id| id == before_clip_id)
    });
    let locked_clip_id_preserved = !locked_preserve || new.clip_id == old.clip_id;

    // 1. Same asset
    let cond1_same_asset = new.asset_id == old.asset_id;

    // 2. Exact rational src_frame_new(t) == src_frame_old(t) for every integer frame t in [a, b)
    let a_f = ceil_to_frame(&range.start, fps)?;
    let b_f = ceil_to_frame(&range.end, fps)?;
    let mut cond2_exact_src_frames = old.tl_range.contains_range(&range)?;
    if cond2_exact_src_frames && to_frame(&range.start, fps).is_err() {
        let old_off_sec = range.start.seconds()?.sub(old.tl_range.start.seconds()?)?;
        let old_src_sec = old
            .src_range
            .start
            .seconds()?
            .add(old_off_sec.mul(old.speed.ratio()?)?)?;
        let new_src_sec = new.src_range.start.seconds()?;
        if old_src_sec.cmp_exact(new_src_sec)? != Ordering::Equal {
            cond2_exact_src_frames = false;
        }
    }
    if cond2_exact_src_frames {
        for f in a_f..b_f {
            let t_sec = frames_t(f, fps).seconds()?;
            let old_off_sec = t_sec.sub(old.tl_range.start.seconds()?)?;
            let old_src_sec = old
                .src_range
                .start
                .seconds()?
                .add(old_off_sec.mul(old.speed.ratio()?)?)?;
            let new_off_sec = t_sec.sub(new.tl_range.start.seconds()?)?;
            let new_src_sec = new
                .src_range
                .start
                .seconds()?
                .add(new_off_sec.mul(new.speed.ratio()?)?)?;
            if old_src_sec.cmp_exact(new_src_sec)? != Ordering::Equal {
                cond2_exact_src_frames = false;
                break;
            }
        }
    }

    // 3. Same speed and freeze_pad_frames == 0
    let cond3_speed_and_freeze_zero =
        new.speed == old.speed && new.freeze_pad_frames == 0 && old.freeze_pad_frames == 0;

    // 4. Same transform (including keyframes)
    let cond4_transform_equal = new.transform == old.transform;

    // 5. Same audio_link
    let cond5_audio_link_equal = new.audio_link == old.audio_link;

    // 6. Same sync_parent
    let cond6_sync_parent_equal = new.sync_parent == old.sync_parent;

    // 7. Lock entries intersecting [a, b) identical in set, strength, constraints
    let before_locks = locks_overlapping_range(before, &old.track_id, &range)?;
    let after_locks = locks_overlapping_range(after, &new.track_id, &range)?;
    let cond7_locks_equal = before_locks == after_locks;

    // 8. Adjacent transitions, audio tails, speed ramps overlapping [a, b) identical
    let before_adj = adjacent_effects_overlapping(before, &old.track_id, &range)?;
    let after_adj = adjacent_effects_overlapping(after, &new.track_id, &range)?;
    let cond8_adjacent_effects_equal = before_adj == after_adj
        && old.transition_in == new.transition_in
        && old.transition_out == new.transition_out
        && old.speed_ramp == new.speed_ramp;

    Ok(PreservedSplitCheck {
        locked_clip_id_preserved,
        cond1_same_asset,
        cond2_exact_src_frames,
        cond3_speed_and_freeze_zero,
        cond4_transform_equal,
        cond5_audio_link_equal,
        cond6_sync_parent_equal,
        cond7_locks_equal,
        cond8_adjacent_effects_equal,
    })
}

pub struct DiffEngine;

impl DiffEngine {
    pub fn diff(
        before: &Project,
        after: &Project,
        allowed_ranges: &[TimeRange],
        directly_edited_lock_ids: &[Id],
    ) -> Result<DiffReport, DiffError> {
        Self::diff_with_confirmations(before, after, allowed_ranges, directly_edited_lock_ids, &[])
    }

    pub fn diff_with_confirmations(
        before: &Project,
        after: &Project,
        allowed_ranges: &[TimeRange],
        directly_edited_lock_ids: &[Id],
        confirmed_flash_ranges: &[TimeRange],
    ) -> Result<DiffReport, DiffError> {
        let fps = after.timeline.sequence.fps;
        let (mut mismatches, outside_allowed_range_frame_diffs) =
            collect_mismatches_outside_allowed(before, after, allowed_ranges)?;

        // Check cumulative protected set invariant
        let edited_locks: BTreeSet<&str> = directly_edited_lock_ids
            .iter()
            .map(String::as_str)
            .collect();
        let after_cps: BTreeMap<&str, &montacut_ir::model::ProtectedEntry> = after
            .cumulative_protected_set
            .entries
            .iter()
            .map(|e| (e.lock_id.as_str(), e))
            .collect();

        let mut cumulative_lock_violations = 0i64;
        for b_entry in &before.cumulative_protected_set.entries {
            if edited_locks.contains(b_entry.lock_id.as_str()) {
                continue;
            }
            match after_cps.get(b_entry.lock_id.as_str()) {
                None => {
                    cumulative_lock_violations += 1;
                    let lock_loc = before
                        .lock_table
                        .iter()
                        .find(|l| l.lock_id == b_entry.lock_id);
                    let at_time = lock_loc
                        .map(|l| l.scope.tl_range.start)
                        .unwrap_or_else(|| frames_t(0, fps));
                    let trk = lock_loc
                        .and_then(|l| l.scope.track_ids.first().cloned())
                        .unwrap_or_else(|| "lock_table".into());
                    mismatches.push(FirstMismatch {
                        at_time,
                        track_id: trk,
                        attribute: format!("cumulative_protected_set/{}", b_entry.lock_id),
                        expected: b_entry.frame_fingerprint.clone(),
                        actual: "missing".into(),
                    });
                }
                Some(a_entry) if a_entry.frame_fingerprint != b_entry.frame_fingerprint => {
                    cumulative_lock_violations += 1;
                    let lock_loc = before
                        .lock_table
                        .iter()
                        .find(|l| l.lock_id == b_entry.lock_id);
                    let at_time = lock_loc
                        .map(|l| l.scope.tl_range.start)
                        .unwrap_or_else(|| frames_t(0, fps));
                    let trk = lock_loc
                        .and_then(|l| l.scope.track_ids.first().cloned())
                        .unwrap_or_else(|| "lock_table".into());
                    mismatches.push(FirstMismatch {
                        at_time,
                        track_id: trk,
                        attribute: format!("cumulative_protected_set/{}", b_entry.lock_id),
                        expected: b_entry.frame_fingerprint.clone(),
                        actual: a_entry.frame_fingerprint.clone(),
                    });
                }
                _ => {}
            }
        }

        // Check locked_clip_id_changes
        let after_clip_ids: BTreeSet<&str> = after
            .timeline
            .clips
            .iter()
            .map(|c| c.clip_id.as_str())
            .collect();
        let mut locked_clip_id_changes = 0i64;
        for lock in &before.lock_table {
            if !lock.constraints.preserve_clip_id {
                continue;
            }
            if edited_locks.contains(lock.lock_id.as_str()) {
                // Even when directly edited (e.g. MV-R1b), clip_id must be preserved unless unlocked
                if !after.lock_table.iter().any(|l| l.lock_id == lock.lock_id) {
                    // Explicitly unlocked
                    continue;
                }
            }
            for cid in &lock.scope.clip_ids {
                if !after_clip_ids.contains(cid.as_str()) {
                    locked_clip_id_changes += 1;
                    cumulative_lock_violations += 1;
                }
            }
        }

        // Compute DiffOps
        let diff_ops = compute_diff_ops(before, after, allowed_ranges)?;

        // Compute remaining 13 invariants dynamically
        let gap_frames_introduced = (count_video_primary_gap_frames(after)?
            - count_video_primary_gap_frames(before)?)
        .max(0);
        let overlap_frames_introduced = (count_unapproved_overlap_frames(after)?
            - count_unapproved_overlap_frames(before)?)
        .max(0);

        let before_freeze: i64 = before
            .timeline
            .clips
            .iter()
            .map(|c| c.freeze_pad_frames as i64)
            .sum();
        let after_freeze: i64 = after
            .timeline
            .clips
            .iter()
            .map(|c| c.freeze_pad_frames as i64)
            .sum();
        let unapproved_freeze: i64 = after
            .timeline
            .clips
            .iter()
            .filter(|c| c.freeze_pad_frames > 0 && !c.freeze_pad_approved)
            .map(|c| c.freeze_pad_frames as i64)
            .sum();
        let freeze_pad_frames_introduced =
            (after_freeze - before_freeze).max(0).max(unapproved_freeze);

        // Reverse ripple events: clips present in both shifted earlier without being a direct start trim
        let before_clips_map: BTreeMap<&str, &Clip> = before
            .timeline
            .clips
            .iter()
            .map(|c| (c.clip_id.as_str(), c))
            .collect();
        let mut reverse_ripple_events = 0i64;
        for ac in &after.timeline.clips {
            if let Some(bc) = before_clips_map.get(ac.clip_id.as_str()) {
                let b_src_s = bc.src_range.start;
                let a_src_s = ac.src_range.start;
                // Shifted earlier on timeline while source start stayed identical (ripple shift)
                if ac.tl_range.start.cmp_time(&bc.tl_range.start)? == Ordering::Less
                    && b_src_s == a_src_s
                {
                    reverse_ripple_events += 1;
                }
            }
        }

        let before_dur = effective_sequence_duration_frames(before)?;
        let after_dur = effective_sequence_duration_frames(after)?;
        let duration_delta_frames = after_dur - before_dur;

        let unapproved_speed_changes = after
            .timeline
            .clips
            .iter()
            .filter(|c| !c.speed.is_one() && !c.speed_approved)
            .count() as i64;

        let new_short = detect_new_short_fragments_le_3f(before, after)?;
        let mut unconfirmed_new_flash_frames_detected = 0i64;
        for frag in &new_short {
            let confirmed = confirmed_flash_ranges.iter().any(|cr| {
                cr.start.cmp_time(&frag.start) == Ok(Ordering::Equal)
                    && cr.end.cmp_time(&frag.end) == Ok(Ordering::Equal)
            });
            if !confirmed {
                unconfirmed_new_flash_frames_detected += 1;
            }
        }

        let after_assets: BTreeMap<&str, &montacut_ir::model::MediaAsset> = after
            .assets
            .iter()
            .map(|a| (a.asset_id.as_str(), a))
            .collect();
        let unusable_take_selected = after
            .timeline
            .clips
            .iter()
            .filter(|c| {
                after_assets.get(c.asset_id.as_str()).is_none_or(|a| {
                    a.pool_status != PoolStatus::ActiveValid
                        || matches!(a.status, AssetStatus::Offline | AssetStatus::HashMismatch)
                })
            })
            .count() as i64;

        let after_tracks: BTreeMap<&str, &montacut_ir::model::Track> = after
            .timeline
            .tracks
            .iter()
            .map(|t| (t.track_id.as_str(), t))
            .collect();
        let any_solo = after.timeline.any_solo();
        let embedded_video_audio_unmuted =
            if !after.timeline.sequence.output_policy.embedded_audio_allowed {
                after
                    .timeline
                    .clips
                    .iter()
                    .filter(|c| {
                        after_tracks.get(c.track_id.as_str()).is_some_and(|t| {
                            is_video_kind(t.kind)
                                && t.is_output_active(any_solo)
                                && !c.audio_link.muted
                        })
                    })
                    .count() as i64
            } else {
                0
            };

        // Guide tracks/roles are auto-excluded from output, so their export flags
        // and mute state are not leaks. Only exported non-guide audio clips with
        // roles outside the sequence output policy count.
        let mut guide_audio_export_leaks = 0i64;
        for c in &after.timeline.clips {
            if let Some(t) = after_tracks.get(c.track_id.as_str()).copied() {
                if t.export_enabled
                    && t.is_output_active(after.timeline.any_solo())
                    && !t.kind.is_guide_audio()
                    && let Some(a) = after_assets.get(c.asset_id.as_str()).copied()
                    && a.media_kind == montacut_ir::model::MediaKind::Audio
                    && !a.role.is_guide_audio()
                    && !after
                        .timeline
                        .sequence
                        .output_policy
                        .allowed_audio_roles
                        .contains(&a.role)
                {
                    guide_audio_export_leaks += 1;
                }
            }
        }

        let master_audio_integrity_equal = check_master_audio_equal(before, after);
        let all_tracks_outside_allowed_hash_equal = mismatches.is_empty();

        sort_mismatches(&mut mismatches);
        let first_mismatch = mismatches.into_iter().next();

        Ok(DiffReport {
            from_rev: before.current_rev,
            to_rev: after.current_rev,
            allowed_ranges: allowed_ranges.to_vec(),
            first_mismatch,
            diff_ops,
            invariants_check: InvariantsCheck {
                outside_allowed_range_frame_diffs,
                cumulative_lock_violations,
                locked_clip_id_changes,
                gap_frames_introduced,
                overlap_frames_introduced,
                freeze_pad_frames_introduced,
                reverse_ripple_events,
                duration_delta_frames,
                unapproved_speed_changes,
                unconfirmed_new_flash_frames_detected,
                unusable_take_selected,
                embedded_video_audio_unmuted,
                guide_audio_export_leaks,
                master_audio_integrity_equal,
                all_tracks_outside_allowed_hash_equal,
            },
            quality_gate_check: QualityGateCheck {
                vocal_anchors_within_2f_count: None,
                designated_beats_within_1f_permille: None,
            },
        })
    }
}

/// Pure function entry point for U04 `montacut-cli diff`.
pub fn diff_projects(
    before: &Project,
    after: &Project,
    allowed_ranges: &[TimeRange],
    directly_edited_lock_ids: &[Id],
) -> Result<DiffReport, DiffError> {
    DiffEngine::diff(before, after, allowed_ranges, directly_edited_lock_ids)
}

/// Compares `expected` vs `actual` across the entire timeline (`allowed_ranges = []`),
/// returning the earliest deterministic `FirstMismatch` (time -> track_id -> attribute).
pub fn find_first_mismatch_against_expected(
    expected: &Project,
    actual: &Project,
) -> Result<Option<FirstMismatch>, DiffError> {
    let (mut mismatches, _) = collect_mismatches_outside_allowed(expected, actual, &[])?;
    sort_mismatches(&mut mismatches);
    Ok(mismatches.into_iter().next())
}

fn sort_mismatches(mismatches: &mut [FirstMismatch]) {
    mismatches.sort_by(|a, b| {
        let ao = a.at_time.seconds().ok();
        let bo = b.at_time.seconds().ok();
        let t_ord = match (ao, bo) {
            (Some(x), Some(y)) => x.cmp_exact(y).unwrap_or(Ordering::Equal),
            _ => Ordering::Equal,
        };
        t_ord
            .then(a.track_id.cmp(&b.track_id))
            .then(a.attribute.cmp(&b.attribute))
    });
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct FrameRenderState {
    asset_id: Id,
    src_num: i128,
    src_den: i128,
    speed: Speed,
    freeze_pad_frames: u32,
    enabled: bool,
    audio_muted: bool,
    gain_milli_db: i64,
    transform: Transform,
    transition_in: Option<Transition>,
    transition_out: Option<Transition>,
}

fn sample_video_frame(
    p: &Project,
    track_id: &str,
    frame: i64,
) -> Result<Option<FrameRenderState>, DiffError> {
    sample_track_frame(p, track_id, frame)
}

fn sample_audio_frame(
    p: &Project,
    track_id: &str,
    frame: i64,
) -> Result<Option<FrameRenderState>, DiffError> {
    sample_track_frame(p, track_id, frame)
}

fn sample_track_frame(
    p: &Project,
    track_id: &str,
    frame: i64,
) -> Result<Option<FrameRenderState>, DiffError> {
    let fps = p.timeline.sequence.fps;
    let t = frames_t(frame, fps);
    for c in p.timeline.clips.iter().filter(|c| c.track_id == track_id) {
        if !c.enabled {
            continue;
        }
        if c.tl_range.contains(&t)? {
            return Ok(Some(clip_render_state_at(c, frame, fps)?));
        }
    }
    Ok(None)
}

fn is_frame_in_allowed(
    frame_t: &TimeRange,
    allowed_ranges: &[TimeRange],
) -> Result<bool, DiffError> {
    for r in allowed_ranges {
        if r.contains_range(frame_t)? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn clip_render_state_at(
    c: &Clip,
    frame: i64,
    fps: montacut_ir::time::Fps,
) -> Result<FrameRenderState, DiffError> {
    let t_sec = frames_t(frame, fps).seconds()?;
    let off_sec = t_sec.sub(c.tl_range.start.seconds()?)?;
    let src_sec = c
        .src_range
        .start
        .seconds()?
        .add(off_sec.mul(c.speed.ratio()?)?)?;
    Ok(FrameRenderState {
        asset_id: c.asset_id.clone(),
        src_num: src_sec.n,
        src_den: src_sec.d,
        speed: c.speed,
        freeze_pad_frames: c.freeze_pad_frames,
        enabled: c.enabled,
        audio_muted: c.audio_link.muted,
        gain_milli_db: c.audio_link.gain_milli_db,
        transform: c.transform.clone(),
        transition_in: c.transition_in.clone(),
        transition_out: c.transition_out.clone(),
    })
}

fn clip_static_props_eq(a: &Clip, b: &Clip) -> bool {
    a.asset_id == b.asset_id
        && a.speed == b.speed
        && a.freeze_pad_frames == b.freeze_pad_frames
        && a.enabled == b.enabled
        && a.audio_link.muted == b.audio_link.muted
        && a.audio_link.gain_milli_db == b.audio_link.gain_milli_db
        && a.transform == b.transform
        && a.transition_in == b.transition_in
        && a.transition_out == b.transition_out
}

fn try_allowed_frame_intervals(
    allowed_ranges: &[TimeRange],
    fps: montacut_ir::time::Fps,
    max_f: i64,
) -> Option<Vec<(i64, i64)>> {
    let mut out = Vec::with_capacity(allowed_ranges.len());
    for r in allowed_ranges {
        let s = to_frame(&r.start, fps).ok()?.clamp(0, max_f);
        let e = to_frame(&r.end, fps).ok()?.clamp(0, max_f);
        if s < e {
            out.push((s, e));
        }
    }
    Some(out)
}

fn segment_is_allowed(s: i64, e: i64, allowed_intervals: &[(i64, i64)]) -> bool {
    allowed_intervals
        .iter()
        .any(|&(as_f, ae_f)| as_f <= s && e <= ae_f)
}

fn collect_mismatches_outside_allowed(
    before: &Project,
    after: &Project,
    allowed_ranges: &[TimeRange],
) -> Result<(Vec<FirstMismatch>, i64), DiffError> {
    let fps = after.timeline.sequence.fps;
    let same_fps = before.timeline.sequence.fps == fps;
    let max_f =
        effective_sequence_duration_frames(before)?.max(effective_sequence_duration_frames(after)?);
    let mut mismatches = Vec::new();
    let mut frame_diffs = 0i64;

    let allowed_intervals = if same_fps {
        try_allowed_frame_intervals(allowed_ranges, fps, max_f)
    } else {
        None
    };

    let mut track_ids: BTreeSet<Id> = BTreeSet::new();
    for t in &before.timeline.tracks {
        track_ids.insert(t.track_id.clone());
    }
    for t in &after.timeline.tracks {
        track_ids.insert(t.track_id.clone());
    }

    // Pre-index tracks, clips, and subtitles by track_id in a single pass.
    let before_tracks: BTreeMap<&str, &montacut_ir::model::Track> = before
        .timeline
        .tracks
        .iter()
        .map(|t| (t.track_id.as_str(), t))
        .collect();
    let after_tracks: BTreeMap<&str, &montacut_ir::model::Track> = after
        .timeline
        .tracks
        .iter()
        .map(|t| (t.track_id.as_str(), t))
        .collect();

    let mut before_clips_by_track: BTreeMap<&str, Vec<&Clip>> = BTreeMap::new();
    for c in &before.timeline.clips {
        before_clips_by_track
            .entry(c.track_id.as_str())
            .or_default()
            .push(c);
    }
    let mut after_clips_by_track: BTreeMap<&str, Vec<&Clip>> = BTreeMap::new();
    for c in &after.timeline.clips {
        after_clips_by_track
            .entry(c.track_id.as_str())
            .or_default()
            .push(c);
    }

    let mut before_subs_by_track: BTreeMap<&str, Vec<&montacut_ir::model::Subtitle>> =
        BTreeMap::new();
    for s in &before.timeline.subtitles {
        before_subs_by_track
            .entry(s.track_id.as_str())
            .or_default()
            .push(s);
    }
    let mut after_subs_by_track: BTreeMap<&str, Vec<&montacut_ir::model::Subtitle>> =
        BTreeMap::new();
    for s in &after.timeline.subtitles {
        after_subs_by_track
            .entry(s.track_id.as_str())
            .or_default()
            .push(s);
    }

    for tid in track_ids {
        let bt = before_tracks.get(tid.as_str()).copied();
        let at = after_tracks.get(tid.as_str()).copied();
        if bt.map(|t| (t.kind, t.muted, t.solo, t.export_enabled))
            != at.map(|t| (t.kind, t.muted, t.solo, t.export_enabled))
        {
            mismatches.push(FirstMismatch {
                at_time: frames_t(0, fps),
                track_id: tid.clone(),
                attribute: "track_policy".into(),
                expected: format!("{:?}", bt.map(|t| (t.kind, t.muted, t.solo, t.export_enabled))),
                actual: format!("{:?}", at.map(|t| (t.kind, t.muted, t.solo, t.export_enabled))),
            });
        }
        let kind = at.or(bt).map(|t| t.kind).unwrap_or(TrackKind::VideoPrimary);

        if kind == TrackKind::Subtitle {
            let b_subs = before_subs_by_track
                .get(tid.as_str())
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let a_subs = after_subs_by_track
                .get(tid.as_str())
                .map(Vec::as_slice)
                .unwrap_or(&[]);

            if let Some(ref allowed_iv) = allowed_intervals
                && let Some(sub_mismatches) =
                    sweep_subtitle_track(&tid, b_subs, a_subs, allowed_iv, fps, max_f)?
            {
                mismatches.extend(sub_mismatches);
                continue;
            }

            // Fallback per-frame check when boundaries are non-integer frames.
            for f in 0..max_f {
                let ft = TimeRange {
                    start: frames_t(f, fps),
                    end: frames_t(f + 1, fps),
                };
                if is_frame_in_allowed(&ft, allowed_ranges)? {
                    continue;
                }
                if let Some(mm) = check_subtitle_mismatch(
                    ft.start,
                    &tid,
                    b_subs
                        .iter()
                        .copied()
                        .filter(|s| s.tl_range.contains(&ft.start).unwrap_or(false)),
                    a_subs
                        .iter()
                        .copied()
                        .filter(|s| s.tl_range.contains(&ft.start).unwrap_or(false)),
                ) {
                    mismatches.push(mm);
                }
            }
            continue;
        }

        let b_clips = before_clips_by_track
            .get(tid.as_str())
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        let a_clips = after_clips_by_track
            .get(tid.as_str())
            .map(Vec::as_slice)
            .unwrap_or(&[]);

        if let Some(ref allowed_iv) = allowed_intervals
            && let Some((track_mm, track_diffs)) =
                sweep_clip_track(&tid, b_clips, a_clips, allowed_iv, fps, max_f)?
        {
            mismatches.extend(track_mm);
            frame_diffs += track_diffs;
            continue;
        }

        // Fallback per-frame check when fps differs or boundaries are non-integer frames.
        for f in 0..max_f {
            let ft = TimeRange {
                start: frames_t(f, fps),
                end: frames_t(f + 1, fps),
            };
            if is_frame_in_allowed(&ft, allowed_ranges)? {
                continue;
            }
            let b_state = if is_video_kind(kind) {
                sample_video_frame(before, &tid, f)?
            } else {
                sample_audio_frame(before, &tid, f)?
            };
            let a_state = if is_video_kind(kind) {
                sample_video_frame(after, &tid, f)?
            } else {
                sample_audio_frame(after, &tid, f)?
            };
            if b_state != a_state {
                frame_diffs += 1;
                mismatches.push(FirstMismatch {
                    at_time: ft.start,
                    track_id: tid.clone(),
                    attribute: "frame_output".into(),
                    expected: format!("{b_state:?}"),
                    actual: format!("{a_state:?}"),
                });
            }
        }
    }

    Ok((mismatches, frame_diffs))
}

fn subtitle_diff_key(
    s: &montacut_ir::model::Subtitle,
) -> (
    &str,
    &str,
    Option<&str>,
    Option<&montacut_ir::model::TextClipStyle>,
) {
    (&s.text, &s.language, s.font_sha256.as_deref(), s.style.as_ref())
}

fn check_subtitle_mismatch<'a>(
    at_time: RationalTime,
    track_id: &str,
    b_subs: impl IntoIterator<Item = &'a montacut_ir::model::Subtitle>,
    a_subs: impl IntoIterator<Item = &'a montacut_ir::model::Subtitle>,
) -> Option<FirstMismatch> {
    let bs: Vec<_> = b_subs.into_iter().map(subtitle_diff_key).collect();
    let as_v: Vec<_> = a_subs.into_iter().map(subtitle_diff_key).collect();
    if bs != as_v {
        Some(FirstMismatch {
            at_time,
            track_id: track_id.to_string(),
            attribute: "subtitle".into(),
            expected: format!("{bs:?}"),
            actual: format!("{as_v:?}"),
        })
    } else {
        None
    }
}

fn sweep_subtitle_track(
    tid: &str,
    b_subs: &[&montacut_ir::model::Subtitle],
    a_subs: &[&montacut_ir::model::Subtitle],
    allowed_iv: &[(i64, i64)],
    fps: montacut_ir::time::Fps,
    max_f: i64,
) -> Result<Option<Vec<FirstMismatch>>, DiffError> {
    let mut pts = Vec::with_capacity(2 + (allowed_iv.len() + b_subs.len() + a_subs.len()) * 2);
    pts.push(0);
    pts.push(max_f);
    for &(s, e) in allowed_iv {
        pts.push(s);
        pts.push(e);
    }

    let mut b_ranges = Vec::with_capacity(b_subs.len());
    for &s in b_subs {
        let Ok(sf) = to_frame(&s.tl_range.start, fps) else {
            return Ok(None);
        };
        let Ok(ef) = to_frame(&s.tl_range.end, fps) else {
            return Ok(None);
        };
        let cs = sf.clamp(0, max_f);
        let ce = ef.clamp(0, max_f);
        pts.push(cs);
        pts.push(ce);
        b_ranges.push((sf, ef, s));
    }

    let mut a_ranges = Vec::with_capacity(a_subs.len());
    for &s in a_subs {
        let Ok(sf) = to_frame(&s.tl_range.start, fps) else {
            return Ok(None);
        };
        let Ok(ef) = to_frame(&s.tl_range.end, fps) else {
            return Ok(None);
        };
        let cs = sf.clamp(0, max_f);
        let ce = ef.clamp(0, max_f);
        pts.push(cs);
        pts.push(ce);
        a_ranges.push((sf, ef, s));
    }

    pts.sort_unstable();
    pts.dedup();

    let mut out = Vec::new();
    for w in pts.windows(2) {
        let seg_s = w[0];
        let seg_e = w[1];
        if seg_s >= seg_e || segment_is_allowed(seg_s, seg_e, allowed_iv) {
            continue;
        }
        if let Some(mm) = check_subtitle_mismatch(
            frames_t(seg_s, fps),
            tid,
            b_ranges
                .iter()
                .filter(|(sf, ef, _)| *sf <= seg_s && seg_s < *ef)
                .map(|&(_, _, s)| s),
            a_ranges
                .iter()
                .filter(|(sf, ef, _)| *sf <= seg_s && seg_s < *ef)
                .map(|&(_, _, s)| s),
        ) {
            out.push(mm);
        }
    }
    Ok(Some(out))
}

fn sweep_clip_track(
    tid: &str,
    b_clips: &[&Clip],
    a_clips: &[&Clip],
    allowed_iv: &[(i64, i64)],
    fps: montacut_ir::time::Fps,
    max_f: i64,
) -> Result<Option<(Vec<FirstMismatch>, i64)>, DiffError> {
    let mut pts = Vec::with_capacity(2 + (allowed_iv.len() + b_clips.len() + a_clips.len()) * 2);
    pts.push(0);
    pts.push(max_f);
    for &(s, e) in allowed_iv {
        pts.push(s);
        pts.push(e);
    }

    // (frame, is_add, orig_idx) — removals (false) sort before additions (true) at equal frame,
    // though we drain all events <= seg_s anyway.
    let mut b_events: Vec<(i64, bool, usize)> = Vec::with_capacity(b_clips.len() * 2);
    for (idx, c) in b_clips.iter().enumerate() {
        let Ok(sf) = to_frame(&c.tl_range.start, fps) else {
            return Ok(None);
        };
        let Ok(ef) = to_frame(&c.tl_range.end, fps) else {
            return Ok(None);
        };
        let cs = sf.clamp(0, max_f);
        let ce = ef.clamp(0, max_f);
        pts.push(cs);
        pts.push(ce);
        if sf < ef {
            b_events.push((sf, true, idx));
            b_events.push((ef, false, idx));
        }
    }

    let mut a_events: Vec<(i64, bool, usize)> = Vec::with_capacity(a_clips.len() * 2);
    for (idx, c) in a_clips.iter().enumerate() {
        let Ok(sf) = to_frame(&c.tl_range.start, fps) else {
            return Ok(None);
        };
        let Ok(ef) = to_frame(&c.tl_range.end, fps) else {
            return Ok(None);
        };
        let cs = sf.clamp(0, max_f);
        let ce = ef.clamp(0, max_f);
        pts.push(cs);
        pts.push(ce);
        if sf < ef {
            a_events.push((sf, true, idx));
            a_events.push((ef, false, idx));
        }
    }

    pts.sort_unstable();
    pts.dedup();
    b_events.sort_unstable();
    a_events.sort_unstable();

    let mut active_b: BTreeSet<usize> = BTreeSet::new();
    let mut active_a: BTreeSet<usize> = BTreeSet::new();
    let mut b_ptr = 0usize;
    let mut a_ptr = 0usize;

    let mut mismatches = Vec::new();
    let mut frame_diffs = 0i64;

    for w in pts.windows(2) {
        let seg_s = w[0];
        let seg_e = w[1];
        if seg_s >= seg_e {
            continue;
        }
        while b_ptr < b_events.len() && b_events[b_ptr].0 <= seg_s {
            let (_, is_add, idx) = b_events[b_ptr];
            if is_add {
                active_b.insert(idx);
            } else {
                active_b.remove(&idx);
            }
            b_ptr += 1;
        }
        while a_ptr < a_events.len() && a_events[a_ptr].0 <= seg_s {
            let (_, is_add, idx) = a_events[a_ptr];
            if is_add {
                active_a.insert(idx);
            } else {
                active_a.remove(&idx);
            }
            a_ptr += 1;
        }

        if segment_is_allowed(seg_s, seg_e, allowed_iv) {
            continue;
        }

        let bc_opt = active_b.iter().next().map(|&i| b_clips[i]);
        let ac_opt = active_a.iter().next().map(|&i| a_clips[i]);

        match (bc_opt, ac_opt) {
            (None, None) => {}
            (Some(bc), None) => {
                frame_diffs += seg_e - seg_s;
                let b_state = Some(clip_render_state_at(bc, seg_s, fps)?);
                let a_state: Option<FrameRenderState> = None;
                mismatches.push(FirstMismatch {
                    at_time: frames_t(seg_s, fps),
                    track_id: tid.to_string(),
                    attribute: "frame_output".into(),
                    expected: format!("{b_state:?}"),
                    actual: format!("{a_state:?}"),
                });
            }
            (None, Some(ac)) => {
                frame_diffs += seg_e - seg_s;
                let b_state: Option<FrameRenderState> = None;
                let a_state = Some(clip_render_state_at(ac, seg_s, fps)?);
                mismatches.push(FirstMismatch {
                    at_time: frames_t(seg_s, fps),
                    track_id: tid.to_string(),
                    attribute: "frame_output".into(),
                    expected: format!("{b_state:?}"),
                    actual: format!("{a_state:?}"),
                });
            }
            (Some(bc), Some(ac)) => {
                if clip_static_props_eq(bc, ac) {
                    // Static properties and speeds are equal -> compare source timestamp at seg_s once.
                    let b_state = clip_render_state_at(bc, seg_s, fps)?;
                    let a_state = clip_render_state_at(ac, seg_s, fps)?;
                    if b_state != a_state {
                        frame_diffs += seg_e - seg_s;
                        mismatches.push(FirstMismatch {
                            at_time: frames_t(seg_s, fps),
                            track_id: tid.to_string(),
                            attribute: "frame_output".into(),
                            expected: format!("{:?}", Some(b_state)),
                            actual: format!("{:?}", Some(a_state)),
                        });
                    }
                } else {
                    frame_diffs += seg_e - seg_s;
                    let b_state = Some(clip_render_state_at(bc, seg_s, fps)?);
                    let a_state = Some(clip_render_state_at(ac, seg_s, fps)?);
                    mismatches.push(FirstMismatch {
                        at_time: frames_t(seg_s, fps),
                        track_id: tid.to_string(),
                        attribute: "frame_output".into(),
                        expected: format!("{b_state:?}"),
                        actual: format!("{a_state:?}"),
                    });
                }
            }
        }
    }

    Ok(Some((mismatches, frame_diffs)))
}

fn collect_sorted_boundaries(clips: &[&Clip]) -> Result<Vec<(Ratio, RationalTime)>, DiffError> {
    let mut bounds = Vec::with_capacity(clips.len() * 2);
    for c in clips {
        bounds.push((c.tl_range.start.seconds()?, c.tl_range.start));
        bounds.push((c.tl_range.end.seconds()?, c.tl_range.end));
    }
    bounds.sort_by(|a, b| a.0.cmp_exact(b.0).unwrap_or(Ordering::Equal));
    bounds.dedup_by(|a, b| a.0 == b.0);
    Ok(bounds)
}

fn boundary_difference(
    from: &[(Ratio, RationalTime)],
    to: &[(Ratio, RationalTime)],
    fps: montacut_ir::time::Fps,
) -> Vec<RationalTime> {
    let to_keys: BTreeSet<(i128, i128)> = to.iter().map(|(r, _)| (r.n, r.d)).collect();
    from.iter()
        .filter(|(r, _)| !to_keys.contains(&(r.n, r.d)))
        .map(|(_, t)| normalize_boundary_time(*t, fps))
        .collect()
}

fn normalize_boundary_time(t: RationalTime, fps: montacut_ir::time::Fps) -> RationalTime {
    match to_frame(&t, fps) {
        Ok(f) => frames_t(f, fps),
        Err(_) => t,
    }
}

fn compute_diff_ops(
    before: &Project,
    after: &Project,
    allowed_ranges: &[TimeRange],
) -> Result<Vec<DiffOp>, DiffError> {
    let fps = after.timeline.sequence.fps;
    let mut ops = Vec::new();
    let mut track_ids: BTreeSet<Id> = BTreeSet::new();
    for t in &before.timeline.tracks {
        track_ids.insert(t.track_id.clone());
    }
    for t in &after.timeline.tracks {
        track_ids.insert(t.track_id.clone());
    }

    let mut before_by_track: BTreeMap<&str, Vec<&Clip>> = BTreeMap::new();
    for c in &before.timeline.clips {
        before_by_track
            .entry(c.track_id.as_str())
            .or_default()
            .push(c);
    }
    let mut after_by_track: BTreeMap<&str, Vec<&Clip>> = BTreeMap::new();
    for c in &after.timeline.clips {
        after_by_track
            .entry(c.track_id.as_str())
            .or_default()
            .push(c);
    }

    for tid in track_ids {
        let mut b_clips = before_by_track.remove(tid.as_str()).unwrap_or_default();
        let mut a_clips = after_by_track.remove(tid.as_str()).unwrap_or_default();
        b_clips.sort_by(|a, b| {
            a.tl_range
                .start
                .cmp_time(&b.tl_range.start)
                .unwrap_or(Ordering::Equal)
                .then(a.clip_id.cmp(&b.clip_id))
        });
        a_clips.sort_by(|a, b| {
            a.tl_range
                .start
                .cmp_time(&b.tl_range.start)
                .unwrap_or(Ordering::Equal)
                .then(a.clip_id.cmp(&b.clip_id))
        });

        let b_map: BTreeMap<&str, &Clip> =
            b_clips.iter().map(|c| (c.clip_id.as_str(), *c)).collect();
        let a_map: BTreeMap<&str, &Clip> =
            a_clips.iter().map(|c| (c.clip_id.as_str(), *c)).collect();

        let changed_before: Vec<&Clip> = b_clips
            .iter()
            .copied()
            .filter(|bc| a_map.get(bc.clip_id.as_str()).is_none_or(|ac| *ac != *bc))
            .collect();
        let changed_after: Vec<&Clip> = a_clips
            .iter()
            .copied()
            .filter(|ac| b_map.get(ac.clip_id.as_str()).is_none_or(|bc| *bc != *ac))
            .collect();

        if changed_before.is_empty() && changed_after.is_empty() {
            continue;
        }

        let b_bounds = collect_sorted_boundaries(&b_clips)?;
        let a_bounds = collect_sorted_boundaries(&a_clips)?;

        let removed = boundary_difference(&b_bounds, &a_bounds, fps);
        let added = boundary_difference(&a_bounds, &b_bounds, fps);

        let mut min_s: Option<RationalTime> = None;
        let mut max_e: Option<RationalTime> = None;
        for c in changed_before.iter().chain(changed_after.iter()) {
            min_s = Some(match min_s {
                None => c.tl_range.start,
                Some(cur) => {
                    if c.tl_range.start.cmp_time(&cur)? == Ordering::Less {
                        c.tl_range.start
                    } else {
                        cur
                    }
                }
            });
            max_e = Some(match max_e {
                None => c.tl_range.end,
                Some(cur) => {
                    if c.tl_range.end.cmp_time(&cur)? == Ordering::Greater {
                        c.tl_range.end
                    } else {
                        cur
                    }
                }
            });
        }
        let op_range = TimeRange {
            start: normalize_boundary_time(min_s.unwrap_or_else(|| frames_t(0, fps)), fps),
            end: normalize_boundary_time(max_e.unwrap_or_else(|| frames_t(0, fps)), fps),
        };
        let within_allowed = allowed_ranges
            .iter()
            .any(|ar| ar.contains_range(&op_range).unwrap_or(false));

        let op_kind = if !changed_after.is_empty()
            && changed_after
                .iter()
                .all(|ac| ac.origin.created_by == CreatedBy::SplitPreserve)
        {
            DiffOpKind::SplitOnly
        } else if changed_before
            .iter()
            .any(|bc| !a_map.contains_key(bc.clip_id.as_str()))
            || changed_after
                .iter()
                .any(|ac| !b_map.contains_key(ac.clip_id.as_str()))
        {
            DiffOpKind::ReplaceSegment
        } else if changed_before.iter().any(|bc| {
            a_map
                .get(bc.clip_id.as_str())
                .is_some_and(|ac| ac.speed != bc.speed)
        }) {
            DiffOpKind::SpeedChange
        } else {
            DiffOpKind::TrimEdge
        };

        let mut preserved = true;
        for ac in &changed_after {
            if ac.origin.created_by == CreatedBy::SplitPreserve
                && let Some(orig_id) = &ac.origin.split_from_clip_id
                && let Ok(chk) = check_preserved_by_split(before, after, orig_id, &ac.clip_id)
                && !chk.all_preserved()
            {
                preserved = false;
            }
        }
        if op_kind != DiffOpKind::SplitOnly {
            preserved = false;
        }

        ops.push(DiffOp {
            op_kind,
            track_id: tid,
            tl_range: op_range,
            before_clip_ids: changed_before.iter().map(|c| c.clip_id.clone()).collect(),
            after_clip_ids: changed_after.iter().map(|c| c.clip_id.clone()).collect(),
            boundaries_removed: removed,
            boundaries_added: added,
            frame_equivalence_preserved: preserved,
            within_allowed_ranges: within_allowed,
        });
    }

    Ok(ops)
}

fn effective_sequence_duration_frames(p: &Project) -> Result<i64, DiffError> {
    let fps = p.timeline.sequence.fps;
    let mut max_f = ceil_to_frame(&p.timeline.sequence.target_duration, fps)?;
    for c in &p.timeline.clips {
        if let Ok(e) = ceil_to_frame(&c.tl_range.end, fps) {
            max_f = max_f.max(e);
        }
    }
    Ok(max_f)
}

fn count_video_primary_gap_frames(p: &Project) -> Result<i64, DiffError> {
    let fps = p.timeline.sequence.fps;
    if fps.den == 0 {
        return Err(TimeError::ZeroDenominator.into());
    }
    let target_sec = p.timeline.sequence.target_duration.seconds()?;
    let fps_ratio = Ratio::new(fps.num as i128, fps.den as i128)?;
    let mut total_gap_sec = Ratio::int(0);
    for t in &p.timeline.tracks {
        if t.kind != TrackKind::VideoPrimary {
            continue;
        }
        let mut ranges: Vec<(Ratio, Ratio)> = p
            .timeline
            .clips
            .iter()
            .filter(|c| c.track_id == t.track_id)
            .map(|c| Ok((c.tl_range.start.seconds()?, c.tl_range.end.seconds()?)))
            .collect::<Result<Vec<_>, DiffError>>()?;
        ranges.sort_by(|a, b| {
            a.0.cmp_exact(b.0)
                .unwrap_or(Ordering::Equal)
                .then_with(|| a.1.cmp_exact(b.1).unwrap_or(Ordering::Equal))
        });
        let mut cursor = Ratio::int(0);
        for (s, e) in ranges {
            if s.cmp_exact(cursor)? == Ordering::Greater {
                total_gap_sec = total_gap_sec.add(s.sub(cursor)?)?;
            }
            if e.cmp_exact(cursor)? == Ordering::Greater {
                cursor = e;
            }
        }
        if cursor.cmp_exact(target_sec)? == Ordering::Less {
            total_gap_sec = total_gap_sec.add(target_sec.sub(cursor)?)?;
        }
    }
    Ok(ceil_ratio_to_i64(total_gap_sec.mul(fps_ratio)?)?)
}

fn count_unapproved_overlap_frames(p: &Project) -> Result<i64, DiffError> {
    let fps = p.timeline.sequence.fps;
    if fps.den == 0 {
        return Err(TimeError::ZeroDenominator.into());
    }
    let fps_ratio = Ratio::new(fps.num as i128, fps.den as i128)?;
    let mut by_track: BTreeMap<&str, Vec<(Ratio, Ratio, &Clip)>> = BTreeMap::new();
    for c in &p.timeline.clips {
        let sr = c.tl_range.start.seconds()?;
        let er = c.tl_range.end.seconds()?;
        by_track
            .entry(c.track_id.as_str())
            .or_default()
            .push((sr, er, c));
    }

    let mut overlap_frames = 0i64;
    for mut clips in by_track.into_values() {
        clips.sort_by(|a, b| {
            a.0.cmp_exact(b.0)
                .unwrap_or(Ordering::Equal)
                .then_with(|| a.1.cmp_exact(b.1).unwrap_or(Ordering::Equal))
        });
        for i in 0..clips.len() {
            let (as_r, ae_r, a) = clips[i];
            for &(bs_r, _be_r, b) in &clips[(i + 1)..] {
                if bs_r.cmp_exact(ae_r)? != Ordering::Less {
                    break;
                }
                if let Some(inter) = a.tl_range.intersect(&b.tl_range)? {
                    let inter_sec = inter.end.seconds()?.sub(inter.start.seconds()?)?;
                    let later = if bs_r.cmp_exact(as_r)? == Ordering::Greater {
                        b
                    } else {
                        a
                    };
                    let covered = later.transition_in.as_ref().is_some_and(|tr| {
                        tr.approved
                            && tr
                                .duration
                                .seconds()
                                .ok()
                                .is_some_and(|d| inter_sec.cmp_exact(d) == Ok(Ordering::Equal))
                    });
                    if !covered {
                        overlap_frames += ceil_ratio_to_i64(inter_sec.mul(fps_ratio)?)?;
                    }
                }
            }
        }
    }
    Ok(overlap_frames)
}

fn check_master_audio_equal(before: &Project, after: &Project) -> bool {
    let b_tracks: Vec<_> = before
        .timeline
        .tracks
        .iter()
        .filter(|t| t.kind == TrackKind::AudioMaster)
        .collect();
    let a_tracks: Vec<_> = after
        .timeline
        .tracks
        .iter()
        .filter(|t| t.kind == TrackKind::AudioMaster)
        .collect();
    if b_tracks != a_tracks {
        return false;
    }
    let master_ids: BTreeSet<&str> = b_tracks.iter().map(|t| t.track_id.as_str()).collect();
    let mut b_clips: Vec<&Clip> = before
        .timeline
        .clips
        .iter()
        .filter(|c| master_ids.contains(c.track_id.as_str()))
        .collect();
    let mut a_clips: Vec<&Clip> = after
        .timeline
        .clips
        .iter()
        .filter(|c| master_ids.contains(c.track_id.as_str()))
        .collect();
    b_clips.sort_by(|x, y| x.clip_id.cmp(&y.clip_id));
    a_clips.sort_by(|x, y| x.clip_id.cmp(&y.clip_id));
    b_clips == a_clips
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn naive_collect_mismatches(
        before: &Project,
        after: &Project,
        allowed_ranges: &[TimeRange],
    ) -> Result<(Option<FirstMismatch>, i64, bool), DiffError> {
        let fps = after.timeline.sequence.fps;
        let max_f = effective_sequence_duration_frames(before)?
            .max(effective_sequence_duration_frames(after)?);
        let mut mismatches = Vec::new();
        let mut track_ids: BTreeSet<Id> = BTreeSet::new();
        for t in &before.timeline.tracks {
            track_ids.insert(t.track_id.clone());
        }
        for t in &after.timeline.tracks {
            track_ids.insert(t.track_id.clone());
        }
        for tid in track_ids {
            let bt = before.timeline.tracks.iter().find(|t| t.track_id == tid);
            let at = after.timeline.tracks.iter().find(|t| t.track_id == tid);
            if bt.map(|t| (t.kind, t.muted, t.solo, t.export_enabled))
                != at.map(|t| (t.kind, t.muted, t.solo, t.export_enabled))
            {
                mismatches.push(FirstMismatch {
                    at_time: frames_t(0, fps),
                    track_id: tid.clone(),
                    attribute: "track_policy".into(),
                    expected: format!("{:?}", bt.map(|t| (t.kind, t.muted, t.solo, t.export_enabled))),
                    actual: format!("{:?}", at.map(|t| (t.kind, t.muted, t.solo, t.export_enabled))),
                });
            }
            let kind = at.or(bt).map(|t| t.kind).unwrap_or(TrackKind::VideoPrimary);
            if kind == TrackKind::Subtitle {
                for f in 0..max_f {
                    let ft = TimeRange {
                        start: frames_t(f, fps),
                        end: frames_t(f + 1, fps),
                    };
                    if is_frame_in_allowed(&ft, allowed_ranges)? {
                        continue;
                    }
                    if let Some(mm) = check_subtitle_mismatch(
                        ft.start,
                        &tid,
                        before.timeline.subtitles.iter().filter(|s| {
                            s.track_id == tid && s.tl_range.contains(&ft.start).unwrap_or(false)
                        }),
                        after.timeline.subtitles.iter().filter(|s| {
                            s.track_id == tid && s.tl_range.contains(&ft.start).unwrap_or(false)
                        }),
                    ) {
                        mismatches.push(mm);
                    }
                }
                continue;
            }
            for f in 0..max_f {
                let ft = TimeRange {
                    start: frames_t(f, fps),
                    end: frames_t(f + 1, fps),
                };
                if is_frame_in_allowed(&ft, allowed_ranges)? {
                    continue;
                }
                let b_state = if is_video_kind(kind) {
                    sample_video_frame(before, &tid, f)?
                } else {
                    sample_audio_frame(before, &tid, f)?
                };
                let a_state = if is_video_kind(kind) {
                    sample_video_frame(after, &tid, f)?
                } else {
                    sample_audio_frame(after, &tid, f)?
                };
                if b_state != a_state {
                    mismatches.push(FirstMismatch {
                        at_time: ft.start,
                        track_id: tid.clone(),
                        attribute: "frame_output".into(),
                        expected: format!("{b_state:?}"),
                        actual: format!("{a_state:?}"),
                    });
                }
            }
        }
        let frame_diffs = mismatches
            .iter()
            .filter(|m| m.attribute == "frame_output")
            .count() as i64;
        let empty = mismatches.is_empty();
        sort_mismatches(&mut mismatches);
        Ok((mismatches.into_iter().next(), frame_diffs, empty))
    }

    fn load_fixture(rel: &str) -> Project {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .to_path_buf();
        let text = std::fs::read_to_string(root.join(rel)).unwrap();
        serde_json::from_str(&text).unwrap()
    }

    #[test]
    fn sweep_diff_matches_naive_frame_scan_exactly() {
        let v0 = load_fixture("fixtures/synthetic/exchange/mv_v0.project.json");
        let v1 = load_fixture("fixtures/synthetic/exchange/mv_v1.project.json");
        let v2 = load_fixture("fixtures/synthetic/exchange/mv_v2.project.json");
        let shorts = load_fixture("fixtures/synthetic/exchange/shorts.project.json");
        let fps = v0.timeline.sequence.fps;

        let mut v1_mod = v1.clone();
        v1_mod.timeline.clips[0].src_range.start = frames_t(1, fps);

        let mut shorts_mod = shorts.clone();
        if let Some(sub) = shorts_mod.timeline.subtitles.first_mut() {
            sub.text.push('!');
        }

        let mut shorts_font_mod = shorts.clone();
        if let Some(sub) = shorts_font_mod.timeline.subtitles.first_mut() {
            sub.font_sha256 = Some("sha256:test_font".into());
        }

        let cases = [
            (
                &v0,
                &v1,
                vec![TimeRange {
                    start: frames_t(300, fps),
                    end: frames_t(420, fps),
                }],
            ),
            (
                &v1,
                &v2,
                vec![TimeRange {
                    start: frames_t(840, fps),
                    end: frames_t(900, fps),
                }],
            ),
            (
                &v0,
                &v1_mod,
                vec![TimeRange {
                    start: frames_t(300, fps),
                    end: frames_t(420, fps),
                }],
            ),
            (&shorts, &shorts_mod, vec![]),
            (&shorts, &shorts_font_mod, vec![]),
        ];

        for (b, a, allowed) in cases {
            let (mut fast_mm, fast_diffs) =
                collect_mismatches_outside_allowed(b, a, &allowed).unwrap();
            let fast_empty = fast_mm.is_empty();
            sort_mismatches(&mut fast_mm);
            let fast_first = fast_mm.into_iter().next();
            let (naive_first, naive_diffs, naive_empty) =
                naive_collect_mismatches(b, a, &allowed).unwrap();
            assert_eq!(fast_first, naive_first);
            assert_eq!(fast_diffs, naive_diffs);
            assert_eq!(fast_empty, naive_empty);
        }

        let font_diff = DiffEngine::diff(&shorts, &shorts_font_mod, &[], &[]).unwrap();
        assert!(!font_diff.invariants_check.all_tracks_outside_allowed_hash_equal);
        let mm = font_diff
            .first_mismatch
            .as_ref()
            .expect("subtitle font_sha256 change must trigger mismatch");
        assert_eq!(mm.attribute, "subtitle");
        assert!(mm.expected.contains("None"));
        assert!(mm.actual.contains("Some(\"sha256:test_font\")"));
    }
}
