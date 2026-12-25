//! Read-only `ImpactPlan` calculation for manual commands and candidate bundles.

use crate::command::{ClipEdge, CoreError, ManualCommand};
use montacut_ir::canon::state_hash;
use montacut_ir::framemap::is_video_kind;
use montacut_ir::model::{
    CandidateBranch, Clip, Dependency, DependencyKind, Id, LockEntry, LockStrength, Project,
    ReviewBundle,
};
use montacut_ir::time::{Fps, Ratio, RationalTime, Speed, TimeError, TimeRange};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RippleShift {
    pub clip_id: Id,
    pub track_id: Id,
    pub old_range: TimeRange,
    pub new_range: TimeRange,
    pub shift_frames: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum LockImpactKind {
    DirectManualAiGuard,
    IndirectOrAiViolation,
    HardLockViolation,
    BoundaryGuardBleed,
    RippleDisplaced,
    SyncAnchorAffected,
    RelativeTimingViolation,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LockImpact {
    pub lock_id: Id,
    pub kind: LockImpactKind,
    pub overlap_range: Option<TimeRange>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AdjacentIntrusion {
    pub track_id: Id,
    pub source_clip_id: Id,
    pub target_lock_id: Id,
    pub kind: DependencyKind,
    pub boundary_time: RationalTime,
    pub intrusion_at: RationalTime,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImpactPlan {
    pub base_rev: i64,
    pub base_state_hash: String,
    pub direct_clip_ids: Vec<Id>,
    pub direct_subtitle_ids: Vec<Id>,
    pub target_tracks: Vec<Id>,
    pub affected_ranges: Vec<(Id, TimeRange)>,
    pub linked_clip_ids: Vec<Id>,
    pub sync_children_ids: Vec<Id>,
    pub adjacent_intrusions: Vec<AdjacentIntrusion>,
    pub ripple_shifts: Vec<RippleShift>,
    pub lock_impacts: Vec<LockImpact>,
    pub cross_boundary_dependencies: Vec<Dependency>,
    pub new_short_fragments_le_3f: Vec<TimeRange>,
    pub suggested_resolutions: Vec<String>,
}

impl ImpactPlan {
    pub fn empty(project: &Project) -> Result<Self, CoreError> {
        Ok(Self {
            base_rev: project.current_rev,
            base_state_hash: state_hash(project)?,
            direct_clip_ids: Vec::new(),
            direct_subtitle_ids: Vec::new(),
            target_tracks: Vec::new(),
            affected_ranges: Vec::new(),
            linked_clip_ids: Vec::new(),
            sync_children_ids: Vec::new(),
            adjacent_intrusions: Vec::new(),
            ripple_shifts: Vec::new(),
            lock_impacts: Vec::new(),
            cross_boundary_dependencies: Vec::new(),
            new_short_fragments_le_3f: Vec::new(),
            suggested_resolutions: Vec::new(),
        })
    }
}

pub(crate) fn to_frame(t: &RationalTime, fps: Fps) -> Result<i64, CoreError> {
    Ok(t.frame_index(fps.num, fps.den)?)
}

pub(crate) fn frames_t(frame: i64, fps: Fps) -> RationalTime {
    RationalTime::new(frame, fps.num, fps.den)
}

/// Floor-converts an exact `Ratio` to `i64`.
pub(crate) fn floor_ratio_to_i64(ratio: Ratio) -> Result<i64, CoreError> {
    let floored = ratio.n.div_euclid(ratio.d);
    Ok(i64::try_from(floored).map_err(|_| TimeError::Overflow)?)
}

/// Ceil-converts an exact `Ratio` to `i64`.
pub(crate) fn ceil_ratio_to_i64(ratio: Ratio) -> Result<i64, CoreError> {
    let q = ratio.n.div_euclid(ratio.d);
    let r = ratio.n.rem_euclid(ratio.d);
    let ceiled = if r == 0 {
        q
    } else {
        q.checked_add(1).ok_or(TimeError::Overflow)?
    };
    Ok(i64::try_from(ceiled).map_err(|_| TimeError::Overflow)?)
}

/// Floor-converts a duration or timestamp to whole frames on the `fps` grid.
pub(crate) fn floor_to_frame(t: &RationalTime, fps: Fps) -> Result<i64, CoreError> {
    if fps.den == 0 {
        return Err(TimeError::ZeroDenominator.into());
    }
    let ratio = t
        .seconds()?
        .mul(Ratio::new(fps.num as i128, fps.den as i128)?)?;
    floor_ratio_to_i64(ratio)
}

/// Ceil-converts a duration or timestamp to whole frames on the `fps` grid.
pub(crate) fn ceil_to_frame(t: &RationalTime, fps: Fps) -> Result<i64, CoreError> {
    if fps.den == 0 {
        return Err(TimeError::ZeroDenominator.into());
    }
    let ratio = t
        .seconds()?
        .mul(Ratio::new(fps.num as i128, fps.den as i128)?)?;
    ceil_ratio_to_i64(ratio)
}

/// Computes `new_tl_end` for a replaced clip: preserves `old_tl_range.end` when `src_dur == req_src_dur`,
/// otherwise uses exact `fps` frames if integer, audio-grid duration for audio tracks, or floored `fps` frames.
pub(crate) fn compute_replaced_tl_end(
    old_tl_range: TimeRange,
    src_dur: RationalTime,
    req_src_dur: RationalTime,
    speed: Speed,
    fps: Fps,
    track_is_video: bool,
    audio_sample_rate: u32,
) -> Result<RationalTime, CoreError> {
    if src_dur.cmp_time(&req_src_dur)? == Ordering::Equal {
        return Ok(old_tl_range.end);
    }
    let tl_dur_sec = src_dur.seconds()?.div(speed.ratio()?)?;
    let fps_ratio = Ratio::new(fps.num as i128, fps.den as i128)?;
    let frames_ratio = tl_dur_sec.mul(fps_ratio)?;
    if frames_ratio.is_integer() {
        return Ok(old_tl_range
            .start
            .add(&frames_t(frames_ratio.to_i64()?, fps))?);
    }
    if !track_is_video {
        if audio_sample_rate > 0 {
            let samples_ratio = tl_dur_sec.mul(Ratio::int(audio_sample_rate as i128))?;
            if samples_ratio.is_integer() {
                let tl_dur = RationalTime::new(samples_ratio.to_i64()?, audio_sample_rate, 1);
                return Ok(old_tl_range.start.add(&tl_dur)?);
            }
        }
        let src_tb_ratio = tl_dur_sec.mul(Ratio::new(
            src_dur.timebase as i128,
            src_dur.rate_den as i128,
        )?)?;
        if src_tb_ratio.is_integer() {
            let tl_dur =
                RationalTime::new(src_tb_ratio.to_i64()?, src_dur.timebase, src_dur.rate_den);
            return Ok(old_tl_range.start.add(&tl_dur)?);
        }
    }
    let frames_out = floor_ratio_to_i64(frames_ratio)?;
    Ok(old_tl_range.start.add(&frames_t(frames_out, fps))?)
}

/// Collects linked audio/video clips (bidirectional) and sync children recursively with cycle protection.
pub fn trace_linked_and_sync(
    project: &Project,
    seed_clip_ids: &[Id],
) -> Result<(Vec<Id>, Vec<Id>), CoreError> {
    let by_id: BTreeMap<&str, &Clip> = project
        .timeline
        .clips
        .iter()
        .map(|c| (c.clip_id.as_str(), c))
        .collect();

    let mut linked = BTreeSet::new();
    let mut sync_children = BTreeSet::new();
    let mut visited = BTreeSet::new();
    let mut queue = VecDeque::new();
    let seed_set: BTreeSet<&str> = seed_clip_ids.iter().map(String::as_str).collect();

    for id in seed_clip_ids {
        visited.insert(id.clone());
        queue.push_back(id.clone());
    }

    while let Some(cur) = queue.pop_front() {
        let Some(clip) = by_id.get(cur.as_str()).copied() else {
            continue;
        };
        if let Some(target) = &clip.audio_link.linked_audio_clip_id {
            if !by_id.contains_key(target.as_str()) {
                return Err(CoreError::UnknownReference(format!(
                    "linked_audio_clip_id {target} on {}",
                    clip.clip_id
                )));
            }
            if !seed_set.contains(target.as_str()) {
                linked.insert(target.clone());
            }
            if visited.insert(target.clone()) {
                queue.push_back(target.clone());
            }
        }
        // Reverse audio link
        for other in &project.timeline.clips {
            if other.audio_link.linked_audio_clip_id.as_deref() == Some(cur.as_str()) {
                if !seed_set.contains(other.clip_id.as_str()) {
                    linked.insert(other.clip_id.clone());
                }
                if visited.insert(other.clip_id.clone()) {
                    queue.push_back(other.clip_id.clone());
                }
            }
        }
        // Sync parent -> children
        if let Some(parent) = &clip.sync_parent.parent_clip_id {
            if !by_id.contains_key(parent.as_str()) {
                return Err(CoreError::UnknownReference(format!(
                    "sync_parent {parent} on {}",
                    clip.clip_id
                )));
            }
        }
        for other in &project.timeline.clips {
            if other.sync_parent.parent_clip_id.as_deref() == Some(cur.as_str()) {
                if !seed_set.contains(other.clip_id.as_str()) {
                    sync_children.insert(other.clip_id.clone());
                }
                if visited.insert(other.clip_id.clone()) {
                    queue.push_back(other.clip_id.clone());
                }
            }
        }
    }

    Ok((
        linked.into_iter().collect(),
        sync_children.into_iter().collect(),
    ))
}

/// Detects the 5 dependency kinds crossing a split point `split_time` on `clip`.
pub fn detect_split_dependencies(
    project: &Project,
    clip: &Clip,
    split_time: &RationalTime,
) -> Result<Vec<Dependency>, CoreError> {
    let fps = project.timeline.sequence.fps;
    let mut deps = Vec::new();

    let strict_inside = clip.tl_range.start.cmp_time(split_time)? == Ordering::Less
        && split_time.cmp_time(&clip.tl_range.end)? == Ordering::Less;
    if !strict_inside {
        return Ok(deps);
    }

    // 1. Transition crossing split_time
    let mut transition_crosses = false;
    if let Some(tr) = &clip.transition_in {
        let tr_end = clip.tl_range.start.add(&tr.duration)?;
        let span = frames_t(tr.spans_adjacent_frames as i64, fps);
        let tr_start = clip.tl_range.start.sub(&span)?;
        if tr_start.cmp_time(split_time)? != Ordering::Greater
            && split_time.cmp_time(&tr_end)? == Ordering::Less
            && tr.duration.num > 0
        {
            transition_crosses = true;
        }
    }
    if let Some(tr) = &clip.transition_out {
        let tr_start = clip.tl_range.end.sub(&tr.duration)?;
        let span = frames_t(tr.spans_adjacent_frames as i64, fps);
        let tr_end = clip.tl_range.end.add(&span)?;
        if tr_start.cmp_time(split_time)? == Ordering::Less
            && split_time.cmp_time(&tr_end)? != Ordering::Greater
            && tr.duration.num > 0
        {
            transition_crosses = true;
        }
    }
    if transition_crosses {
        deps.push(Dependency {
            kind: DependencyKind::Transition,
            at_time: *split_time,
            detail: format!("transition crosses split on {}", clip.clip_id),
        });
    }

    // 2. L/J-cut or audio_tail_range crossing split_time
    let mut audio_crosses = false;
    if clip.audio_link.l_cut_offset.num != 0 {
        let audio_start = clip.tl_range.start.add(&clip.audio_link.l_cut_offset)?;
        let audio_end = clip.tl_range.end.add(&clip.audio_link.l_cut_offset)?;
        if audio_start.cmp_time(split_time)? == Ordering::Less
            && split_time.cmp_time(&audio_end)? == Ordering::Less
        {
            audio_crosses = true;
        }
    }
    if let Some(tail) = &clip.audio_link.audio_tail_range {
        if tail.start.cmp_time(split_time)? == Ordering::Less
            && split_time.cmp_time(&tail.end)? == Ordering::Less
        {
            audio_crosses = true;
        }
    }
    if audio_crosses {
        deps.push(Dependency {
            kind: DependencyKind::AudioOverlap,
            at_time: *split_time,
            detail: format!("audio overlap crosses split on {}", clip.clip_id),
        });
    }

    // 3. SpeedRamp crossing split_time
    if let Some(sr) = &clip.speed_ramp {
        if sr.tl_range.start.cmp_time(split_time)? == Ordering::Less
            && split_time.cmp_time(&sr.tl_range.end)? == Ordering::Less
        {
            deps.push(Dependency {
                kind: DependencyKind::SpeedRamp,
                at_time: *split_time,
                detail: format!("speed ramp crosses split on {}", clip.clip_id),
            });
        }
    }

    // 4. Keyframe interpolation spanning across split_time
    if clip.transform.keyframes.len() >= 2 {
        let mut has_before = false;
        let mut has_after = false;
        for kf in &clip.transform.keyframes {
            match kf.time.cmp_time(split_time)? {
                Ordering::Less => has_before = true,
                Ordering::Greater => has_after = true,
                Ordering::Equal => {}
            }
        }
        if has_before && has_after {
            deps.push(Dependency {
                kind: DependencyKind::KeyframeInterpolation,
                at_time: *split_time,
                detail: format!("keyframe interpolation crosses split on {}", clip.clip_id),
            });
        }
    }

    // 5. SyncParent relationship crossing split_time
    let has_sync_child = project.timeline.clips.iter().any(|c| {
        if c.sync_parent.parent_clip_id.as_deref() != Some(clip.clip_id.as_str()) {
            return false;
        }
        c.tl_range.end.cmp_time(split_time) == Ok(Ordering::Greater)
            || c.tl_range.start.cmp_time(split_time) == Ok(Ordering::Less)
    });
    if clip.sync_parent.parent_clip_id.is_some() || has_sync_child {
        deps.push(Dependency {
            kind: DependencyKind::SyncParent,
            at_time: *split_time,
            detail: format!("sync_parent relationship crosses split on {}", clip.clip_id),
        });
    }

    Ok(deps)
}

/// Computes effective clip audio/effect spill range onto adjacent timeline positions.
pub(crate) fn clip_effect_intrusions(
    project: &Project,
    clip: &Clip,
    lock: &LockEntry,
) -> Result<Vec<AdjacentIntrusion>, CoreError> {
    let fps = project.timeline.sequence.fps;
    let mut out = Vec::new();
    if !lock.scope.track_ids.is_empty() && !lock.scope.track_ids.contains(&clip.track_id) {
        return Ok(out);
    }
    // Only check boundary guards when the clip itself is NOT the locked clip,
    // or when its attachments bleed across a locked boundary into `lock.scope.tl_range`.
    let lock_start = lock.scope.tl_range.start;
    let lock_end = lock.scope.tl_range.end;

    // 1. Transition bleed
    if lock.constraints.guard_adjacent_transition {
        if let Some(tr) = &clip.transition_in {
            if tr.spans_adjacent_frames > 0 {
                let bleed_start = clip
                    .tl_range
                    .start
                    .sub(&frames_t(tr.spans_adjacent_frames as i64, fps))?;
                let bleed_range = TimeRange {
                    start: bleed_start,
                    end: clip.tl_range.start,
                };
                if bleed_range.overlaps(&lock.scope.tl_range)? {
                    let boundary = lock_end;
                    out.push(AdjacentIntrusion {
                        track_id: clip.track_id.clone(),
                        source_clip_id: clip.clip_id.clone(),
                        target_lock_id: lock.lock_id.clone(),
                        kind: DependencyKind::Transition,
                        boundary_time: boundary,
                        intrusion_at: bleed_start,
                    });
                }
            }
        }
        if let Some(tr) = &clip.transition_out {
            if tr.spans_adjacent_frames > 0 {
                let bleed_end = clip
                    .tl_range
                    .end
                    .add(&frames_t(tr.spans_adjacent_frames as i64, fps))?;
                let bleed_range = TimeRange {
                    start: clip.tl_range.end,
                    end: bleed_end,
                };
                if bleed_range.overlaps(&lock.scope.tl_range)? {
                    out.push(AdjacentIntrusion {
                        track_id: clip.track_id.clone(),
                        source_clip_id: clip.clip_id.clone(),
                        target_lock_id: lock.lock_id.clone(),
                        kind: DependencyKind::Transition,
                        boundary_time: lock_start,
                        intrusion_at: clip.tl_range.end,
                    });
                }
            }
        }
    }

    // 2. Audio overlap / L/J cut bleed
    if lock.constraints.guard_audio_overlap {
        if clip.audio_link.l_cut_offset.num < 0 {
            let bleed_start = clip.tl_range.start.add(&clip.audio_link.l_cut_offset)?;
            let bleed_range = TimeRange {
                start: bleed_start,
                end: clip.tl_range.start,
            };
            if bleed_range.overlaps(&lock.scope.tl_range)? {
                out.push(AdjacentIntrusion {
                    track_id: clip.track_id.clone(),
                    source_clip_id: clip.clip_id.clone(),
                    target_lock_id: lock.lock_id.clone(),
                    kind: DependencyKind::AudioOverlap,
                    boundary_time: lock_end,
                    intrusion_at: bleed_start,
                });
            }
        } else if clip.audio_link.l_cut_offset.num > 0 {
            let bleed_end = clip.tl_range.end.add(&clip.audio_link.l_cut_offset)?;
            let bleed_range = TimeRange {
                start: clip.tl_range.end,
                end: bleed_end,
            };
            if bleed_range.overlaps(&lock.scope.tl_range)? {
                out.push(AdjacentIntrusion {
                    track_id: clip.track_id.clone(),
                    source_clip_id: clip.clip_id.clone(),
                    target_lock_id: lock.lock_id.clone(),
                    kind: DependencyKind::AudioOverlap,
                    boundary_time: lock_start,
                    intrusion_at: clip.tl_range.end,
                });
            }
        }
        if let Some(tail) = &clip.audio_link.audio_tail_range {
            if tail.overlaps(&lock.scope.tl_range)? && !lock.scope.clip_ids.contains(&clip.clip_id)
            {
                let boundary = if tail.start.cmp_time(&lock_end)? == Ordering::Less
                    && clip.tl_range.start.cmp_time(&lock_end)? != Ordering::Less
                {
                    lock_end
                } else {
                    lock_start
                };
                out.push(AdjacentIntrusion {
                    track_id: clip.track_id.clone(),
                    source_clip_id: clip.clip_id.clone(),
                    target_lock_id: lock.lock_id.clone(),
                    kind: DependencyKind::AudioOverlap,
                    boundary_time: boundary,
                    intrusion_at: tail.start,
                });
            }
        }
    }

    // 3. SpeedRamp bleed
    if lock.constraints.guard_speed_ramp {
        if let Some(sr) = &clip.speed_ramp {
            if sr.tl_range.overlaps(&lock.scope.tl_range)?
                && !lock.scope.clip_ids.contains(&clip.clip_id)
            {
                let boundary = if sr.tl_range.start.cmp_time(&lock_end)? == Ordering::Less
                    && clip.tl_range.start.cmp_time(&lock_end)? != Ordering::Less
                {
                    lock_end
                } else {
                    lock_start
                };
                out.push(AdjacentIntrusion {
                    track_id: clip.track_id.clone(),
                    source_clip_id: clip.clip_id.clone(),
                    target_lock_id: lock.lock_id.clone(),
                    kind: DependencyKind::SpeedRamp,
                    boundary_time: boundary,
                    intrusion_at: sr.tl_range.start,
                });
            }
        }
    }

    Ok(out)
}

/// Computes newly introduced `<= 3f` video clip segments on `after` compared to `before`.
pub fn detect_new_short_fragments_le_3f(
    before: &Project,
    after: &Project,
) -> Result<Vec<TimeRange>, CoreError> {
    let fps = after.timeline.sequence.fps;
    if fps.den == 0 {
        return Err(TimeError::ZeroDenominator.into());
    }
    let max_short_sec = frames_t(3, fps).seconds()?;
    let video_tracks: BTreeSet<&str> = after
        .timeline
        .tracks
        .iter()
        .filter(|t| is_video_kind(t.kind))
        .map(|t| t.track_id.as_str())
        .collect();

    let mut before_ranges: BTreeSet<(String, (i128, i128), (i128, i128))> = BTreeSet::new();
    for c in &before.timeline.clips {
        if video_tracks.contains(c.track_id.as_str()) {
            if let (Ok(s), Ok(e)) = (c.tl_range.start.seconds(), c.tl_range.end.seconds()) {
                before_ranges.insert((c.track_id.clone(), (s.n, s.d), (e.n, e.d)));
            }
        }
    }

    let mut out = Vec::new();
    for c in &after.timeline.clips {
        if !video_tracks.contains(c.track_id.as_str()) {
            continue;
        }
        let s = c.tl_range.start.seconds()?;
        let e = c.tl_range.end.seconds()?;
        let dur_sec = e.sub(s)?;
        if dur_sec.n > 0
            && dur_sec.cmp_exact(max_short_sec)? != Ordering::Greater
            && !before_ranges.contains(&(c.track_id.clone(), (s.n, s.d), (e.n, e.d)))
        {
            out.push(c.tl_range);
        }
    }
    out.sort_by(|a, b| {
        a.start
            .cmp_time(&b.start)
            .unwrap_or(Ordering::Equal)
            .then_with(|| a.end.cmp_time(&b.end).unwrap_or(Ordering::Equal))
    });
    out.dedup();
    Ok(out)
}

/// Computes ripple shifts between `before` and `after` for clips not in `direct_clip_ids`
/// whose `tl_range` shifted by a non-zero number of frames.
pub fn compute_ripple_shifts(
    before: &Project,
    after: &Project,
    direct_clip_ids: &[Id],
) -> Result<Vec<RippleShift>, CoreError> {
    let fps = before.timeline.sequence.fps;
    let direct: BTreeSet<&str> = direct_clip_ids.iter().map(String::as_str).collect();
    let after_by_id: BTreeMap<&str, &Clip> = after
        .timeline
        .clips
        .iter()
        .map(|c| (c.clip_id.as_str(), c))
        .collect();

    let mut shifts = Vec::new();
    for bc in &before.timeline.clips {
        if direct.contains(bc.clip_id.as_str()) {
            continue;
        }
        if let Some(ac) = after_by_id.get(bc.clip_id.as_str()) {
            let ord = ac.tl_range.start.cmp_time(&bc.tl_range.start)?;
            if ord == Ordering::Equal {
                continue;
            }
            let shift = if let (Ok(old_s), Ok(new_s)) = (
                to_frame(&bc.tl_range.start, fps),
                to_frame(&ac.tl_range.start, fps),
            ) {
                new_s - old_s
            } else {
                let delta_sec = ac
                    .tl_range
                    .start
                    .seconds()?
                    .sub(bc.tl_range.start.seconds()?)?;
                let delta_frames = delta_sec.mul(Ratio::new(fps.num as i128, fps.den as i128)?)?;
                if ord == Ordering::Greater {
                    ceil_ratio_to_i64(delta_frames)?.max(1)
                } else {
                    floor_ratio_to_i64(delta_frames)?.min(-1)
                }
            };
            shifts.push(RippleShift {
                clip_id: bc.clip_id.clone(),
                track_id: bc.track_id.clone(),
                old_range: bc.tl_range,
                new_range: ac.tl_range,
                shift_frames: shift,
            });
        }
    }
    shifts.sort_by(|a, b| {
        a.old_range
            .start
            .cmp_time(&b.old_range.start)
            .unwrap_or(Ordering::Equal)
            .then(a.clip_id.cmp(&b.clip_id))
    });
    Ok(shifts)
}

/// Computes `ImpactPlan` for a manual command (with optional candidate `after` project).
pub fn compute_manual_impact(
    before: &Project,
    cmd: &ManualCommand,
    after: Option<&Project>,
) -> Result<ImpactPlan, CoreError> {
    let fps = before.timeline.sequence.fps;
    let mut plan = ImpactPlan::empty(before)?;
    let mut tracks = BTreeSet::new();
    let mut direct_clips = Vec::new();
    let mut direct_subs = Vec::new();
    let mut affected_ranges = Vec::new();

    match cmd {
        ManualCommand::InsertClip {
            track_id,
            at_time,
            src_range,
            ..
        } => {
            tracks.insert(track_id.clone());
            let dur = src_range.duration()?;
            let end = at_time.add(&dur)?;
            affected_ranges.push((
                track_id.clone(),
                TimeRange {
                    start: *at_time,
                    end,
                },
            ));
        }
        ManualCommand::OverwriteClip {
            track_id, tl_range, ..
        } => {
            tracks.insert(track_id.clone());
            affected_ranges.push((track_id.clone(), *tl_range));
            for c in &before.timeline.clips {
                if c.track_id == *track_id && c.tl_range.overlaps(tl_range)? {
                    direct_clips.push(c.clip_id.clone());
                }
            }
        }
        ManualCommand::SplitClip {
            clip_id,
            split_time,
            ..
        } => {
            direct_clips.push(clip_id.clone());
            if let Some(c) = before.timeline.clips.iter().find(|c| c.clip_id == *clip_id) {
                tracks.insert(c.track_id.clone());
                affected_ranges.push((c.track_id.clone(), c.tl_range));
                plan.cross_boundary_dependencies =
                    detect_split_dependencies(before, c, split_time)?;
            }
        }
        ManualCommand::TrimEdge {
            clip_id,
            edge,
            new_time,
            ..
        } => {
            direct_clips.push(clip_id.clone());
            if let Some(c) = before.timeline.clips.iter().find(|c| c.clip_id == *clip_id) {
                tracks.insert(c.track_id.clone());
                let range = match edge {
                    ClipEdge::Start => {
                        if new_time.cmp_time(&c.tl_range.start)? == Ordering::Less {
                            TimeRange {
                                start: *new_time,
                                end: c.tl_range.end,
                            }
                        } else {
                            c.tl_range
                        }
                    }
                    ClipEdge::End => {
                        if new_time.cmp_time(&c.tl_range.end)? == Ordering::Greater {
                            TimeRange {
                                start: c.tl_range.start,
                                end: *new_time,
                            }
                        } else {
                            c.tl_range
                        }
                    }
                };
                affected_ranges.push((c.track_id.clone(), range));
            }
        }
        ManualCommand::RollEdit {
            left_clip_id,
            right_clip_id,
            new_boundary_time,
        } => {
            direct_clips.push(left_clip_id.clone());
            direct_clips.push(right_clip_id.clone());
            if let Some(l) = before
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == *left_clip_id)
            {
                tracks.insert(l.track_id.clone());
                let min_s = if new_boundary_time.cmp_time(&l.tl_range.start)? == Ordering::Less {
                    *new_boundary_time
                } else {
                    l.tl_range.start
                };
                affected_ranges.push((
                    l.track_id.clone(),
                    TimeRange {
                        start: min_s,
                        end: l.tl_range.end.max_or(*new_boundary_time)?,
                    },
                ));
            }
            if let Some(r) = before
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == *right_clip_id)
            {
                tracks.insert(r.track_id.clone());
                affected_ranges.push((r.track_id.clone(), r.tl_range));
            }
        }
        ManualCommand::MoveClip {
            clip_id,
            new_start,
            target_track_id,
        } => {
            direct_clips.push(clip_id.clone());
            if let Some(c) = before.timeline.clips.iter().find(|c| c.clip_id == *clip_id) {
                let dest_track = target_track_id
                    .clone()
                    .unwrap_or_else(|| c.track_id.clone());
                tracks.insert(c.track_id.clone());
                tracks.insert(dest_track.clone());
                let dur = c.tl_range.duration()?;
                let new_end = new_start.add(&dur)?;
                let start = if new_start.cmp_time(&c.tl_range.start)? == Ordering::Less {
                    *new_start
                } else {
                    c.tl_range.start
                };
                let end = if new_end.cmp_time(&c.tl_range.end)? == Ordering::Greater {
                    new_end
                } else {
                    c.tl_range.end
                };
                if dest_track != c.track_id {
                    affected_ranges.push((c.track_id.clone(), c.tl_range));
                    affected_ranges.push((
                        dest_track.clone(),
                        TimeRange {
                            start: *new_start,
                            end: new_end,
                        },
                    ));
                } else {
                    affected_ranges.push((c.track_id.clone(), TimeRange { start, end }));
                }
                // Reorder shifts intermediate clips on the same track.
                if dest_track == c.track_id {
                    for other in &before.timeline.clips {
                        if other.track_id == c.track_id && other.clip_id != *clip_id {
                            let r = other.tl_range;
                            if r.start.cmp_time(&end)? == Ordering::Less
                                && r.end.cmp_time(&start)? == Ordering::Greater
                            {
                                direct_clips.push(other.clip_id.clone());
                            }
                        }
                    }
                }
            }
        }
        ManualCommand::MoveClips { moves } => {
            for m in moves {
                direct_clips.push(m.clip_id.clone());
                if let Some(c) = before.timeline.clips.iter().find(|c| c.clip_id == m.clip_id) {
                    let dest_track = m
                        .target_track_id
                        .clone()
                        .unwrap_or_else(|| c.track_id.clone());
                    tracks.insert(c.track_id.clone());
                    tracks.insert(dest_track.clone());
                    let dur = c.tl_range.duration()?;
                    let new_end = m.new_start.add(&dur)?;
                    if dest_track != c.track_id {
                        affected_ranges.push((c.track_id.clone(), c.tl_range));
                        affected_ranges.push((
                            dest_track.clone(),
                            TimeRange {
                                start: m.new_start,
                                end: new_end,
                            },
                        ));
                    } else {
                        let start = if m.new_start.cmp_time(&c.tl_range.start)? == Ordering::Less {
                            m.new_start
                        } else {
                            c.tl_range.start
                        };
                        let end = if new_end.cmp_time(&c.tl_range.end)? == Ordering::Greater {
                            new_end
                        } else {
                            c.tl_range.end
                        };
                        affected_ranges.push((c.track_id.clone(), TimeRange { start, end }));
                    }
                }
            }
        }
        ManualCommand::DuplicateClips {
            clip_ids,
            offset_frames,
        } => {
            let sources: Vec<&Clip> = before
                .timeline
                .clips
                .iter()
                .filter(|c| clip_ids.contains(&c.clip_id))
                .collect();
            if !sources.is_empty() {
                let mut min_f = i64::MAX;
                let mut max_f = i64::MIN;
                for c in &sources {
                    let s_f = to_frame(&c.tl_range.start, fps)?;
                    let e_f = to_frame(&c.tl_range.end, fps)?;
                    min_f = min_f.min(s_f);
                    max_f = max_f.max(e_f);
                }
                let offset = offset_frames.unwrap_or_else(|| (max_f - min_f).max(1)).max(1);
                for c in sources {
                    tracks.insert(c.track_id.clone());
                    affected_ranges.push((c.track_id.clone(), c.tl_range));
                    let s_f = to_frame(&c.tl_range.start, fps)? + offset;
                    let e_f = to_frame(&c.tl_range.end, fps)? + offset;
                    affected_ranges.push((
                        c.track_id.clone(),
                        TimeRange {
                            start: frames_t(s_f, fps),
                            end: frames_t(e_f, fps),
                        },
                    ));
                }
            }
        }
        ManualCommand::ReplaceSameLength { target_clip_id, .. }
        | ManualCommand::ReplaceClipAsset { clip_id: target_clip_id, .. }
        | ManualCommand::DeleteClip {
            clip_id: target_clip_id,
            ..
        }
        | ManualCommand::SetClipAttachment {
            clip_id: target_clip_id,
            ..
        }
        | ManualCommand::SetClipTransform {
            clip_id: target_clip_id,
            ..
        }
        | ManualCommand::SetClipAudioMix {
            clip_id: target_clip_id,
            ..
        }
        | ManualCommand::SetClipSpeed {
            clip_id: target_clip_id,
            ..
        }
        | ManualCommand::SetClipEffects {
            clip_id: target_clip_id,
            ..
        }
        | ManualCommand::AddClipEffect {
            clip_id: target_clip_id,
            ..
        }
        | ManualCommand::RemoveClipEffect {
            clip_id: target_clip_id,
            ..
        }
        | ManualCommand::MoveClipEffect {
            clip_id: target_clip_id,
            ..
        }
        | ManualCommand::SetClipEffectEnabled {
            clip_id: target_clip_id,
            ..
        }
        | ManualCommand::SetClipEffectParams {
            clip_id: target_clip_id,
            ..
        } => {
            direct_clips.push(target_clip_id.clone());
            if let Some(c) = before
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == *target_clip_id)
            {
                tracks.insert(c.track_id.clone());
                affected_ranges.push((c.track_id.clone(), c.tl_range));
            }
        }
        ManualCommand::SetClipEnabled { clip_ids, .. } => {
            for id in clip_ids {
                direct_clips.push(id.clone());
                if let Some(c) = before.timeline.clips.iter().find(|c| c.clip_id == *id) {
                    tracks.insert(c.track_id.clone());
                    affected_ranges.push((c.track_id.clone(), c.tl_range));
                }
            }
        }
        ManualCommand::ApplyClipEffects {
            source_clip_id,
            target_clip_ids,
            ..
        } => {
            let mut ids = vec![source_clip_id.clone()];
            ids.extend(target_clip_ids.iter().cloned());
            if target_clip_ids.is_empty() {
                ids.extend(before.timeline.clips.iter().map(|c| c.clip_id.clone()));
            }
            for id in ids {
                if !direct_clips.contains(&id) {
                    direct_clips.push(id.clone());
                }
                if let Some(c) = before.timeline.clips.iter().find(|c| c.clip_id == id) {
                    tracks.insert(c.track_id.clone());
                    affected_ranges.push((c.track_id.clone(), c.tl_range));
                }
            }
        }
        ManualCommand::PasteClipEffects {
            target_clip_ids, ..
        }
        | ManualCommand::RemoveEffectFromClips {
            clip_ids: target_clip_ids,
            ..
        }
        | ManualCommand::ClearClipEffects {
            clip_ids: target_clip_ids,
        } => {
            let ids: Vec<String> = if target_clip_ids.is_empty() {
                before
                    .timeline
                    .clips
                    .iter()
                    .map(|c| c.clip_id.clone())
                    .collect()
            } else {
                target_clip_ids.clone()
            };
            for id in ids {
                if !direct_clips.contains(&id) {
                    direct_clips.push(id.clone());
                }
                if let Some(c) = before.timeline.clips.iter().find(|c| c.clip_id == id) {
                    tracks.insert(c.track_id.clone());
                    affected_ranges.push((c.track_id.clone(), c.tl_range));
                }
            }
        }
        ManualCommand::SetSequenceFormat { .. } => {}
        ManualCommand::SetUserMarkers { .. } => {}
        ManualCommand::SetOverlapMode { .. } => {
            for c in &before.timeline.clips {
                direct_clips.push(c.clip_id.clone());
                tracks.insert(c.track_id.clone());
                affected_ranges.push((c.track_id.clone(), c.tl_range));
            }
        }
        ManualCommand::ApplyOverlapTransitions { clip_ids }
        | ManualCommand::ClearOverlapTransitions { clip_ids } => {
            let ids: Vec<String> = if clip_ids.is_empty() {
                before
                    .timeline
                    .clips
                    .iter()
                    .map(|c| c.clip_id.clone())
                    .collect()
            } else {
                clip_ids.clone()
            };
            for id in ids {
                if !direct_clips.contains(&id) {
                    direct_clips.push(id.clone());
                }
                if let Some(c) = before.timeline.clips.iter().find(|c| c.clip_id == id) {
                    tracks.insert(c.track_id.clone());
                    affected_ranges.push((c.track_id.clone(), c.tl_range));
                }
            }
        }
        ManualCommand::RangeDelete { clip_ids, .. } => {
            for id in clip_ids {
                direct_clips.push(id.clone());
                if let Some(c) = before.timeline.clips.iter().find(|c| c.clip_id == *id) {
                    tracks.insert(c.track_id.clone());
                    affected_ranges.push((c.track_id.clone(), c.tl_range));
                }
            }
        }
        ManualCommand::UpdateSubtitle {
            subtitle_id,
            new_tl_range,
            ..
        } => {
            direct_subs.push(subtitle_id.clone());
            if let Some(s) = before
                .timeline
                .subtitles
                .iter()
                .find(|s| s.subtitle_id == *subtitle_id)
            {
                tracks.insert(s.track_id.clone());
                affected_ranges.push((s.track_id.clone(), s.tl_range));
                affected_ranges.push((s.track_id.clone(), *new_tl_range));
            }
        }
        ManualCommand::AddSubtitle { subtitle } => {
            direct_subs.push(subtitle.subtitle_id.clone());
            tracks.insert(subtitle.track_id.clone());
            affected_ranges.push((subtitle.track_id.clone(), subtitle.tl_range));
        }
        ManualCommand::DeleteSubtitle { subtitle_id } => {
            direct_subs.push(subtitle_id.clone());
            if let Some(s) = before
                .timeline
                .subtitles
                .iter()
                .find(|s| s.subtitle_id == *subtitle_id)
            {
                tracks.insert(s.track_id.clone());
                affected_ranges.push((s.track_id.clone(), s.tl_range));
            }
        }
        ManualCommand::LockHard { lock, .. } | ManualCommand::SetAiGuard { lock, .. } => {
            for t in &lock.scope.track_ids {
                tracks.insert(t.clone());
                affected_ranges.push((t.clone(), lock.scope.tl_range));
            }
            direct_clips.extend(lock.scope.clip_ids.iter().cloned());
        }
        ManualCommand::UnlockHard { lock_id } => {
            if let Some(l) = before.lock_table.iter().find(|l| l.lock_id == *lock_id) {
                for t in &l.scope.track_ids {
                    tracks.insert(t.clone());
                    affected_ranges.push((t.clone(), l.scope.tl_range));
                }
                direct_clips.extend(l.scope.clip_ids.iter().cloned());
            }
        }
        ManualCommand::PromoteAsset { .. }
        | ManualCommand::AddAsset { .. }
        | ManualCommand::AddAssets { .. }
        | ManualCommand::VerifyVocalAnchor { .. }
        | ManualCommand::UpsertBeatMarker { .. }
        | ManualCommand::DeleteBeatMarker { .. }
        | ManualCommand::SyncBeatMarkers { .. } => {}
        ManualCommand::AddTrack { track } => {
            tracks.insert(track.track_id.clone());
        }
        ManualCommand::SetTrackMagneticMode { track_id, .. }
        | ManualCommand::SetTrackExportEnabled { track_id, .. }
        | ManualCommand::SetTrackMuted { track_id, .. }
        | ManualCommand::SetTrackSolo { track_id, .. } => {
            tracks.insert(track_id.clone());
        }
        ManualCommand::DetachAudio {
            clip_ids,
            target_track_id,
        } => {
            if let Some(t) = target_track_id {
                tracks.insert(t.clone());
            }
            for id in clip_ids {
                direct_clips.push(id.clone());
                if let Some(c) = before.timeline.clips.iter().find(|c| c.clip_id == *id) {
                    tracks.insert(c.track_id.clone());
                    affected_ranges.push((c.track_id.clone(), c.tl_range));
                }
            }
        }
        ManualCommand::ReattachAudio { clip_ids } => {
            for id in clip_ids {
                if !direct_clips.contains(id) {
                    direct_clips.push(id.clone());
                }
                if let Some(c) = before.timeline.clips.iter().find(|c| c.clip_id == *id) {
                    tracks.insert(c.track_id.clone());
                    affected_ranges.push((c.track_id.clone(), c.tl_range));
                    if let Some(link) = &c.audio_link.linked_audio_clip_id {
                        if !direct_clips.contains(link) {
                            direct_clips.push(link.clone());
                        }
                        if let Some(o) = before.timeline.clips.iter().find(|o| o.clip_id == *link) {
                            tracks.insert(o.track_id.clone());
                            affected_ranges.push((o.track_id.clone(), o.tl_range));
                        }
                    }
                }
            }
        }
    }

    let (linked, sync_children) = trace_linked_and_sync(before, &direct_clips)?;
    plan.direct_clip_ids = direct_clips;
    plan.direct_subtitle_ids = direct_subs;
    plan.target_tracks = tracks.into_iter().collect();
    plan.affected_ranges = affected_ranges;
    plan.linked_clip_ids = linked;
    plan.sync_children_ids = sync_children;

    if let Some(after_proj) = after {
        plan.ripple_shifts = compute_ripple_shifts(before, after_proj, &plan.direct_clip_ids)?;
        plan.new_short_fragments_le_3f = detect_new_short_fragments_le_3f(before, after_proj)?;

        // Check adjacent intrusions on the candidate state
        for c in &after_proj.timeline.clips {
            for l in &before.lock_table {
                let mut intr = clip_effect_intrusions(after_proj, c, l)?;
                plan.adjacent_intrusions.append(&mut intr);
            }
        }
    }

    classify_lock_impacts(before, &mut plan, true, fps)?;
    Ok(plan)
}

/// Computes `ImpactPlan` for a bundle application (`ApplyBundles`).
pub fn compute_apply_impact(
    before: &Project,
    branch: &CandidateBranch,
    selected_bundles: &[&ReviewBundle],
    after: Option<&Project>,
) -> Result<ImpactPlan, CoreError> {
    let fps = before.timeline.sequence.fps;
    let mut plan = ImpactPlan::empty(before)?;
    let mut tracks = BTreeSet::new();
    let mut direct_clips = BTreeSet::new();
    let mut affected_ranges = Vec::new();
    let mut deps = Vec::new();

    let selected_ids: BTreeSet<&str> = selected_bundles
        .iter()
        .map(|b| b.bundle_id.as_str())
        .collect();
    let _ = branch;

    for b in selected_bundles {
        deps.extend(b.cross_boundary_dependencies.iter().cloned());
        deps.extend(b.dependencies.iter().cloned());

        for op in &b.ops {
            direct_clips.insert(op.target_clip_id.clone());
            if let Some(c) = before
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == op.target_clip_id)
            {
                tracks.insert(c.track_id.clone());
                affected_ranges.push((c.track_id.clone(), b.tl_range));
                if let Some(split_t) = op.split_time {
                    let mut split_deps = detect_split_dependencies(before, c, &split_t)?;
                    deps.append(&mut split_deps);
                } else if op.op_type != montacut_ir::model::OpType::SplitClip
                    && !b.tl_range.contains_range(&c.tl_range)?
                {
                    let has_split = b.ops.iter().any(|other| {
                        other.op_type == montacut_ir::model::OpType::SplitClip
                            && other.target_clip_id == c.clip_id
                    });
                    if !has_split {
                        let boundary_t =
                            if b.tl_range.end.cmp_time(&c.tl_range.end)? == Ordering::Less {
                                b.tl_range.end
                            } else {
                                b.tl_range.start
                            };
                        deps.push(Dependency {
                            kind: DependencyKind::SyncParent,
                            at_time: boundary_t,
                            detail: format!(
                                "unsplit clip {} extends beyond bundle range",
                                c.clip_id
                            ),
                        });
                    }
                }
            }
        }
        // Also check requires_split_at against overlapping clips on target tracks
        for split_t in &b.requires_split_at {
            for c in &before.timeline.clips {
                if c.tl_range.start.cmp_time(split_t)? == Ordering::Less
                    && split_t.cmp_time(&c.tl_range.end)? == Ordering::Less
                {
                    let mut split_deps = detect_split_dependencies(before, c, split_t)?;
                    deps.append(&mut split_deps);
                }
            }
        }
        for r in &b.new_short_fragments_le_3f {
            plan.new_short_fragments_le_3f.push(*r);
        }
    }
    let _ = selected_ids;

    plan.direct_clip_ids = direct_clips.into_iter().collect();
    let (linked, sync_children) = trace_linked_and_sync(before, &plan.direct_clip_ids)?;
    plan.linked_clip_ids = linked;
    plan.sync_children_ids = sync_children;
    plan.target_tracks = tracks.into_iter().collect();
    plan.affected_ranges = affected_ranges;
    plan.cross_boundary_dependencies = deps;

    if let Some(after_proj) = after {
        plan.ripple_shifts = compute_ripple_shifts(before, after_proj, &plan.direct_clip_ids)?;
        let detected_short = detect_new_short_fragments_le_3f(before, after_proj)?;
        for r in detected_short {
            if !plan.new_short_fragments_le_3f.contains(&r) {
                plan.new_short_fragments_le_3f.push(r);
            }
        }
        plan.new_short_fragments_le_3f.sort_by(|a, b| {
            a.start
                .cmp_time(&b.start)
                .unwrap_or(Ordering::Equal)
                .then_with(|| a.end.cmp_time(&b.end).unwrap_or(Ordering::Equal))
        });
        for c in &after_proj.timeline.clips {
            for l in &before.lock_table {
                let mut intr = clip_effect_intrusions(after_proj, c, l)?;
                plan.adjacent_intrusions.append(&mut intr);
            }
        }
    }

    classify_lock_impacts(before, &mut plan, false, fps)?;
    Ok(plan)
}

