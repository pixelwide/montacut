//! Manual command execution on an isolated `Project` clone, including
//! direct `AI_GUARD` scope/fingerprint updates and post-condition verification.

use crate::command::{ClipEdge, CoreError, ManualCommand, empty_detail, make_diagnostic};
use crate::impact::{
    ImpactPlan, ceil_to_frame, compute_manual_impact, compute_replaced_tl_end, floor_to_frame,
    frames_t, to_frame,
};
use crate::lock::{LockEngine, LockEvalDecision};
use crate::overlap;
use montacut_ir::framemap::{is_audio_kind, is_video_kind};
use montacut_ir::model::{
    AssetStatus, AudioLink, Beat, BeatKind, Clip, ClipOrigin, ConflictCode, CreatedBy, DiagnosticEnvelope,
    EffectApplyMode, EffectKind, EffectLayer, Id, LockCode, LockEntry, LockStrength, MediaKind,
    MarkerSource, PoolStatus, Project, ProtectedEntry, SyncParent, Track, TrackKind, Transform,
    Transition, TransitionKind, UserMarkerKind, VerifiedBy,
};
use montacut_ir::synthetic::fingerprint;
use montacut_ir::time::{Ratio, RationalTime, Speed, TimeRange};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone)]
pub enum ManualSimOutcome {
    Ready {
        after: Project,
        impact_plan: ImpactPlan,
        warnings: Vec<DiagnosticEnvelope>,
        directly_edited_lock_ids: Vec<Id>,
        allowed_ranges: Vec<TimeRange>,
    },
    Pending {
        reason: crate::command::PendingReason,
        impact_plan: ImpactPlan,
        diagnostics: Vec<DiagnosticEnvelope>,
        pending_anchors: Vec<Id>,
        pending_flash_ranges: Vec<TimeRange>,
    },
    Rejected {
        impact_plan: ImpactPlan,
        diagnostics: Vec<DiagnosticEnvelope>,
    },
}

fn reject_diag(
    impact_plan: ImpactPlan,
    code: ConflictCode,
    at_time: Option<RationalTime>,
    asset_id: Option<Id>,
    shortage: Option<i64>,
) -> ManualSimOutcome {
    let mut d = empty_detail();
    d.at_time = at_time;
    d.asset_id = asset_id;
    d.shortage_frames = shortage;
    ManualSimOutcome::Rejected {
        impact_plan,
        diagnostics: vec![make_diagnostic(code, vec![], None, d)],
    }
}

fn clip_shift_blocked_by_locks(before: &Project, clip: &Clip) -> bool {
    before.lock_table.iter().any(|l| {
        l.lock_code != LockCode::L05
            && !l.constraints.allow_ripple_shift
            && (l.scope.clip_ids.contains(&clip.clip_id)
                || ((l.scope.track_ids.is_empty()
                    || l.scope.track_ids.contains(&clip.track_id))
                    && l.scope.tl_range.overlaps(&clip.tl_range).unwrap_or(false)))
    })
}

fn clip_has_locked_ripple_constraint(before: &Project, clip: &Clip) -> bool {
    before.lock_table.iter().any(|l| {
        !l.constraints.allow_ripple_shift
            && (l.scope.clip_ids.contains(&clip.clip_id)
                || ((l.scope.track_ids.is_empty()
                    || l.scope.track_ids.contains(&clip.track_id))
                    && l.scope.tl_range.overlaps(&clip.tl_range).unwrap_or(false)))
    })
}

fn shifted_clips_blocked_by_locks(before: &Project, clips: &[&Clip]) -> bool {
    clips.iter().any(|c| clip_shift_blocked_by_locks(before, c))
}

fn range_hits_lock(before: &Project, track_id: &str, range: &TimeRange) -> bool {
    before.lock_table.iter().any(|l| {
        if l.strength != LockStrength::HardLock {
            return false;
        }
        let track_range_hit = (l.scope.track_ids.is_empty()
            || l.scope.track_ids.contains(&track_id.to_string()))
            && l.scope.tl_range.overlaps(range).unwrap_or(false);
        // Clip-scoped locks may carry no track/range scope; a lock naming
        // any clip the range would trim/split also blocks the overwrite.
        let clip_hit = before.timeline.clips.iter().any(|c| {
            c.track_id == track_id
                && c.tl_range.overlaps(range).unwrap_or(false)
                && l.scope.clip_ids.contains(&c.clip_id)
        });
        track_range_hit || clip_hit
    })
}

/// Grow the sequence duration so every clip fits. Used when a ripple
/// insert/move pushes clips past the previous sequence end: the edit stays
/// on its track instead of diverting to an automatic track.
fn extend_sequence_to_clips(after: &mut Project) {
    if let Some(max_end) = after
        .timeline
        .clips
        .iter()
        .map(|c| c.tl_range.end)
        .max_by(|a, b| a.cmp_time(b).unwrap_or(Ordering::Equal))
    {
        if max_end
            .cmp_time(&after.timeline.sequence.target_duration)
            .unwrap_or(Ordering::Equal)
            == Ordering::Greater
        {
            after.timeline.sequence.target_duration = max_end;
        }
    }
}

fn add_auto_track(after: &mut Project, asset_id: &str) -> Id {
    let kind = match after
        .assets
        .iter()
        .find(|a| a.asset_id == asset_id)
        .map(|a| a.media_kind)
    {
        Some(MediaKind::Audio) => TrackKind::AudioBgm,
        _ => TrackKind::VideoOverlay,
    };
    let mut n = 1u32;
    let track_id = loop {
        let id = format!("trk_auto_{n}");
        if !after.timeline.tracks.iter().any(|t| t.track_id == id) {
            break id;
        }
        n += 1;
    };
    let order = after
        .timeline
        .tracks
        .iter()
        .map(|t| t.order)
        .max()
        .unwrap_or(0)
        + 1;
    after.timeline.tracks.push(Track {
        track_id: track_id.clone(),
        kind,
        order,
        magnetic_mode: false,
        muted: false,
        solo: false,
        export_enabled: true,
    });
    track_id
}

fn target_frame_limit(project: &Project, fps: montacut_ir::time::Fps) -> i64 {
    to_frame(&project.timeline.sequence.target_duration, fps).unwrap_or(i64::MAX)
}

fn ceil_ratio_i64(r: Ratio) -> i64 {
    let q = r.n.div_euclid(r.d);
    let rem = r.n.rem_euclid(r.d);
    let v = if rem == 0 { q } else { q + 1 };
    v as i64
}

fn gcd_i128(mut a: i128, mut b: i128) -> i128 {
    a = a.abs();
    b = b.abs();
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a.max(1)
}

/// Smallest positive sequence-frame duration whose seconds are also an exact
/// whole number of asset frames (24fps asset in 30fps sequence -> 5 frames).
fn video_source_frame_step(asset: &montacut_ir::model::MediaAsset, fps: montacut_ir::time::Fps) -> i64 {
    if asset.media_kind != MediaKind::Video
        || fps.num == 0
        || fps.den == 0
        || asset.duration.timebase == 0
        || asset.duration.rate_den == 0
    {
        return 1;
    }
    let num = (fps.den as i128) * (asset.duration.timebase as i128);
    let den = (fps.num as i128) * (asset.duration.rate_den as i128);
    if num <= 0 || den <= 0 {
        return 1;
    }
    let step = den / gcd_i128(num, den);
    i64::try_from(step).unwrap_or(1).max(1)
}

fn snap_video_duration_to_source_grid(
    dur_f: i64,
    asset: &montacut_ir::model::MediaAsset,
    fps: montacut_ir::time::Fps,
) -> i64 {
    let dur_f = dur_f.max(1);
    let step = video_source_frame_step(asset, fps);
    if step <= 1 {
        return dur_f;
    }
    let snapped = (dur_f / step) * step;
    if snapped > 0 { snapped } else { dur_f }
}

fn rt_from_seconds_like(sec: Ratio, template: &RationalTime) -> Result<RationalTime, CoreError> {
    let units = sec.mul(Ratio::new(template.timebase as i128, template.rate_den as i128)?)?;
    let num = units.to_i64()?;
    Ok(RationalTime::new(num, template.timebase, template.rate_den))
}

fn clamp_src_to_asset(src: TimeRange, asset: &montacut_ir::model::MediaAsset) -> TimeRange {
    let asset_end = asset
        .source_start
        .add(&asset.duration)
        .unwrap_or(src.end);
    let start = if src.start.cmp_time(&asset.source_start) == Ok(Ordering::Less) {
        asset.source_start
    } else {
        src.start
    };
    let end = if src.end.cmp_time(&asset_end) == Ok(Ordering::Greater) {
        asset_end
    } else {
        src.end
    };
    TimeRange { start, end }
}


fn normalize_effect_value(value: &serde_json::Value) -> serde_json::Value {
    match value {
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                serde_json::Value::Number(i.into())
            } else if let Some(u) = n.as_u64() {
                serde_json::Value::Number(u.into())
            } else if let Some(f) = n.as_f64() {
                if f.is_finite() && f.fract() == 0.0 && f >= i64::MIN as f64 && f <= i64::MAX as f64 {
                    serde_json::Value::Number((f as i64).into())
                } else if f.is_finite() {
                    // IR canonical hashing allows integers only; keep fractional
                    // effect parameters as decimal strings (parsers accept both).
                    serde_json::Value::String(format!("{f}"))
                } else {
                    serde_json::Value::String("0".into())
                }
            } else {
                value.clone()
            }
        }
        serde_json::Value::Array(items) => {
            serde_json::Value::Array(items.iter().map(normalize_effect_value).collect())
        }
        serde_json::Value::Object(map) => {
            let mut out = serde_json::Map::new();
            for (k, v) in map {
                out.insert(k.clone(), normalize_effect_value(v));
            }
            serde_json::Value::Object(out)
        }
        _ => value.clone(),
    }
}

fn normalize_effect_layer(layer: &EffectLayer) -> EffectLayer {
    let mut out = layer.clone();
    out.params = layer
        .params
        .iter()
        .map(|(k, v)| (k.clone(), normalize_effect_value(v)))
        .collect();
    out
}

fn normalize_effect_layers(layers: &[EffectLayer]) -> Vec<EffectLayer> {
    layers.iter().map(normalize_effect_layer).collect()
}

fn effect_layer_valid(layer: &EffectLayer) -> bool {
    !layer.id.trim().is_empty() && !layer.effect_type.trim().is_empty()
}

fn effect_stack_valid(effects: &[EffectLayer]) -> bool {
    let mut seen = BTreeSet::new();
    effects
        .iter()
        .all(|layer| effect_layer_valid(layer) && seen.insert(layer.id.clone()))
}

fn next_effect_id(base: &str, used: &mut BTreeSet<String>) -> String {
    let candidate = format!("{base}-copy");
    if used.insert(candidate.clone()) {
        return candidate;
    }
    let mut n = 2usize;
    loop {
        let candidate = format!("{base}-copy-{n}");
        if used.insert(candidate.clone()) {
            return candidate;
        }
        n += 1;
    }
}

fn clone_effect_for_target(layer: &EffectLayer, used: &mut BTreeSet<String>) -> EffectLayer {
    let mut copy = layer.clone();
    copy.id = next_effect_id(&layer.id, used);
    copy
}

fn resolve_effect_targets(after: &Project, target_clip_ids: &[Id]) -> Option<Vec<usize>> {
    if target_clip_ids.is_empty() {
        return Some((0..after.timeline.clips.len()).collect());
    }
    let mut positions = Vec::with_capacity(target_clip_ids.len());
    for id in target_clip_ids {
        let pos = after
            .timeline
            .clips
            .iter()
            .position(|c| c.clip_id == *id)?;
        if !positions.contains(&pos) {
            positions.push(pos);
        }
    }
    Some(positions)
}

fn clip_ranges_overlap(a: &TimeRange, b: &TimeRange) -> bool {
    a.start
        .cmp_time(&b.end)
        .map(|o| o == Ordering::Less)
        .unwrap_or(false)
        && b.start
            .cmp_time(&a.end)
            .map(|o| o == Ordering::Less)
            .unwrap_or(false)
}

fn clear_dangling_audio_links(project: &mut Project) {
    let ids: BTreeSet<Id> = project
        .timeline
        .clips
        .iter()
        .map(|c| c.clip_id.clone())
        .collect();
    for clip in &mut project.timeline.clips {
        if let Some(link) = &clip.audio_link.linked_audio_clip_id
            && !ids.contains(link)
        {
            clip.audio_link.linked_audio_clip_id = None;
        }
    }
}

fn unique_clip_ids(ids: &[Id]) -> Vec<Id> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for id in ids {
        if seen.insert(id.clone()) {
            out.push(id.clone());
        }
    }
    out
}

fn is_replaceable_auto_beat(b: &Beat) -> bool {
    b.source == MarkerSource::Auto && !b.human_verified && b.kind == BeatKind::DownbeatGrid
}

