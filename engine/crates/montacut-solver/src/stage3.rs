//! Stage 3: Deterministic constraint verification and bounded search.
//!
//! Guarantees:
//! - Zero mutation of caller's `Project`.
//! - Zero `HashMap`/`HashSet`, zero RNG, zero wall-clock inside solver logic.
//! - Every feasible `CandidateBranch` is verified end-to-end via `apply_bundles_on_clone` +
//!   `LockEngine` + `DiffEngine` (all 15 `InvariantsCheck` fields).

use montacut_core::impact::detect_split_dependencies;
use montacut_core::{ApplySimOutcome, DiffEngine, apply_bundles_on_clone};
use montacut_ir::canon::{payload_hash, state_hash};
use montacut_ir::framemap::{frame_map_hash, is_video_kind};
use montacut_ir::model::{
    ApplyRequest, ApprovalSource, AssetRole, AutoLock, BranchStatus, CandidateBranch, Clip,
    ConflictCode, ConflictDiagnostic, Decision, DiagnosticDetail, DiagnosticEnvelope, DiffReport,
    EditIntent, EditOp, Id, InvariantsCheck, LockCode, LockEntry, LockStrength, LockType, OpType,
    Project, ReviewBundle, SyncPolicy, TrackKind, VerifiedBy, VocalSyncAnchor,
};
use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
use montacut_ir::validate::validate_intent;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

use crate::SolverError;
use crate::stage1::{EligibleSegment, ExcludedSourceReason, Stage1Context};
use crate::stage2::{AbstractHypothesisPlan, HypothesisPriorityMode};

