//! `ApplyEngine`: atomic validation, simulation, soft-block gating,
//! `AutoLock` materialization, and CPS verification for `CandidateBranch` / `ApplyRequest`.

use crate::command::{CommandOutcome, CoreError, PendingReason, empty_detail, make_diagnostic};
use crate::impact::{
    ImpactPlan, ceil_to_frame, compute_apply_impact, compute_replaced_tl_end, floor_to_frame,
    frames_t, to_frame,
};
use crate::lock::{LockEngine, LockEvalDecision};
use montacut_ir::canon::payload_hash;
use montacut_ir::framemap::is_video_kind;
use montacut_ir::model::{
    ApplyRequest, AssetStatus, AudioLink, BranchStatus, CandidateBranch, Clip, ClipOrigin,
    ConflictCode, CreatedBy, Decision, DiagnosticEnvelope, EditIntent, Id, LockConstraints,
    LockEntry, LockScope, MediaAsset, OpType, PoolStatus, Project, ProtectedEntry, ReviewBundle,
    SyncParent, Transform,
};
use montacut_ir::synthetic::fingerprint;
use montacut_ir::time::{RationalTime, Speed, TimeRange};
use montacut_ir::validate::{validate_branch, validate_intent};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone)]
pub enum ApplySimOutcome {
    Ready {
        after: Project,
        impact_plan: ImpactPlan,
        warnings: Vec<DiagnosticEnvelope>,
        allowed_ranges: Vec<TimeRange>,
        confirmed_flash_ranges: Vec<TimeRange>,
        applied_bundle_ids: Vec<Id>,
        rejected_bundle_ids: Vec<Id>,
    },
    Pending {
        reason: PendingReason,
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

fn stale_reject(impact_plan: ImpactPlan, reason: &str) -> ApplySimOutcome {
    let mut d = empty_detail();
    d.suggested_resolutions = vec![reason.to_string()];
    ApplySimOutcome::Rejected {
        impact_plan,
        diagnostics: vec![make_diagnostic(
            ConflictCode::StaleRevision,
            vec![],
            None,
            d,
        )],
    }
}

fn asset_qualification_diag(
    asset: Option<&MediaAsset>,
    asset_id: &str,
    at_time: RationalTime,
    affected_range: TimeRange,
) -> Option<DiagnosticEnvelope> {
    match asset {
        None => {
            let mut d = empty_detail();
            d.asset_id = Some(asset_id.to_string());
            d.at_time = Some(at_time);
            Some(make_diagnostic(
                ConflictCode::UnusableOrIsolated,
                vec![],
                None,
                d,
            ))
        }
        Some(a) if a.pool_status != PoolStatus::ActiveValid => {
            let mut d = empty_detail();
            d.asset_id = Some(a.asset_id.clone());
            d.at_time = Some(at_time);
            Some(make_diagnostic(
                ConflictCode::UnusableOrIsolated,
                vec![],
                None,
                d,
            ))
        }
        Some(a) if matches!(a.status, AssetStatus::Offline | AssetStatus::HashMismatch) => {
            let mut d = empty_detail();
            d.asset_id = Some(a.asset_id.clone());
            d.at_time = Some(at_time);
            d.affected_ranges = vec![affected_range];
            d.suggested_resolutions =
                vec![format!("RELINK_ASSET:{}", a.status.as_str().to_uppercase())];
            Some(make_diagnostic(ConflictCode::AssetOffline, vec![], None, d))
        }
        _ => None,
    }
}

pub fn apply_bundles_on_clone(
    before: &Project,
    intent: &EditIntent,
    branch: &CandidateBranch,
    request: &ApplyRequest,
    new_rev: i64,
) -> Result<ApplySimOutcome, CoreError> {
    let fps = before.timeline.sequence.fps;
    let empty_plan = ImpactPlan::empty(before)?;

    // 1. 4-way revision & ID match + payload_hash check
    if request.project_id != before.project_id
        || intent.intent_id != branch.intent_id
        || intent.intent_id != request.intent_id
        || request.branch_id != branch.branch_id
        || intent.base_rev != branch.parent_rev
        || branch.parent_rev != request.base_rev
        || request.base_rev != before.current_rev
    {
        return Ok(stale_reject(empty_plan, "REVISION_OR_ID_MISMATCH"));
    }

    if matches!(branch.status, BranchStatus::Stale | BranchStatus::Rejected) {
        return Ok(stale_reject(empty_plan, "BRANCH_STALE_OR_REJECTED"));
    }

    let computed_payload = payload_hash(
        branch,
        &request.selected_bundle_ids,
        &request.explicit_flash_confirm_ranges,
    )?;
    if computed_payload != request.payload_hash {
        return Ok(stale_reject(empty_plan, "PAYLOAD_HASH_MISMATCH"));
    }

    if request.selected_bundle_ids.is_empty() {
        return Ok(stale_reject(empty_plan, "EMPTY_BUNDLE_SELECTION"));
    }

    let mut seen_sel = BTreeSet::new();
    let mut selected_bundles: Vec<&ReviewBundle> = Vec::new();
    for bid in &request.selected_bundle_ids {
        if !seen_sel.insert(bid.clone()) {
            return Ok(stale_reject(empty_plan, "DUPLICATE_BUNDLE_SELECTION"));
        }
        let Some(b) = branch.bundles.iter().find(|b| b.bundle_id == *bid) else {
            return Ok(stale_reject(empty_plan, "UNKNOWN_BUNDLE_ID"));
        };
        if b.decision == Decision::Reject {
            return Ok(stale_reject(empty_plan, "BUNDLE_MARKED_REJECT"));
        }
        selected_bundles.push(b);
    }

    // Validate intent structure
    let intent_violations = validate_intent(intent);
    if !intent_violations.is_empty() {
        let mut d = empty_detail();
        d.suggested_resolutions = intent_violations.into_iter().map(|v| v.path).collect();
        return Ok(ApplySimOutcome::Rejected {
            impact_plan: empty_plan,
            diagnostics: vec![make_diagnostic(
                ConflictCode::GapOrDuration,
                vec![],
                None,
                d,
            )],
        });
    }

    let pre_impact = compute_apply_impact(before, branch, &selected_bundles, None)?;

    // 2. Priority 2: Asset qualification on selected bundles BEFORE branch validation
    //    so Offline/HashMismatch and Unusable/ReserveUnselected map to exact codes.
    let assets_by_id: BTreeMap<&str, &MediaAsset> = before
        .assets
        .iter()
        .map(|a| (a.asset_id.as_str(), a))
        .collect();
    for b in &selected_bundles {
        for op in &b.ops {
            if let Some(aid) = &op.new_asset_id {
                if let Some(diag) = asset_qualification_diag(
                    assets_by_id.get(aid.as_str()).copied(),
                    aid,
                    b.tl_range.start,
                    b.tl_range,
                ) {
                    return Ok(ApplySimOutcome::Rejected {
                        impact_plan: pre_impact,
                        diagnostics: vec![diag],
                    });
                }
            }
        }
    }

    let branch_violations = validate_branch(before, branch);
    if !branch_violations.is_empty() {
        // Check if any selected bundle references an invalid asset; non-selected bundles
        // may still trigger validate_branch if invalid, map appropriately.
        for v in &branch_violations {
            if let Some(code) = v.kind.conflict_code() {
                // Only reject if the violation belongs to a selected bundle
                let touches_selected = selected_bundles
                    .iter()
                    .any(|b| v.path.contains(&format!("/bundles/{}/", b.bundle_id)));
                if touches_selected {
                    let mut d = empty_detail();
                    d.suggested_resolutions = vec![v.path.clone()];
                    return Ok(ApplySimOutcome::Rejected {
                        impact_plan: pre_impact,
                        diagnostics: vec![make_diagnostic(code, vec![], None, d)],
                    });
                }
            }
        }
    }

    // 3. Priority 3: Dependent split / non-empty dependencies
    if !pre_impact.cross_boundary_dependencies.is_empty() {
        let dep = &pre_impact.cross_boundary_dependencies[0];
        let mut d = empty_detail();
        d.at_time = Some(dep.at_time);
        d.suggested_resolutions = vec!["PROPOSE_INDEPENDENT_BUNDLE".into()];
        return Ok(ApplySimOutcome::Rejected {
            impact_plan: pre_impact,
            diagnostics: vec![make_diagnostic(
                ConflictCode::DependentBundle,
                vec![],
                None,
                d,
            )],
        });
    }

    // Check allowed_properties (e.g. speed)
    for b in &selected_bundles {
        for op in &b.ops {
            if let Some(spd) = op.new_speed
                && !spd.is_one()
                && !intent.allowed_properties.iter().any(|p| p == "speed")
            {
                let mut d = empty_detail();
                d.at_time = Some(b.tl_range.start);
                return Ok(ApplySimOutcome::Rejected {
                    impact_plan: pre_impact,
                    diagnostics: vec![make_diagnostic(
                        ConflictCode::UnapprovedSpeed,
                        vec![],
                        None,
                        d,
                    )],
                });
            }
        }
    }

    // 4. Simulate selected bundle ops atomically on isolated clone
    let mut after = before.clone();
    let mut shortage_hints: Vec<(Id, i64, i64)> = Vec::new();
    let mut has_delete_op = false;
    let mut has_split_op = false;

    for b in &selected_bundles {
        // Pre-check if bundle tl_range is covered by intent.allowed_ranges
        let within_allowed = intent
            .allowed_ranges
            .iter()
            .any(|ar| ar.contains_range(&b.tl_range).unwrap_or(false));
        if !within_allowed {
            // Check if it's a lock violation / boundary intrusion first, otherwise GapOrDuration
            let overlaps_lock = before
                .lock_table
                .iter()
                .any(|l| l.scope.tl_range.overlaps(&b.tl_range).unwrap_or(false));
            if !overlaps_lock {
                let mut d = empty_detail();
                d.at_time = Some(b.tl_range.start);
                d.affected_ranges = vec![b.tl_range];
                return Ok(ApplySimOutcome::Rejected {
                    impact_plan: pre_impact,
                    diagnostics: vec![make_diagnostic(
                        ConflictCode::BoundaryIntrusion,
                        vec![],
                        None,
                        d,
                    )],
                });
            }
        }

        // Check bundle slot duration vs ReplaceClip source asset duration (e.g. R2-shortage 58f for 60f)
        let bundle_frames = to_frame(&b.tl_range.duration()?, fps).ok();

        for op in &b.ops {
            match op.op_type {
                OpType::SplitClip => {
                    has_split_op = true;
                    let Some(split_time) = op.split_time else {
                        return Ok(stale_reject(pre_impact, "SPLIT_OP_MISSING_TIME"));
                    };
                    if op.resulting_clip_ids.len() != 2 {
                        return Ok(stale_reject(pre_impact, "SPLIT_OP_NEEDS_TWO_IDS"));
                    }
                    let Some(pos) = after
                        .timeline
                        .clips
                        .iter()
                        .position(|c| c.clip_id == op.target_clip_id)
                    else {
                        let mut d = empty_detail();
                        d.at_time = Some(split_time);
                        return Ok(ApplySimOutcome::Rejected {
                            impact_plan: pre_impact,
                            diagnostics: vec![make_diagnostic(
                                ConflictCode::GapOrDuration,
                                vec![],
                                None,
                                d,
                            )],
                        });
                    };
                    let orig = after.timeline.clips.remove(pos);
                    if orig.tl_range.start.cmp_time(&split_time)? != Ordering::Less
                        || split_time.cmp_time(&orig.tl_range.end)? != Ordering::Less
                    {
                        let mut d = empty_detail();
                        d.at_time = Some(split_time);
                        return Ok(ApplySimOutcome::Rejected {
                            impact_plan: pre_impact,
                            diagnostics: vec![make_diagnostic(
                                ConflictCode::GapOrDuration,
                                vec![],
                                None,
                                d,
                            )],
                        });
                    }
                    let left_dur = split_time.sub(&orig.tl_range.start)?;
                    let src_split = orig.src_range.start.add(&left_dur.scale(orig.speed)?)?;
                    let left = Clip {
                        clip_id: op.resulting_clip_ids[0].clone(),
                        tl_range: TimeRange {
                            start: orig.tl_range.start,
                            end: split_time,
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
                        clip_id: op.resulting_clip_ids[1].clone(),
                        tl_range: TimeRange {
                            start: split_time,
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
                OpType::ReplaceClip => {
                    let Some(pos) = after
                        .timeline
                        .clips
                        .iter()
                        .position(|c| c.clip_id == op.target_clip_id)
                    else {
                        let mut d = empty_detail();
                        d.at_time = Some(b.tl_range.start);
                        return Ok(ApplySimOutcome::Rejected {
                            impact_plan: pre_impact,
                            diagnostics: vec![make_diagnostic(
                                ConflictCode::GapOrDuration,
                                vec![],
                                None,
                                d,
                            )],
                        });
                    };
                    let target = after.timeline.clips[pos].clone();
                    let new_clip_id = op
                        .new_clip_id
                        .clone()
                        .unwrap_or_else(|| target.clip_id.clone());
                    let new_asset_id = op
                        .new_asset_id
                        .clone()
                        .unwrap_or_else(|| target.asset_id.clone());
                    let new_src_range = op.new_src_range.unwrap_or(target.src_range);
                    let speed = op.new_speed.unwrap_or(Speed::ONE);
                    let Some(asset) = after
                        .assets
                        .iter()
                        .find(|a| a.asset_id == new_asset_id)
                        .cloned()
                    else {
                        let diag = asset_qualification_diag(
                            None,
                            &new_asset_id,
                            b.tl_range.start,
                            b.tl_range,
                        )
                        .expect("None asset produces diagnostic");
                        return Ok(ApplySimOutcome::Rejected {
                            impact_plan: pre_impact,
                            diagnostics: vec![diag],
                        });
                    };
                    if let Some(diag) = asset_qualification_diag(
                        Some(&asset),
                        &new_asset_id,
                        b.tl_range.start,
                        b.tl_range,
                    ) {
                        return Ok(ApplySimOutcome::Rejected {
                            impact_plan: pre_impact,
                            diagnostics: vec![diag],
                        });
                    }

                    // Check source shortage against both bundle slot and asset duration
                    let src_dur = new_src_range.duration()?;
                    let target_tl_dur = target.tl_range.duration()?;
                    let track_is_video = after
                        .timeline
                        .tracks
                        .iter()
                        .find(|t| t.track_id == target.track_id)
                        .is_some_and(|t| is_video_kind(t.kind));
                    let new_tl_end = compute_replaced_tl_end(
                        target.tl_range,
                        src_dur,
                        target_tl_dur.scale(speed)?,
                        speed,
                        fps,
                        track_is_video,
                        before.timeline.sequence.audio_sample_rate,
                    )?;
                    let avail_frames = floor_to_frame(&asset.duration, fps)?;
                    let asset_end = asset.source_start.add(&asset.duration)?;
                    let overrun = new_src_range.end.cmp_time(&asset_end)? == Ordering::Greater
                        || new_src_range.start.cmp_time(&asset.source_start)? == Ordering::Less;
                    let tl_dur_sec = new_tl_end
                        .seconds()?
                        .sub(target.tl_range.start.seconds()?)?;
                    let bundle_dur_sec = b.tl_range.end.seconds()?.sub(b.tl_range.start.seconds()?)?;
                    if overrun {
                        match to_frame(&src_dur, fps) {
                            Ok(req_src_frames) => {
                                let req_frames = bundle_frames
                                    .map_or(req_src_frames, |bf| req_src_frames.max(bf));
                                shortage_hints.push((
                                    asset.asset_id.clone(),
                                    req_frames,
                                    avail_frames,
                                ));
                            }
                            Err(_) => {
                                let req_ceil = ceil_to_frame(&src_dur, fps)?.max(1);
                                let req_frames =
                                    bundle_frames.map_or(req_ceil, |bf| req_ceil.max(bf));
                                let have = avail_frames.min(req_frames - 1);
                                shortage_hints.push((asset.asset_id.clone(), req_frames, have));
                            }
                        }
                    } else if let Some(bf) = bundle_frames
                        && tl_dur_sec.cmp_exact(bundle_dur_sec)? == Ordering::Less
                    {
                        // Only one replacing clip for a larger bundle range (e.g. R2-shortage 58f for 60f)
                        let replacing_count = b
                            .ops
                            .iter()
                            .filter(|o| o.op_type == OpType::ReplaceClip)
                            .count();
                        if replacing_count == 1 && avail_frames < bf {
                            shortage_hints.push((asset.asset_id.clone(), bf, avail_frames));
                        }
                    }

                    after.timeline.clips[pos] = Clip {
                        clip_id: new_clip_id,
                        track_id: target.track_id,
                        asset_id: new_asset_id,
                        role_hint: Some(asset.role),
                        sub_role_hint: target.sub_role_hint,
                        src_range: new_src_range,
                        tl_range: TimeRange {
                            start: target.tl_range.start,
                            end: new_tl_end,
                        },
                        speed,
                        speed_approved: !speed.is_one()
                            && intent.allowed_properties.iter().any(|p| p == "speed"),
                        freeze_pad_frames: 0,
                        freeze_pad_approved: false,
                        transform: Transform::identity(),
                        audio_link: AudioLink {
                            linked_audio_clip_id: None,
                            gain_milli_db: 0,
                            muted: op.new_audio_muted.unwrap_or(
                                !before
                                    .timeline
                                    .sequence
                                    .output_policy
                                    .embedded_audio_allowed,
                            ),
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
                            created_by: CreatedBy::AiSolver,
                            created_at_rev: new_rev,
                            split_from_clip_id: None,
                        },
                    };
                }
                OpType::DeleteClip => {
                    has_delete_op = true;
                    let Some(pos) = after
                        .timeline
                        .clips
                        .iter()
                        .position(|c| c.clip_id == op.target_clip_id)
                    else {
                        let mut d = empty_detail();
                        d.at_time = Some(b.tl_range.start);
                        return Ok(ApplySimOutcome::Rejected {
                            impact_plan: pre_impact,
                            diagnostics: vec![make_diagnostic(
                                ConflictCode::GapOrDuration,
                                vec![],
                                None,
                                d,
                            )],
                        });
                    };
                    after.timeline.clips.remove(pos);
                }
                OpType::TrimEdge => {
                    let Some(c) = after
                        .timeline
                        .clips
                        .iter_mut()
                        .find(|c| c.clip_id == op.target_clip_id)
                    else {
                        let mut d = empty_detail();
                        d.at_time = Some(b.tl_range.start);
                        return Ok(ApplySimOutcome::Rejected {
                            impact_plan: pre_impact,
                            diagnostics: vec![make_diagnostic(
                                ConflictCode::GapOrDuration,
                                vec![],
                                None,
                                d,
                            )],
                        });
                    };
                    if let Some(new_src) = op.new_src_range {
                        let old_dur = c.src_range.duration()?;
                        let new_dur = new_src.duration()?;
                        let tl_end = c.tl_range.start.add(&new_dur)?;
                        let _ = old_dur;
                        c.src_range = new_src;
                        c.tl_range.end = tl_end;
                    }
                }
                OpType::MoveClip => {
                    let Some(c) = after
                        .timeline
                        .clips
                        .iter_mut()
                        .find(|c| c.clip_id == op.target_clip_id)
                    else {
                        let mut d = empty_detail();
                        d.at_time = Some(b.tl_range.start);
                        return Ok(ApplySimOutcome::Rejected {
                            impact_plan: pre_impact,
                            diagnostics: vec![make_diagnostic(
                                ConflictCode::GapOrDuration,
                                vec![],
                                None,
                                d,
                            )],
                        });
                    };
                    if let Some(target_start) = op.split_time {
                        let dur = c.tl_range.duration()?;
                        c.tl_range.start = target_start;
                        c.tl_range.end = target_start.add(&dur)?;
                    }
                }
            }
        }

        // Check `target_tracks` constraint if specified
        if !intent.target_tracks.is_empty() {
            for op in &b.ops {
                if let Some(c) = before
                    .timeline
                    .clips
                    .iter()
                    .find(|c| c.clip_id == op.target_clip_id)
                {
                    if !intent.target_tracks.contains(&c.track_id) {
                        let mut d = empty_detail();
                        d.at_time = Some(b.tl_range.start);
                        return Ok(ApplySimOutcome::Rejected {
                            impact_plan: pre_impact,
                            diagnostics: vec![make_diagnostic(
                                ConflictCode::BoundaryIntrusion,
                                vec![],
                                None,
                                d,
                            )],
                        });
                    }
                }
            }
        }
    }

    // 5. Post-simulation ImpactPlan & LockEngine (is_manual = false)
    let impact_plan = compute_apply_impact(before, branch, &selected_bundles, Some(&after))?;
    // Notice: if a bundle is an atomic DeleteClip+ReplaceClip (like MV-R2) where the deleted clip
    // had NO lock, `has_delete_op` should only trigger lock violation if a locked clip was deleted!
    let eval = LockEngine::evaluate(
        before,
        &after,
        &impact_plan,
        false,
        has_delete_op,
        has_split_op,
        false,
        &shortage_hints,
    )?;

    let warnings = match eval {
        LockEvalDecision::Reject { diagnostics } => {
            return Ok(ApplySimOutcome::Rejected {
                impact_plan,
                diagnostics,
            });
        }
        LockEvalDecision::Pending {
            reason,
            diagnostics,
            pending_anchors,
            pending_flash_ranges,
        } => {
            return Ok(ApplySimOutcome::Pending {
                reason,
                impact_plan,
                diagnostics,
                pending_anchors,
                pending_flash_ranges,
            });
        }
        LockEvalDecision::Pass { warnings, .. } => warnings,
    };

    // 6. Priority 8: New <=3f flash fragment Soft-Block (IR-03)
    if !impact_plan.new_short_fragments_le_3f.is_empty() {
        let mut unconfirmed = Vec::new();
        for frag in &impact_plan.new_short_fragments_le_3f {
            let confirmed = request.explicit_flash_confirm_ranges.iter().any(|cr| {
                cr.start.cmp_time(&frag.start) == Ok(Ordering::Equal)
                    && cr.end.cmp_time(&frag.end) == Ok(Ordering::Equal)
            });
            if !confirmed {
                unconfirmed.push(*frag);
            }
        }
        if !unconfirmed.is_empty() {
            let mut d = empty_detail();
            d.at_time = Some(unconfirmed[0].start);
            d.affected_ranges = unconfirmed.clone();
            d.suggested_resolutions = vec!["CONFIRM_FLASH_RANGES".into()];
            return Ok(ApplySimOutcome::Pending {
                reason: PendingReason::UnconfirmedFlashFragment,
                impact_plan,
                diagnostics: vec![make_diagnostic(ConflictCode::FlashFrame, vec![], None, d)],
                pending_anchors: Vec::new(),
                pending_flash_ranges: unconfirmed,
            });
        }
    }

    // 7. Materialize AutoLocks & update CumulativeProtectedSet + active_branch_id
    for b in &selected_bundles {
        for al in &b.auto_locks_on_accept {
            let mut scoped_clips: Vec<Id> = Vec::new();
            let mut scoped_tracks: BTreeSet<Id> = BTreeSet::new();
            for c in &after.timeline.clips {
                let track_ok =
                    intent.target_tracks.is_empty() || intent.target_tracks.contains(&c.track_id);
                if track_ok && c.tl_range.overlaps(&al.tl_range)? {
                    scoped_clips.push(c.clip_id.clone());
                    scoped_tracks.insert(c.track_id.clone());
                }
            }
            scoped_clips.sort();
            let lock_entry = LockEntry {
                lock_id: al.lock_id.clone(),
                lock_code: al.lock_code,
                lock_type: al.lock_type,
                strength: al.strength,
                scope: LockScope {
                    track_ids: scoped_tracks.into_iter().collect(),
                    clip_ids: scoped_clips,
                    tl_range: al.tl_range,
                    edge_times: Vec::new(),
                },
                constraints: LockConstraints {
                    sync_policy: None,
                    anchor_ids: Vec::new(),
                    tolerance_frames: 0,
                    allow_speed_change: false,
                    allow_ripple_shift: false,
                    guard_adjacent_transition: al.guard_adjacent_transition,
                    guard_audio_overlap: al.guard_audio_overlap,
                    guard_speed_ramp: al.guard_speed_ramp,
                    preserve_clip_id: true,
                    relative_anchor: None,
                },
                created_at_rev: new_rev,
                created_by: "ai_partial_accept".into(),
                reason: format!("auto_lock:{}:{}", intent.case_id, b.bundle_id),
            };
            let fp = fingerprint(&after.timeline.clips, &lock_entry);
            after.lock_table.push(lock_entry);
            after
                .cumulative_protected_set
                .protected_lock_id_set
                .push(al.lock_id.clone());
            after.cumulative_protected_set.entries.push(ProtectedEntry {
                lock_id: al.lock_id.clone(),
                since_rev: new_rev,
                origin_case: intent.case_id.clone(),
                strength: al.strength,
                frame_fingerprint: fp,
            });
        }
    }
    after.lock_table.sort_by(|a, b| a.lock_id.cmp(&b.lock_id));
    after.cumulative_protected_set.protected_lock_id_set.sort();
    after
        .cumulative_protected_set
        .entries
        .sort_by(|a, b| a.lock_id.cmp(&b.lock_id));
    after.cumulative_protected_set.as_of_rev = new_rev;
    after.active_branch_id = Some(branch.branch_id.clone());

    // Post-verify all pre-existing CPS entries are preserved 100% identically
    let after_cps: BTreeMap<&str, &ProtectedEntry> = after
        .cumulative_protected_set
        .entries
        .iter()
        .map(|e| (e.lock_id.as_str(), e))
        .collect();
    for b_entry in &before.cumulative_protected_set.entries {
        let Some(a_entry) = after_cps.get(b_entry.lock_id.as_str()) else {
            return Err(CoreError::InvalidOperation(format!(
                "prior CPS entry {} missing after apply",
                b_entry.lock_id
            )));
        };
        if a_entry.frame_fingerprint != b_entry.frame_fingerprint {
            return Err(CoreError::InvalidOperation(format!(
                "prior CPS fingerprint mutated for {}",
                b_entry.lock_id
            )));
        }
    }

    let rejected_bundle_ids: Vec<Id> = branch
        .bundles
        .iter()
        .filter(|b| !request.selected_bundle_ids.contains(&b.bundle_id))
        .map(|b| b.bundle_id.clone())
        .collect();

    Ok(ApplySimOutcome::Ready {
        after,
        impact_plan,
        warnings,
        allowed_ranges: intent.allowed_ranges.clone(),
        confirmed_flash_ranges: request.explicit_flash_confirm_ranges.clone(),
        applied_bundle_ids: request.selected_bundle_ids.clone(),
        rejected_bundle_ids,
    })
}

/// Converts a `ApplySimOutcome::Rejected` / `Pending` directly when no state commit occurs.
impl From<ApplySimOutcome> for CommandOutcome {
    fn from(value: ApplySimOutcome) -> Self {
        match value {
            ApplySimOutcome::Pending {
                reason,
                impact_plan,
                diagnostics,
                pending_anchors,
                pending_flash_ranges,
            } => CommandOutcome::ReviewPending {
                reason,
                impact_plan,
                diagnostics,
                pending_anchors,
                pending_flash_ranges,
            },
            ApplySimOutcome::Rejected {
                impact_plan,
                diagnostics,
            } => CommandOutcome::Rejected {
                impact_plan,
                diagnostics,
            },
            ApplySimOutcome::Ready { .. } => unreachable!("Ready must be committed by Session"),
        }
    }
}