pub fn execute_manual_on_clone(
    before: &Project,
    cmd: &ManualCommand,
    new_rev: i64,
) -> Result<ManualSimOutcome, CoreError> {
    let fps = before.timeline.sequence.fps;
    let mut after = before.clone();
    let mut shortage_hints: Vec<(Id, i64, i64)> = Vec::new();
    let mut is_delete_op = false;
    let mut is_split_op = false;
    let sync_overlap_after = matches!(
        cmd,
        ManualCommand::InsertClip { .. }
            | ManualCommand::OverwriteClip { .. }
            | ManualCommand::SplitClip { .. }
            | ManualCommand::TrimEdge { .. }
            | ManualCommand::RollEdit { .. }
            | ManualCommand::MoveClip { .. }
            | ManualCommand::MoveClips { .. }
            | ManualCommand::DuplicateClips { .. }
            | ManualCommand::ReplaceSameLength { .. }
            | ManualCommand::DeleteClip { .. }
            | ManualCommand::RangeDelete { .. }
            | ManualCommand::SetClipEnabled { .. }
            | ManualCommand::SetClipSpeed { .. }
            | ManualCommand::DetachAudio { .. }
            | ManualCommand::ReattachAudio { .. }
    );

    match cmd {
        ManualCommand::AddAsset { asset } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if after.assets.iter().any(|a| a.asset_id == asset.asset_id) {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::UnusableOrIsolated,
                    None,
                    Some(asset.asset_id.clone()),
                    None,
                ));
            }
            if asset.duration.num <= 0 {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(asset.asset_id.clone()),
                    None,
                ));
            }
            after.assets.push(asset.clone());
            let impact_plan = compute_manual_impact(before, cmd, Some(&after))?;
            return Ok(ManualSimOutcome::Ready {
                after,
                impact_plan,
                warnings: Vec::new(),
                directly_edited_lock_ids: Vec::new(),
                allowed_ranges: Vec::new(),
            });
        }
        ManualCommand::AddAssets { assets } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let mut seen: BTreeSet<String> = after
                .assets
                .iter()
                .map(|a| a.asset_id.clone())
                .collect();
            for asset in assets {
                if !seen.insert(asset.asset_id.clone()) {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::UnusableOrIsolated,
                        None,
                        Some(asset.asset_id.clone()),
                        None,
                    ));
                }
                if asset.duration.num <= 0 {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        None,
                        Some(asset.asset_id.clone()),
                        None,
                    ));
                }
            }
            after.assets.extend(assets.iter().cloned());
            let impact_plan = compute_manual_impact(before, cmd, Some(&after))?;
            return Ok(ManualSimOutcome::Ready {
                after,
                impact_plan,
                warnings: Vec::new(),
                directly_edited_lock_ids: Vec::new(),
                allowed_ranges: Vec::new(),
            });
        }
        ManualCommand::PromoteAsset { asset_id } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(asset) = after.assets.iter_mut().find(|a| a.asset_id == *asset_id) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::UnusableOrIsolated,
                    None,
                    Some(asset_id.clone()),
                    None,
                ));
            };
            match asset.pool_status {
                PoolStatus::ReserveUnselected => {
                    asset.pool_status = PoolStatus::ActiveValid;
                }
                PoolStatus::ActiveValid => {}
                PoolStatus::UnusableQuarantined | PoolStatus::ReferenceIsolated => {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::UnusableOrIsolated,
                        None,
                        Some(asset_id.clone()),
                        None,
                    ));
                }
            }
            let impact_plan = compute_manual_impact(before, cmd, Some(&after))?;
            return Ok(ManualSimOutcome::Ready {
                after,
                impact_plan,
                warnings: Vec::new(),
                directly_edited_lock_ids: Vec::new(),
                allowed_ranges: Vec::new(),
            });
        }
        ManualCommand::VerifyVocalAnchor { anchor_id } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(anchor) = after
                .timeline
                .markers
                .vocal_sync_anchors
                .iter_mut()
                .find(|a| a.anchor_id == *anchor_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::SyncDrift,
                    None,
                    None,
                    None,
                ));
            };
            anchor.verified_by = VerifiedBy::Human;
            let impact_plan = compute_manual_impact(before, cmd, Some(&after))?;
            return Ok(ManualSimOutcome::Ready {
                after,
                impact_plan,
                warnings: Vec::new(),
                directly_edited_lock_ids: Vec::new(),
                allowed_ranges: Vec::new(),
            });
        }
        ManualCommand::SetTrackMagneticMode { track_id, enabled } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(trk) = after
                .timeline
                .tracks
                .iter_mut()
                .find(|t| t.track_id == *track_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            trk.magnetic_mode = *enabled;
            let impact_plan = compute_manual_impact(before, cmd, Some(&after))?;
            return Ok(ManualSimOutcome::Ready {
                after,
                impact_plan,
                warnings: Vec::new(),
                directly_edited_lock_ids: Vec::new(),
                allowed_ranges: Vec::new(),
            });
        }
        ManualCommand::AddTrack { track } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if after
                .timeline
                .tracks
                .iter()
                .any(|t| t.track_id == track.track_id)
            {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            after.timeline.tracks.push(track.clone());
            let impact_plan = compute_manual_impact(before, cmd, Some(&after))?;
            return Ok(ManualSimOutcome::Ready {
                after,
                impact_plan,
                warnings: Vec::new(),
                directly_edited_lock_ids: Vec::new(),
                allowed_ranges: Vec::new(),
            });
        }
        ManualCommand::SetTrackExportEnabled { track_id, enabled } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(trk) = after
                .timeline
                .tracks
                .iter_mut()
                .find(|t| t.track_id == *track_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            trk.export_enabled = *enabled;
        }
        ManualCommand::SetTrackMuted { track_id, enabled } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(trk) = after
                .timeline
                .tracks
                .iter_mut()
                .find(|t| t.track_id == *track_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            trk.muted = *enabled;
        }
        ManualCommand::SetTrackSolo { track_id, enabled } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(trk) = after
                .timeline
                .tracks
                .iter_mut()
                .find(|t| t.track_id == *track_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            trk.solo = *enabled;
        }
        ManualCommand::LockHard { lock, origin_case } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if after.lock_table.iter().any(|l| l.lock_id == lock.lock_id) {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::LockViolation,
                    Some(lock.scope.tl_range.start),
                    None,
                    None,
                ));
            }
            let mut l: LockEntry = lock.clone();
            l.created_at_rev = new_rev;
            let fp = fingerprint(&after.timeline.clips, &l);
            after.lock_table.push(l.clone());
            after
                .cumulative_protected_set
                .protected_lock_id_set
                .push(l.lock_id.clone());
            after.cumulative_protected_set.entries.push(ProtectedEntry {
                lock_id: l.lock_id.clone(),
                since_rev: new_rev,
                origin_case: origin_case.clone(),
                strength: l.strength,
                frame_fingerprint: fp,
            });
            after.cumulative_protected_set.as_of_rev = new_rev;
            let impact_plan = compute_manual_impact(before, cmd, Some(&after))?;
            return Ok(ManualSimOutcome::Ready {
                after,
                impact_plan,
                warnings: Vec::new(),
                directly_edited_lock_ids: vec![l.lock_id],
                allowed_ranges: vec![l.scope.tl_range],
            });
        }
        ManualCommand::SetAiGuard { lock, origin_case } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if after.lock_table.iter().any(|l| l.lock_id == lock.lock_id) {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::LockViolation,
                    Some(lock.scope.tl_range.start),
                    None,
                    None,
                ));
            }
            let mut l: LockEntry = lock.clone();
            l.created_at_rev = new_rev;
            let fp = fingerprint(&after.timeline.clips, &l);
            after.lock_table.push(l.clone());
            after
                .cumulative_protected_set
                .protected_lock_id_set
                .push(l.lock_id.clone());
            after.cumulative_protected_set.entries.push(ProtectedEntry {
                lock_id: l.lock_id.clone(),
                since_rev: new_rev,
                origin_case: origin_case.clone(),
                strength: l.strength,
                frame_fingerprint: fp,
            });
            after.cumulative_protected_set.as_of_rev = new_rev;
            let impact_plan = compute_manual_impact(before, cmd, Some(&after))?;
            return Ok(ManualSimOutcome::Ready {
                after,
                impact_plan,
                warnings: Vec::new(),
                directly_edited_lock_ids: vec![l.lock_id],
                allowed_ranges: vec![l.scope.tl_range],
            });
        }
        ManualCommand::UnlockHard { lock_id } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(pos) = after.lock_table.iter().position(|l| l.lock_id == *lock_id) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::LockViolation,
                    None,
                    None,
                    None,
                ));
            };
            let removed = after.lock_table.remove(pos);
            after
                .cumulative_protected_set
                .protected_lock_id_set
                .retain(|id| id != lock_id);
            after
                .cumulative_protected_set
                .entries
                .retain(|e| e.lock_id != *lock_id);
            after.cumulative_protected_set.as_of_rev = new_rev;
            let explicit_unlock_id = Some(removed.lock_id);
            let impact_plan = compute_manual_impact(before, cmd, Some(&after))?;
            return Ok(ManualSimOutcome::Ready {
                after,
                impact_plan,
                warnings: Vec::new(),
                directly_edited_lock_ids: explicit_unlock_id.into_iter().collect(),
                allowed_ranges: vec![removed.scope.tl_range],
            });
        }
        ManualCommand::InsertClip {
            track_id,
            at_time,
            asset_id,
            src_range,
            new_clip_id,
            role_hint,
            ripple_override,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(trk) = before
                .timeline
                .tracks
                .iter()
                .find(|t| t.track_id == *track_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(*at_time),
                    None,
                    None,
                ));
            };
            let Some(asset) = before.assets.iter().find(|a| a.asset_id == *asset_id) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::UnusableOrIsolated,
                    Some(*at_time),
                    Some(asset_id.clone()),
                    None,
                ));
            };
            if src_range.check().is_err() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(*at_time),
                    Some(asset_id.clone()),
                    None,
                ));
            }
            let mut src = clamp_src_to_asset(*src_range, asset);
            if src.check().is_err() || src.duration()?.num <= 0 {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(*at_time),
                    Some(asset_id.clone()),
                    None,
                ));
            }
            // Clamp the insertion to the fixed sequence duration so a drop near
            // the end never fails with CONFLICT_GAP_OR_DURATION.
            let target_f = target_frame_limit(&after, fps);
            let mut at_f = to_frame(at_time, fps).unwrap_or(0).max(0);
            let mut dur_f = to_frame(&src.duration()?, fps).unwrap_or(0).max(1);
            if target_f > 0 && dur_f > target_f {
                dur_f = target_f;
            }
            if target_f > 0 && at_f + dur_f > target_f {
                if target_f - at_f >= 1 {
                    dur_f = target_f - at_f;
                } else {
                    at_f = (target_f - dur_f).max(0);
                }
            }
            dur_f = snap_video_duration_to_source_grid(dur_f, asset, fps);
            if target_f > 0 && at_f + dur_f > target_f {
                dur_f = (target_f - at_f).max(1);
                dur_f = snap_video_duration_to_source_grid(dur_f, asset, fps);
            }
            let at = frames_t(at_f, fps);
            src.end = src.start.add(&frames_t(dur_f, fps))?;
            let dur = src.duration()?;
            let ripple = ripple_override.unwrap_or(true) || trk.magnetic_mode;
            let mut dest_track_id = track_id.clone();
            if ripple {
                let containing = before.timeline.clips.iter().any(|c| {
                    c.track_id == *track_id
                        && c.tl_range.start.cmp_time(&at).unwrap_or(Ordering::Greater)
                            == Ordering::Less
                        && at.cmp_time(&c.tl_range.end).unwrap_or(Ordering::Less)
                            == Ordering::Less
                });
                let shifted: Vec<&Clip> = before
                    .timeline
                    .clips
                    .iter()
                    .filter(|c| {
                        c.track_id == *track_id
                            && c.tl_range.start.cmp_time(&at).unwrap_or(Ordering::Less)
                                != Ordering::Less
                    })
                    .collect();
                // Any ripple lock (including L05) that would reject the
                // shift diverts to an automatic track instead of rejecting.
                let blocked = shifted
                    .iter()
                    .any(|c| clip_has_locked_ripple_constraint(before, c))
                    || (containing
                        && shifted_clips_blocked_by_locks(
                            before,
                            &before
                                .timeline
                                .clips
                                .iter()
                                .filter(|c| {
                                    c.track_id == *track_id
                                        && c.tl_range.start.cmp_time(&at).unwrap_or(Ordering::Greater)
                                            == Ordering::Less
                                        && at.cmp_time(&c.tl_range.end).unwrap_or(Ordering::Less)
                                            == Ordering::Less
                                })
                                .collect::<Vec<_>>(),
                        )
                        || before.timeline.clips.iter().any(|c| {
                            c.track_id == *track_id
                                && c.tl_range.start.cmp_time(&at).unwrap_or(Ordering::Greater)
                                    == Ordering::Less
                                && at.cmp_time(&c.tl_range.end).unwrap_or(Ordering::Less)
                                    == Ordering::Less
                                && clip_has_locked_ripple_constraint(before, c)
                        }));
                if blocked {
                    // Only a hard lock may divert an insert to an automatic
                    // track; a plain insert into an existing track must stay
                    // on that track (split the containing clip and ripple).
                    dest_track_id = add_auto_track(&mut after, asset_id);
                } else {
                    // Split a clip that contains the insert point: the left
                    // part stays, the right part ripples right by `dur`.
                    if containing {
                        let pos = after.timeline.clips.iter().position(|c| {
                            c.track_id == *track_id
                                && c.tl_range.start.cmp_time(&at).unwrap_or(Ordering::Greater)
                                    == Ordering::Less
                                && at.cmp_time(&c.tl_range.end).unwrap_or(Ordering::Less)
                                    == Ordering::Less
                        });
                        if let Some(pos) = pos {
                            let orig = after.timeline.clips[pos].clone();
                            let left_dur = at.sub(&orig.tl_range.start)?;
                            let mut left = orig.clone();
                            left.tl_range.end = at;
                            left.src_range.end =
                                left.src_range.start.add(&left_dur.scale(left.speed)?)?;
                            left.transition_out = None;
                            let mut right = orig.clone();
                            let offset = at.sub(&orig.tl_range.start)?;
                            right.tl_range.start = at.add(&dur)?;
                            right.tl_range.end = orig.tl_range.end.add(&dur)?;
                            right.src_range.start =
                                right.src_range.start.add(&offset.scale(right.speed)?)?;
                            right.transition_in = None;
                            let base = format!("{}_R", orig.clip_id);
                            let mut rid = base.clone();
                            let mut n = 2;
                            while after.timeline.clips.iter().any(|c| c.clip_id == rid) {
                                rid = format!("{base}_{n}");
                                n += 1;
                            }
                            right.clip_id = rid;
                            right.origin = ClipOrigin {
                                created_by: CreatedBy::SplitPreserve,
                                created_at_rev: new_rev,
                                split_from_clip_id: Some(orig.clip_id.clone()),
                            };
                            after.timeline.clips[pos] = left;
                            after.timeline.clips.push(right);
                        }
                    }
                    for c in &mut after.timeline.clips {
                        if c.track_id == *track_id
                            && c.tl_range.start.cmp_time(&at)? != Ordering::Less
                            && !(containing
                                && c.origin.split_from_clip_id.is_some()
                                && c.tl_range.start == at.add(&dur)?)
                        {
                            c.tl_range.start = c.tl_range.start.add(&dur)?;
                            c.tl_range.end = c.tl_range.end.add(&dur)?;
                        }
                    }
                    // The sequence grows with a ripple insert instead of
                    // diverting the clip to a new track.
                    let max_end = after
                        .timeline
                        .clips
                        .iter()
                        .map(|c| c.tl_range.end)
                        .max_by(|a, b| a.cmp_time(b).unwrap_or(Ordering::Equal));
                    if let Some(max_end) = max_end {
                        if max_end
                            .cmp_time(&after.timeline.sequence.target_duration)?
                            == Ordering::Greater
                        {
                            after.timeline.sequence.target_duration = max_end;
                        }
                    }
                }
            } else {
                let end_probe = at.add(&dur)?;
                let probe = TimeRange {
                    start: at,
                    end: end_probe,
                };
                let overlaps = after.timeline.clips.iter().any(|c| {
                    c.track_id == *track_id
                        && c.tl_range.overlaps(&probe).unwrap_or(false)
                });
                if overlaps && range_hits_lock(before, track_id, &probe) {
                    dest_track_id = add_auto_track(&mut after, asset_id);
                } else if overlaps {
                    // Non-ripple insert over existing clips trims/splits them
                    // on the same track (overwrite semantics) instead of
                    // creating a new track.
                    let mut kept = Vec::new();
                    for c in after.timeline.clips.drain(..) {
                        if c.track_id != *track_id || !c.tl_range.overlaps(&probe)? {
                            kept.push(c);
                            continue;
                        }
                        let starts_before =
                            c.tl_range.start.cmp_time(&probe.start)? == Ordering::Less;
                        let ends_after =
                            c.tl_range.end.cmp_time(&probe.end)? == Ordering::Greater;
                        if starts_before {
                            let mut left = c.clone();
                            let left_dur = probe.start.sub(&c.tl_range.start)?;
                            left.tl_range.end = probe.start;
                            left.src_range.end =
                                left.src_range.start.add(&left_dur.scale(left.speed)?)?;
                            if ends_after {
                                left.clip_id = format!("{}_L", c.clip_id);
                                left.origin = ClipOrigin {
                                    created_by: CreatedBy::SplitPreserve,
                                    created_at_rev: new_rev,
                                    split_from_clip_id: Some(c.clip_id.clone()),
                                };
                            }
                            kept.push(left);
                        }
                        if ends_after {
                            let mut right = c.clone();
                            let offset = probe.end.sub(&c.tl_range.start)?;
                            right.tl_range.start = probe.end;
                            right.src_range.start =
                                right.src_range.start.add(&offset.scale(right.speed)?)?;
                            if starts_before {
                                right.clip_id = format!("{}_R", c.clip_id);
                                right.origin = ClipOrigin {
                                    created_by: CreatedBy::SplitPreserve,
                                    created_at_rev: new_rev,
                                    split_from_clip_id: Some(c.clip_id.clone()),
                                };
                            }
                            kept.push(right);
                        }
                    }
                    after.timeline.clips = kept;
                }
            }
            let end = at.add(&dur)?;
            after.timeline.clips.push(Clip {
                clip_id: new_clip_id.clone(),
                track_id: dest_track_id,
                asset_id: asset_id.clone(),
                role_hint: role_hint.or(Some(asset.role)),
                sub_role_hint: None,
                src_range: src,
                tl_range: TimeRange { start: at, end },
                speed: Speed::ONE,
                speed_approved: false,
                freeze_pad_frames: 0,
                freeze_pad_approved: false,
                enabled: true,
                transform: Transform::identity(),
                audio_link: AudioLink {
                    linked_audio_clip_id: None,
                    gain_milli_db: 0,
                    muted: false,
                    l_cut_offset: frames_t(0, fps),
                    audio_tail_range: None,
                },
                sync_parent: SyncParent {
                    parent_clip_id: None,
                    offset: frames_t(0, fps),
                },
                transition_in: None,
                transition_out: None,
                speed_ramp: None,
                origin: ClipOrigin {
                    created_by: CreatedBy::Human,
                    created_at_rev: new_rev,
                    split_from_clip_id: None,
                },
                effects: Vec::new(),
            });
        }
        ManualCommand::OverwriteClip {
            track_id,
            tl_range,
            asset_id,
            src_range,
            new_clip_id,
            role_hint,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if tl_range.check().is_err() || src_range.check().is_err() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(tl_range.start),
                    Some(asset_id.clone()),
                    None,
                ));
            }
            let Some(asset) = before.assets.iter().find(|a| a.asset_id == *asset_id) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::UnusableOrIsolated,
                    Some(tl_range.start),
                    Some(asset_id.clone()),
                    None,
                ));
            };
            let mut src = clamp_src_to_asset(*src_range, asset);
            if src.check().is_err() || src.duration()?.num <= 0 {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(tl_range.start),
                    Some(asset_id.clone()),
                    None,
                ));
            }
            let target_f = target_frame_limit(&after, fps);
            let mut tl_start_f = to_frame(&tl_range.start, fps).unwrap_or(0).max(0);
            let mut dur_f = to_frame(&tl_range.duration()?, fps).unwrap_or(0).max(1);
            let src_frames = to_frame(&src.duration()?, fps).unwrap_or(dur_f).max(1);
            dur_f = dur_f.min(src_frames);
            if target_f > 0 {
                if tl_start_f >= target_f {
                    tl_start_f = (target_f - dur_f).max(0);
                }
                if tl_start_f + dur_f > target_f {
                    dur_f = (target_f - tl_start_f).max(1);
                }
            }
            dur_f = snap_video_duration_to_source_grid(dur_f, asset, fps);
            if target_f > 0 && tl_start_f + dur_f > target_f {
                dur_f = (target_f - tl_start_f).max(1);
                dur_f = snap_video_duration_to_source_grid(dur_f, asset, fps);
            }
            let tl = TimeRange {
                start: frames_t(tl_start_f, fps),
                end: frames_t(tl_start_f + dur_f, fps),
            };
            src.end = src.start.add(&frames_t(dur_f, fps))?;
            // If the overwrite touches a protected clip, preserve the original
            // track and place the new clip on an automatic combined track.
            if range_hits_lock(before, track_id, &tl) {
                let dest_track_id = add_auto_track(&mut after, asset_id);
                after.timeline.clips.push(Clip {
                    clip_id: new_clip_id.clone(),
                    track_id: dest_track_id,
                    asset_id: asset_id.clone(),
                    role_hint: role_hint.or(Some(asset.role)),
                    sub_role_hint: None,
                    src_range: src,
                    tl_range: tl,
                    speed: Speed::ONE,
                    speed_approved: false,
                    freeze_pad_frames: 0,
                    freeze_pad_approved: false,
                    enabled: true,
                    transform: Transform::identity(),
                    audio_link: AudioLink {
                        linked_audio_clip_id: None,
                        gain_milli_db: 0,
                        muted: false,
                        l_cut_offset: frames_t(0, fps),
                        audio_tail_range: None,
                    },
                    sync_parent: SyncParent {
                        parent_clip_id: None,
                        offset: frames_t(0, fps),
                    },
                    transition_in: None,
                    transition_out: None,
                    speed_ramp: None,
                    origin: ClipOrigin {
                        created_by: CreatedBy::Human,
                        created_at_rev: new_rev,
                        split_from_clip_id: None,
                    },
                    effects: Vec::new(),
                });
            } else {
                let mut updated_clips = Vec::new();
                for c in after.timeline.clips.drain(..) {
                    if c.track_id != *track_id || !c.tl_range.overlaps(&tl)? {
                        updated_clips.push(c);
                        continue;
                    }
                    let starts_before = c.tl_range.start.cmp_time(&tl.start)? == Ordering::Less;
                    let ends_after = c.tl_range.end.cmp_time(&tl.end)? == Ordering::Greater;
                    if starts_before {
                        let mut left = c.clone();
                        let left_dur = tl.start.sub(&c.tl_range.start)?;
                        left.tl_range.end = tl.start;
                        left.src_range.end =
                            left.src_range.start.add(&left_dur.scale(left.speed)?)?;
                        if ends_after {
                            left.clip_id = format!("{}_L", c.clip_id);
                            left.origin = ClipOrigin {
                                created_by: CreatedBy::SplitPreserve,
                                created_at_rev: new_rev,
                                split_from_clip_id: Some(c.clip_id.clone()),
                            };
                        }
                        updated_clips.push(left);
                    }
                    if ends_after {
                        let mut right = c.clone();
                        let offset = tl.end.sub(&c.tl_range.start)?;
                        right.tl_range.start = tl.end;
                        right.src_range.start =
                            right.src_range.start.add(&offset.scale(right.speed)?)?;
                        if starts_before {
                            right.clip_id = format!("{}_R", c.clip_id);
                            right.origin = ClipOrigin {
                                created_by: CreatedBy::SplitPreserve,
                                created_at_rev: new_rev,
                                split_from_clip_id: Some(c.clip_id.clone()),
                            };
                        }
                        updated_clips.push(right);
                    }
                }
                updated_clips.push(Clip {
                    clip_id: new_clip_id.clone(),
                    track_id: track_id.clone(),
                    asset_id: asset_id.clone(),
                    role_hint: role_hint.or(Some(asset.role)),
                    sub_role_hint: None,
                    src_range: src,
                    tl_range: tl,
                    speed: Speed::ONE,
                    speed_approved: false,
                    freeze_pad_frames: 0,
                    freeze_pad_approved: false,
                    enabled: true,
                    transform: Transform::identity(),
                    audio_link: AudioLink {
                        linked_audio_clip_id: None,
                        gain_milli_db: 0,
                        muted: false,
                        l_cut_offset: frames_t(0, fps),
                        audio_tail_range: None,
                    },
                    sync_parent: SyncParent {
                        parent_clip_id: None,
                        offset: frames_t(0, fps),
                    },
                    transition_in: None,
                    transition_out: None,
                    speed_ramp: None,
                    origin: ClipOrigin {
                        created_by: CreatedBy::Human,
                        created_at_rev: new_rev,
                        split_from_clip_id: None,
                    },
                    effects: Vec::new(),
                });
                after.timeline.clips = updated_clips;
            }
        }
        ManualCommand::SplitClip {
            clip_id,
            split_time,
            left_clip_id,
            right_clip_id,
        } => {
            is_split_op = true;
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(pos) = after
                .timeline
                .clips
                .iter()
                .position(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(*split_time),
                    None,
                    None,
                ));
            };
            let orig = after.timeline.clips.remove(pos);
            if orig.tl_range.start.cmp_time(split_time)? != Ordering::Less
                || split_time.cmp_time(&orig.tl_range.end)? != Ordering::Less
            {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(*split_time),
                    None,
                    None,
                ));
            }
            let left_dur = split_time.sub(&orig.tl_range.start)?;
            let src_split = orig.src_range.start.add(&left_dur.scale(orig.speed)?)?;
            let left = Clip {
                clip_id: left_clip_id.clone(),
                tl_range: TimeRange {
                    start: orig.tl_range.start,
                    end: *split_time,
                },
                src_range: TimeRange {
                    start: orig.src_range.start,
                    end: src_split,
                },
                transition_out: None,
                origin: ClipOrigin {
                    created_by: CreatedBy::SplitPreserve,
                    created_at_rev: new_rev,
                    split_from_clip_id: Some(orig.clip_id.clone()),
                },
                ..orig.clone()
            };
            let right = Clip {
                clip_id: right_clip_id.clone(),
                tl_range: TimeRange {
                    start: *split_time,
                    end: orig.tl_range.end,
                },
                src_range: TimeRange {
                    start: src_split,
                    end: orig.src_range.end,
                },
                transition_in: None,
                origin: ClipOrigin {
                    created_by: CreatedBy::SplitPreserve,
                    created_at_rev: new_rev,
                    split_from_clip_id: Some(orig.clip_id.clone()),
                },
                ..orig
            };
            after.timeline.clips.insert(pos, right);
            after.timeline.clips.insert(pos, left);
        }
        ManualCommand::TrimEdge {
            clip_id,
            edge,
            new_time,
            ripple,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(idx) = after
                .timeline
                .clips
                .iter()
                .position(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(*new_time),
                    None,
                    None,
                ));
            };
            let clip_snapshot = after.timeline.clips[idx].clone();
            let trk_magnetic = after
                .timeline
                .tracks
                .iter()
                .find(|t| t.track_id == clip_snapshot.track_id)
                .is_some_and(|t| t.magnetic_mode);
            let effective_ripple = *ripple || trk_magnetic;
            let asset = before
                .assets
                .iter()
                .find(|a| a.asset_id == clip_snapshot.asset_id)
                .cloned();
            let target = after.timeline.sequence.target_duration;
            let zero = frames_t(0, fps);
            let ripple_locked_neighbor = *ripple
                && before.timeline.clips.iter().any(|c| {
                    c.track_id == clip_snapshot.track_id
                        && c.clip_id != *clip_id
                        && match edge {
                            ClipEdge::Start => {
                                c.tl_range.end.cmp_time(&clip_snapshot.tl_range.start).unwrap_or(Ordering::Greater)
                                    != Ordering::Greater
                            }
                            ClipEdge::End => {
                                c.tl_range.start.cmp_time(&clip_snapshot.tl_range.end).unwrap_or(Ordering::Less)
                                    != Ordering::Less
                            }
                        }
                        && before.lock_table.iter().any(|l| {
                            !l.constraints.allow_ripple_shift
                                && (l.scope.clip_ids.contains(&c.clip_id)
                                    || ((l.scope.track_ids.is_empty()
                                        || l.scope.track_ids.contains(&c.track_id))
                                        && l.scope.tl_range.overlaps(&c.tl_range).unwrap_or(false)))
                        })
                });

            let mut nt = *new_time;
            match edge {
                ClipEdge::Start => {
                    if nt.cmp_time(&clip_snapshot.tl_range.end)? != Ordering::Less {
                        return Ok(reject_diag(
                            pre_impact,
                            ConflictCode::GapOrDuration,
                            Some(nt),
                            None,
                            None,
                        ));
                    }
                    if nt.cmp_time(&zero)? == Ordering::Less {
                        nt = zero;
                    }
                    // Clamp extension to available source head when the
                    // resulting source position is exactly representable.
                    if !ripple_locked_neighbor
                        && nt.cmp_time(&clip_snapshot.tl_range.start)? == Ordering::Less
                        && let Some(a) = &asset
                    {
                        let speed_ratio = clip_snapshot.speed.ratio()?;
                        let fps_ratio = Ratio::new(fps.num as i128, fps.den as i128)?;
                        let delta_sec = nt.seconds()?.sub(clip_snapshot.tl_range.start.seconds()?)?;
                        let src_start_sec = clip_snapshot
                            .src_range
                            .start
                            .seconds()?
                            .add(delta_sec.mul(speed_ratio)?)?;
                        let asset_start_sec = a.source_start.seconds()?;
                        if src_start_sec.cmp_exact(asset_start_sec)? == Ordering::Less {
                            let excess_src = asset_start_sec.sub(src_start_sec)?;
                            let excess_sec = excess_src.div(speed_ratio)?;
                            let excess_frames = ceil_ratio_i64(excess_sec.mul(fps_ratio)?);
                            let candidate = nt.add(&frames_t(excess_frames.max(0), fps))?;
                            let cand_delta = candidate
                                .seconds()?
                                .sub(clip_snapshot.tl_range.start.seconds()?)?;
                            let cand_src_sec = clip_snapshot
                                .src_range
                                .start
                                .seconds()?
                                .add(cand_delta.mul(speed_ratio)?)?;
                            let units = cand_src_sec.mul(Ratio::new(
                                a.duration.timebase as i128,
                                a.duration.rate_den as i128,
                            )?)?;
                            if units.is_integer()
                                && candidate.cmp_time(&clip_snapshot.tl_range.end)?
                                    == Ordering::Less
                            {
                                nt = candidate;
                            }
                        }
                    }
                }
                ClipEdge::End => {
                    if nt.cmp_time(&clip_snapshot.tl_range.start)? != Ordering::Greater {
                        return Ok(reject_diag(
                            pre_impact,
                            ConflictCode::GapOrDuration,
                            Some(nt),
                            None,
                            None,
                        ));
                    }
                    if nt.cmp_time(&target)? == Ordering::Greater {
                        nt = target;
                    }
                    // Clamp extension to available source tail when the
                    // resulting source position is exactly representable.
                    if !ripple_locked_neighbor
                        && nt.cmp_time(&clip_snapshot.tl_range.end)? == Ordering::Greater
                        && let Some(a) = &asset
                    {
                        let speed_ratio = clip_snapshot.speed.ratio()?;
                        let fps_ratio = Ratio::new(fps.num as i128, fps.den as i128)?;
                        let asset_end_sec = a.source_start.seconds()?.add(a.duration.seconds()?)?;
                        let delta_sec = nt.seconds()?.sub(clip_snapshot.tl_range.end.seconds()?)?;
                        let src_end_sec = clip_snapshot
                            .src_range
                            .end
                            .seconds()?
                            .add(delta_sec.mul(speed_ratio)?)?;
                        if src_end_sec.cmp_exact(asset_end_sec)? == Ordering::Greater {
                            let excess_src = src_end_sec.sub(asset_end_sec)?;
                            let excess_sec = excess_src.div(speed_ratio)?;
                            let excess_frames = ceil_ratio_i64(excess_sec.mul(fps_ratio)?);
                            let candidate = nt.sub(&frames_t(excess_frames.max(0), fps))?;
                            let cand_delta = candidate
                                .seconds()?
                                .sub(clip_snapshot.tl_range.end.seconds()?)?;
                            let cand_src_sec = clip_snapshot
                                .src_range
                                .end
                                .seconds()?
                                .add(cand_delta.mul(speed_ratio)?)?;
                            let units = cand_src_sec.mul(Ratio::new(
                                a.duration.timebase as i128,
                                a.duration.rate_den as i128,
                            )?)?;
                            if units.is_integer()
                                && candidate.cmp_time(&clip_snapshot.tl_range.start)?
                                    == Ordering::Greater
                            {
                                nt = candidate;
                            }
                        }
                    }
                }
            }
            if edge == &ClipEdge::Start && nt.cmp_time(&clip_snapshot.tl_range.end)? != Ordering::Less
                || edge == &ClipEdge::End
                    && nt.cmp_time(&clip_snapshot.tl_range.start)? != Ordering::Greater
            {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(nt),
                    None,
                    None,
                ));
            }

            // Resolve overlap with the adjacent clip by pushing it (and its
            // chain) when possible, otherwise clamp the trim edge to the
            // neighbor. Never reject a normal trim for a track overlap.
            let track_clips: Vec<Clip> = before
                .timeline
                .clips
                .iter()
                .filter(|c| c.track_id == clip_snapshot.track_id && c.clip_id != *clip_id)
                .cloned()
                .collect();
            let old_edge = match edge {
                ClipEdge::Start => clip_snapshot.tl_range.start,
                ClipEdge::End => clip_snapshot.tl_range.end,
            };
            let old_delta = nt.sub(&old_edge)?;
            let mut shift_ids: Vec<Id> = Vec::new();
            let mut shift_by = frames_t(0, fps);
            match edge {
                ClipEdge::End => {
                    if old_delta.cmp_time(&zero)? == Ordering::Greater {
                        let new_end = nt;
                        if let Some(next) = track_clips
                            .iter()
                            .filter(|c| c.tl_range.start.cmp_time(&old_edge).unwrap_or(Ordering::Less) != Ordering::Less)
                            .min_by(|a, b| a.tl_range.start.cmp_time(&b.tl_range.start).unwrap_or(Ordering::Equal))
                            && next.tl_range.start.cmp_time(&new_end)? == Ordering::Less
                        {
                            let need_shift = if effective_ripple {
                                old_delta
                            } else {
                                new_end.sub(&next.tl_range.start)?
                            };
                            let candidates: Vec<&Clip> = track_clips
                                .iter()
                                .filter(|c| c.tl_range.start.cmp_time(&old_edge).unwrap_or(Ordering::Less) != Ordering::Less)
                                .collect();
                            let blocked = shifted_clips_blocked_by_locks(before, &candidates)
                                || (*ripple
                                    && candidates
                                        .iter()
                                        .any(|c| clip_has_locked_ripple_constraint(before, c)));
                            let overflow = candidates.iter().any(|c| {
                                c.tl_range
                                    .end
                                    .add(&need_shift)
                                    .and_then(|e| e.cmp_time(&target))
                                    .map(|o| o == Ordering::Greater)
                                    .unwrap_or(true)
                            });
                            if blocked && *ripple {
                                shift_ids = candidates.iter().map(|c| c.clip_id.clone()).collect();
                                shift_by = need_shift;
                            } else if blocked || overflow {
                                nt = next.tl_range.start;
                            } else {
                                shift_ids = candidates.iter().map(|c| c.clip_id.clone()).collect();
                                shift_by = need_shift;
                            }
                        }
                    } else if old_delta.cmp_time(&zero)? == Ordering::Less && effective_ripple {
                        let candidates: Vec<&Clip> = track_clips
                            .iter()
                            .filter(|c| c.tl_range.start.cmp_time(&old_edge).unwrap_or(Ordering::Less) != Ordering::Less)
                            .collect();
                        if !candidates.is_empty()
                            && !shifted_clips_blocked_by_locks(before, &candidates)
                            && candidates.iter().all(|c| {
                                c.tl_range
                                    .start
                                    .add(&old_delta)
                                    .map(|s| s.cmp_time(&zero) != Ok(Ordering::Less))
                                    .unwrap_or(false)
                            })
                        {
                            shift_ids = candidates.iter().map(|c| c.clip_id.clone()).collect();
                            shift_by = old_delta;
                        }
                    }
                }
                ClipEdge::Start => {
                    if old_delta.cmp_time(&zero)? == Ordering::Less {
                        let new_start = nt;
                        if let Some(prev) = track_clips
                            .iter()
                            .filter(|c| c.tl_range.end.cmp_time(&old_edge).unwrap_or(Ordering::Greater) != Ordering::Greater)
                            .max_by(|a, b| a.tl_range.end.cmp_time(&b.tl_range.end).unwrap_or(Ordering::Equal))
                            && prev.tl_range.end.cmp_time(&new_start)? == Ordering::Greater
                        {
                            let need_shift = if effective_ripple {
                                old_delta
                            } else {
                                prev.tl_range.end.sub(&new_start)?
                            };
                            let candidates: Vec<&Clip> = track_clips
                                .iter()
                                .filter(|c| c.tl_range.end.cmp_time(&old_edge).unwrap_or(Ordering::Greater) != Ordering::Greater)
                                .collect();
                            let blocked = shifted_clips_blocked_by_locks(before, &candidates)
                                || (*ripple
                                    && candidates
                                        .iter()
                                        .any(|c| clip_has_locked_ripple_constraint(before, c)));
                            let overflow = candidates.iter().any(|c| {
                                c.tl_range
                                    .start
                                    .add(&need_shift)
                                    .map(|s| s.cmp_time(&zero) == Ok(Ordering::Less))
                                    .unwrap_or(true)
                            });
                            if blocked || overflow {
                                nt = prev.tl_range.end;
                            } else {
                                shift_ids = candidates.iter().map(|c| c.clip_id.clone()).collect();
                                shift_by = need_shift;
                            }
                        }
                    }
                }
            }

            let delta_rt = nt.sub(&old_edge)?;
            let delta_sec = delta_rt.seconds()?;
            let src_delta_sec = delta_sec.mul(clip_snapshot.speed.ratio()?)?;
            {
                let c = &mut after.timeline.clips[idx];
                match edge {
                    ClipEdge::Start => {
                        c.tl_range.start = nt;
                        let new_src_sec = c.src_range.start.seconds()?.add(src_delta_sec)?;
                        let template = c.src_range.start;
                        c.src_range.start = rt_from_seconds_like(new_src_sec, &template)
                            .unwrap_or(template.add(&delta_rt.scale(clip_snapshot.speed)?)?);
                    }
                    ClipEdge::End => {
                        c.tl_range.end = nt;
                        let new_src_sec = c.src_range.end.seconds()?.add(src_delta_sec)?;
                        let template = c.src_range.end;
                        c.src_range.end = rt_from_seconds_like(new_src_sec, &template)
                            .unwrap_or(template.add(&delta_rt.scale(clip_snapshot.speed)?)?);
                    }
                }
            }
            if !shift_ids.is_empty() && shift_by.num != 0 {
                for c in &mut after.timeline.clips {
                    if shift_ids.contains(&c.clip_id) {
                        c.tl_range.start = c.tl_range.start.add(&shift_by)?;
                        c.tl_range.end = c.tl_range.end.add(&shift_by)?;
                    }
                }
            }
        }
        ManualCommand::RollEdit {
            left_clip_id,
            right_clip_id,
            new_boundary_time,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(li) = after
                .timeline
                .clips
                .iter()
                .position(|c| c.clip_id == *left_clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(*new_boundary_time),
                    None,
                    None,
                ));
            };
            let Some(ri) = after
                .timeline
                .clips
                .iter()
                .position(|c| c.clip_id == *right_clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(*new_boundary_time),
                    None,
                    None,
                ));
            };
            let left = after.timeline.clips[li].clone();
            let right = after.timeline.clips[ri].clone();
            if left.track_id != right.track_id
                || left.tl_range.end.cmp_time(&right.tl_range.start)? != Ordering::Equal
                || new_boundary_time.cmp_time(&left.tl_range.start)? != Ordering::Greater
                || new_boundary_time.cmp_time(&right.tl_range.end)? != Ordering::Less
            {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(*new_boundary_time),
                    None,
                    None,
                ));
            }
            let delta = new_boundary_time.sub(&left.tl_range.end)?;
            {
                let lc = &mut after.timeline.clips[li];
                lc.tl_range.end = *new_boundary_time;
                lc.src_range.end = lc.src_range.end.add(&delta.scale(lc.speed)?)?;
            }
            {
                let rc = &mut after.timeline.clips[ri];
                rc.tl_range.start = *new_boundary_time;
                rc.src_range.start = rc.src_range.start.add(&delta.scale(rc.speed)?)?;
            }
        }
        ManualCommand::MoveClip {
            clip_id,
            new_start,
            target_track_id,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(idx) = after
                .timeline
                .clips
                .iter()
                .position(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(*new_start),
                    None,
                    None,
                ));
            };
            let moved = after.timeline.clips[idx].clone();
            let dur = moved.tl_range.duration()?;
            let zero = frames_t(0, fps);
            let target_f = target_frame_limit(&after, fps);
            let mut ns = *new_start;
            if ns.cmp_time(&zero)? == Ordering::Less {
                ns = zero;
            }
            if target_f > 0
                && let (Ok(ns_f), Ok(dur_f)) = (to_frame(&ns, fps), to_frame(&dur, fps))
            {
                let max_start_f = (target_f - dur_f).max(0);
                if ns_f > max_start_f {
                    ns = frames_t(max_start_f, fps);
                }
            }
            let mut dest_track_id = target_track_id
                .clone()
                .unwrap_or_else(|| moved.track_id.clone());
            let moved_asset = before
                .assets
                .iter()
                .find(|a| a.asset_id == moved.asset_id);
            let dest_ok = after
                .timeline
                .tracks
                .iter()
                .find(|t| t.track_id == dest_track_id)
                .is_some_and(|t| {
                    t.kind != TrackKind::Subtitle
                        && moved_asset.is_some_and(|a| {
                            matches!(
                                a.media_kind,
                                MediaKind::Video | MediaKind::Image | MediaKind::Audio
                            )
                        })
                });
            if !dest_ok {
                dest_track_id = add_auto_track(&mut after, &moved.asset_id);
            }
            let new_end = ns.add(&dur)?;

            if after.timeline.overlap_mode {
                // Overlap mode keeps the exact drop position so clips can overlap
                // and receive automatic crossfade layers.
                let c = &mut after.timeline.clips[idx];
                c.track_id = dest_track_id;
                c.tl_range = TimeRange {
                    start: ns,
                    end: new_end,
                };
            } else if dest_track_id != moved.track_id {
                // Cross-track move: push overlapping destination clips right
                // (or use an automatic combined track when locks/sequence
                // bounds prevent the push) so a normal track move never fails.
                let mut overlaps: Vec<Clip> = after
                    .timeline
                    .clips
                    .iter()
                    .filter(|c| {
                        c.track_id == dest_track_id
                            && c.clip_id != *clip_id
                            && c.tl_range.start.cmp_time(&new_end).unwrap_or(Ordering::Less)
                                == Ordering::Less
                            && c.tl_range.end.cmp_time(&ns).unwrap_or(Ordering::Greater)
                                == Ordering::Greater
                    })
                    .cloned()
                    .collect();
                overlaps.sort_by(|a, b| {
                    a.tl_range
                        .start
                        .cmp_time(&b.tl_range.start)
                        .unwrap_or(Ordering::Equal)
                        .then(a.clip_id.cmp(&b.clip_id))
                });
                if let Some(first) = overlaps.first() {
                    let shift_by = new_end.sub(&first.tl_range.start)?;
                    let candidates: Vec<&Clip> = after
                        .timeline
                        .clips
                        .iter()
                        .filter(|c| {
                            c.track_id == dest_track_id
                                && c.clip_id != *clip_id
                                && c.tl_range.start.cmp_time(&first.tl_range.start).unwrap_or(Ordering::Less)
                                    != Ordering::Less
                        })
                        .collect();
                    let before_candidates: Vec<&Clip> = candidates
                        .iter()
                        .filter_map(|c| {
                            before
                                .timeline
                                .clips
                                .iter()
                                .find(|bc| bc.clip_id == c.clip_id)
                        })
                        .collect();
                    let blocked = shifted_clips_blocked_by_locks(before, &before_candidates);
                    let overflow = candidates.iter().any(|c| {
                        c.tl_range
                            .end
                            .add(&shift_by)
                            .and_then(|e| e.cmp_time(&after.timeline.sequence.target_duration))
                            .map(|o| o == Ordering::Greater)
                            .unwrap_or(true)
                    });
                    if blocked {
                        dest_track_id = add_auto_track(&mut after, &moved.asset_id);
                    } else {
                        let _ = overflow;
                        let ids: Vec<Id> = candidates.iter().map(|c| c.clip_id.clone()).collect();
                        for c in &mut after.timeline.clips {
                            if ids.contains(&c.clip_id) {
                                c.tl_range.start = c.tl_range.start.add(&shift_by)?;
                                c.tl_range.end = c.tl_range.end.add(&shift_by)?;
                            }
                        }
                    }
                }
                let c = &mut after.timeline.clips[idx];
                c.track_id = dest_track_id;
                c.tl_range = TimeRange {
                    start: ns,
                    end: new_end,
                };
                extend_sequence_to_clips(&mut after);
            } else {
                // Same-track clips sorted by start.
                let mut track_clips: Vec<_> = after
                    .timeline
                    .clips
                    .iter()
                    .filter(|c| c.track_id == moved.track_id)
                    .cloned()
                    .collect();
                track_clips.sort_by(|a, b| {
                    a.tl_range
                        .start
                        .cmp_time(&b.tl_range.start)
                        .unwrap_or(Ordering::Equal)
                        .then(a.clip_id.cmp(&b.clip_id))
                });
                let contiguous = track_clips.windows(2).all(|w| {
                    w[0].tl_range
                        .end
                        .cmp_time(&w[1].tl_range.start)
                        .unwrap_or(Ordering::Less)
                        == Ordering::Equal
                });
                let magnetic_reorder = after
                    .timeline
                    .tracks
                    .iter()
                    .find(|t| t.track_id == moved.track_id)
                    .is_some_and(|t| t.magnetic_mode);
                if contiguous && track_clips.len() > 1 && magnetic_reorder {
                    // Magnetic reorder (magnetic_mode ON only): insertion index by
                    // drop-center vs midpoints, then re-lay the chain from its
                    // original start. With magnetic_mode OFF the exact drop position
                    // is kept so moving a clip can leave/preserve black gaps.
                    let chain_start = track_clips[0].tl_range.start;
                    let others: Vec<_> = track_clips
                        .iter()
                        .filter(|c| c.clip_id != *clip_id)
                        .cloned()
                        .collect();
                    let center2 = ns.seconds()?.mul(Ratio::int(2))?.add(dur.seconds()?)?;
                    let mut insert_at = others.len();
                    for (i, other) in others.iter().enumerate() {
                        let other_dur = other.tl_range.duration()?;
                        let mid2 = other
                            .tl_range
                            .start
                            .seconds()?
                            .mul(Ratio::int(2))?
                            .add(other_dur.seconds()?)?;
                        if center2.cmp_exact(mid2)? == Ordering::Less {
                            insert_at = i;
                            break;
                        }
                    }
                    let mut order: Vec<_> = others;
                    order.insert(insert_at, moved.clone());
                    let mut planned: Vec<(Id, TimeRange)> = Vec::new();
                    let mut cursor = chain_start;
                    for clip in &order {
                        let d = clip.tl_range.duration()?;
                        let end = cursor.add(&d)?;
                        planned.push((
                            clip.clip_id.clone(),
                            TimeRange { start: cursor, end },
                        ));
                        cursor = end;
                    }
                    let changed_others: Vec<&Clip> = before
                        .timeline
                        .clips
                        .iter()
                        .filter(|bc| {
                            bc.clip_id != *clip_id
                                && bc.track_id == moved.track_id
                                && planned.iter().any(|(id, range)| {
                                    id == &bc.clip_id && *range != bc.tl_range
                                })
                        })
                        .collect();
                    if shifted_clips_blocked_by_locks(before, &changed_others) {
                        dest_track_id = add_auto_track(&mut after, &moved.asset_id);
                        let c = &mut after.timeline.clips[idx];
                        c.track_id = dest_track_id;
                        c.tl_range = TimeRange {
                            start: ns,
                            end: new_end,
                        };
                    } else {
                        for (id, range) in planned {
                            if let Some(c) = after
                                .timeline
                                .clips
                                .iter_mut()
                                .find(|c| c.clip_id == id)
                            {
                                c.tl_range = range;
                            }
                        }
                    }
                } else {
                    // Gapped track: push overlapping clips right, or use a new
                    // track when a lock/sequence bound blocks the push.
                    let overlaps: Vec<Clip> = after
                        .timeline
                        .clips
                        .iter()
                        .filter(|c| {
                            c.track_id == moved.track_id
                                && c.clip_id != *clip_id
                                && c.tl_range.start.cmp_time(&new_end).unwrap_or(Ordering::Less)
                                    == Ordering::Less
                                && c.tl_range.end.cmp_time(&ns).unwrap_or(Ordering::Greater)
                                    == Ordering::Greater
                        })
                        .cloned()
                        .collect();
                    let mut pushed = false;
                    if let Some(first) = overlaps
                        .iter()
                        .min_by(|a, b| a.tl_range.start.cmp_time(&b.tl_range.start).unwrap_or(Ordering::Equal))
                    {
                        let shift_by = new_end.sub(&first.tl_range.start)?;
                        let candidates: Vec<&Clip> = after
                            .timeline
                            .clips
                            .iter()
                            .filter(|c| {
                                c.track_id == moved.track_id
                                    && c.clip_id != *clip_id
                                    && c.tl_range.start.cmp_time(&first.tl_range.start).unwrap_or(Ordering::Less)
                                        != Ordering::Less
                            })
                            .collect();
                        let before_candidates: Vec<&Clip> = candidates
                            .iter()
                            .filter_map(|c| {
                                before
                                    .timeline
                                    .clips
                                    .iter()
                                    .find(|bc| bc.clip_id == c.clip_id)
                            })
                            .collect();
                        let blocked = shifted_clips_blocked_by_locks(before, &before_candidates);
                        let overflow = candidates.iter().any(|c| {
                            c.tl_range
                                .end
                                .add(&shift_by)
                                .and_then(|e| e.cmp_time(&after.timeline.sequence.target_duration))
                                .map(|o| o == Ordering::Greater)
                                .unwrap_or(true)
                        });
                        if !blocked {
                            let _ = overflow;
                            let ids: Vec<Id> = candidates.iter().map(|c| c.clip_id.clone()).collect();
                            for c in &mut after.timeline.clips {
                                if ids.contains(&c.clip_id) {
                                    c.tl_range.start = c.tl_range.start.add(&shift_by)?;
                                    c.tl_range.end = c.tl_range.end.add(&shift_by)?;
                                }
                            }
                            pushed = true;
                        }
                    }
                    if pushed || overlaps.is_empty() {
                        let c = &mut after.timeline.clips[idx];
                        c.tl_range = TimeRange {
                            start: ns,
                            end: new_end,
                        };
                        extend_sequence_to_clips(&mut after);
                    } else {
                        dest_track_id = add_auto_track(&mut after, &moved.asset_id);
                        let c = &mut after.timeline.clips[idx];
                        c.track_id = dest_track_id;
                        c.tl_range = TimeRange {
                            start: ns,
                            end: new_end,
                        };
                    }
                }
            }
        }
        ManualCommand::MoveClips { moves } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if moves.is_empty() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            let mut seen: BTreeSet<Id> = BTreeSet::new();
            for m in moves {
                if !seen.insert(m.clip_id.clone())
                    || !after.timeline.clips.iter().any(|c| c.clip_id == m.clip_id)
                {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        Some(m.new_start),
                        Some(m.clip_id.clone()),
                        None,
                    ));
                }
            }
            let zero = frames_t(0, fps);
            let target_f = target_frame_limit(&after, fps);
            // (index, clip_id, origin_track, dest_track, new_range)
            let mut planned: Vec<(usize, Id, Id, Id, TimeRange)> = Vec::new();
            for m in moves {
                let idx = after
                    .timeline
                    .clips
                    .iter()
                    .position(|c| c.clip_id == m.clip_id)
                    .expect("validated clip exists");
                let clip = after.timeline.clips[idx].clone();
                let dur = clip.tl_range.duration()?;
                let mut ns = m.new_start;
                if ns.cmp_time(&zero)? == Ordering::Less {
                    ns = zero;
                }
                if target_f > 0
                    && let (Ok(ns_f), Ok(dur_f)) = (to_frame(&ns, fps), to_frame(&dur, fps))
                {
                    let max_start_f = (target_f - dur_f).max(0);
                    if ns_f > max_start_f {
                        ns = frames_t(max_start_f, fps);
                    }
                }
                let mut dest_track_id = m
                    .target_track_id
                    .clone()
                    .unwrap_or_else(|| clip.track_id.clone());
                let moved_asset = before.assets.iter().find(|a| a.asset_id == clip.asset_id);
                let dest_ok = after
                    .timeline
                    .tracks
                    .iter()
                    .find(|t| t.track_id == dest_track_id)
                    .is_some_and(|t| {
                        t.kind != TrackKind::Subtitle
                            && moved_asset.is_some_and(|a| {
                                matches!(
                                    a.media_kind,
                                    MediaKind::Video | MediaKind::Image | MediaKind::Audio
                                )
                            })
                    });
                if !dest_ok {
                    dest_track_id = add_auto_track(&mut after, &clip.asset_id);
                }
                let new_end = ns.add(&dur)?;
                planned.push((
                    idx,
                    clip.clip_id.clone(),
                    clip.track_id.clone(),
                    dest_track_id,
                    TimeRange {
                        start: ns,
                        end: new_end,
                    },
                ));
            }
            let moving_ids: BTreeSet<Id> = planned.iter().map(|p| p.1.clone()).collect();
            let affected_tracks: BTreeSet<Id> = planned.iter().map(|p| p.3.clone()).collect();
            let overlaps = |a: &TimeRange, b: &TimeRange| -> bool {
                a.start
                    .cmp_time(&b.end)
                    .map(|o| o == Ordering::Less)
                    .unwrap_or(false)
                    && b.start
                        .cmp_time(&a.end)
                        .map(|o| o == Ordering::Less)
                        .unwrap_or(false)
            };
            let mut overflow = false;
            let mut stationary_updates: Vec<(usize, TimeRange)> = Vec::new();
            for track in &affected_tracks {
                let mut occupied_ends: Vec<TimeRange> = planned
                    .iter()
                    .filter(|p| p.3 == *track)
                    .map(|p| p.4)
                    .collect();
                let mut stationary: Vec<(usize, TimeRange)> = after
                    .timeline
                    .clips
                    .iter()
                    .enumerate()
                    .filter(|(_, c)| c.track_id == *track && !moving_ids.contains(&c.clip_id))
                    .map(|(i, c)| (i, c.tl_range))
                    .collect();
                stationary.sort_by(|a, b| {
                    a.1.start
                        .cmp_time(&b.1.start)
                        .unwrap_or(Ordering::Equal)
                        .then(a.0.cmp(&b.0))
                });
                for (idx, initial) in stationary {
                    let mut r = initial;
                    let dur = r.duration()?;
                    loop {
                        let mut shift_to: Option<RationalTime> = None;
                        for occ in &occupied_ends {
                            if !overlaps(&r, occ) {
                                continue;
                            }
                            shift_to = match shift_to {
                                None => Some(occ.end),
                                Some(cur) => {
                                    if occ
                                        .end
                                        .cmp_time(&cur)
                                        .unwrap_or(Ordering::Equal)
                                        == Ordering::Greater
                                    {
                                        Some(occ.end)
                                    } else {
                                        Some(cur)
                                    }
                                }
                            };
                        }
                        let Some(end) = shift_to else { break };
                        if end
                            .cmp_time(&r.start)
                            .unwrap_or(Ordering::Equal)
                            != Ordering::Greater
                        {
                            break;
                        }
                        let new_end = end.add(&dur)?;
                        r = TimeRange {
                            start: end,
                            end: new_end,
                        };
                    }
                    if target_f > 0
                        && to_frame(&r.end, fps).is_ok_and(|e| e > target_f)
                    {
                        overflow = true;
                    }
                    if r != initial {
                        stationary_updates.push((idx, r));
                    }
                    occupied_ends.push(r);
                }
            }
            if after.timeline.overlap_mode {
                // Overlap mode: apply exact drop positions (no pushing) so clips
                // overlap and overlap crossfade layers can be synced.
                for (idx, _, _, dest, range) in &planned {
                    after.timeline.clips[*idx].track_id = dest.clone();
                    after.timeline.clips[*idx].tl_range = *range;
                }
            } else if overflow {
                // Pushing later clips past the sequence end grows the
                // sequence; the moved selection stays on its target track
                // instead of spawning automatic tracks.
                for (idx, _, _, dest, range) in &planned {
                    after.timeline.clips[*idx].track_id = dest.clone();
                    after.timeline.clips[*idx].tl_range = *range;
                }
                for (idx, range) in stationary_updates {
                    after.timeline.clips[idx].tl_range = range;
                }
                extend_sequence_to_clips(&mut after);
            } else {
                for (idx, _, _, dest, range) in &planned {
                    after.timeline.clips[*idx].track_id = dest.clone();
                    after.timeline.clips[*idx].tl_range = *range;
                }
                for (idx, range) in stationary_updates {
                    after.timeline.clips[idx].tl_range = range;
                }
            }
        }
        ManualCommand::DuplicateClips {
            clip_ids,
            offset_frames,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if clip_ids.is_empty() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            let mut sources: Vec<(usize, Clip)> = Vec::new();
            for id in clip_ids {
                let Some(pos) = after
                    .timeline
                    .clips
                    .iter()
                    .position(|c| c.clip_id == *id)
                else {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        None,
                        Some(id.clone()),
                        None,
                    ));
                };
                if !sources.iter().any(|(p, _)| *p == pos) {
                    sources.push((pos, after.timeline.clips[pos].clone()));
                }
            }
            sources.sort_by(|a, b| {
                a.1.tl_range
                    .start
                    .cmp_time(&b.1.tl_range.start)
                    .unwrap_or(Ordering::Equal)
                    .then(a.1.clip_id.cmp(&b.1.clip_id))
            });
            let mut min_f = i64::MAX;
            let mut max_f = i64::MIN;
            for (_, c) in &sources {
                let s_f = to_frame(&c.tl_range.start, fps)?;
                let e_f = to_frame(&c.tl_range.end, fps)?;
                min_f = min_f.min(s_f);
                max_f = max_f.max(e_f);
            }
            let requested_offset = offset_frames.unwrap_or_else(|| (max_f - min_f).max(1));
            if requested_offset <= 0 {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            let target_f = target_frame_limit(&after, fps);
            let max_offset = if target_f > 0 {
                (target_f - max_f).max(0)
            } else {
                requested_offset
            };
            let search_max = if target_f > 0 {
                max_offset
            } else {
                requested_offset
            };
            let mut offset = requested_offset.min(max_offset);
            let mut same_track_ok = false;
            let mut target_ranges: Vec<TimeRange> = Vec::new();
            if requested_offset <= search_max {
                'candidates: for cand in requested_offset..=search_max {
                    let mut ranges: Vec<TimeRange> = Vec::new();
                    let mut ok = true;
                    for (_, src) in &sources {
                        let s_f = to_frame(&src.tl_range.start, fps)? + cand;
                        let e_f = to_frame(&src.tl_range.end, fps)? + cand;
                        if s_f < 0 || (target_f > 0 && e_f > target_f) {
                            ok = false;
                            break;
                        }
                        let candidate = TimeRange {
                            start: frames_t(s_f, fps),
                            end: frames_t(e_f, fps),
                        };
                        for other in &after.timeline.clips {
                            if other.track_id != src.track_id {
                                continue;
                            }
                            if other.tl_range.start.cmp_time(&candidate.end)? == Ordering::Less
                                && candidate.start.cmp_time(&other.tl_range.end)? == Ordering::Less
                            {
                                ok = false;
                                break;
                            }
                        }
                        if !ok {
                            break;
                        }
                        ranges.push(candidate);
                    }
                    if ok {
                        offset = cand;
                        target_ranges = ranges;
                        same_track_ok = true;
                        break 'candidates;
                    }
                }
            }
            if !same_track_ok {
                target_ranges.clear();
                for (_, src) in &sources {
                    let s_f = to_frame(&src.tl_range.start, fps)? + offset;
                    let e_f = to_frame(&src.tl_range.end, fps)? + offset;
                    target_ranges.push(TimeRange {
                        start: frames_t(s_f, fps),
                        end: frames_t(e_f, fps),
                    });
                }
            }
            let mut auto_map: BTreeMap<Id, Id> = BTreeMap::new();
            if !same_track_ok {
                for (_, src) in &sources {
                    if !auto_map.contains_key(&src.track_id) {
                        let t = add_auto_track(&mut after, &src.asset_id);
                        auto_map.insert(src.track_id.clone(), t);
                    }
                }
            }
            let mut used: BTreeSet<Id> = after
                .timeline
                .clips
                .iter()
                .map(|c| c.clip_id.clone())
                .collect();
            for ((_, src), range) in sources.iter().zip(target_ranges.into_iter()) {
                let base = format!("{}_copy", src.clip_id);
                let mut new_id = base.clone();
                let mut n = 2;
                while used.contains(&new_id) {
                    new_id = format!("{base}_{n}");
                    n += 1;
                }
                used.insert(new_id.clone());
                let mut copy = src.clone();
                copy.clip_id = new_id;
                copy.tl_range = range;
                copy.track_id = if same_track_ok {
                    src.track_id.clone()
                } else {
                    auto_map.get(&src.track_id).cloned().unwrap_or_else(|| src.track_id.clone())
                };
                copy.origin.created_by = CreatedBy::Human;
                copy.origin.created_at_rev = new_rev;
                copy.origin.split_from_clip_id = None;
                after.timeline.clips.push(copy);
            }
        }
        ManualCommand::ReplaceSameLength {
            target_clip_id,
            new_clip_id,
            new_asset_id,
            new_src_range,
            new_speed,
            speed_approved,
            new_audio_muted,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(pos) = after
                .timeline
                .clips
                .iter()
                .position(|c| c.clip_id == *target_clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            let old = after.timeline.clips[pos].clone();
            let Some(asset) = after
                .assets
                .iter()
                .find(|a| a.asset_id == *new_asset_id)
                .cloned()
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::UnusableOrIsolated,
                    Some(old.tl_range.start),
                    Some(new_asset_id.clone()),
                    None,
                ));
            };
            if asset.pool_status != PoolStatus::ActiveValid {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::UnusableOrIsolated,
                    Some(old.tl_range.start),
                    Some(new_asset_id.clone()),
                    None,
                ));
            }
            if matches!(asset.status, AssetStatus::Offline | AssetStatus::HashMismatch) {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::AssetOffline,
                    Some(old.tl_range.start),
                    Some(new_asset_id.clone()),
                    None,
                ));
            }
            let speed = new_speed.unwrap_or(Speed::ONE);
            let req_tl_dur = old.tl_range.duration()?;
            let req_src_dur = req_tl_dur.scale(speed)?;
            let given_src_dur = new_src_range.duration()?;
            if let (Ok(req_frames), Ok(given_frames)) = (
                to_frame(&req_src_dur, fps),
                to_frame(&given_src_dur, fps),
            ) {
                let avail_frames = floor_to_frame(&asset.duration, fps)?;
                if given_frames < req_frames || avail_frames < req_frames {
                    shortage_hints.push((
                        new_asset_id.clone(),
                        req_frames,
                        avail_frames.min(given_frames),
                    ));
                }
            } else if given_src_dur.cmp_time(&req_src_dur)? == Ordering::Less
                || asset.duration.cmp_time(&req_src_dur)? == Ordering::Less
            {
                let req_ceil = ceil_to_frame(&req_src_dur, fps)?.max(1);
                let avail_floor = floor_to_frame(&asset.duration, fps)?;
                let given_floor = floor_to_frame(&given_src_dur, fps)?;
                let have = avail_floor.min(given_floor).min(req_ceil - 1);
                shortage_hints.push((new_asset_id.clone(), req_ceil, have));
            }
            let track_is_video = after
                .timeline
                .tracks
                .iter()
                .find(|t| t.track_id == old.track_id)
                .is_some_and(|t| is_video_kind(t.kind));
            let new_tl_end = compute_replaced_tl_end(
                old.tl_range,
                given_src_dur,
                req_src_dur,
                speed,
                fps,
                track_is_video,
                before.timeline.sequence.audio_sample_rate,
            )?;
            after.timeline.clips[pos] = Clip {
                clip_id: new_clip_id.clone(),
                track_id: old.track_id,
                asset_id: new_asset_id.clone(),
                role_hint: Some(asset.role),
                sub_role_hint: old.sub_role_hint,
                src_range: *new_src_range,
                tl_range: TimeRange {
                    start: old.tl_range.start,
                    end: new_tl_end,
                },
                speed,
                speed_approved: *speed_approved,
                freeze_pad_frames: 0,
                freeze_pad_approved: false,
                enabled: true,
                transform: Transform::identity(),
                audio_link: AudioLink {
                    linked_audio_clip_id: None,
                    gain_milli_db: 0,
                    muted: new_audio_muted.unwrap_or(false),
                    l_cut_offset: frames_t(0, fps),
                    audio_tail_range: None,
                },
                sync_parent: SyncParent {
                    parent_clip_id: None,
                    offset: frames_t(0, fps),
                },
                transition_in: None,
                transition_out: None,
                speed_ramp: None,
                origin: ClipOrigin {
                    created_by: CreatedBy::Human,
                    created_at_rev: new_rev,
                    split_from_clip_id: None,
                },
                effects: old.effects.clone(),
            };
        }
        ManualCommand::ReplaceClipAsset {
            clip_id,
            asset_id,
            src_range,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(pos) = after
                .timeline
                .clips
                .iter()
                .position(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            let Some(asset) = after
                .assets
                .iter()
                .find(|a| a.asset_id == *asset_id)
                .cloned()
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::UnusableOrIsolated,
                    Some(after.timeline.clips[pos].tl_range.start),
                    Some(asset_id.clone()),
                    None,
                ));
            };
            if asset.pool_status != PoolStatus::ActiveValid
                || matches!(asset.status, AssetStatus::Offline | AssetStatus::HashMismatch)
            {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::UnusableOrIsolated,
                    Some(after.timeline.clips[pos].tl_range.start),
                    Some(asset_id.clone()),
                    None,
                ));
            }
            after.timeline.clips[pos].asset_id = asset_id.clone();
            after.timeline.clips[pos].src_range = *src_range;
            after.timeline.clips[pos].role_hint = Some(asset.role);
            let impact_plan = compute_manual_impact(before, cmd, Some(&after))?;
            return Ok(ManualSimOutcome::Ready {
                after,
                impact_plan,
                warnings: Vec::new(),
                directly_edited_lock_ids: Vec::new(),
                allowed_ranges: Vec::new(),
            });
        }
        ManualCommand::RangeDelete { clip_ids, ripple } => {
            is_delete_op = true;
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let target_set: BTreeSet<&str> = clip_ids.iter().map(String::as_str).collect();
            let removed: Vec<Clip> = after
                .timeline
                .clips
                .iter()
                .filter(|c| target_set.contains(c.clip_id.as_str()))
                .cloned()
                .collect();
            if removed.len() != clip_ids.len() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            after
                .timeline
                .clips
                .retain(|c| !target_set.contains(c.clip_id.as_str()));
            clear_dangling_audio_links(&mut after);
            if *ripple {
                for c in &mut after.timeline.clips {
                    let mut shift = frames_t(0, fps);
                    for r in removed.iter().filter(|r| r.track_id == c.track_id) {
                        if r.tl_range.end.cmp_time(&c.tl_range.start)? != Ordering::Greater {
                            let dur = r.tl_range.duration()?;
                            shift = shift.add(&dur)?;
                        }
                    }
                    if shift.num != 0 {
                        c.tl_range.start = c.tl_range.start.sub(&shift)?;
                        c.tl_range.end = c.tl_range.end.sub(&shift)?;
                    }
                }
            }
        }
        ManualCommand::DeleteClip { clip_id, ripple } => {
            is_delete_op = true;
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(pos) = after
                .timeline
                .clips
                .iter()
                .position(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            let removed = after.timeline.clips.remove(pos);
            clear_dangling_audio_links(&mut after);
            let trk_magnetic = after
                .timeline
                .tracks
                .iter()
                .find(|t| t.track_id == removed.track_id)
                .is_some_and(|t| t.magnetic_mode);
            if *ripple || trk_magnetic {
                let dur = removed.tl_range.duration()?;
                let candidates: Vec<&Clip> = before
                    .timeline
                    .clips
                    .iter()
                    .filter(|c| {
                        c.track_id == removed.track_id
                            && c.clip_id != *clip_id
                            && c.tl_range.start.cmp_time(&removed.tl_range.end).unwrap_or(Ordering::Less)
                                != Ordering::Less
                    })
                    .collect();
                let blocked = shifted_clips_blocked_by_locks(before, &candidates);
                let underflow = candidates.iter().any(|c| {
                    c.tl_range
                        .start
                        .sub(&dur)
                        .map(|s| s.cmp_time(&frames_t(0, fps)) == Ok(Ordering::Less))
                        .unwrap_or(true)
                });
                // When a protected clip follows, fall back to a non-ripple
                // delete (gap is valid) instead of rejecting with RippleBlocked.
                if !blocked && !underflow {
                    for c in &mut after.timeline.clips {
                        if c.track_id == removed.track_id
                            && c.tl_range.start.cmp_time(&removed.tl_range.end)? != Ordering::Less
                        {
                            c.tl_range.start = c.tl_range.start.sub(&dur)?;
                            c.tl_range.end = c.tl_range.end.sub(&dur)?;
                        }
                    }
                }
            }
        }
        ManualCommand::SetClipSpeed {
            clip_id,
            speed,
            ripple,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(idx) = after
                .timeline
                .clips
                .iter()
                .position(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            if speed.num <= 0 || speed.den == 0 {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            let clip = after.timeline.clips[idx].clone();
            let tl_dur = clip.tl_range.duration()?;
            let needed_src_dur = tl_dur.scale(*speed)?;
            let needed_src_end = clip.src_range.start.add(&needed_src_dur)?;
            let asset_allows_same_tl = after
                .assets
                .iter()
                .find(|a| a.asset_id == clip.asset_id)
                .map(|a| {
                    let lo_ok = clip
                        .src_range
                        .start
                        .cmp_time(&a.source_start)
                        .map(|o| o != Ordering::Less)
                        .unwrap_or(false);
                    let hi_ok = a
                        .source_start
                        .add(&a.duration)
                        .and_then(|end| needed_src_end.cmp_time(&end))
                        .map(|o| o != Ordering::Greater)
                        .unwrap_or(false);
                    lo_ok && hi_ok
                })
                .unwrap_or(true);
            if asset_allows_same_tl {
                let c = &mut after.timeline.clips[idx];
                c.speed = *speed;
                c.speed_approved = !speed.is_one();
                c.src_range.end = needed_src_end;
            } else {
                let src_dur = clip.src_range.duration()?;
                let new_tl_sec = src_dur.seconds()?.div(speed.ratio()?)?;
                let fps_ratio = Ratio::new(fps.num as i128, fps.den as i128)?;
                let frames_ratio = new_tl_sec.mul(fps_ratio)?;
                let new_frames = if frames_ratio.is_integer() {
                    frames_ratio.to_i64()?
                } else {
                    let q = frames_ratio.n.div_euclid(frames_ratio.d);
                    let r = frames_ratio.n.rem_euclid(frames_ratio.d);
                    (q + if r * 2 >= frames_ratio.d { 1 } else { 0 }) as i64
                };
                if new_frames <= 0 {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        Some(clip.tl_range.start),
                        None,
                        None,
                    ));
                }
                let new_end = clip.tl_range.start.add(&frames_t(new_frames, fps))?;
                let new_src_dur = frames_t(new_frames, fps).scale(*speed)?;
                let new_src_end = clip.src_range.start.add(&new_src_dur)?;
                let old_end = clip.tl_range.end;
                let track_magnetic = after
                    .timeline
                    .tracks
                    .iter()
                    .find(|t| t.track_id == clip.track_id)
                    .is_some_and(|t| t.magnetic_mode);
                let effective_ripple = *ripple || track_magnetic;
                let delta = new_end.sub(&old_end)?;
                let overlaps: Vec<Clip> = after
                    .timeline
                    .clips
                    .iter()
                    .filter(|c| {
                        c.track_id == clip.track_id
                            && c.clip_id != *clip_id
                            && c.tl_range.start.cmp_time(&new_end).unwrap_or(Ordering::Less)
                                == Ordering::Less
                            && c.tl_range.end.cmp_time(&clip.tl_range.start).unwrap_or(Ordering::Greater)
                                == Ordering::Greater
                    })
                    .cloned()
                    .collect();
                let mut move_to_auto = false;
                let mut shift_ids: Vec<Id> = Vec::new();
                let mut shift_by = frames_t(0, fps);
                if !overlaps.is_empty() {
                    let first_start = overlaps
                        .iter()
                        .map(|c| c.tl_range.start)
                        .min_by(|a, b| a.cmp_time(b).unwrap_or(Ordering::Equal))
                        .unwrap();
                    let need = if effective_ripple && delta.cmp_time(&frames_t(0, fps))? == Ordering::Greater {
                        delta
                    } else if effective_ripple {
                        delta
                    } else {
                        new_end.sub(&first_start)?
                    };
                    let candidates: Vec<&Clip> = after
                        .timeline
                        .clips
                        .iter()
                        .filter(|c| {
                            c.track_id == clip.track_id
                                && c.clip_id != *clip_id
                                && c.tl_range.start.cmp_time(&if effective_ripple { old_end } else { first_start }).unwrap_or(Ordering::Less)
                                    != Ordering::Less
                        })
                        .collect();
                    let before_candidates: Vec<&Clip> = candidates
                        .iter()
                        .filter_map(|c| {
                            before
                                .timeline
                                .clips
                                .iter()
                                .find(|bc| bc.clip_id == c.clip_id)
                        })
                        .collect();
                    let blocked = shifted_clips_blocked_by_locks(before, &before_candidates);
                    let overflow = candidates.iter().any(|c| {
                        c.tl_range
                            .end
                            .add(&need)
                            .and_then(|e| e.cmp_time(&after.timeline.sequence.target_duration))
                            .map(|o| o == Ordering::Greater)
                            .unwrap_or(true)
                    });
                    if blocked || overflow {
                        if delta.cmp_time(&frames_t(0, fps))? == Ordering::Less {
                            // Shrinking leaves a gap; no shift needed.
                        } else {
                            move_to_auto = true;
                        }
                    } else {
                        shift_ids = candidates.iter().map(|c| c.clip_id.clone()).collect();
                        shift_by = need;
                    }
                }
                let auto_track_id = if move_to_auto {
                    Some(add_auto_track(&mut after, &clip.asset_id))
                } else {
                    None
                };
                {
                    let c = &mut after.timeline.clips[idx];
                    c.speed = *speed;
                    c.speed_approved = !speed.is_one();
                    c.src_range.end = new_src_end;
                    c.tl_range.end = new_end;
                    if let Some(tid) = auto_track_id {
                        c.track_id = tid;
                    }
                }
                if !shift_ids.is_empty() && shift_by.num != 0 {
                    for c in &mut after.timeline.clips {
                        if shift_ids.contains(&c.clip_id) {
                            c.tl_range.start = c.tl_range.start.add(&shift_by)?;
                            c.tl_range.end = c.tl_range.end.add(&shift_by)?;
                        }
                    }
                }
                // Ripple shrink: pull following clips left to close the gap.
                if effective_ripple
                    && !move_to_auto
                    && delta.cmp_time(&frames_t(0, fps))? == Ordering::Less
                    && overlaps.is_empty()
                {
                    let candidates: Vec<&Clip> = before
                        .timeline
                        .clips
                        .iter()
                        .filter(|c| {
                            c.track_id == clip.track_id
                                && c.clip_id != *clip_id
                                && c.tl_range.start.cmp_time(&old_end).unwrap_or(Ordering::Less)
                                    != Ordering::Less
                        })
                        .collect();
                    if !candidates.is_empty()
                        && !shifted_clips_blocked_by_locks(before, &candidates)
                        && candidates.iter().all(|c| {
                            c.tl_range
                                .start
                                .add(&delta)
                                .map(|s| s.cmp_time(&frames_t(0, fps)) != Ok(Ordering::Less))
                                .unwrap_or(false)
                        })
                    {
                        let ids: Vec<Id> = candidates.iter().map(|c| c.clip_id.clone()).collect();
                        for c in &mut after.timeline.clips {
                            if ids.contains(&c.clip_id) {
                                c.tl_range.start = c.tl_range.start.add(&delta)?;
                                c.tl_range.end = c.tl_range.end.add(&delta)?;
                            }
                        }
                    }
                }
            }
        }
        ManualCommand::SetClipAttachment {
            clip_id,
            transition_in,
            transition_out,
            l_cut_offset,
            audio_tail_range,
            speed_ramp,
            audio_muted,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(c) = after
                .timeline
                .clips
                .iter_mut()
                .find(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            if let Some(ti) = transition_in {
                c.transition_in = Some(ti.clone());
            }
            if let Some(to) = transition_out {
                c.transition_out = Some(to.clone());
            }
            if let Some(off) = l_cut_offset {
                c.audio_link.l_cut_offset = *off;
            }
            if let Some(tail) = audio_tail_range {
                c.audio_link.audio_tail_range = *tail;
            }
            if let Some(sr) = speed_ramp {
                c.speed_ramp = sr.clone();
            }
            if let Some(m) = audio_muted {
                c.audio_link.muted = *m;
            }
        }
        ManualCommand::UpdateSubtitle {
            subtitle_id,
            new_tl_range,
            new_text,
            new_style,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if new_tl_range.check().is_err() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(new_tl_range.start),
                    None,
                    None,
                ));
            }
            let Ok(s_f) = to_frame(&new_tl_range.start, fps) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(new_tl_range.start),
                    None,
                    None,
                ));
            };
            let Ok(e_f) = to_frame(&new_tl_range.end, fps) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(new_tl_range.end),
                    None,
                    None,
                ));
            };
            if s_f < 0
                || e_f < 0
                || new_tl_range
                    .end
                    .cmp_time(&after.timeline.sequence.target_duration)?
                    == Ordering::Greater
            {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(new_tl_range.start),
                    None,
                    None,
                ));
            }
            let Some(s) = after
                .timeline
                .subtitles
                .iter_mut()
                .find(|s| s.subtitle_id == *subtitle_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(new_tl_range.start),
                    None,
                    None,
                ));
            };
            s.tl_range = *new_tl_range;
            s.text = new_text.clone();
            if let Some(style) = new_style {
                s.style = Some(style.clone());
            }
        }
        ManualCommand::SetClipEnabled { clip_ids, enabled } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if clip_ids.is_empty() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            let mut positions = Vec::with_capacity(clip_ids.len());
            for id in clip_ids {
                let Some(pos) = after
                    .timeline
                    .clips
                    .iter()
                    .position(|c| c.clip_id == *id)
                else {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        None,
                        Some(id.clone()),
                        None,
                    ));
                };
                if !positions.contains(&pos) {
                    positions.push(pos);
                }
            }
            let target = enabled.unwrap_or_else(|| {
                !positions
                    .iter()
                    .all(|&pos| after.timeline.clips[pos].enabled)
            });
            for pos in positions {
                after.timeline.clips[pos].enabled = target;
            }
        }
        ManualCommand::SetSequenceFormat {
            width,
            height,
            aspect_ratio,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if *width < 16
                || *height < 16
                || *width > 16384
                || *height > 16384
                || width % 2 != 0
                || height % 2 != 0
                || aspect_ratio.trim().is_empty()
            {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            after.timeline.sequence.width = *width;
            after.timeline.sequence.height = *height;
            after.timeline.sequence.aspect_ratio = aspect_ratio.trim().to_string();
        }
        ManualCommand::SetClipTransform { clip_id, transform } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if transform.scale_x_micro <= 0
                || transform.scale_y_micro <= 0
                || transform.opacity_micro < 0
                || transform.opacity_micro > 1_000_000
                || transform.crop.top_micro < 0
                || transform.crop.right_micro < 0
                || transform.crop.bottom_micro < 0
                || transform.crop.left_micro < 0
                || (transform.crop.left_micro + transform.crop.right_micro) >= 1_000_000
                || (transform.crop.top_micro + transform.crop.bottom_micro) >= 1_000_000
            {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            }
            let Some(c) = after
                .timeline
                .clips
                .iter_mut()
                .find(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            };
            c.transform = transform.clone();
        }
        ManualCommand::SetClipAudioMix {
            clip_id,
            gain_milli_db,
            muted,
            fade_in_frames,
            fade_out_frames,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if *gain_milli_db < -60_000 || *gain_milli_db > 24_000 {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            }
            let Some(c_idx) = after
                .timeline
                .clips
                .iter()
                .position(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            };
            let track_id = after.timeline.clips[c_idx].track_id.clone();
            let clip_start = after.timeline.clips[c_idx].tl_range.start;
            let clip_len = floor_to_frame(&after.timeline.clips[c_idx].tl_range.duration()?, fps)?;
            if (*fade_in_frames as i64) + (*fade_out_frames as i64) > clip_len {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(clip_start),
                    Some(clip_id.clone()),
                    None,
                ));
            }
            let track_kind = after
                .timeline
                .tracks
                .iter()
                .find(|t| t.track_id == track_id)
                .map(|t| t.kind);
            match track_kind {
                Some(TrackKind::Subtitle) | None => {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::LockViolation,
                        Some(clip_start),
                        Some(clip_id.clone()),
                        None,
                    ));
                }
                _ => {}
            }
            let c = &mut after.timeline.clips[c_idx];
            c.audio_link.gain_milli_db = *gain_milli_db;
            c.audio_link.muted = *muted;
            c.transition_in = if *fade_in_frames == 0 {
                None
            } else {
                Some(Transition {
                    kind: TransitionKind::FadeIn,
                    duration: frames_t(*fade_in_frames as i64, fps),
                    spans_adjacent_frames: *fade_in_frames,
                    approved: true,
                })
            };
            c.transition_out = if *fade_out_frames == 0 {
                None
            } else {
                Some(Transition {
                    kind: TransitionKind::FadeOut,
                    duration: frames_t(*fade_out_frames as i64, fps),
                    spans_adjacent_frames: *fade_out_frames,
                    approved: true,
                })
            };
        }
        ManualCommand::SetClipEffects { clip_id, effects } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if !effect_stack_valid(effects) {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            }
            let Some(c) = after
                .timeline
                .clips
                .iter_mut()
                .find(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            };
            c.effects = normalize_effect_layers(effects);
        }
        ManualCommand::AddClipEffect {
            clip_id,
            effect,
            index,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if !effect_layer_valid(effect) {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            }
            let Some(c) = after
                .timeline
                .clips
                .iter_mut()
                .find(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            };
            if c.effects.iter().any(|e| e.id == effect.id) {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            }
            let at = index.unwrap_or(c.effects.len());
            if at > c.effects.len() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            }
            c.effects.insert(at, normalize_effect_layer(effect));
        }
        ManualCommand::RemoveClipEffect { clip_id, effect_id } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(c) = after
                .timeline
                .clips
                .iter_mut()
                .find(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            };
            let Some(pos) = c.effects.iter().position(|e| e.id == *effect_id) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            };
            c.effects.remove(pos);
        }
        ManualCommand::MoveClipEffect {
            clip_id,
            effect_id,
            to_index,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(c) = after
                .timeline
                .clips
                .iter_mut()
                .find(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            };
            let Some(from) = c.effects.iter().position(|e| e.id == *effect_id) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            };
            if *to_index >= c.effects.len() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            }
            if from != *to_index {
                let moved = c.effects.remove(from);
                c.effects.insert(*to_index, moved);
            }
        }
        ManualCommand::SetClipEffectEnabled {
            clip_id,
            effect_id,
            enabled,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(c) = after
                .timeline
                .clips
                .iter_mut()
                .find(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            };
            let Some(layer) = c.effects.iter_mut().find(|e| e.id == *effect_id) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            };
            layer.enabled = *enabled;
        }
        ManualCommand::SetClipEffectParams {
            clip_id,
            effect_id,
            params,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(c) = after
                .timeline
                .clips
                .iter_mut()
                .find(|c| c.clip_id == *clip_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            };
            let Some(layer) = c.effects.iter_mut().find(|e| e.id == *effect_id) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(clip_id.clone()),
                    None,
                ));
            };
            layer.params = params
                .iter()
                .map(|(k, v)| (k.clone(), normalize_effect_value(v)))
                .collect();
        }
        ManualCommand::ApplyClipEffects {
            source_clip_id,
            target_clip_ids,
            mode,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(source) = after
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == *source_clip_id)
                .map(|c| c.effects.clone())
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(source_clip_id.clone()),
                    None,
                ));
            };
            if !effect_stack_valid(&source) {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(source_clip_id.clone()),
                    None,
                ));
            }
            let Some(positions) = resolve_effect_targets(&after, target_clip_ids) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    Some(source_clip_id.clone()),
                    None,
                ));
            };
            for pos in positions {
                if *mode == EffectApplyMode::Append
                    && after.timeline.clips[pos].clip_id == *source_clip_id
                {
                    continue;
                }
                match mode {
                    EffectApplyMode::Replace => {
                        let mut used = BTreeSet::new();
                        let copied = source
                            .iter()
                            .map(|layer| clone_effect_for_target(layer, &mut used))
                            .collect();
                        after.timeline.clips[pos].effects = copied;
                    }
                    EffectApplyMode::Append => {
                        let mut used: BTreeSet<String> = after.timeline.clips[pos]
                            .effects
                            .iter()
                            .map(|e| e.id.clone())
                            .collect();
                        for layer in &source {
                            let copy = clone_effect_for_target(layer, &mut used);
                            after.timeline.clips[pos].effects.push(copy);
                        }
                    }
                }
            }
        }
        ManualCommand::PasteClipEffects {
            clipboard,
            target_clip_ids,
            mode,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if clipboard.is_empty() || !effect_stack_valid(clipboard) {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            let Some(positions) = resolve_effect_targets(&after, target_clip_ids) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            for pos in positions {
                match mode {
                    EffectApplyMode::Replace => {
                        let mut used = BTreeSet::new();
                        after.timeline.clips[pos].effects = clipboard
                            .iter()
                            .map(|layer| clone_effect_for_target(&normalize_effect_layer(layer), &mut used))
                            .collect();
                    }
                    EffectApplyMode::Append => {
                        let mut used: BTreeSet<String> = after.timeline.clips[pos]
                            .effects
                            .iter()
                            .map(|e| e.id.clone())
                            .collect();
                        for layer in clipboard {
                            let copy = clone_effect_for_target(&normalize_effect_layer(layer), &mut used);
                            after.timeline.clips[pos].effects.push(copy);
                        }
                    }
                }
            }
        }
        ManualCommand::RemoveEffectFromClips {
            effect_id,
            effect_type,
            kind,
            clip_ids,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if effect_id.is_none() && effect_type.is_none() && kind.is_none() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            let Some(positions) = resolve_effect_targets(&after, clip_ids) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            for pos in positions {
                after.timeline.clips[pos].effects.retain(|layer| {
                    let id_matches = effect_id.as_ref().is_none_or(|id| layer.id == *id);
                    let type_matches = effect_type
                        .as_ref()
                        .is_none_or(|ty| layer.effect_type == *ty);
                    let kind_matches = kind.is_none_or(|k| layer.kind == k);
                    !(id_matches && type_matches && kind_matches)
                });
            }
        }
        ManualCommand::ClearClipEffects { clip_ids } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(positions) = resolve_effect_targets(&after, clip_ids) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            for pos in positions {
                after.timeline.clips[pos].effects.clear();
            }
        }
        ManualCommand::SetOverlapMode { enabled } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if *enabled && after.timeline.sequence.fps.num == 0 {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            overlap::set_overlap_mode(&mut after, *enabled);
        }
        ManualCommand::ApplyOverlapTransitions { clip_ids } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(positions) = resolve_effect_targets(&after, clip_ids) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            let _ = positions;
            overlap::sync_overlap_layers(&mut after);
        }
        ManualCommand::ClearOverlapTransitions { clip_ids } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(positions) = resolve_effect_targets(&after, clip_ids) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            let _ = positions;
            overlap::clear_overlap_layers(&mut after, clip_ids);
        }
        ManualCommand::AddSubtitle { subtitle } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if subtitle.subtitle_id.trim().is_empty()
                || subtitle.tl_range.check().is_err()
                || after
                    .timeline
                    .subtitles
                    .iter()
                    .any(|s| s.subtitle_id == subtitle.subtitle_id)
            {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(subtitle.tl_range.start),
                    None,
                    None,
                ));
            }
            let Some(trk) = after
                .timeline
                .tracks
                .iter()
                .find(|t| t.track_id == subtitle.track_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(subtitle.tl_range.start),
                    None,
                    None,
                ));
            };
            if trk.kind != TrackKind::Subtitle {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(subtitle.tl_range.start),
                    None,
                    None,
                ));
            }
            let Ok(s_f) = to_frame(&subtitle.tl_range.start, fps) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(subtitle.tl_range.start),
                    None,
                    None,
                ));
            };
            let Ok(e_f) = to_frame(&subtitle.tl_range.end, fps) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(subtitle.tl_range.end),
                    None,
                    None,
                ));
            };
            if s_f < 0
                || e_f < 0
                || subtitle
                    .tl_range
                    .end
                    .cmp_time(&after.timeline.sequence.target_duration)?
                    == Ordering::Greater
            {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(subtitle.tl_range.start),
                    None,
                    None,
                ));
            }
            after.timeline.subtitles.push(subtitle.clone());
        }
        ManualCommand::DeleteSubtitle { subtitle_id } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(pos) = after
                .timeline
                .subtitles
                .iter()
                .position(|s| s.subtitle_id == *subtitle_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            after.timeline.subtitles.remove(pos);
        }
        ManualCommand::DetachAudio {
            clip_ids,
            target_track_id,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let ids = unique_clip_ids(clip_ids);
            if ids.is_empty() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            if let Some(tid) = target_track_id {
                let ok = after.timeline.tracks.iter().any(|t| {
                    t.track_id == *tid && is_audio_kind(t.kind)
                });
                if !ok {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        None,
                        None,
                        None,
                    ));
                }
            }
            for id in &ids {
                let Some(clip) = after
                    .timeline
                    .clips
                    .iter()
                    .find(|c| c.clip_id == *id)
                    .cloned()
                else {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        None,
                        Some(id.clone()),
                        None,
                    ));
                };
                let Some(track) = after
                    .timeline
                    .tracks
                    .iter()
                    .find(|t| t.track_id == clip.track_id)
                    .cloned()
                else {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        None,
                        Some(id.clone()),
                        None,
                    ));
                };
                let Some(asset) = after
                    .assets
                    .iter()
                    .find(|a| a.asset_id == clip.asset_id)
                    .cloned()
                else {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        None,
                        Some(id.clone()),
                        None,
                    ));
                };
                if !is_video_kind(track.kind)
                    || asset.media_kind != MediaKind::Video
                    || !asset.embedded_audio_present
                    || clip.audio_link.linked_audio_clip_id.is_some()
                {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        Some(clip.tl_range.start),
                        Some(id.clone()),
                        None,
                    ));
                }
            }
            let mut used_clip_ids: BTreeSet<Id> = after
                .timeline
                .clips
                .iter()
                .map(|c| c.clip_id.clone())
                .collect();
            for id in &ids {
                let Some(pos) = after.timeline.clips.iter().position(|c| c.clip_id == *id)
                else {
                    continue;
                };
                let orig = after.timeline.clips[pos].clone();
                let mut candidate_tracks: Vec<(u32, Id)> = after
                    .timeline
                    .tracks
                    .iter()
                    .filter(|t| is_audio_kind(t.kind))
                    .map(|t| (t.order, t.track_id.clone()))
                    .collect();
                candidate_tracks.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
                let mut ordered: Vec<Id> = Vec::with_capacity(candidate_tracks.len());
                if let Some(target) = target_track_id {
                    ordered.push(target.clone());
                }
                for (_, tid) in candidate_tracks {
                    if !ordered.contains(&tid) {
                        ordered.push(tid);
                    }
                }
                let mut chosen: Option<Id> = None;
                for tid in ordered {
                    let occupied = after.timeline.clips.iter().any(|c| {
                        c.track_id == tid && clip_ranges_overlap(&c.tl_range, &orig.tl_range)
                    });
                    if !occupied {
                        chosen = Some(tid);
                        break;
                    }
                }
                let chosen_track = match chosen {
                    Some(t) => t,
                    None => {
                        let mut n = 1u32;
                        let track_id = loop {
                            let cand = format!("trk_audio_detach_{n}");
                            if !after
                                .timeline
                                .tracks
                                .iter()
                                .any(|t| t.track_id == cand)
                            {
                                break cand;
                            }
                            n += 1;
                        };
                        let order = after
                            .timeline
                            .tracks
                            .iter()
                            .map(|t| t.order)
                            .max()
                            .unwrap_or(0)
                            + 1;
                        after.timeline.tracks.push(Track {
                            track_id: track_id.clone(),
                            kind: TrackKind::AudioBgm,
                            order,
                            magnetic_mode: false,
                            muted: false,
                            solo: false,
                            export_enabled: true,
                        });
                        track_id
                    }
                };
                let base = format!("clp_audio_{}", orig.clip_id);
                let mut new_id = base.clone();
                let mut n = 2u32;
                while used_clip_ids.contains(&new_id) {
                    new_id = format!("{base}_{n}");
                    n += 1;
                }
                used_clip_ids.insert(new_id.clone());
                let mut audio = orig.clone();
                audio.clip_id = new_id.clone();
                audio.track_id = chosen_track;
                audio.transform = Transform::identity();
                audio.audio_link = AudioLink {
                    linked_audio_clip_id: Some(orig.clip_id.clone()),
                    gain_milli_db: orig.audio_link.gain_milli_db,
                    muted: false,
                    l_cut_offset: frames_t(0, fps),
                    audio_tail_range: None,
                };
                audio.sync_parent = SyncParent {
                    parent_clip_id: None,
                    offset: frames_t(0, fps),
                };
                audio.origin = ClipOrigin {
                    created_by: CreatedBy::Human,
                    created_at_rev: new_rev,
                    split_from_clip_id: Some(orig.clip_id.clone()),
                };
                audio.effects = orig
                    .effects
                    .iter()
                    .filter(|l| l.kind == EffectKind::Audio)
                    .cloned()
                    .collect();
                after.timeline.clips[pos].audio_link.muted = true;
                after.timeline.clips[pos].audio_link.linked_audio_clip_id = Some(new_id);
                after.timeline.clips.push(audio);
            }
        }
        ManualCommand::ReattachAudio { clip_ids } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let ids = unique_clip_ids(clip_ids);
            if ids.is_empty() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            let mut pairs: Vec<(Id, Id)> = Vec::new();
            for id in &ids {
                let Some(clip) = before
                    .timeline
                    .clips
                    .iter()
                    .find(|c| c.clip_id == *id)
                    .cloned()
                else {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        None,
                        Some(id.clone()),
                        None,
                    ));
                };
                let Some(link) = clip.audio_link.linked_audio_clip_id.clone() else {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        Some(clip.tl_range.start),
                        Some(id.clone()),
                        None,
                    ));
                };
                let Some(other) = before
                    .timeline
                    .clips
                    .iter()
                    .find(|c| c.clip_id == link)
                    .cloned()
                else {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        Some(clip.tl_range.start),
                        Some(id.clone()),
                        None,
                    ));
                };
                let clip_is_audio = before
                    .timeline
                    .tracks
                    .iter()
                    .find(|t| t.track_id == clip.track_id)
                    .is_some_and(|t| is_audio_kind(t.kind));
                let other_is_audio = before
                    .timeline
                    .tracks
                    .iter()
                    .find(|t| t.track_id == other.track_id)
                    .is_some_and(|t| is_audio_kind(t.kind));
                let (orig_id, audio_id) = if clip_is_audio && !other_is_audio {
                    (other.clip_id.clone(), clip.clip_id.clone())
                } else if !clip_is_audio && other_is_audio {
                    (clip.clip_id.clone(), other.clip_id.clone())
                } else if clip.audio_link.muted && !other.audio_link.muted {
                    (clip.clip_id.clone(), other.clip_id.clone())
                } else {
                    (other.clip_id.clone(), clip.clip_id.clone())
                };
                if !pairs.iter().any(|(o, a)| *o == orig_id || *a == audio_id) {
                    pairs.push((orig_id, audio_id));
                }
            }
            let mut remove_ids: BTreeSet<Id> = BTreeSet::new();
            for (orig_id, audio_id) in pairs {
                let gain = after
                    .timeline
                    .clips
                    .iter()
                    .find(|c| c.clip_id == audio_id)
                    .map(|c| c.audio_link.gain_milli_db)
                    .unwrap_or(0);
                if let Some(orig) = after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == orig_id)
                {
                    orig.audio_link.linked_audio_clip_id = None;
                    orig.audio_link.muted = false;
                    orig.audio_link.gain_milli_db = gain;
                }
                remove_ids.insert(audio_id);
            }
            after
                .timeline
                .clips
                .retain(|c| !remove_ids.contains(&c.clip_id));
            clear_dangling_audio_links(&mut after);
        }
        ManualCommand::UpsertBeatMarker { beat } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            if beat.beat_id.trim().is_empty() || beat.time.seconds().is_err() {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(beat.time),
                    None,
                    None,
                ));
            }
            let Ok(frame) = to_frame(&beat.time, fps) else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(beat.time),
                    None,
                    None,
                ));
            };
            if frame < 0 {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(beat.time),
                    None,
                    None,
                ));
            }
            if let Ok(max_frame) = to_frame(&after.timeline.sequence.target_duration, fps)
                && frame > max_frame
            {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    Some(beat.time),
                    None,
                    None,
                ));
            }
            if let Some(existing) = after
                .timeline
                .markers
                .beats
                .iter_mut()
                .find(|b| b.beat_id == beat.beat_id)
            {
                *existing = beat.clone();
            } else {
                after.timeline.markers.beats.push(beat.clone());
            }
            after.timeline.markers.beats.sort_by(|a, b| {
                a.time
                    .cmp_time(&b.time)
                    .unwrap_or(Ordering::Equal)
                    .then_with(|| a.beat_id.cmp(&b.beat_id))
            });
        }
        ManualCommand::SyncBeatMarkers {
            beats,
            replace_auto,
        } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let max_frame = to_frame(&after.timeline.sequence.target_duration, fps).unwrap_or(i64::MAX);
            let mut seen_ids: BTreeSet<String> = BTreeSet::new();
            for beat in beats {
                if beat.beat_id.trim().is_empty() || beat.time.seconds().is_err() {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        Some(beat.time),
                        None,
                        None,
                    ));
                }
                if !seen_ids.insert(beat.beat_id.clone()) {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        Some(beat.time),
                        None,
                        None,
                    ));
                }
                let Ok(frame) = to_frame(&beat.time, fps) else {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        Some(beat.time),
                        None,
                        None,
                    ));
                };
                if frame < 0 || frame > max_frame {
                    return Ok(reject_diag(
                        pre_impact,
                        ConflictCode::GapOrDuration,
                        Some(beat.time),
                        None,
                        None,
                    ));
                }
            }
            if *replace_auto {
                // Replace only unverified auto-generated grid beats. Verified auto
                // markers and document/queue cues (other kinds/sources) survive.
                after.timeline.markers.beats.retain(|b| !is_replaceable_auto_beat(b));
            }
            for beat in beats {
                if let Some(existing) = after
                    .timeline
                    .markers
                    .beats
                    .iter_mut()
                    .find(|b| b.beat_id == beat.beat_id)
                {
                    // Never clobber a manually edited/verified/document/queue
                    // marker that happens to share an auto beat id.
                    if !is_replaceable_auto_beat(existing) {
                        continue;
                    }
                    *existing = beat.clone();
                } else {
                    after.timeline.markers.beats.push(beat.clone());
                }
            }
            after.timeline.markers.beats.sort_by(|a, b| {
                a.time
                    .cmp_time(&b.time)
                    .unwrap_or(Ordering::Equal)
                    .then_with(|| a.beat_id.cmp(&b.beat_id))
            });
        }
        ManualCommand::DeleteBeatMarker { beat_id } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let Some(pos) = after
                .timeline
                .markers
                .beats
                .iter()
                .position(|b| b.beat_id == *beat_id)
            else {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            };
            after.timeline.markers.beats.remove(pos);
        }
        ManualCommand::SetUserMarkers { markers } => {
            let pre_impact = compute_manual_impact(before, cmd, None)?;
            let mut seen = BTreeSet::new();
            let mut valid = true;
            for marker in markers {
                if marker.marker_id.trim().is_empty()
                    || !seen.insert(marker.marker_id.clone())
                    || marker.start_frame < 0
                    || marker.end_frame < marker.start_frame
                    || marker.name.chars().count() > 60
                    || marker.color.trim().is_empty()
                {
                    valid = false;
                    break;
                }
                match marker.kind {
                    UserMarkerKind::Point => {
                        if marker.end_frame != marker.start_frame {
                            valid = false;
                            break;
                        }
                    }
                    UserMarkerKind::Range => {
                        if marker.end_frame <= marker.start_frame {
                            valid = false;
                            break;
                        }
                    }
                }
            }
            if !valid {
                return Ok(reject_diag(
                    pre_impact,
                    ConflictCode::GapOrDuration,
                    None,
                    None,
                    None,
                ));
            }
            after.marker_layer.schema_version = montacut_ir::model::USER_MARKER_SCHEMA_VERSION;
            after.marker_layer.markers = markers.clone();
        }
    }

    if sync_overlap_after {
        overlap::sync_if_overlap_mode(&mut after);
    }

    let impact_plan = compute_manual_impact(before, cmd, Some(&after))?;
    let is_range_op = matches!(cmd, ManualCommand::RangeDelete { .. } | ManualCommand::SetClipSpeed { .. });
    let eval = LockEngine::evaluate(
        before,
        &after,
        &impact_plan,
        true,
        is_delete_op,
        is_split_op,
        is_range_op,
        &shortage_hints,
    )?;

    match eval {
        LockEvalDecision::Reject { diagnostics } => Ok(ManualSimOutcome::Rejected {
            impact_plan,
            diagnostics,
        }),
        LockEvalDecision::Pending {
            reason,
            diagnostics,
            pending_anchors,
            pending_flash_ranges,
        } => Ok(ManualSimOutcome::Pending {
            reason,
            impact_plan,
            diagnostics,
            pending_anchors,
            pending_flash_ranges,
        }),
        LockEvalDecision::Pass {
            warnings,
            directly_edited_lock_ids,
        } => {
            // Update directly edited AI_GUARD lock scope & CPS fingerprint only.
            update_directly_edited_locks(&mut after, &directly_edited_lock_ids, new_rev, fps)?;
            verify_unmodified_cps_invariant(before, &after, &directly_edited_lock_ids)?;
            let allowed_ranges: Vec<TimeRange> = impact_plan
                .affected_ranges
                .iter()
                .map(|(_, r)| *r)
                .collect();
            Ok(ManualSimOutcome::Ready {
                after,
                impact_plan,
                warnings,
                directly_edited_lock_ids,
                allowed_ranges,
            })
        }
    }
}