pub const DEFAULT_SEARCH_NODE_BUDGET: usize = 100_000;
const MIN_CUT_FRAMES: i64 = 4;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManualAlternative {
    pub action_code: String,
    pub description: String,
    pub target_ids: Vec<Id>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RejectedCandidateTrace {
    pub candidate_id: String,
    pub hypothesis_id: String,
    pub slot_tl_range: TimeRange,
    pub asset_id: Option<Id>,
    pub conflict_code: ConflictCode,
    pub violated_lock_ids: Vec<Id>,
    pub shortage_frames: Option<i64>,
    pub signed_drift_frames: Option<i64>,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NoSolutionReport {
    pub project_mutated: bool,
    pub original_state_hash: String,
    pub after_state_hash: String,
    pub primary_diagnostics: Vec<DiagnosticEnvelope>,
    pub excluded_candidates: Vec<RejectedCandidateTrace>,
    pub manual_alternatives: Vec<ManualAlternative>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BranchVerificationSummary {
    pub branch_id: Id,
    pub hypothesis_label: String,
    pub frame_map_hash: String,
    pub state_hash_after: String,
    pub all_15_invariants_clean: bool,
    pub individual_bundle_apply_ok: bool,
    pub bundle_count: usize,
    pub total_cuts: usize,
    pub diff_report: DiffReport,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum Stage3Outcome {
    Feasible {
        branches: Vec<CandidateBranch>,
        verifications: Vec<BranchVerificationSummary>,
    },
    SingleSolution {
        branch: CandidateBranch,
        verification: BranchVerificationSummary,
        second_branch_blockers: Vec<String>,
    },
    NoSolution {
        report: NoSolutionReport,
    },
}

pub fn to_frame(t: &RationalTime, fps: Fps) -> Result<i64, SolverError> {
    t.frame_index(fps.num, fps.den)
        .map_err(|e| SolverError::InvalidInput(format!("time conversion error: {e}")))
}

pub fn frames_t(frame: i64, fps: Fps) -> RationalTime {
    RationalTime::new(frame, fps.num, fps.den)
}

pub fn all_15_invariants_clean(inv: &InvariantsCheck) -> bool {
    inv.outside_allowed_range_frame_diffs == 0
        && inv.cumulative_lock_violations == 0
        && inv.locked_clip_id_changes == 0
        && inv.gap_frames_introduced == 0
        && inv.overlap_frames_introduced == 0
        && inv.freeze_pad_frames_introduced == 0
        && inv.reverse_ripple_events == 0
        && inv.duration_delta_frames == 0
        && inv.unapproved_speed_changes == 0
        && inv.unconfirmed_new_flash_frames_detected == 0
        && inv.unusable_take_selected == 0
        && inv.embedded_video_audio_unmuted == 0
        && inv.guide_audio_export_leaks == 0
        && inv.master_audio_integrity_equal
        && inv.all_tracks_outside_allowed_hash_equal
}

fn invariant_failure_diagnostic(
    inv: &InvariantsCheck,
    has_first_mismatch: bool,
    intent: &EditIntent,
) -> DiagnosticEnvelope {
    let mut reasons = Vec::new();
    if inv.outside_allowed_range_frame_diffs != 0 {
        reasons.push(format!(
            "INVARIANT:outside_allowed_range_frame_diffs={}",
            inv.outside_allowed_range_frame_diffs
        ));
    }
    if inv.cumulative_lock_violations != 0 {
        reasons.push(format!(
            "INVARIANT:cumulative_lock_violations={}",
            inv.cumulative_lock_violations
        ));
    }
    if inv.locked_clip_id_changes != 0 {
        reasons.push(format!(
            "INVARIANT:locked_clip_id_changes={}",
            inv.locked_clip_id_changes
        ));
    }
    if inv.gap_frames_introduced != 0 {
        reasons.push(format!(
            "INVARIANT:gap_frames_introduced={}",
            inv.gap_frames_introduced
        ));
    }
    if inv.overlap_frames_introduced != 0 {
        reasons.push(format!(
            "INVARIANT:overlap_frames_introduced={}",
            inv.overlap_frames_introduced
        ));
    }
    if inv.freeze_pad_frames_introduced != 0 {
        reasons.push(format!(
            "INVARIANT:freeze_pad_frames_introduced={}",
            inv.freeze_pad_frames_introduced
        ));
    }
    if inv.reverse_ripple_events != 0 {
        reasons.push(format!(
            "INVARIANT:reverse_ripple_events={}",
            inv.reverse_ripple_events
        ));
    }
    if inv.duration_delta_frames != 0 {
        reasons.push(format!(
            "INVARIANT:duration_delta_frames={}",
            inv.duration_delta_frames
        ));
    }
    if inv.unapproved_speed_changes != 0 {
        reasons.push(format!(
            "INVARIANT:unapproved_speed_changes={}",
            inv.unapproved_speed_changes
        ));
    }
    if inv.unconfirmed_new_flash_frames_detected != 0 {
        reasons.push(format!(
            "INVARIANT:unconfirmed_new_flash_frames_detected={}",
            inv.unconfirmed_new_flash_frames_detected
        ));
    }
    if inv.unusable_take_selected != 0 {
        reasons.push(format!(
            "INVARIANT:unusable_take_selected={}",
            inv.unusable_take_selected
        ));
    }
    if inv.embedded_video_audio_unmuted != 0 {
        reasons.push(format!(
            "INVARIANT:embedded_video_audio_unmuted={}",
            inv.embedded_video_audio_unmuted
        ));
    }
    if inv.guide_audio_export_leaks != 0 {
        reasons.push(format!(
            "INVARIANT:guide_audio_export_leaks={}",
            inv.guide_audio_export_leaks
        ));
    }
    if !inv.master_audio_integrity_equal {
        reasons.push("INVARIANT:master_audio_integrity_equal=false".into());
    }
    if !inv.all_tracks_outside_allowed_hash_equal {
        reasons.push("INVARIANT:all_tracks_outside_allowed_hash_equal=false".into());
    }
    if has_first_mismatch {
        reasons.push("INVARIANT:first_mismatch_present".into());
    }
    let primary_code = if inv.unusable_take_selected != 0 {
        ConflictCode::UnusableOrIsolated
    } else if inv.cumulative_lock_violations != 0 || inv.locked_clip_id_changes != 0 {
        ConflictCode::LockViolation
    } else if inv.outside_allowed_range_frame_diffs != 0
        || !inv.all_tracks_outside_allowed_hash_equal
        || !inv.master_audio_integrity_equal
    {
        ConflictCode::BoundaryIntrusion
    } else if inv.guide_audio_export_leaks != 0 || inv.embedded_video_audio_unmuted != 0 {
        ConflictCode::GuideAudioLeak
    } else if inv.unconfirmed_new_flash_frames_detected != 0 {
        ConflictCode::FlashFrame
    } else if inv.unapproved_speed_changes != 0 {
        ConflictCode::UnapprovedSpeed
    } else if inv.reverse_ripple_events != 0 {
        ConflictCode::RippleBlocked
    } else {
        ConflictCode::GapOrDuration
    };
    let mut d = empty_detail();
    d.at_time = intent.allowed_ranges.first().map(|r| r.start);
    d.suggested_resolutions = reasons;
    make_diag(primary_code, vec![], None, d)
}

fn empty_detail() -> DiagnosticDetail {
    DiagnosticDetail {
        at_time: None,
        boundary_time: None,
        violated_lock_ids: Vec::new(),
        affected_ranges: Vec::new(),
        asset_id: None,
        anchor_id: None,
        sync_policy: None,
        shortage_frames: None,
        shift_frames: None,
        first_displaced_lock_boundary: None,
        suggested_resolutions: Vec::new(),
    }
}

fn make_diag(
    primary_code: ConflictCode,
    secondary_codes: Vec<ConflictCode>,
    signed_drift_frames: Option<i64>,
    detail: DiagnosticDetail,
) -> DiagnosticEnvelope {
    DiagnosticEnvelope {
        diagnostic: ConflictDiagnostic {
            primary_code,
            secondary_codes,
            signed_drift_frames,
        },
        detail,
    }
}

fn no_solution_report(
    original_state_hash: String,
    primary_diagnostics: Vec<DiagnosticEnvelope>,
    excluded_candidates: Vec<RejectedCandidateTrace>,
    manual_alternatives: Vec<ManualAlternative>,
) -> Stage3Outcome {
    Stage3Outcome::NoSolution {
        report: NoSolutionReport {
            project_mutated: false,
            after_state_hash: original_state_hash.clone(),
            original_state_hash,
            primary_diagnostics,
            excluded_candidates,
            manual_alternatives,
        },
    }
}

#[derive(Debug, Clone)]
struct EditableClipSpan<'a> {
    track_id: Id,
    orig_clip: &'a Clip,
    span_start: i64,
    span_end: i64,
    requires_split_start: bool,
    requires_split_end: bool,
}

#[derive(Debug, Clone)]
struct CutSlot {
    start: i64,
    end: i64,
    role: AssetRole,
    preferred_sub_role: Option<String>,
}

#[derive(Debug, Clone)]
struct SlotChoice {
    slot_start: i64,
    slot_end: i64,
    asset_id: Id,
    src_start: i64,
    src_end: i64,
    score: i64,
}

#[derive(Debug, Clone)]
struct BundleAssignment<'a> {
    span: &'a EditableClipSpan<'a>,
    choices: Vec<SlotChoice>,
}

fn subtract_intervals(base: (i64, i64), blocked: &[(i64, i64)]) -> Vec<(i64, i64)> {
    let mut active = vec![base];
    for &(bs, be) in blocked {
        if be <= bs {
            continue;
        }
        let mut next = Vec::new();
        for (as_, ae) in active {
            if be <= as_ || bs >= ae {
                next.push((as_, ae));
            } else {
                if as_ < bs {
                    next.push((as_, bs));
                }
                if be < ae {
                    next.push((be, ae));
                }
            }
        }
        active = next;
    }
    active
}

fn clip_has_transition_or_bleed(c: &Clip) -> bool {
    c.transition_in.is_some()
        || c.transition_out.is_some()
        || c.audio_link.l_cut_offset.num != 0
        || c.audio_link.audio_tail_range.is_some()
        || c.speed_ramp.is_some()
}

fn lock_applies_to_track(lock: &LockEntry, track_id: &str) -> bool {
    lock.scope.track_ids.is_empty() || lock.scope.track_ids.iter().any(|t| t == track_id)
}

fn collect_editable_spans<'a>(
    project: &'a Project,
    intent: &EditIntent,
    fps: Fps,
) -> Result<
    (
        Vec<EditableClipSpan<'a>>,
        Vec<DiagnosticEnvelope>,
        Vec<ManualAlternative>,
    ),
    SolverError,
> {
    let mut spans = Vec::new();
    let mut blocking_diags = Vec::new();
    let mut alternatives = Vec::new();
    let flash_confirmed = intent
        .allowed_properties
        .iter()
        .any(|p| p == "flash_frames");

    let cps_lock_ids: BTreeSet<&str> = project
        .cumulative_protected_set
        .entries
        .iter()
        .map(|e| e.lock_id.as_str())
        .collect();

    for track_id in &intent.target_tracks {
        let mut track_clips: Vec<&Clip> = project
            .timeline
            .clips
            .iter()
            .filter(|c| c.track_id == *track_id)
            .collect();
        track_clips.sort_by_key(|c| {
            (
                to_frame(&c.tl_range.start, fps).unwrap_or(0),
                c.clip_id.clone(),
            )
        });

        // Build locked intervals for this track
        let mut locked_intervals: Vec<(i64, i64, &LockEntry)> = Vec::new();
        for lock in &project.lock_table {
            if lock_applies_to_track(lock, track_id) {
                let ls = to_frame(&lock.scope.tl_range.start, fps)?;
                let le = to_frame(&lock.scope.tl_range.end, fps)?;
                if le > ls {
                    locked_intervals.push((ls, le, lock));
                }
            }
        }

        for ar in &intent.allowed_ranges {
            let ar_s = to_frame(&ar.start, fps)?;
            let ar_e = to_frame(&ar.end, fps)?;
            let blocked_ranges: Vec<(i64, i64)> =
                locked_intervals.iter().map(|(s, e, _)| (*s, *e)).collect();
            let free_ranges = subtract_intervals((ar_s, ar_e), &blocked_ranges);

            if free_ranges.is_empty() {
                let mut violated_ids = Vec::new();
                let mut has_ai_guard = false;
                let mut has_hard = false;
                let mut has_boundary_guard = false;
                for (ls, le, lock) in &locked_intervals {
                    if *ls < ar_e && ar_s < *le {
                        violated_ids.push(lock.lock_id.clone());
                        match lock.strength {
                            LockStrength::AiGuard => has_ai_guard = true,
                            LockStrength::HardLock => has_hard = true,
                        }
                        if lock.lock_code == LockCode::L04
                            && lock.constraints.guard_adjacent_transition
                        {
                            has_boundary_guard = true;
                        }
                    }
                }
                violated_ids.sort();
                violated_ids.dedup();
                let mut d = empty_detail();
                d.at_time = Some(ar.start);
                d.affected_ranges = vec![*ar];
                d.violated_lock_ids = violated_ids.clone();
                if has_boundary_guard && !has_ai_guard {
                    d.boundary_time = Some(ar.start);
                    d.suggested_resolutions = vec!["RESPECT_ADJACENT_TRANSITION_BOUNDARY".into()];
                    blocking_diags.push(make_diag(ConflictCode::BoundaryIntrusion, vec![], None, d));
                } else {
                    if has_ai_guard {
                        d.suggested_resolutions.push("UNLOCK_AI_GUARD_OR_MANUAL_EDIT".into());
                        alternatives.push(ManualAlternative {
                            action_code: "UNLOCK_AI_GUARD".into(),
                            description: "AI_GUARD 잠금을 일시 해제하거나 수동 직접 편집을 사용하세요".into(),
                            target_ids: violated_ids.clone(),
                        });
                    }
                    if has_hard {
                        d.suggested_resolutions.push("RE_SELECT_UNLOCKED_RANGE".into());
                        alternatives.push(ManualAlternative {
                            action_code: "EXTEND_ALLOWED_RANGE".into(),
                            description: "잠금 구간 밖으로 allowed_ranges를 확장하세요".into(),
                            target_ids: violated_ids.clone(),
                        });
                    }
                    blocking_diags.push(make_diag(ConflictCode::LockViolation, vec![], None, d));
                }
                continue;
            }

            for (fs, fe) in free_ranges {
                if !flash_confirmed && (fe - fs) <= 3 {
                    let mut d = empty_detail();
                    d.at_time = Some(frames_t(fs, fps));
                    d.affected_ranges = vec![TimeRange {
                        start: frames_t(fs, fps),
                        end: frames_t(fe, fps),
                    }];
                    d.suggested_resolutions = vec!["WIDEN_RANGE_OR_CONFIRM_FLASH".into()];
                    blocking_diags.push(make_diag(ConflictCode::FlashFrame, vec![], None, d));
                    alternatives.push(ManualAlternative {
                        action_code: "CONFIRM_FLASH_RANGES".into(),
                        description: "3프레임 이하 플래시 컷 허용을 명시 승인하거나 허용 구간을 넓히세요".into(),
                        target_ids: Vec::new(),
                    });
                    continue;
                }

                for clip in &track_clips {
                    let cs = to_frame(&clip.tl_range.start, fps)?;
                    let ce = to_frame(&clip.tl_range.end, fps)?;
                    let os = fs.max(cs);
                    let oe = fe.min(ce);
                    if oe <= os {
                        continue;
                    }

                    // Check if clip itself is protected by any lock or CPS preserve_clip_id
                    let clip_locked_by: Vec<Id> = project
                        .lock_table
                        .iter()
                        .filter(|l| {
                            l.scope.clip_ids.contains(&clip.clip_id)
                                && (l.constraints.preserve_clip_id
                                    || l.strength == LockStrength::HardLock
                                    || l.strength == LockStrength::AiGuard
                                    || cps_lock_ids.contains(l.lock_id.as_str()))
                        })
                        .map(|l| l.lock_id.clone())
                        .collect();
                    if !clip_locked_by.is_empty() {
                        let mut d = empty_detail();
                        d.at_time = Some(frames_t(os, fps));
                        d.violated_lock_ids = clip_locked_by.clone();
                        d.affected_ranges = vec![TimeRange {
                            start: frames_t(os, fps),
                            end: frames_t(oe, fps),
                        }];
                        blocking_diags.push(make_diag(ConflictCode::LockViolation, vec![], None, d));
                        alternatives.push(ManualAlternative {
                            action_code: "PROTECTED_CLIP_ID_LOCK".into(),
                            description: "누적 보호(LOCK-03) 클립은 AI가 교체/분할할 수 없습니다".into(),
                            target_ids: clip_locked_by,
                        });
                        continue;
                    }

                    let req_split_s = os > cs;
                    let req_split_e = oe < ce;

                    // Check <=3f remainder from split
                    if !flash_confirmed
                        && ((req_split_s && (os - cs) <= 3) || (req_split_e && (ce - oe) <= 3))
                    {
                        let mut d = empty_detail();
                        d.at_time = Some(frames_t(os, fps));
                        d.affected_ranges = vec![TimeRange {
                            start: frames_t(os, fps),
                            end: frames_t(oe, fps),
                        }];
                        d.suggested_resolutions = vec!["AVOID_SHORT_SPLIT_REMAINDER".into()];
                        blocking_diags.push(make_diag(ConflictCode::FlashFrame, vec![], None, d));
                        continue;
                    }
                    if !flash_confirmed && (oe - os) <= 3 {
                        let mut d = empty_detail();
                        d.at_time = Some(frames_t(os, fps));
                        d.affected_ranges = vec![TimeRange {
                            start: frames_t(os, fps),
                            end: frames_t(oe, fps),
                        }];
                        blocking_diags.push(make_diag(ConflictCode::FlashFrame, vec![], None, d));
                        continue;
                    }

                    // Check adjacent transition / split dependencies
                    let mut boundary_blocked = false;
                    if req_split_s
                        && !detect_split_dependencies(project, clip, &frames_t(os, fps))
                            .unwrap_or_default()
                            .is_empty()
                    {
                        boundary_blocked = true;
                    }
                    if req_split_e
                        && !detect_split_dependencies(project, clip, &frames_t(oe, fps))
                            .unwrap_or_default()
                            .is_empty()
                    {
                        boundary_blocked = true;
                    }
                    // Also check if clip touches a guard_adjacent_transition lock boundary and carries transitions/bleeds
                    if !boundary_blocked && clip_has_transition_or_bleed(clip) {
                        for (ls, le, lock) in &locked_intervals {
                            if lock.constraints.guard_adjacent_transition
                                && (*le == cs || *ls == ce || (*ls <= ce && cs <= *le))
                            {
                                boundary_blocked = true;
                                let mut d = empty_detail();
                                d.at_time = Some(frames_t(os, fps));
                                d.boundary_time = Some(frames_t(if *le == cs { cs } else { ce }, fps));
                                d.violated_lock_ids = vec![lock.lock_id.clone()];
                                d.suggested_resolutions =
                                    vec!["CLEAR_ADJACENT_TRANSITION_OR_KEEP_CLIP".into()];
                                blocking_diags.push(make_diag(
                                    ConflictCode::BoundaryIntrusion,
                                    vec![],
                                    None,
                                    d,
                                ));
                                break;
                            }
                        }
                    }
                    if boundary_blocked {
                        if blocking_diags.is_empty() {
                            let mut d = empty_detail();
                            d.at_time = Some(frames_t(os, fps));
                            d.boundary_time = Some(frames_t(if req_split_s { os } else { oe }, fps));
                            blocking_diags.push(make_diag(
                                ConflictCode::BoundaryIntrusion,
                                vec![],
                                None,
                                d,
                            ));
                        }
                        continue;
                    }

                    spans.push(EditableClipSpan {
                        track_id: track_id.clone(),
                        orig_clip: clip,
                        span_start: os,
                        span_end: oe,
                        requires_split_start: req_split_s,
                        requires_split_end: req_split_e,
                    });
                }
            }
        }
    }

    Ok((spans, blocking_diags, alternatives))
}

fn choose_slot_role(
    span: &EditableClipSpan<'_>,
    plan: &AbstractHypothesisPlan,
    slot_idx: usize,
) -> (AssetRole, Option<String>) {
    if let Some(orig_role) = span.orig_clip.role_hint {
        if let Some(matching) = plan.slots.iter().find(|s| s.target_role == orig_role) {
            return (matching.target_role, matching.preferred_sub_role.clone());
        }
    }
    let s = &plan.slots[slot_idx % plan.slots.len()];
    (s.target_role, s.preferred_sub_role.clone())
}

fn energy_at_frame(curve: &[crate::stage1::EnergyPoint], frame: i64) -> f64 {
    if curve.is_empty() {
        return 0.5;
    }
    if frame <= curve[0].frame {
        return curve[0].energy_milli as f64 / 1000.0;
    }
    for pair in curve.windows(2) {
        if frame <= pair[1].frame {
            let span = (pair[1].frame - pair[0].frame).max(1) as f64;
            let f = ((frame - pair[0].frame) as f64 / span).clamp(0.0, 1.0);
            let a = pair[0].energy_milli as f64 / 1000.0;
            let b = pair[1].energy_milli as f64 / 1000.0;
            return a * (1.0 - f) + b * f;
        }
    }
    curve.last().map(|p| p.energy_milli as f64 / 1000.0).unwrap_or(0.5)
}

fn choose_energy_cuts(
    valid_beats: &[i64],
    span_start: i64,
    span_end: i64,
    max_internal: usize,
    energy_curve: &[crate::stage1::EnergyPoint],
    energy_strength_milli: u16,
) -> Vec<i64> {
    if max_internal == 0 || valid_beats.is_empty() || energy_curve.is_empty() {
        return Vec::new();
    }
    let strength = energy_strength_milli as f64 / 1000.0;
    if strength <= 0.0 {
        return Vec::new();
    }
    let span = (span_end - span_start).max(1) as f64;
    let base = span / (max_internal as f64 + 1.0);
    let mut chosen = Vec::new();
    let mut last = span_start;
    for &beat in valid_beats {
        if chosen.len() >= max_internal {
            break;
        }
        let energy = energy_at_frame(energy_curve, beat);
        let factor = 1.0 + strength * (0.5 - energy) * 1.5;
        let target = (base * factor).max(MIN_CUT_FRAMES as f64);
        if (beat - last) as f64 >= target && (span_end - beat) >= MIN_CUT_FRAMES {
            chosen.push(beat);
            last = beat;
        }
    }
    chosen
}

fn generate_cut_partitions(
    span: &EditableClipSpan<'_>,
    plan: &AbstractHypothesisPlan,
    beats_in_span: &[i64],
    internal_cuts_allowed: bool,
    max_segment_dur_for_role: i64,
    slot_role: AssetRole,
    preferred_sub_role: Option<String>,
    energy_curve: &[crate::stage1::EnergyPoint],
    energy_strength_milli: u16,
) -> Vec<Vec<CutSlot>> {
    let s = span.span_start;
    let e = span.span_end;
    let total = e - s;
    let mut partitions: Vec<Vec<CutSlot>> = Vec::new();

    let mk_slots = |cuts: &[i64]| -> Option<Vec<CutSlot>> {
        let mut pts = Vec::with_capacity(cuts.len() + 2);
        pts.push(s);
        for &c in cuts {
            if c > s && c < e {
                pts.push(c);
            }
        }
        pts.push(e);
        pts.sort_unstable();
        pts.dedup();
        let mut out = Vec::with_capacity(pts.len() - 1);
        for w in pts.windows(2) {
            if w[1] - w[0] < MIN_CUT_FRAMES {
                return None;
            }
            out.push(CutSlot {
                start: w[0],
                end: w[1],
                role: slot_role,
                preferred_sub_role: preferred_sub_role.clone(),
            });
        }
        Some(out)
    };

    let mut valid_beats: Vec<i64> = beats_in_span
        .iter()
        .copied()
        .filter(|&b| b - s >= MIN_CUT_FRAMES && e - b >= MIN_CUT_FRAMES)
        .collect();
    if valid_beats.is_empty() && !energy_curve.is_empty() {
        // Energy-only solve (beat_sync off) may not inject beat markers; use
        // the mapped energy curve frames as cut candidates instead.
        valid_beats = energy_curve
            .iter()
            .map(|p| p.frame)
            .filter(|&b| b - s >= MIN_CUT_FRAMES && e - b >= MIN_CUT_FRAMES)
            .collect();
        valid_beats.sort_unstable();
        valid_beats.dedup();
    }

    let want_dynamic = matches!(
        plan.priority_mode,
        HypothesisPriorityMode::BeatDynamicEnergy | HypothesisPriorityMode::ReactionSnappy
    );

    if internal_cuts_allowed && total >= MIN_CUT_FRAMES * 2 {
        if want_dynamic {
            // 1. Multi-beat dynamic partition first (up to max_cuts_hint)
            if !valid_beats.is_empty() {
                let max_cuts = plan.slots.iter().map(|sl| sl.max_cuts_hint).max().unwrap_or(3) as usize;
                let max_internal = max_cuts.saturating_sub(1).max(1);
                let energy_chosen = choose_energy_cuts(
                    &valid_beats,
                    s,
                    e,
                    max_internal,
                    energy_curve,
                    energy_strength_milli,
                );
                if !energy_chosen.is_empty() {
                    if let Some(p) = mk_slots(&energy_chosen) {
                        partitions.push(p);
                    }
                }
                let step = (valid_beats.len() / max_internal).max(1);
                let chosen: Vec<i64> = valid_beats
                    .iter()
                    .step_by(step)
                    .take(max_internal)
                    .copied()
                    .collect();
                if let Some(p) = mk_slots(&chosen) {
                    partitions.push(p);
                }
                // Single beat near center
                let mid = (s + e) / 2;
                let nearest_beat = *valid_beats
                    .iter()
                    .min_by_key(|&&b| ((b - mid).abs(), b))
                    .unwrap();
                if let Some(p) = mk_slots(&[nearest_beat]) {
                    partitions.push(p);
                }
            }
            // Midpoint split if beats absent or long clip
            if total >= 24 {
                let mid = (s + e) / 2;
                if let Some(p) = mk_slots(&[mid]) {
                    partitions.push(p);
                }
            }
            // Also 1-cut fallback
            if total <= max_segment_dur_for_role {
                if let Some(p) = mk_slots(&[]) {
                    partitions.push(p);
                }
            }
        } else {
            // Hypothesis A: Prefer 1-cut (if fits max segment dur) or minimal beat split
            if total <= max_segment_dur_for_role {
                if let Some(p) = mk_slots(&[]) {
                    partitions.push(p);
                }
            }
            if !valid_beats.is_empty() {
                let mid = (s + e) / 2;
                let nearest_beat = *valid_beats
                    .iter()
                    .min_by_key(|&&b| ((b - mid).abs(), b))
                    .unwrap();
                if let Some(p) = mk_slots(&[nearest_beat]) {
                    partitions.push(p);
                }
            }
            if total >= 24 && (total > max_segment_dur_for_role || valid_beats.is_empty()) {
                let mid = (s + e) / 2;
                if let Some(p) = mk_slots(&[mid]) {
                    partitions.push(p);
                }
            }
            // If even midpoint split exceeds max_segment_dur_for_role, subdivide evenly into >= MIN_CUT_FRAMES chunks
            if max_segment_dur_for_role >= MIN_CUT_FRAMES && total > max_segment_dur_for_role {
                let n_parts = (total + max_segment_dur_for_role - 1) / max_segment_dur_for_role;
                if n_parts >= 2 && total / n_parts >= MIN_CUT_FRAMES {
                    let step = total / n_parts;
                    let cuts: Vec<i64> = (1..n_parts).map(|k| s + k * step).collect();
                    if let Some(p) = mk_slots(&cuts) {
                        partitions.push(p);
                    }
                }
            }
        }
    } else if let Some(p) = mk_slots(&[]) {
        partitions.push(p);
    }

    if partitions.is_empty()
        && let Some(p) = mk_slots(&[])
    {
        partitions.push(p);
    }

    // Deduplicate while preserving deterministic priority order
    let mut seen = BTreeSet::new();
    partitions.retain(|p| {
        let key: Vec<(i64, i64)> = p.iter().map(|c| (c.start, c.end)).collect();
        seen.insert(key)
    });
    partitions
}

fn check_anchor_drift(
    asset_anchors: Option<&[(&VocalSyncAnchor, i64, i64)]>,
    slot_s: i64,
    slot_e: i64,
    src_start: i64,
) -> Option<(i64, i64, Id)> {
    let anchors = asset_anchors?;
    for (anc, src_f, song_f) in anchors {
        if *song_f >= slot_s && *song_f < slot_e {
            let actual_tl = slot_s + (*src_f - src_start);
            let drift = actual_tl - *song_f;
            let tol = anc.quality_tolerance_frames as i64;
            if anc.verified_by == VerifiedBy::Human && drift.abs() > tol {
                return Some((drift, tol, anc.anchor_id.clone()));
            }
        }
    }
    None
}

#[allow(clippy::too_many_arguments)]
fn build_slot_candidates(
    slot: &CutSlot,
    orig_clip: &Clip,
    plan: &AbstractHypothesisPlan,
    segs_by_role: &BTreeMap<AssetRole, Vec<&EligibleSegment>>,
    anchors_by_asset: &BTreeMap<&str, Vec<(&VocalSyncAnchor, i64, i64)>>,
    beat_frames: &BTreeSet<i64>,
    avoid_choices: &BTreeSet<(i64, i64, &str, i64)>,
    fps: Fps,
    excluded_out: &mut Vec<RejectedCandidateTrace>,
) -> (Vec<SlotChoice>, Option<(ConflictCode, i64, Option<i64>, Option<i64>)>) {
    const MAX_SLOT_CANDIDATES: usize = 12;

    let dur = slot.end - slot.start;
    let Some(role_segs) = segs_by_role.get(&slot.role) else {
        return (
            Vec::new(),
            Some((ConflictCode::SourceShortage, dur, Some(dur), None)),
        );
    };

    let orig_src_s = to_frame(&orig_clip.src_range.start, fps).unwrap_or(0);
    let orig_tl_s = to_frame(&orig_clip.tl_range.start, fps).unwrap_or(0);
    let orig_equiv_src_s = orig_src_s + (slot.start - orig_tl_s);

    let start_on_beat_bonus: i64 = if beat_frames.contains(&slot.start) {
        match plan.priority_mode {
            HypothesisPriorityMode::BeatDynamicEnergy
            | HypothesisPriorityMode::ReactionSnappy => 2_500,
            _ => 1_200,
        }
    } else {
        0
    };
    let pref_sr = slot.preferred_sub_role.as_deref();
    let has_anchors = !anchors_by_asset.is_empty();
    let has_avoid = !avoid_choices.is_empty();

    let cmp_cand = |a: &(i64, usize, i64), b: &(i64, usize, i64)| {
        b.0.cmp(&a.0)
            .then_with(|| role_segs[a.1].asset_id.cmp(&role_segs[b.1].asset_id))
            .then_with(|| a.2.cmp(&b.2))
            .then_with(|| a.1.cmp(&b.1))
    };

    let mut top: Vec<(i64, usize, i64)> = Vec::with_capacity(MAX_SLOT_CANDIDATES + 1);
    let mut offsets: Vec<i64> = Vec::with_capacity(4);
    let mut best_shortage: Option<i64> = None;
    let mut sync_drift_err: Option<i64> = None;

    for (seg_idx, seg) in role_segs.iter().enumerate() {
        if seg.duration_frames < dur {
            let short = dur - seg.duration_frames;
            best_shortage = Some(best_shortage.map_or(short, |prev| prev.min(short)));
            excluded_out.push(RejectedCandidateTrace {
                candidate_id: format!("cand_{}_{}_{}", seg.asset_id, slot.start, slot.end),
                hypothesis_id: plan.hypothesis_id.clone(),
                slot_tl_range: TimeRange {
                    start: frames_t(slot.start, fps),
                    end: frames_t(slot.end, fps),
                },
                asset_id: Some(seg.asset_id.clone()),
                conflict_code: ConflictCode::SourceShortage,
                violated_lock_ids: Vec::new(),
                shortage_frames: Some(short),
                signed_drift_frames: None,
                reason: format!("segment {}f shorter than required {}f", seg.duration_frames, dur),
            });
            continue;
        }

        let max_src_s = seg.src_end_frame - dur;
        offsets.clear();
        offsets.push(seg.src_start_frame);

        let asset_anchors = if has_anchors {
            anchors_by_asset.get(seg.asset_id.as_str()).map(Vec::as_slice)
        } else {
            None
        };
        if let Some(ancs) = asset_anchors {
            for (_anc, src_f, song_f) in ancs {
                if *song_f >= slot.start && *song_f < slot.end {
                    let aligned = *src_f - (*song_f - slot.start);
                    if aligned >= seg.src_start_frame && aligned <= max_src_s {
                        offsets.push(aligned);
                    }
                }
            }
        }
        let slack = max_src_s - seg.src_start_frame;
        if slack >= 20 {
            offsets.push(seg.src_start_frame + (slack / 3).max(10));
        }
        if slack >= 40 {
            offsets.push(seg.src_start_frame + (slack * 2) / 3);
        } else if slack > 0 {
            offsets.push(max_src_s);
        }
        offsets.sort_unstable();
        offsets.dedup();

        let mut base_score: i64 = 1_000 + start_on_beat_bonus;
        if seg.human_verified {
            base_score += 400;
        }
        if let Some(psr) = pref_sr
            && seg.sub_role.as_deref() == Some(psr)
        {
            base_score += 600;
        }
        let same_as_orig_asset = seg.asset_id == orig_clip.asset_id;
        if !same_as_orig_asset {
            base_score += 2_500;
        }

        for &src_s in &offsets {
            if let Some((drift, tol, anc_id)) =
                check_anchor_drift(asset_anchors, slot.start, slot.end, src_s)
            {
                sync_drift_err = Some(sync_drift_err.map_or(drift, |prev| {
                    if drift.abs() < prev.abs() { drift } else { prev }
                }));
                excluded_out.push(RejectedCandidateTrace {
                    candidate_id: format!("cand_{}_{}_{}_{}", seg.asset_id, src_s, slot.start, slot.end),
                    hypothesis_id: plan.hypothesis_id.clone(),
                    slot_tl_range: TimeRange {
                        start: frames_t(slot.start, fps),
                        end: frames_t(slot.end, fps),
                    },
                    asset_id: Some(seg.asset_id.clone()),
                    conflict_code: ConflictCode::SyncDrift,
                    violated_lock_ids: Vec::new(),
                    shortage_frames: None,
                    signed_drift_frames: Some(drift),
                    reason: format!("anchor {anc_id} drift {drift}f exceeds tolerance ±{tol}f"),
                });
                continue;
            }

            let mut score = base_score;
            if let Some(ancs) = asset_anchors {
                for (_anc, src_f, song_f) in ancs {
                    if *song_f >= slot.start && *song_f < slot.end {
                        let actual_tl = slot.start + (*src_f - src_s);
                        if (actual_tl - *song_f).abs() <= 2 {
                            score += match plan.priority_mode {
                                HypothesisPriorityMode::VocalAnchorPriority
                                | HypothesisPriorityMode::ReactionHold => 8_000,
                                _ => 3_000,
                            };
                        }
                    }
                }
            }
            if same_as_orig_asset {
                if src_s != orig_equiv_src_s {
                    score += 900;
                } else {
                    score -= 1_200;
                }
            }

            // Hypothesis B actively contrasts against Hypothesis A's choices
            if has_avoid {
                if avoid_choices.contains(&(slot.start, slot.end, seg.asset_id.as_str(), src_s)) {
                    score -= 9_000;
                } else {
                    score += 4_000;
                }
            }

            let cand = (score, seg_idx, src_s);
            if top.len() == MAX_SLOT_CANDIDATES {
                let worst = &top[MAX_SLOT_CANDIDATES - 1];
                if score < worst.0
                    || (score == worst.0 && cmp_cand(&cand, worst) != std::cmp::Ordering::Less)
                {
                    continue;
                }
            }
            let pos = top.partition_point(|x| cmp_cand(x, &cand) == std::cmp::Ordering::Less);
            top.insert(pos, cand);
            if top.len() > MAX_SLOT_CANDIDATES {
                top.pop();
            }
        }
    }

    let candidates: Vec<SlotChoice> = top
        .into_iter()
        .map(|(score, seg_idx, src_s)| SlotChoice {
            slot_start: slot.start,
            slot_end: slot.end,
            asset_id: role_segs[seg_idx].asset_id.clone(),
            src_start: src_s,
            src_end: src_s + dur,
            score,
        })
        .collect();

    if candidates.is_empty() {
        if let Some(drift) = sync_drift_err {
            return (
                candidates,
                Some((ConflictCode::SyncDrift, 0, None, Some(drift))),
            );
        }
        return (
            candidates,
            Some((
                ConflictCode::SourceShortage,
                best_shortage.unwrap_or(dur),
                Some(best_shortage.unwrap_or(dur)),
                None,
            )),
        );
    }

    (candidates, None)
}

#[allow(clippy::too_many_arguments)]
fn search_plan_dfs(
    slot_cands: &[Vec<SlotChoice>],
    idx: usize,
    prev_asset: Option<&str>,
    cur_score: i64,
    cur_choices: &mut Vec<SlotChoice>,
    best_score: &mut i64,
    best_choices: &mut Option<Vec<SlotChoice>>,
    nodes_visited: &mut usize,
    node_budget: usize,
    total_distinct_assets: usize,
) {
    if *nodes_visited >= node_budget {
        return;
    }
    *nodes_visited += 1;

    if idx == slot_cands.len() {
        if cur_score > *best_score {
            *best_score = cur_score;
            *best_choices = Some(cur_choices.clone());
        }
        return;
    }

    // Upper-bound pruning
    let max_rem: i64 = slot_cands[idx..]
        .iter()
        .map(|c| c.first().map_or(0, |x| x.score.max(0)))
        .sum();
    if cur_score + max_rem <= *best_score {
        return;
    }

    for cand in &slot_cands[idx] {
        // Forbid consecutive identical asset in multi-cut partitions when multiple assets exist
        // or when a single clip was split into adjacent cuts (prevents jump cuts & fake 58f fill)
        if prev_asset == Some(cand.asset_id.as_str()) && slot_cands.len() > 1 {
            if total_distinct_assets > 1 || slot_cands.len() >= 2 {
                continue;
            }
        }
        cur_choices.push(cand.clone());
        search_plan_dfs(
            slot_cands,
            idx + 1,
            Some(cand.asset_id.as_str()),
            cur_score + cand.score,
            cur_choices,
            best_score,
            best_choices,
            nodes_visited,
            node_budget,
            total_distinct_assets,
        );
        cur_choices.pop();
    }
}

fn next_unique_id(
    id_seq: &mut usize,
    existing: &mut BTreeSet<String>,
    prefix: &str,
    intent_id: &str,
    hyp_tag: &str,
) -> String {
    loop {
        *id_seq += 1;
        let cand = format!("{prefix}_{intent_id}_{hyp_tag}_{:04}", *id_seq);
        if existing.insert(cand.clone()) {
            return cand;
        }
    }
}

fn materialize_branch(
    project: &Project,
    intent: &EditIntent,
    plan: &AbstractHypothesisPlan,
    hyp_tag: &str,
    assignments: &[BundleAssignment<'_>],
    fps: Fps,
) -> CandidateBranch {
    let mut existing_clips: BTreeSet<String> = project
        .timeline
        .clips
        .iter()
        .map(|c| c.clip_id.clone())
        .collect();
    let mut existing_locks: BTreeSet<String> = project
        .lock_table
        .iter()
        .map(|l| l.lock_id.clone())
        .collect();

    let mut id_seq = 0usize;

    let embedded_muted = !project.timeline.sequence.output_policy.embedded_audio_allowed;
    let mut bundles = Vec::with_capacity(assignments.len());

    for (b_idx, ba) in assignments.iter().enumerate() {
        let span = ba.span;
        let mut ops = Vec::new();
        let mut requires_split_at = Vec::new();
        let mut cur_target = span.orig_clip.clip_id.clone();

        if span.requires_split_start {
            let st = frames_t(span.span_start, fps);
            requires_split_at.push(st);
            let l_id = next_unique_id(
                &mut id_seq,
                &mut existing_clips,
                "clp_pres_l",
                &intent.intent_id,
                hyp_tag,
            );
            let r_id = next_unique_id(
                &mut id_seq,
                &mut existing_clips,
                "clp_edit_m",
                &intent.intent_id,
                hyp_tag,
            );
            id_seq += 1;
            ops.push(EditOp {
                op_id: format!("op_{hyp_tag}_{b_idx:03}_{id_seq:04}"),
                op_type: OpType::SplitClip,
                target_clip_id: cur_target.clone(),
                split_time: Some(st),
                resulting_clip_ids: vec![l_id, r_id.clone()],
                new_clip_id: None,
                new_asset_id: None,
                new_src_range: None,
                new_speed: None,
                new_audio_muted: None,
                reason: format!("allowed_range start split at {}", span.span_start),
            });
            cur_target = r_id;
        }

        if span.requires_split_end {
            let et = frames_t(span.span_end, fps);
            requires_split_at.push(et);
            let l_id = next_unique_id(
                &mut id_seq,
                &mut existing_clips,
                "clp_edit_e",
                &intent.intent_id,
                hyp_tag,
            );
            let r_id = next_unique_id(
                &mut id_seq,
                &mut existing_clips,
                "clp_pres_r",
                &intent.intent_id,
                hyp_tag,
            );
            id_seq += 1;
            ops.push(EditOp {
                op_id: format!("op_{hyp_tag}_{b_idx:03}_{id_seq:04}"),
                op_type: OpType::SplitClip,
                target_clip_id: cur_target.clone(),
                split_time: Some(et),
                resulting_clip_ids: vec![l_id.clone(), r_id],
                new_clip_id: None,
                new_asset_id: None,
                new_src_range: None,
                new_speed: None,
                new_audio_muted: None,
                reason: format!("allowed_range end split at {}", span.span_end),
            });
            cur_target = l_id;
        }

        for (c_idx, ch) in ba.choices.iter().enumerate() {
            if c_idx + 1 < ba.choices.len() {
                let cut_t = frames_t(ch.slot_end, fps);
                requires_split_at.push(cut_t);
                let l_id = next_unique_id(
                    &mut id_seq,
                    &mut existing_clips,
                    "clp_sub_l",
                    &intent.intent_id,
                    hyp_tag,
                );
                let r_id = next_unique_id(
                    &mut id_seq,
                    &mut existing_clips,
                    "clp_sub_r",
                    &intent.intent_id,
                    hyp_tag,
                );
                id_seq += 1;
                ops.push(EditOp {
                    op_id: format!("op_{hyp_tag}_{b_idx:03}_{id_seq:04}"),
                    op_type: OpType::SplitClip,
                    target_clip_id: cur_target.clone(),
                    split_time: Some(cut_t),
                    resulting_clip_ids: vec![l_id.clone(), r_id.clone()],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: format!("{} cut split at {}", plan.hypothesis_id, ch.slot_end),
                });
                let rep_id = next_unique_id(
                    &mut id_seq,
                    &mut existing_clips,
                    "clp_cand",
                    &intent.intent_id,
                    hyp_tag,
                );
                id_seq += 1;
                ops.push(EditOp {
                    op_id: format!("op_{hyp_tag}_{b_idx:03}_{id_seq:04}"),
                    op_type: OpType::ReplaceClip,
                    target_clip_id: l_id,
                    split_time: None,
                    resulting_clip_ids: Vec::new(),
                    new_clip_id: Some(rep_id),
                    new_asset_id: Some(ch.asset_id.clone()),
                    new_src_range: Some(TimeRange {
                        start: frames_t(ch.src_start, fps),
                        end: frames_t(ch.src_end, fps),
                    }),
                    new_speed: Some(Speed::ONE),
                    new_audio_muted: Some(embedded_muted),
                    reason: format!("{}: {}[{}, {})", plan.label, ch.asset_id, ch.src_start, ch.src_end),
                });
                cur_target = r_id;
            } else {
                let rep_id = next_unique_id(
                    &mut id_seq,
                    &mut existing_clips,
                    "clp_cand",
                    &intent.intent_id,
                    hyp_tag,
                );
                id_seq += 1;
                ops.push(EditOp {
                    op_id: format!("op_{hyp_tag}_{b_idx:03}_{id_seq:04}"),
                    op_type: OpType::ReplaceClip,
                    target_clip_id: cur_target.clone(),
                    split_time: None,
                    resulting_clip_ids: Vec::new(),
                    new_clip_id: Some(rep_id),
                    new_asset_id: Some(ch.asset_id.clone()),
                    new_src_range: Some(TimeRange {
                        start: frames_t(ch.src_start, fps),
                        end: frames_t(ch.src_end, fps),
                    }),
                    new_speed: Some(Speed::ONE),
                    new_audio_muted: Some(embedded_muted),
                    reason: format!("{}: {}[{}, {})", plan.label, ch.asset_id, ch.src_start, ch.src_end),
                });
            }
        }

        let tl_range = TimeRange {
            start: frames_t(span.span_start, fps),
            end: frames_t(span.span_end, fps),
        };
        let auto_lock = AutoLock {
            lock_id: next_unique_id(
                &mut id_seq,
                &mut existing_locks,
                "lck_ai",
                &intent.intent_id,
                hyp_tag,
            ),
            lock_code: LockCode::L03,
            lock_type: LockType::VisualSelection,
            strength: LockStrength::AiGuard,
            tl_range,
            guard_adjacent_transition: true,
            guard_audio_overlap: true,
            guard_speed_ramp: true,
        };

        bundles.push(ReviewBundle {
            bundle_id: format!("bnd_{}_{hyp_tag}_{b_idx:03}", intent.intent_id),
            tl_range,
            requires_split_at,
            cross_boundary_dependencies: Vec::new(),
            new_short_fragments_le_3f: Vec::new(),
            ops,
            auto_locks_on_accept: vec![auto_lock],
            dependencies: Vec::new(),
            decision: Decision::Undecided,
        });
    }

    CandidateBranch {
        branch_id: format!("br_{}_{hyp_tag}", intent.intent_id),
        intent_id: intent.intent_id.clone(),
        parent_rev: project.current_rev,
        hypothesis_label: plan.label.clone(),
        status: BranchStatus::Ready,
        available_for_redo: false,
        bundles,
        rejection_log: Vec::new(),
    }
}

/// Builds a semantically equivalent verification view of `before` containing the exact
/// `timeline`, `lock_table`, `cumulative_protected_set`, and all referenced (or malformed/duplicate)
/// assets while omitting unreferenced pool assets and `segment_tags`.
///
/// `apply_bundles_on_clone`, `LockEngine`, `DiffEngine`, `state_hash`, and `frame_map_hash` never
/// read `segment_tags`, and only inspect assets referenced by clips, branch ops, or vocal anchors
/// (plus duration/duplicate validation in `validate_project`).
fn compact_verification_project(before: &Project, branch: &CandidateBranch) -> Project {
    let mut needed_assets: BTreeSet<&str> = BTreeSet::new();
    for c in &before.timeline.clips {
        needed_assets.insert(c.asset_id.as_str());
    }
    for b in &branch.bundles {
        for op in &b.ops {
            if let Some(aid) = &op.new_asset_id {
                needed_assets.insert(aid.as_str());
            }
        }
    }
    for anc in &before.timeline.markers.vocal_sync_anchors {
        needed_assets.insert(anc.asset_id.as_str());
    }

    let mut seen_ids: BTreeSet<&str> = BTreeSet::new();
    let mut duplicate_ids: BTreeSet<&str> = BTreeSet::new();
    for a in &before.assets {
        if !seen_ids.insert(a.asset_id.as_str()) {
            duplicate_ids.insert(a.asset_id.as_str());
        }
    }

    let mut assets = Vec::with_capacity(needed_assets.len() + duplicate_ids.len());
    for a in &before.assets {
        let keep = needed_assets.contains(a.asset_id.as_str())
            || duplicate_ids.contains(a.asset_id.as_str())
            || a.duration.num <= 0
            || a.source_start.add(&a.duration).is_err();
        if keep {
            assets.push(a.clone());
        }
    }

    Project {
        schema_version: before.schema_version.clone(),
        project_id: before.project_id.clone(),
        current_rev: before.current_rev,
        audit_seq: before.audit_seq,
        active_branch_id: before.active_branch_id.clone(),
        marker_layer: before.marker_layer.clone(),
        assets,
        segment_tags: Vec::new(),
        timeline: before.timeline.clone(),
        lock_table: before.lock_table.clone(),
        cumulative_protected_set: before.cumulative_protected_set.clone(),
    }
}

pub fn verify_branch_on_clone(
    before: &Project,
    intent: &EditIntent,
    branch: &CandidateBranch,
) -> Result<(BranchVerificationSummary, Option<Vec<DiagnosticEnvelope>>), SolverError> {
    let compact = compact_verification_project(before, branch);
    let selected: Vec<Id> = branch.bundles.iter().map(|b| b.bundle_id.clone()).collect();
    let ph = payload_hash(branch, &selected, &[])
        .map_err(|e| SolverError::Core(format!("payload_hash: {e}")))?;
    let req = ApplyRequest {
        request_id: format!("req_verify_{}", branch.branch_id),
        idempotency_key: format!("idem_verify_{}", branch.branch_id),
        project_id: compact.project_id.clone(),
        intent_id: intent.intent_id.clone(),
        base_rev: compact.current_rev,
        branch_id: branch.branch_id.clone(),
        selected_bundle_ids: selected,
        explicit_flash_confirm_ranges: Vec::new(),
        payload_hash: ph,
        approval_source: ApprovalSource::CliHuman,
    };

    let mut outcome =
        apply_bundles_on_clone(&compact, intent, branch, &req, compact.current_rev + 1)
            .map_err(|e| SolverError::Core(format!("apply_bundles_on_clone: {e}")))?;
    if compact.assets.len() < before.assets.len()
        && matches!(
            &outcome,
            ApplySimOutcome::Rejected { diagnostics, .. }
                if diagnostics
                    .iter()
                    .any(|d| d.diagnostic.primary_code == ConflictCode::SourceShortage)
        )
    {
        outcome = apply_bundles_on_clone(before, intent, branch, &req, before.current_rev + 1)
            .map_err(|e| SolverError::Core(format!("apply_bundles_on_clone: {e}")))?;
    }

    let after = match outcome {
        ApplySimOutcome::Ready { after, .. } => after,
        ApplySimOutcome::Pending { diagnostics, .. }
        | ApplySimOutcome::Rejected { diagnostics, .. } => {
            let dummy_diff = DiffEngine::diff(&compact, &compact, &intent.allowed_ranges, &[])
                .map_err(|e| SolverError::Core(format!("diff: {e}")))?;
            return Ok((
                BranchVerificationSummary {
                    branch_id: branch.branch_id.clone(),
                    hypothesis_label: branch.hypothesis_label.clone(),
                    frame_map_hash: frame_map_hash(&compact)
                        .map_err(|e| SolverError::Core(e.to_string()))?,
                    state_hash_after: state_hash(&compact)
                        .map_err(|e| SolverError::Core(e.to_string()))?,
                    all_15_invariants_clean: false,
                    individual_bundle_apply_ok: false,
                    bundle_count: branch.bundles.len(),
                    total_cuts: branch
                        .bundles
                        .iter()
                        .map(|b| b.ops.iter().filter(|o| o.op_type == OpType::ReplaceClip).count())
                        .sum(),
                    diff_report: dummy_diff,
                },
                Some(diagnostics),
            ));
        }
    };

    let diff_report =
        DiffEngine::diff_with_confirmations(&compact, &after, &intent.allowed_ranges, &[], &[])
            .map_err(|e| SolverError::Core(format!("DiffEngine: {e}")))?;
    let inv_clean = all_15_invariants_clean(&diff_report.invariants_check)
        && diff_report.first_mismatch.is_none();

    let individual_ok = if branch.bundles.len() <= 1 {
        // Full apply above already simulated the lone bundle identically on `compact`.
        true
    } else {
        let mut ok = true;
        for b in &branch.bundles {
            let single_sel = vec![b.bundle_id.clone()];
            let single_ph = payload_hash(branch, &single_sel, &[])
                .map_err(|e| SolverError::Core(format!("single payload_hash: {e}")))?;
            let single_req = ApplyRequest {
                request_id: format!("req_single_{}", b.bundle_id),
                idempotency_key: format!("idem_single_{}", b.bundle_id),
                project_id: compact.project_id.clone(),
                intent_id: intent.intent_id.clone(),
                base_rev: compact.current_rev,
                branch_id: branch.branch_id.clone(),
                selected_bundle_ids: single_sel,
                explicit_flash_confirm_ranges: Vec::new(),
                payload_hash: single_ph,
                approval_source: ApprovalSource::CliHuman,
            };
            let s_out = apply_bundles_on_clone(
                &compact,
                intent,
                branch,
                &single_req,
                compact.current_rev + 1,
            )
            .map_err(|e| SolverError::Core(format!("single apply: {e}")))?;
            if !matches!(s_out, ApplySimOutcome::Ready { .. }) {
                ok = false;
                break;
            }
        }
        ok
    };

    let fm_after =
        frame_map_hash(&after).map_err(|e| SolverError::Core(format!("frame_map_hash: {e}")))?;
    let st_after = state_hash(&after).map_err(|e| SolverError::Core(format!("state_hash: {e}")))?;
    let total_cuts = branch
        .bundles
        .iter()
        .map(|b| b.ops.iter().filter(|o| o.op_type == OpType::ReplaceClip).count())
        .sum();

    Ok((
        BranchVerificationSummary {
            branch_id: branch.branch_id.clone(),
            hypothesis_label: branch.hypothesis_label.clone(),
            frame_map_hash: fm_after,
            state_hash_after: st_after,
            all_15_invariants_clean: inv_clean,
            individual_bundle_apply_ok: individual_ok,
            bundle_count: branch.bundles.len(),
            total_cuts,
            diff_report,
        },
        None,
    ))
}

#[allow(clippy::too_many_arguments)]
fn eval_partition_for_span(
    part: &[CutSlot],
    span: &EditableClipSpan<'_>,
    plan: &AbstractHypothesisPlan,
    segs_by_role: &BTreeMap<AssetRole, Vec<&EligibleSegment>>,
    anchors_by_asset: &BTreeMap<&str, Vec<(&VocalSyncAnchor, i64, i64)>>,
    beat_frames: &BTreeSet<i64>,
    avoid_choices: &BTreeSet<(i64, i64, &str, i64)>,
    fps: Fps,
    node_budget: usize,
    distinct_assets: usize,
    excluded_out: &mut Vec<RejectedCandidateTrace>,
) -> Result<Vec<SlotChoice>, Option<DiagnosticEnvelope>> {
    let mut slot_cands = Vec::with_capacity(part.len());
    for cut in part {
        let (cands, err) = build_slot_candidates(
            cut,
            span.orig_clip,
            plan,
            segs_by_role,
            anchors_by_asset,
            beat_frames,
            avoid_choices,
            fps,
            excluded_out,
        );
        if let Some((code, short, short_opt, drift_opt)) = err {
            let mut d = empty_detail();
            d.at_time = Some(frames_t(span.span_start, fps));
            d.affected_ranges = vec![TimeRange {
                start: frames_t(span.span_start, fps),
                end: frames_t(span.span_end, fps),
            }];
            d.shortage_frames = short_opt.or(if short > 0 { Some(short) } else { None });
            if code == ConflictCode::SourceShortage {
                d.suggested_resolutions = vec!["ADD_LONGER_ELIGIBLE_TAKE".into()];
            } else if code == ConflictCode::SyncDrift {
                d.suggested_resolutions = vec!["REALIGN_VOCAL_ANCHOR_OR_ALT_TAKE".into()];
            }
            return Err(Some(make_diag(code, vec![], drift_opt, d)));
        }
        slot_cands.push(cands);
    }

    let mut best_score = i64::MIN;
    let mut best_choices = None;
    let mut cur_choices = Vec::with_capacity(slot_cands.len());
    let mut nodes = 0usize;
    search_plan_dfs(
        &slot_cands,
        0,
        None,
        0,
        &mut cur_choices,
        &mut best_score,
        &mut best_choices,
        &mut nodes,
        node_budget,
        distinct_assets,
    );
    match best_choices {
        Some(choices) => Ok(choices),
        None => Err(None),
    }
}

#[allow(clippy::too_many_arguments)]
fn evaluate_combo_candidate<'a>(
    project: &Project,
    intent: &EditIntent,
    plan: &AbstractHypothesisPlan,
    hyp_tag: &str,
    spans: &[EditableClipSpan<'a>],
    primary_choices: &[Vec<SlotChoice>],
    override_span: Option<(usize, &[SlotChoice])>,
    forbidden_fm_hash: Option<&str>,
    before_fm_hash: Option<&str>,
    fps: Fps,
    last_failure_diag: &mut Option<DiagnosticEnvelope>,
    fallback_identity_branch: &mut Option<(
        CandidateBranch,
        BranchVerificationSummary,
        Vec<SlotChoice>,
    )>,
    blocked_by_contrast_hash: &mut bool,
) -> Result<Option<(CandidateBranch, BranchVerificationSummary, Vec<SlotChoice>)>, SolverError> {
    let mut assignments = Vec::with_capacity(spans.len());
    let mut flat_choices = Vec::new();
    for (si, span) in spans.iter().enumerate() {
        let chs: &[SlotChoice] = match override_span {
            Some((osi, alt)) if osi == si => alt,
            _ => primary_choices[si].as_slice(),
        };
        flat_choices.extend(chs.iter().cloned());
        assignments.push(BundleAssignment {
            span,
            choices: chs.to_vec(),
        });
    }

    let branch = materialize_branch(project, intent, plan, hyp_tag, &assignments, fps);
    let (ver, rej_diags) = verify_branch_on_clone(project, intent, &branch)?;
    if let Some(diags) = rej_diags {
        *last_failure_diag = diags.into_iter().next();
        return Ok(None);
    }
    if !ver.all_15_invariants_clean {
        *last_failure_diag = Some(invariant_failure_diagnostic(
            &ver.diff_report.invariants_check,
            ver.diff_report.first_mismatch.is_some(),
            intent,
        ));
        return Ok(None);
    }
    if let Some(f_hash) = forbidden_fm_hash
        && ver.frame_map_hash == f_hash
    {
        *blocked_by_contrast_hash = true;
        return Ok(None);
    }
    // Prefer a branch that changes frame_map_hash when alternatives exist,
    // but retain the first valid verified identity branch so single-feasible
    // intents (e.g. IMP-20) still emit SingleSolution + blockers instead of NoSolution.
    if let Some(b_hash) = before_fm_hash
        && ver.frame_map_hash == b_hash
    {
        if fallback_identity_branch.is_none() {
            *fallback_identity_branch = Some((branch, ver, flat_choices));
        }
        return Ok(None);
    }
    Ok(Some((branch, ver, flat_choices)))
}

#[allow(clippy::too_many_arguments)]
fn solve_single_hypothesis<'a>(
    project: &Project,
    intent: &EditIntent,
    plan: &AbstractHypothesisPlan,
    hyp_tag: &str,
    spans: &[EditableClipSpan<'a>],
    segs_by_role: &BTreeMap<AssetRole, Vec<&EligibleSegment>>,
    distinct_assets_by_role: &BTreeMap<AssetRole, usize>,
    anchors_by_asset: &BTreeMap<&str, Vec<(&VocalSyncAnchor, i64, i64)>>,
    beat_frames: &BTreeSet<i64>,
    avoid_choices: &BTreeSet<(i64, i64, &str, i64)>,
    forbidden_fm_hash: Option<&str>,
    fps: Fps,
    node_budget: usize,
    energy_curve: &[crate::stage1::EnergyPoint],
    energy_strength_milli: u16,
    excluded_out: &mut Vec<RejectedCandidateTrace>,
) -> Result<
    Result<(CandidateBranch, BranchVerificationSummary, Vec<SlotChoice>), DiagnosticEnvelope>,
    SolverError,
> {
    let internal_cuts_allowed = intent
        .allowed_properties
        .iter()
        .any(|p| p == "internal_cuts");
    let before_fm_hash = if forbidden_fm_hash.is_none() {
        Some(frame_map_hash(project).map_err(|e| SolverError::Core(format!("frame_map_hash: {e}")))?)
    } else {
        None
    };

    let mut primary_choices: Vec<Vec<SlotChoice>> = Vec::with_capacity(spans.len());
    let mut remaining_partitions: Vec<(Vec<Vec<CutSlot>>, usize)> = Vec::with_capacity(spans.len());
    let mut last_failure_diag: Option<DiagnosticEnvelope> = None;

    // Phase 1: Lazily find the first valid partition per span; keep remaining partitions unevaluated
    // unless the primary combination fails verification or collides with forbidden/identity hashes.
    for (span_idx, span) in spans.iter().enumerate() {
        let (slot_role, pref_sr) = choose_slot_role(span, plan, span_idx);
        let role_segs = segs_by_role.get(&slot_role);
        let max_seg_dur = role_segs
            .map(|v| v.iter().map(|s| s.duration_frames).max().unwrap_or(0))
            .unwrap_or(0);
        let distinct_assets = distinct_assets_by_role
            .get(&slot_role)
            .copied()
            .unwrap_or(0);

        let beats_in_span: Vec<i64> = beat_frames
            .range((span.span_start + 1)..span.span_end)
            .copied()
            .collect();

        let partitions = generate_cut_partitions(
            span,
            plan,
            &beats_in_span,
            internal_cuts_allowed,
            max_seg_dur,
            slot_role,
            pref_sr,
            energy_curve,
            energy_strength_milli,
        );

        let mut found_idx: Option<usize> = None;
        let mut found_choices: Option<Vec<SlotChoice>> = None;
        for (p_idx, part) in partitions.iter().enumerate() {
            match eval_partition_for_span(
                part.as_slice(),
                span,
                plan,
                segs_by_role,
                anchors_by_asset,
                beat_frames,
                avoid_choices,
                fps,
                node_budget,
                distinct_assets,
                excluded_out,
            ) {
                Ok(choices) => {
                    found_idx = Some(p_idx);
                    found_choices = Some(choices);
                    break;
                }
                Err(Some(diag)) => {
                    last_failure_diag = Some(diag);
                }
                Err(None) => {}
            }
        }

        let (Some(p_idx), Some(choices)) = (found_idx, found_choices) else {
            let diag = last_failure_diag.unwrap_or_else(|| {
                let mut d = empty_detail();
                d.at_time = Some(frames_t(span.span_start, fps));
                make_diag(ConflictCode::SourceShortage, vec![], None, d)
            });
            return Ok(Err(diag));
        };

        primary_choices.push(choices);
        let tail: Vec<Vec<CutSlot>> = partitions.into_iter().skip(p_idx + 1).collect();
        remaining_partitions.push((tail, distinct_assets));
    }

    let mut fallback_identity_branch: Option<(
        CandidateBranch,
        BranchVerificationSummary,
        Vec<SlotChoice>,
    )> = None;
    let mut blocked_by_contrast_hash = false;

    // Phase 2: Try primary combination first.
    if let Some(ok) = evaluate_combo_candidate(
        project,
        intent,
        plan,
        hyp_tag,
        spans,
        &primary_choices,
        None,
        forbidden_fm_hash,
        before_fm_hash.as_deref(),
        fps,
        &mut last_failure_diag,
        &mut fallback_identity_branch,
        &mut blocked_by_contrast_hash,
    )? {
        return Ok(Ok(ok));
    }

    // Phase 3: Lazily evaluate alternate partitions per span in deterministic order.
    for si in 0..spans.len() {
        let (ref tail_parts, distinct_assets) = remaining_partitions[si];
        for part in tail_parts {
            match eval_partition_for_span(
                part.as_slice(),
                &spans[si],
                plan,
                segs_by_role,
                anchors_by_asset,
                beat_frames,
                avoid_choices,
                fps,
                node_budget,
                distinct_assets,
                excluded_out,
            ) {
                Ok(alt_choices) => {
                    if let Some(ok) = evaluate_combo_candidate(
                        project,
                        intent,
                        plan,
                        hyp_tag,
                        spans,
                        &primary_choices,
                        Some((si, alt_choices.as_slice())),
                        forbidden_fm_hash,
                        before_fm_hash.as_deref(),
                        fps,
                        &mut last_failure_diag,
                        &mut fallback_identity_branch,
                        &mut blocked_by_contrast_hash,
                    )? {
                        return Ok(Ok(ok));
                    }
                }
                Err(Some(diag)) => {
                    last_failure_diag = Some(diag);
                }
                Err(None) => {}
            }
        }
    }

    if let Some(fallback) = fallback_identity_branch {
        return Ok(Ok(fallback));
    }

    let diag = if blocked_by_contrast_hash {
        let mut d = empty_detail();
        d.at_time = intent.allowed_ranges.first().map(|r| r.start);
        d.suggested_resolutions = vec!["NO_CONTRASTING_VALID_CANDIDATE".into()];
        make_diag(ConflictCode::SourceShortage, vec![], None, d)
    } else {
        last_failure_diag.unwrap_or_else(|| {
            let mut d = empty_detail();
            d.at_time = intent.allowed_ranges.first().map(|r| r.start);
            d.suggested_resolutions = vec!["NO_CONTRASTING_VALID_CANDIDATE".into()];
            make_diag(ConflictCode::SourceShortage, vec![], None, d)
        })
    };
    Ok(Err(diag))
}

/// Runs Stage 3 deterministic constraint verification & search.
pub fn solve_stage3(
    ctx: &Stage1Context,
    intent: &EditIntent,
    plans: &[AbstractHypothesisPlan],
    node_budget: usize,
) -> Result<Stage3Outcome, SolverError> {
    let project = &ctx.prepared_project;
    let orig_state_hash = || -> Result<String, SolverError> {
        state_hash(project).map_err(|e| SolverError::Core(format!("state_hash: {e}")))
    };
    let fps = project.timeline.sequence.fps;
    let target_frames = to_frame(&project.timeline.sequence.target_duration, fps)?;

    // IMP-19: Stale revision
    if intent.base_rev != project.current_rev {
        let mut d = empty_detail();
        d.suggested_resolutions = vec![format!(
            "REBASE_INTENT_FROM_{}_TO_{}",
            intent.base_rev, project.current_rev
        )];
        return Ok(no_solution_report(
            orig_state_hash()?,
            vec![make_diag(ConflictCode::StaleRevision, vec![], None, d)],
            Vec::new(),
            vec![ManualAlternative {
                action_code: "REBASE_INTENT".into(),
                description: "intent.base_rev를 현재 project.current_rev로 갱신하세요".into(),
                target_ids: vec![intent.intent_id.clone()],
            }],
        ));
    }

    // IMP-06 & IMP-07: target_tracks validation
    if intent.target_tracks.is_empty() {
        let mut d = empty_detail();
        d.suggested_resolutions = vec!["SPECIFY_TARGET_TRACKS".into()];
        return Ok(no_solution_report(
            orig_state_hash()?,
            vec![make_diag(ConflictCode::GapOrDuration, vec![], None, d)],
            Vec::new(),
            vec![ManualAlternative {
                action_code: "SPECIFY_TARGET_TRACKS".into(),
                description: "편집 대상 비디오 트랙을 1개 이상 지정하세요".into(),
                target_ids: Vec::new(),
            }],
        ));
    }
    for tid in &intent.target_tracks {
        let Some(trk) = project.timeline.tracks.iter().find(|t| t.track_id == *tid) else {
            let mut d = empty_detail();
            d.suggested_resolutions = vec![format!("UNKNOWN_TARGET_TRACK:{tid}")];
            return Ok(no_solution_report(
                orig_state_hash()?,
                vec![make_diag(ConflictCode::GapOrDuration, vec![], None, d)],
                Vec::new(),
                vec![ManualAlternative {
                    action_code: "FIX_TARGET_TRACKS".into(),
                    description: format!("존재하지 않는 트랙 {tid}를 수정하세요"),
                    target_ids: vec![tid.clone()],
                }],
            ));
        };
        if matches!(
            trk.kind,
            TrackKind::AudioMaster | TrackKind::AudioVocalGuide | TrackKind::AudioMrGuide
        ) || !is_video_kind(trk.kind)
        {
            let mut d = empty_detail();
            d.suggested_resolutions = vec!["PROTECT_MASTER_AND_GUIDE_AUDIO".into()];
            return Ok(no_solution_report(
                orig_state_hash()?,
                vec![make_diag(ConflictCode::GuideAudioLeak, vec![], None, d)],
                Vec::new(),
                vec![ManualAlternative {
                    action_code: "REMOVE_AUDIO_TARGET_TRACK".into(),
                    description: "마스터/가이드 오디오 트랙은 솔버 편집 대상에 포함할 수 없습니다".into(),
                    target_ids: vec![tid.clone()],
                }],
            ));
        }
    }

    // IMP-03, IMP-04, IMP-05: allowed_ranges validation
    if intent.allowed_ranges.is_empty() {
        let mut d = empty_detail();
        d.suggested_resolutions = vec!["SPECIFY_ALLOWED_RANGES".into()];
        return Ok(no_solution_report(
            orig_state_hash()?,
            vec![make_diag(ConflictCode::BoundaryIntrusion, vec![], None, d)],
            Vec::new(),
            vec![ManualAlternative {
                action_code: "SPECIFY_ALLOWED_RANGES".into(),
                description: "편집 허용 시간 구간을 1개 이상 지정하세요".into(),
                target_ids: Vec::new(),
            }],
        ));
    }
    for r in &intent.allowed_ranges {
        if r.check().is_err() {
            let mut d = empty_detail();
            d.at_time = Some(r.start);
            d.affected_ranges = vec![*r];
            d.suggested_resolutions = vec!["FIX_EMPTY_OR_REVERSED_RANGE".into()];
            return Ok(no_solution_report(
                orig_state_hash()?,
                vec![make_diag(
                    ConflictCode::GapOrDuration,
                    vec![ConflictCode::BoundaryIntrusion],
                    None,
                    d,
                )],
                Vec::new(),
                vec![ManualAlternative {
                    action_code: "FIX_ALLOWED_RANGES".into(),
                    description: "allowed_ranges의 시작 < 종료가 되도록 수정하세요".into(),
                    target_ids: Vec::new(),
                }],
            ));
        }
        let rs = to_frame(&r.start, fps)?;
        let re = to_frame(&r.end, fps)?;
        if rs < 0 || re > target_frames {
            let mut d = empty_detail();
            d.at_time = Some(r.start);
            d.affected_ranges = vec![*r];
            d.suggested_resolutions = vec!["CLAMP_TO_SEQUENCE_DURATION".into()];
            return Ok(no_solution_report(
                orig_state_hash()?,
                vec![make_diag(
                    ConflictCode::BoundaryIntrusion,
                    vec![ConflictCode::GapOrDuration],
                    None,
                    d,
                )],
                Vec::new(),
                vec![ManualAlternative {
                    action_code: "CLAMP_ALLOWED_RANGES".into(),
                    description: format!("허용 구간을 시퀀스 범위 [0, {target_frames}) 이내로 조정하세요"),
                    target_ids: Vec::new(),
                }],
            ));
        }
    }
    let intent_viols = validate_intent(intent);
    if !intent_viols.is_empty() {
        let mut d = empty_detail();
        d.suggested_resolutions = intent_viols.into_iter().map(|v| v.path).collect();
        return Ok(no_solution_report(
            orig_state_hash()?,
            vec![make_diag(ConflictCode::BoundaryIntrusion, vec![], None, d)],
            Vec::new(),
            Vec::new(),
        ));
    }

    // Locks, boundaries, and editable span extraction (IMP-01, IMP-02, IMP-14, IMP-15, IMP-16, IMP-18)
    let (spans, blocking_diags, mut manual_alts) = collect_editable_spans(project, intent, fps)?;
    if spans.is_empty() {
        let diags = if blocking_diags.is_empty() {
            let mut d = empty_detail();
            d.at_time = intent.allowed_ranges.first().map(|r| r.start);
            vec![make_diag(ConflictCode::LockViolation, vec![], None, d)]
        } else {
            blocking_diags
        };
        return Ok(no_solution_report(
            orig_state_hash()?,
            diags,
            Vec::new(),
            manual_alts,
        ));
    }

    // Check Stage 1 eligible pool (IMP-08, IMP-09, IMP-10)
    if ctx.eligible_segments.is_empty() {
        let has_missing = ctx
            .excluded_sources
            .iter()
            .any(|e| e.reason == ExcludedSourceReason::MissingAsset);
        let has_unusable = ctx.excluded_sources.iter().any(|e| {
            matches!(
                e.reason,
                ExcludedSourceReason::QuarantinedAsset
                    | ExcludedSourceReason::UnusableTag
                    | ExcludedSourceReason::PoolExcluded
            )
        });
        let code = if has_missing && !has_unusable {
            ConflictCode::AssetOffline
        } else if has_unusable {
            ConflictCode::UnusableOrIsolated
        } else {
            ConflictCode::SourceShortage
        };
        let mut d = empty_detail();
        d.at_time = intent.allowed_ranges.first().map(|r| r.start);
        d.suggested_resolutions = vec![
            if code == ConflictCode::AssetOffline {
                "RELINK_OFFLINE_ASSETS".into()
            } else {
                "ADD_USABLE_ACTIVE_VALID_SOURCES".into()
            },
        ];
        manual_alts.push(ManualAlternative {
            action_code: "ADD_ELIGIBLE_SOURCE".into(),
            description: "격리·미사용이 아닌 온라인 ActiveValid 소스 태그를 추가하세요".into(),
            target_ids: ctx
                .excluded_sources
                .iter()
                .map(|e| e.asset_id.clone())
                .collect(),
        });
        return Ok(no_solution_report(
            orig_state_hash()?,
            vec![make_diag(code, vec![], None, d)],
            Vec::new(),
            manual_alts,
        ));
    }

    // Build deterministic pre-indexed maps (BTreeMap/BTreeSet only)
    let mut segs_by_role: BTreeMap<AssetRole, Vec<&EligibleSegment>> = BTreeMap::new();
    for seg in &ctx.eligible_segments {
        segs_by_role.entry(seg.role).or_default().push(seg);
    }
    let mut distinct_assets_by_role: BTreeMap<AssetRole, usize> = BTreeMap::new();
    for (&role, segs) in &segs_by_role {
        // `ctx.eligible_segments` is sorted by `asset_id`, so distinct assets can be counted linearly.
        let mut count = 0usize;
        let mut prev_id: Option<&str> = None;
        for seg in segs {
            if prev_id != Some(seg.asset_id.as_str()) {
                count += 1;
                prev_id = Some(seg.asset_id.as_str());
            }
        }
        distinct_assets_by_role.insert(role, count);
    }

    let mut anchors_by_asset: BTreeMap<&str, Vec<(&VocalSyncAnchor, i64, i64)>> = BTreeMap::new();
    for anc in &project.timeline.markers.vocal_sync_anchors {
        if let (Ok(sf), Ok(sgf)) = (to_frame(&anc.src_time, fps), to_frame(&anc.song_time, fps)) {
            anchors_by_asset
                .entry(anc.asset_id.as_str())
                .or_default()
                .push((anc, sf, sgf));
        }
    }

    let mut beat_frames: BTreeSet<i64> = BTreeSet::new();
    for b in &project.timeline.markers.beats {
        if let Ok(bf) = to_frame(&b.time, fps) {
            beat_frames.insert(bf);
        }
    }

    let plan_a = &plans[0];
    let plan_b = plans.get(1).unwrap_or(&plans[0]);
    let mut excluded_traces = Vec::new();
    let empty_avoid: BTreeSet<(i64, i64, &str, i64)> = BTreeSet::new();

    let res_a = solve_single_hypothesis(
        project,
        intent,
        plan_a,
        "A",
        &spans,
        &segs_by_role,
        &distinct_assets_by_role,
        &anchors_by_asset,
        &beat_frames,
        &empty_avoid,
        None,
        fps,
        node_budget,
        &ctx.energy_curve,
        ctx.energy_strength_milli,
        &mut excluded_traces,
    )?;

    let (branch_a, ver_a, choices_a) = match res_a {
        Ok(ok) => ok,
        Err(diag_a) => {
            manual_alts.push(ManualAlternative {
                action_code: "REVIEW_SOURCE_OR_CONSTRAINTS".into(),
                description: "요구 역할에 맞는 충분한 길이의 소스를 추가하거나 허용 구간을 조정하세요".into(),
                target_ids: Vec::new(),
            });
            return Ok(no_solution_report(
                orig_state_hash()?,
                vec![diag_a],
                excluded_traces,
                manual_alts,
            ));
        }
    };

    let avoid_set: BTreeSet<(i64, i64, &str, i64)> = choices_a
        .iter()
        .map(|c| (c.slot_start, c.slot_end, c.asset_id.as_str(), c.src_start))
        .collect();

    let res_b = solve_single_hypothesis(
        project,
        intent,
        plan_b,
        "B",
        &spans,
        &segs_by_role,
        &distinct_assets_by_role,
        &anchors_by_asset,
        &beat_frames,
        &avoid_set,
        Some(ver_a.frame_map_hash.as_str()),
        fps,
        node_budget,
        &ctx.energy_curve,
        ctx.energy_strength_milli,
        &mut excluded_traces,
    )?;

    match res_b {
        Ok((branch_b, ver_b, _)) => Ok(Stage3Outcome::Feasible {
            branches: vec![branch_a, branch_b],
            verifications: vec![ver_a, ver_b],
        }),
        Err(diag_b) => Ok(Stage3Outcome::SingleSolution {
            branch: branch_a,
            verification: ver_a,
            second_branch_blockers: vec![format!(
                "2nd contrasting branch blocked ({}): {:?}",
                diag_b.diagnostic.primary_code.as_str(),
                diag_b.detail.suggested_resolutions
            )],
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stage1::EnergyPoint;

    #[test]
    fn dynamic_energy_does_not_add_empty_cut_partition_when_energy_selection_empty() {
        let project: Project = serde_json::from_str(include_str!(
            "../../../../fixtures/synthetic/exchange/mv_v0.project.json"
        ))
        .expect("fixture project");
        let clip = project
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_intro_I")
            .expect("intro clip");
        let span = EditableClipSpan {
            track_id: clip.track_id.clone(),
            orig_clip: clip,
            span_start: 0,
            span_end: 240,
            requires_split_start: false,
            requires_split_end: false,
        };
        let plan = AbstractHypothesisPlan {
            hypothesis_id: "h".into(),
            label: "h".into(),
            preset_id: "p".into(),
            priority_mode: HypothesisPriorityMode::BeatDynamicEnergy,
            slots: Vec::new(),
        };
        let curve = vec![EnergyPoint {
            frame: 0,
            energy_milli: 500,
        }];
        // Beat at frame 10 is valid but below the energy target (base 80f),
        // so choose_energy_cuts returns empty.
        let partitions = generate_cut_partitions(
            &span,
            &plan,
            &[10],
            true,
            300,
            AssetRole::Dance,
            None,
            &curve,
            1000,
        );
        assert!(!partitions.is_empty());
        assert_eq!(
            partitions[0].len(),
            2,
            "energy partition must not be a zero-cut single slot first: {:?}",
            partitions.iter().map(Vec::len).collect::<Vec<_>>()
        );

        let curve_frames = vec![
            EnergyPoint { frame: 40, energy_milli: 800 },
            EnergyPoint { frame: 80, energy_milli: 500 },
            EnergyPoint { frame: 120, energy_milli: 200 },
            EnergyPoint { frame: 160, energy_milli: 500 },
            EnergyPoint { frame: 200, energy_milli: 800 },
        ];
        let partitions = generate_cut_partitions(
            &span,
            &plan,
            &[],
            true,
            300,
            AssetRole::Dance,
            None,
            &curve_frames,
            1000,
        );
        assert!(
            partitions.iter().any(|p| p.len() >= 2),
            "energy-only solve without beat markers should still cut on energy curve: {:?}",
            partitions.iter().map(Vec::len).collect::<Vec<_>>()
        );
    }
}