fn classify_lock_impacts(
    before: &Project,
    plan: &mut ImpactPlan,
    is_manual: bool,
    _fps: Fps,
) -> Result<(), CoreError> {
    let direct_set: BTreeSet<&str> = plan.direct_clip_ids.iter().map(String::as_str).collect();
    let ripple_ids: BTreeSet<&str> = plan
        .ripple_shifts
        .iter()
        .map(|s| s.clip_id.as_str())
        .collect();
    let mut impacts = Vec::new();

    for l in &before.lock_table {
        let mut overlap = None;
        for (trk, r) in &plan.affected_ranges {
            if (l.scope.track_ids.is_empty() || l.scope.track_ids.contains(trk))
                && let Some(inter) = l.scope.tl_range.intersect(r)?
            {
                overlap = Some(inter);
                break;
            }
        }
        let touches_clip = l
            .scope
            .clip_ids
            .iter()
            .any(|id| direct_set.contains(id.as_str()));
        let ripples_clip = l
            .scope
            .clip_ids
            .iter()
            .any(|id| ripple_ids.contains(id.as_str()));
        let bleeds = plan
            .adjacent_intrusions
            .iter()
            .any(|a| a.target_lock_id == l.lock_id);

        if ripples_clip && !l.constraints.allow_ripple_shift {
            impacts.push(LockImpact {
                lock_id: l.lock_id.clone(),
                kind: LockImpactKind::RippleDisplaced,
                overlap_range: overlap,
            });
        }
        if bleeds {
            impacts.push(LockImpact {
                lock_id: l.lock_id.clone(),
                kind: LockImpactKind::BoundaryGuardBleed,
                overlap_range: overlap,
            });
        }
        if touches_clip || overlap.is_some() {
            let kind = match l.strength {
                LockStrength::HardLock => LockImpactKind::HardLockViolation,
                LockStrength::AiGuard => {
                    if is_manual && touches_clip {
                        LockImpactKind::DirectManualAiGuard
                    } else {
                        LockImpactKind::IndirectOrAiViolation
                    }
                }
            };
            impacts.push(LockImpact {
                lock_id: l.lock_id.clone(),
                kind,
                overlap_range: overlap,
            });
        }
    }
    impacts.sort_by(|a, b| a.lock_id.cmp(&b.lock_id).then(a.kind.cmp(&b.kind)));
    plan.lock_impacts = impacts;
    Ok(())
}

trait MaxOrTime {
    fn max_or(&self, other: RationalTime) -> Result<RationalTime, CoreError>;
}

impl MaxOrTime for RationalTime {
    fn max_or(&self, other: RationalTime) -> Result<RationalTime, CoreError> {
        if self.cmp_time(&other)? == Ordering::Greater {
            Ok(*self)
        } else {
            Ok(other)
        }
    }
}