fn update_directly_edited_locks(
    after: &mut Project,
    directly_edited_lock_ids: &[Id],
    new_rev: i64,
    _fps: montacut_ir::time::Fps,
) -> Result<(), CoreError> {
    if directly_edited_lock_ids.is_empty() {
        return Ok(());
    }
    let edited_set: BTreeSet<&str> = directly_edited_lock_ids
        .iter()
        .map(String::as_str)
        .collect();
    let clips_snapshot = after.timeline.clips.clone();
    let mut remove_ids: BTreeSet<Id> = BTreeSet::new();

    for lock in &mut after.lock_table {
        if !edited_set.contains(lock.lock_id.as_str()) {
            continue;
        }
        if !lock.scope.clip_ids.is_empty() {
            let existing: Vec<Id> = lock
                .scope
                .clip_ids
                .iter()
                .filter(|id| clips_snapshot.iter().any(|c| &c.clip_id == *id))
                .cloned()
                .collect();
            if existing.is_empty() {
                remove_ids.insert(lock.lock_id.clone());
                continue;
            }
            lock.scope.clip_ids = existing;
            let scoped: Vec<&Clip> = clips_snapshot
                .iter()
                .filter(|c| lock.scope.clip_ids.contains(&c.clip_id))
                .collect();
            let mut min_s = scoped[0].tl_range.start;
            let mut max_e = scoped[0].tl_range.end;
            let mut tracks: BTreeSet<Id> = BTreeSet::new();
            for c in &scoped {
                tracks.insert(c.track_id.clone());
                if c.tl_range.start.cmp_time(&min_s)? == Ordering::Less {
                    min_s = c.tl_range.start;
                }
                if c.tl_range.end.cmp_time(&max_e)? == Ordering::Greater {
                    max_e = c.tl_range.end;
                }
            }
            lock.scope.tl_range = TimeRange {
                start: min_s,
                end: max_e,
            };
            if !lock.scope.track_ids.is_empty() {
                lock.scope.track_ids = tracks.into_iter().collect();
            }
            if !lock.scope.edge_times.is_empty() && scoped.len() == 1 {
                lock.scope.edge_times = vec![min_s, max_e];
            }
        }
        // A directly edited pinned-sync lock follows the clip; clear the
        // old anchor constraint so later unrelated edits are not blocked by
        // the pre-edit drift.
        if lock.lock_code == LockCode::L02
            && lock.constraints.sync_policy
                == Some(montacut_ir::model::SyncPolicy::PinnedFixed0f)
        {
            lock.constraints.sync_policy = None;
        }
        let fp = fingerprint(&clips_snapshot, lock);
        if let Some(entry) = after
            .cumulative_protected_set
            .entries
            .iter_mut()
            .find(|e| e.lock_id == lock.lock_id)
        {
            entry.frame_fingerprint = fp;
        }
    }
    if !remove_ids.is_empty() {
        after
            .lock_table
            .retain(|l| !remove_ids.contains(&l.lock_id));
        after
            .cumulative_protected_set
            .protected_lock_id_set
            .retain(|id| !remove_ids.contains(id));
        after
            .cumulative_protected_set
            .entries
            .retain(|e| !remove_ids.contains(&e.lock_id));
    }
    after.cumulative_protected_set.as_of_rev = new_rev;
    Ok(())
}

fn verify_unmodified_cps_invariant(
    before: &Project,
    after: &Project,
    directly_edited_lock_ids: &[Id],
) -> Result<(), CoreError> {
    let edited: BTreeSet<&str> = directly_edited_lock_ids
        .iter()
        .map(String::as_str)
        .collect();
    let after_entries: BTreeMap<&str, &ProtectedEntry> = after
        .cumulative_protected_set
        .entries
        .iter()
        .map(|e| (e.lock_id.as_str(), e))
        .collect();

    for b_entry in &before.cumulative_protected_set.entries {
        if edited.contains(b_entry.lock_id.as_str()) {
            continue;
        }
        let Some(a_entry) = after_entries.get(b_entry.lock_id.as_str()) else {
            return Err(CoreError::InvalidOperation(format!(
                "CPS entry {} missing after manual edit",
                b_entry.lock_id
            )));
        };
        if a_entry.frame_fingerprint != b_entry.frame_fingerprint {
            return Err(CoreError::InvalidOperation(format!(
                "CPS fingerprint changed unexpectedly for {}",
                b_entry.lock_id
            )));
        }
    }
    Ok(())
}
