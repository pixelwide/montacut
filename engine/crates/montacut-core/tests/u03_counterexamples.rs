mod common;

use common::{assert_6state_immutable, frames, frames_t, load_json, load_mv_history, load_project};
use montacut_core::{
    ClipEdge, CommandOutcome, ManualCommand, PendingReason, Session, ordered_codes,
};
use montacut_ir::canon::{payload_hash, state_hash};
use montacut_ir::model::{
    ApplyRequest, ApprovalSource, AssetStatus, BranchStatus, CandidateBranch, ConflictCode,
    Decision, EditIntent, EditOp, LockCode, LockEntry, LockStrength, LockType, OpType, PoolStatus,
    Project, ReviewBundle, SpeedRamp, SpeedRampKind, SyncPolicy, TrackKind, Transition,
    TransitionKind, VerifiedBy,
};
use montacut_ir::time::{Speed, TimeRange};
use std::collections::BTreeSet;

fn collect_codes(
    diags: &[montacut_ir::model::DiagnosticEnvelope],
    set: &mut BTreeSet<ConflictCode>,
) {
    for d in diags {
        for c in ordered_codes(&d.diagnostic) {
            set.insert(c);
        }
    }
}

fn single_op_ai_pack(
    p: &Project,
    case_id: &str,
    allowed_ranges: Vec<TimeRange>,
    ops: Vec<EditOp>,
    flash_confirm: Vec<TimeRange>,
) -> (EditIntent, CandidateBranch, ApplyRequest) {
    let intent = EditIntent {
        intent_id: format!("int_{case_id}"),
        case_id: case_id.to_string(),
        base_rev: p.current_rev,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: allowed_ranges.clone(),
        allowed_properties: vec!["asset_selection".into(), "src_range".into()],
        respected_locks: p.lock_table.iter().map(|l| l.lock_id.clone()).collect(),
        prompt_summary: format!("test {case_id}"),
        ruleset_version: "mv-chorus-rule/0.2".into(),
        requested_by: "human".into(),
    };
    let tl_range = allowed_ranges
        .first()
        .cloned()
        .unwrap_or_else(|| frames(0, 30));
    let branch = CandidateBranch {
        branch_id: format!("br_{case_id}"),
        intent_id: intent.intent_id.clone(),
        parent_rev: p.current_rev,
        hypothesis_label: format!("hyp {case_id}"),
        status: BranchStatus::Ready,
        available_for_redo: false,
        bundles: vec![ReviewBundle {
            bundle_id: format!("bnd_{case_id}"),
            tl_range,
            requires_split_at: vec![],
            cross_boundary_dependencies: vec![],
            new_short_fragments_le_3f: vec![],
            ops,
            auto_locks_on_accept: vec![],
            dependencies: vec![],
            decision: Decision::Accept,
        }],
        rejection_log: vec![],
    };
    let selected = vec![format!("bnd_{case_id}")];
    let ph = payload_hash(&branch, &selected, &flash_confirm).unwrap();
    let req = ApplyRequest {
        request_id: format!("req_{case_id}"),
        idempotency_key: format!("idem_{case_id}"),
        project_id: p.project_id.clone(),
        intent_id: intent.intent_id.clone(),
        base_rev: p.current_rev,
        branch_id: branch.branch_id.clone(),
        selected_bundle_ids: selected,
        explicit_flash_confirm_ranges: flash_confirm,
        payload_hash: ph,
        approval_source: ApprovalSource::GuiHuman,
    };
    (intent, branch, req)
}

#[test]
fn u03_inputs_registry_and_all_counterexamples() {
    let inputs = load_json("fixtures/synthetic/expected/u03_inputs.json");
    let cases = inputs["cases"].as_array().expect("u03_inputs.cases array");
    assert_eq!(cases.len(), 12, "u03_inputs must contain 12 entries");
    let expected_ids: BTreeSet<String> = [
        "X2-fixed-pm1",
        "X2-new-pm2",
        "X2-new-pm3",
        "X2-unconfirmed",
        "R2-shortage",
        "X3-ripple",
        "X1-intrusion",
        "R1-dependent",
        "R1-flash",
        "X1-stale",
        "shorts-ripple",
        "history",
    ]
    .into_iter()
    .map(String::from)
    .collect();
    let actual_ids: BTreeSet<String> = cases
        .iter()
        .map(|c| c["id"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(actual_ids, expected_ids, "no missing or extra u03_inputs");

    let mut emitted_codes: BTreeSet<ConflictCode> = BTreeSet::new();
    let mut verified_case_ids: BTreeSet<String> = BTreeSet::new();
    let mut rejection_checks = 0usize;

    let mv_v0 = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mv_v1 = load_project("fixtures/synthetic/exchange/mv_v1.project.json");
    let shorts = load_project("fixtures/synthetic/exchange/shorts.project.json");

    // 1. X2-fixed-pm1: Manual + AI ±1f drift on PinnedFixed0f locked clp_vocal_S + 0f sync pass
    {
        for (drift, tl_range, src_range) in [
            (-1i64, frames(599, 839), frames(0, 240)),
            (1i64, frames(601, 841), frames(0, 240)),
        ] {
            let mut s = Session::new(mv_v1.clone());
            let before = s.clone();
            let out = s
                .execute_manual(ManualCommand::OverwriteClip {
                    track_id: "trk_v1".into(),
                    tl_range,
                    asset_id: "ast_vocal_S".into(),
                    src_range,
                    new_clip_id: format!("clp_s_manual_{drift}"),
                    role_hint: None,
                })
                .unwrap();
            match out {
                CommandOutcome::Rejected { diagnostics, .. } => {
                    collect_codes(&diagnostics, &mut emitted_codes);
                    let codes = ordered_codes(&diagnostics[0].diagnostic);
                    assert_eq!(
                        diagnostics[0].diagnostic.primary_code,
                        ConflictCode::LockViolation
                    );
                    assert!(codes.contains(&ConflictCode::SyncDrift));
                    assert_eq!(diagnostics[0].diagnostic.signed_drift_frames, Some(drift));
                }
                other => panic!("expected X2-fixed-pm1 manual reject, got {other:?}"),
            }
            assert_6state_immutable(&before, &s);
            rejection_checks += 1;

            // AI bundle MoveClip/ReplaceClip producing ±1f drift
            let mut s_ai = Session::new(mv_v1.clone());
            let (intent, branch, req) = single_op_ai_pack(
                s_ai.project(),
                &format!("x2_fixed_{drift}"),
                vec![frames(600, 840)],
                vec![EditOp {
                    op_id: "op_shift_s".into(),
                    op_type: OpType::MoveClip,
                    target_clip_id: "clp_vocal_S".into(),
                    split_time: Some(frames_t(600 + drift)),
                    resulting_clip_ids: vec![],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "shift vocal S".into(),
                }],
                vec![],
            );
            let out_ai = s_ai.apply_bundles(&intent, &branch, &req).unwrap();
            match out_ai {
                CommandOutcome::Rejected { diagnostics, .. } => {
                    collect_codes(&diagnostics, &mut emitted_codes);
                    assert_eq!(
                        diagnostics[0].diagnostic.primary_code,
                        ConflictCode::LockViolation
                    );
                    assert!(
                        diagnostics[0]
                            .diagnostic
                            .secondary_codes
                            .contains(&ConflictCode::SyncDrift)
                    );
                }
                other => panic!("expected X2-fixed-pm1 AI reject, got {other:?}"),
            }
            rejection_checks += 1;
        }

        // 0f sync pass when hard lock is unlocked cleanly
        let mut s0 = Session::new(mv_v1.clone());
        let out_unlock = s0
            .execute_manual(ManualCommand::UnlockHard {
                lock_id: "lck_vocal_S".into(),
            })
            .unwrap();
        assert!(matches!(out_unlock, CommandOutcome::Committed { .. }));
        let out_0f = s0
            .execute_manual(ManualCommand::ReplaceSameLength {
                target_clip_id: "clp_vocal_S".into(),
                new_clip_id: "clp_vocal_S_0f".into(),
                new_asset_id: "ast_vocal_S".into(),
                new_src_range: frames(0, 240),
                new_speed: None,
                speed_approved: false,
                new_audio_muted: Some(true),
            })
            .unwrap();
        assert!(matches!(out_0f, CommandOutcome::Committed { .. }));
        verified_case_ids.insert("X2-fixed-pm1".into());
    }

    // 2. X2-new-pm2: New take trial anchor ±2f pass, ±3f reject
    {
        let mut p = mv_v1.clone();
        p.lock_table.retain(|l| l.lock_id != "lck_vocal_S");
        let mut trial_lock = mv_v1
            .lock_table
            .iter()
            .find(|l| l.lock_id == "lck_vocal_S")
            .unwrap()
            .clone();
        trial_lock.lock_id = "lck_trial_pm2".into();
        trial_lock.lock_code = LockCode::L02;
        trial_lock.strength = LockStrength::AiGuard;
        trial_lock.constraints.sync_policy = Some(SyncPolicy::SyncTestOrNewPick);
        trial_lock.constraints.tolerance_frames = 2;
        trial_lock.constraints.anchor_ids = vec!["vsync_S60_660".into()];
        p.lock_table.push(trial_lock);
        p.timeline.markers.vocal_sync_anchors[0].quality_tolerance_frames = 2;
        p.timeline.markers.vocal_sync_anchors[0].verified_by = VerifiedBy::Human;

        // +2f passes (place ast_vocal_S[0,238) on [602, 840) => S[60] at 662, +2f)
        let mut s_pass = Session::new(p.clone());
        let out_pass = s_pass
            .execute_manual(ManualCommand::OverwriteClip {
                track_id: "trk_v1".into(),
                tl_range: frames(602, 840),
                asset_id: "ast_vocal_S".into(),
                src_range: frames(0, 238),
                new_clip_id: "clp_s_pm2_ok".into(),
                role_hint: None,
            })
            .unwrap();
        assert!(matches!(out_pass, CommandOutcome::Committed { .. }));

        // +3f rejects
        let mut s_fail = Session::new(p.clone());
        let before = s_fail.clone();
        let out_fail = s_fail
            .execute_manual(ManualCommand::OverwriteClip {
                track_id: "trk_v1".into(),
                tl_range: frames(603, 840),
                asset_id: "ast_vocal_S".into(),
                src_range: frames(0, 237),
                new_clip_id: "clp_s_pm3_bad".into(),
                role_hint: None,
            })
            .unwrap();
        match out_fail {
            CommandOutcome::Rejected { diagnostics, .. } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                assert!(diagnostics.iter().any(|d| {
                    ordered_codes(&d.diagnostic).contains(&ConflictCode::SyncDrift)
                        && d.diagnostic.signed_drift_frames == Some(3)
                }));
            }
            other => panic!("expected X2-new-pm2 +3f reject, got {other:?}"),
        }
        assert_6state_immutable(&before, &s_fail);
        rejection_checks += 1;
        verified_case_ids.insert("X2-new-pm2".into());
    }

    // 3. X2-new-pm3: ±3f pass, ±4f reject + phoneme cut boundary lock rejection
    {
        let mut p = mv_v1.clone();
        p.lock_table.retain(|l| l.lock_id != "lck_vocal_S");
        let mut trial_lock = mv_v1
            .lock_table
            .iter()
            .find(|l| l.lock_id == "lck_vocal_S")
            .unwrap()
            .clone();
        trial_lock.lock_id = "lck_trial_pm3".into();
        trial_lock.lock_code = LockCode::L02;
        trial_lock.strength = LockStrength::AiGuard;
        trial_lock.constraints.sync_policy = Some(SyncPolicy::SyncTestOrNewPick);
        trial_lock.constraints.tolerance_frames = 3;
        trial_lock.constraints.anchor_ids = vec!["vsync_S60_660".into()];
        p.lock_table.push(trial_lock);
        p.timeline.markers.vocal_sync_anchors[0].quality_tolerance_frames = 3;
        p.timeline.markers.vocal_sync_anchors[0].verified_by = VerifiedBy::Human;

        let mut s_ok = Session::new(p.clone());
        let out_ok = s_ok
            .execute_manual(ManualCommand::OverwriteClip {
                track_id: "trk_v1".into(),
                tl_range: frames(603, 840),
                asset_id: "ast_vocal_S".into(),
                src_range: frames(0, 237),
                new_clip_id: "clp_s_pm3_ok".into(),
                role_hint: None,
            })
            .unwrap();
        assert!(matches!(out_ok, CommandOutcome::Committed { .. }));

        let mut s_bad = Session::new(p.clone());
        let out_bad = s_bad
            .execute_manual(ManualCommand::OverwriteClip {
                track_id: "trk_v1".into(),
                tl_range: frames(604, 840),
                asset_id: "ast_vocal_S".into(),
                src_range: frames(0, 236),
                new_clip_id: "clp_s_pm4_bad".into(),
                role_hint: None,
            })
            .unwrap();
        match out_bad {
            CommandOutcome::Rejected { diagnostics, .. } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                assert!(diagnostics.iter().any(|d| {
                    ordered_codes(&d.diagnostic).contains(&ConflictCode::SyncDrift)
                        && d.diagnostic.signed_drift_frames == Some(4)
                }));
            }
            other => panic!("expected X2-new-pm3 +4f reject, got {other:?}"),
        }

        // Phoneme boundary cut at 660 on locked phoneme edge
        let mut s_ph = Session::new(mv_v1.clone());
        let mut ph_lock = LockEntry {
            lock_id: "lck_phoneme_660".into(),
            lock_code: LockCode::L02,
            lock_type: LockType::SyncCorrespondence,
            strength: LockStrength::HardLock,
            scope: mv_v1.lock_table[0].scope.clone(),
            constraints: mv_v1.lock_table[0].constraints.clone(),
            created_at_rev: mv_v1.current_rev,
            created_by: "X2-new-pm3".into(),
            reason: "phoneme edge".into(),
        };
        ph_lock.scope.tl_range = frames(659, 661);
        ph_lock.constraints.sync_policy = None;
        ph_lock.constraints.anchor_ids = vec![];
        s_ph.execute_manual(ManualCommand::LockHard {
            lock: ph_lock,
            origin_case: "X2-new-pm3".into(),
        })
        .unwrap();
        let out_cut = s_ph
            .execute_manual(ManualCommand::SplitClip {
                clip_id: "clp_vocal_S".into(),
                split_time: frames_t(660),
                left_clip_id: "clp_s_l".into(),
                right_clip_id: "clp_s_r".into(),
            })
            .unwrap();
        assert!(matches!(out_cut, CommandOutcome::Rejected { .. }));
        verified_case_ids.insert("X2-new-pm3".into());
    }

    // 4. X2-unconfirmed: VerifiedBy::Auto -> ReviewPending -> VerifyVocalAnchor -> Committed
    {
        let mut p = mv_v1.clone();
        p.lock_table.retain(|l| l.lock_id != "lck_vocal_S");
        let mut trial_lock = mv_v1
            .lock_table
            .iter()
            .find(|l| l.lock_id == "lck_vocal_S")
            .unwrap()
            .clone();
        trial_lock.lock_id = "lck_trial_unconf".into();
        trial_lock.strength = LockStrength::AiGuard;
        trial_lock.constraints.sync_policy = Some(SyncPolicy::SyncTestOrNewPick);
        trial_lock.constraints.tolerance_frames = 2;
        trial_lock.constraints.anchor_ids = vec!["vsync_S60_660".into()];
        p.lock_table.push(trial_lock);
        p.timeline.markers.vocal_sync_anchors[0].verified_by = VerifiedBy::Auto;

        let mut s = Session::new(p);
        let before = s.clone();
        let out_pending = s
            .execute_manual(ManualCommand::OverwriteClip {
                track_id: "trk_v1".into(),
                tl_range: frames(601, 840),
                asset_id: "ast_vocal_S".into(),
                src_range: frames(0, 239),
                new_clip_id: "clp_s_pend".into(),
                role_hint: None,
            })
            .unwrap();
        match out_pending {
            CommandOutcome::ReviewPending {
                reason,
                pending_anchors,
                ..
            } => {
                assert_eq!(reason, PendingReason::UnconfirmedSyncAnchor);
                assert_eq!(pending_anchors, vec!["vsync_S60_660".to_string()]);
            }
            other => panic!("expected ReviewPending(UnconfirmedSyncAnchor), got {other:?}"),
        }
        assert_6state_immutable(&before, &s);

        let out_ver = s
            .execute_manual(ManualCommand::VerifyVocalAnchor {
                anchor_id: "vsync_S60_660".into(),
            })
            .unwrap();
        assert!(matches!(out_ver, CommandOutcome::Committed { .. }));
        let out_ok = s
            .execute_manual(ManualCommand::OverwriteClip {
                track_id: "trk_v1".into(),
                tl_range: frames(601, 840),
                asset_id: "ast_vocal_S".into(),
                src_range: frames(0, 239),
                new_clip_id: "clp_s_ok_after_verify".into(),
                role_hint: None,
            })
            .unwrap();
        assert!(matches!(out_ok, CommandOutcome::Committed { .. }));
        verified_case_ids.insert("X2-unconfirmed".into());
    }

    // 5. R2-shortage: Stage A (ReserveUnselected) + Stage B (58f shortage=2) + Alt 65f pass
    {
        let mut s = Session::new(mv_v1.clone());
        let before = s.clone();
        // Stage A: ReserveUnselected
        let (intent_a, branch_a, req_a) = single_op_ai_pack(
            s.project(),
            "r2_stage_a",
            vec![frames(840, 900)],
            vec![
                EditOp {
                    op_id: "op_del_g".into(),
                    op_type: OpType::DeleteClip,
                    target_clip_id: "clp_end_G".into(),
                    split_time: None,
                    resulting_clip_ids: vec![],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "merge".into(),
                },
                EditOp {
                    op_id: "op_rep_e".into(),
                    op_type: OpType::ReplaceClip,
                    target_clip_id: "clp_end_E".into(),
                    split_time: None,
                    resulting_clip_ids: vec![],
                    new_clip_id: Some("clp_end_L58".into()),
                    new_asset_id: Some("ast_end_L58".into()),
                    new_src_range: Some(frames(0, 58)),
                    new_speed: Some(Speed::ONE),
                    new_audio_muted: Some(true),
                    reason: "reserve asset".into(),
                },
            ],
            vec![],
        );
        let out_a = s.apply_bundles(&intent_a, &branch_a, &req_a).unwrap();
        match out_a {
            CommandOutcome::Rejected { diagnostics, .. } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::UnusableOrIsolated
                );
            }
            other => panic!("expected R2 Stage A reject, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
        rejection_checks += 1;

        // Stage B: Promote asset -> SourceShortage(shortage_frames = 2)
        s.execute_manual(ManualCommand::PromoteAsset {
            asset_id: "ast_end_L58".into(),
        })
        .unwrap();
        let before_b = s.clone();
        let (intent_b, branch_b, req_b) = single_op_ai_pack(
            s.project(),
            "r2_stage_b",
            vec![frames(840, 900)],
            vec![
                EditOp {
                    op_id: "op_del_g".into(),
                    op_type: OpType::DeleteClip,
                    target_clip_id: "clp_end_G".into(),
                    split_time: None,
                    resulting_clip_ids: vec![],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "merge".into(),
                },
                EditOp {
                    op_id: "op_rep_e".into(),
                    op_type: OpType::ReplaceClip,
                    target_clip_id: "clp_end_E".into(),
                    split_time: None,
                    resulting_clip_ids: vec![],
                    new_clip_id: Some("clp_end_L58".into()),
                    new_asset_id: Some("ast_end_L58".into()),
                    new_src_range: Some(frames(0, 58)),
                    new_speed: Some(Speed::ONE),
                    new_audio_muted: Some(true),
                    reason: "58f into 60f slot".into(),
                },
            ],
            vec![],
        );
        let out_b = s.apply_bundles(&intent_b, &branch_b, &req_b).unwrap();
        match out_b {
            CommandOutcome::Rejected { diagnostics, .. } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::SourceShortage
                );
                assert_eq!(diagnostics[0].detail.shortage_frames, Some(2));
            }
            other => panic!("expected R2 Stage B shortage reject, got {other:?}"),
        }
        assert_6state_immutable(&before_b, &s);
        rejection_checks += 1;

        // Alt: ast_end_L (65f) commits
        let (intent_ok, branch_ok, req_ok) = single_op_ai_pack(
            s.project(),
            "r2_alt_l",
            vec![frames(840, 900)],
            vec![
                EditOp {
                    op_id: "op_del_g".into(),
                    op_type: OpType::DeleteClip,
                    target_clip_id: "clp_end_G".into(),
                    split_time: None,
                    resulting_clip_ids: vec![],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "merge".into(),
                },
                EditOp {
                    op_id: "op_rep_e".into(),
                    op_type: OpType::ReplaceClip,
                    target_clip_id: "clp_end_E".into(),
                    split_time: None,
                    resulting_clip_ids: vec![],
                    new_clip_id: Some("clp_end_L".into()),
                    new_asset_id: Some("ast_end_L".into()),
                    new_src_range: Some(frames(5, 65)),
                    new_speed: Some(Speed::ONE),
                    new_audio_muted: Some(true),
                    reason: "65f asset into 60f slot".into(),
                },
            ],
            vec![],
        );
        assert!(matches!(
            s.apply_bundles(&intent_ok, &branch_ok, &req_ok).unwrap(),
            CommandOutcome::Committed { .. }
        ));
        verified_case_ids.insert("R2-shortage".into());
    }

    // 6. X3-ripple: clp_conn_B +6f ripple blocked at 600 vs independent source trim [6,186) pass
    {
        let mut s = Session::new(mv_v1.clone());
        let before = s.clone();
        let out_rip = s
            .execute_manual(ManualCommand::TrimEdge {
                clip_id: "clp_conn_B".into(),
                edge: ClipEdge::End,
                new_time: frames_t(606),
                ripple: true,
            })
            .unwrap();
        match out_rip {
            CommandOutcome::Rejected { diagnostics, .. } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::RippleBlocked
                );
                assert_eq!(diagnostics[0].detail.shift_frames, Some(6));
                assert_eq!(
                    diagnostics[0].detail.first_displaced_lock_boundary,
                    Some(frames_t(600))
                );
                assert!(
                    diagnostics[0]
                        .detail
                        .violated_lock_ids
                        .contains(&"lck_vocal_S".to_string())
                );
            }
            other => panic!("expected X3-ripple reject, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
        rejection_checks += 1;

        // Independent source trim [6,186) on same 180f timeline range
        let out_trim_src = s
            .execute_manual(ManualCommand::ReplaceSameLength {
                target_clip_id: "clp_conn_B".into(),
                new_clip_id: "clp_conn_B_s6".into(),
                new_asset_id: "ast_conn_B".into(),
                new_src_range: frames(6, 186),
                new_speed: None,
                speed_approved: false,
                new_audio_muted: Some(true),
            })
            .unwrap();
        assert!(matches!(out_trim_src, CommandOutcome::Committed { .. }));
        verified_case_ids.insert("X3-ripple".into());
    }

    // 7. X1-intrusion: [299, 360) hits BoundaryIntrusion, BoundaryPinLocked, NoReplaceLocked; [300,360) passes
    {
        let mut s = Session::new(mv_v0.clone());
        let before = s.clone();
        let out_299 = s
            .execute_manual(ManualCommand::OverwriteClip {
                track_id: "trk_v1".into(),
                tl_range: frames(299, 360),
                asset_id: "ast_dance_A".into(),
                src_range: frames(0, 61),
                new_clip_id: "clp_intr_299".into(),
                role_hint: None,
            })
            .unwrap();
        match out_299 {
            CommandOutcome::Rejected { diagnostics, .. } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                let codes = ordered_codes(&diagnostics[0].diagnostic);
                assert!(codes.contains(&ConflictCode::LockViolation));
                assert!(codes.contains(&ConflictCode::BoundaryIntrusion));
                let res = &diagnostics[0].detail.suggested_resolutions;
                assert!(res.contains(&"RE_SELECT_RANGE_ONLY".to_string()));
                assert!(res.contains(&"CMD_UNLOCK_HARD".to_string()));
            }
            other => panic!("expected X1-intrusion reject at 299, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
        rejection_checks += 1;

        // Clean [300, 360) commits cleanly
        let (intent_300, branch_300, req_300) = single_op_ai_pack(
            s.project(),
            "x1_300_ok",
            vec![frames(300, 360)],
            vec![
                EditOp {
                    op_id: "op_split".into(),
                    op_type: OpType::SplitClip,
                    target_clip_id: "clp_dance_D".into(),
                    split_time: Some(frames_t(360)),
                    resulting_clip_ids: vec!["clp_d_l".into(), "clp_d_r".into()],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "split at 360".into(),
                },
                EditOp {
                    op_id: "op_rep".into(),
                    op_type: OpType::ReplaceClip,
                    target_clip_id: "clp_d_l".into(),
                    split_time: None,
                    resulting_clip_ids: vec![],
                    new_clip_id: Some("clp_dance_A_300".into()),
                    new_asset_id: Some("ast_dance_A".into()),
                    new_src_range: Some(frames(40, 100)),
                    new_speed: Some(Speed::ONE),
                    new_audio_muted: Some(true),
                    reason: "clean [300,360)".into(),
                },
            ],
            vec![],
        );
        assert!(matches!(
            s.apply_bundles(&intent_300, &branch_300, &req_300).unwrap(),
            CommandOutcome::Committed { .. }
        ));
        verified_case_ids.insert("X1-intrusion".into());
    }

    // 8. R1-dependent: 6 dependency failure injections at t=360
    {
        for mode in 0..6 {
            let mut p = mv_v0.clone();
            if mode == 5 {
                // Missing SplitPreserve op when clip extends past [300,360)
                let mut s = Session::new(p);
                let before = s.clone();
                let (intent, branch, req) = single_op_ai_pack(
                    s.project(),
                    "r1_dep_nosplit",
                    vec![frames(300, 360)],
                    vec![EditOp {
                        op_id: "op_rep_only".into(),
                        op_type: OpType::ReplaceClip,
                        target_clip_id: "clp_dance_D".into(),
                        split_time: None,
                        resulting_clip_ids: vec![],
                        new_clip_id: Some("clp_dance_A_bad".into()),
                        new_asset_id: Some("ast_dance_A".into()),
                        new_src_range: Some(frames(40, 100)),
                        new_speed: Some(Speed::ONE),
                        new_audio_muted: Some(true),
                        reason: "missing split".into(),
                    }],
                    vec![],
                );
                let out = s.apply_bundles(&intent, &branch, &req).unwrap();
                match out {
                    CommandOutcome::Rejected { diagnostics, .. } => {
                        collect_codes(&diagnostics, &mut emitted_codes);
                        assert_eq!(
                            diagnostics[0].diagnostic.primary_code,
                            ConflictCode::DependentBundle
                        );
                    }
                    other => panic!("expected DependentBundle for mode {mode}, got {other:?}"),
                }
                assert_6state_immutable(&before, &s);
                rejection_checks += 1;
                continue;
            }

            let c = p
                .timeline
                .clips
                .iter_mut()
                .find(|c| c.clip_id == "clp_dance_D")
                .unwrap();
            match mode {
                0 => {
                    // Transition crossing split boundary at t=360
                    c.transition_in = Some(Transition {
                        kind: TransitionKind::Dissolve,
                        duration: frames_t(70),
                        spans_adjacent_frames: 0,
                        approved: true,
                    });
                }
                1 => {
                    // L/J-cut / non-zero offset crossing 360
                    c.audio_link.l_cut_offset = frames_t(-6);
                }
                2 => {
                    // Audio tail crossing 360
                    c.audio_link.audio_tail_range = Some(frames(350, 370));
                }
                3 => {
                    // Speed ramp crossing 360
                    c.speed_ramp = Some(SpeedRamp {
                        kind: SpeedRampKind::Interpolated,
                        tl_range: frames(300, 420),
                    });
                }
                4 => {
                    // Keyframe interpolation crossing 360
                    c.transform.keyframes = vec![
                        montacut_ir::model::Keyframe {
                            time: frames_t(330),
                            property: montacut_ir::model::KeyframeProperty::Opacity,
                            value_micro: 1_000_000,
                        },
                        montacut_ir::model::Keyframe {
                            time: frames_t(390),
                            property: montacut_ir::model::KeyframeProperty::Opacity,
                            value_micro: 500_000,
                        },
                    ];
                }
                _ => unreachable!(),
            }
            let mut s = Session::new(p);
            let before = s.clone();
            let (intent, branch, req) = single_op_ai_pack(
                s.project(),
                &format!("r1_dep_{mode}"),
                vec![frames(300, 360)],
                vec![EditOp {
                    op_id: "op_sp".into(),
                    op_type: OpType::SplitClip,
                    target_clip_id: "clp_dance_D".into(),
                    split_time: Some(frames_t(360)),
                    resulting_clip_ids: vec!["clp_dl".into(), "clp_dr".into()],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "split dep".into(),
                }],
                vec![],
            );
            let out = s.apply_bundles(&intent, &branch, &req).unwrap();
            match out {
                CommandOutcome::Rejected { diagnostics, .. } => {
                    collect_codes(&diagnostics, &mut emitted_codes);
                    assert_eq!(
                        diagnostics[0].diagnostic.primary_code,
                        ConflictCode::DependentBundle
                    );
                }
                other => panic!("expected DependentBundle for mode {mode}, got {other:?}"),
            }
            assert_6state_immutable(&before, &s);
            rejection_checks += 1;
        }
        verified_case_ids.insert("R1-dependent".into());
    }

    // 9. R1-flash: A/B/C/D + E(manual warning)
    {
        // A: split at 302 => <=3f [300,302) unconfirmed -> ReviewPending(UnconfirmedFlashFragment)
        let mut s = Session::new(mv_v0.clone());
        let before = s.clone();
        let (intent_a, branch_a, req_a) = single_op_ai_pack(
            s.project(),
            "r1_flash_a",
            vec![frames(300, 360)],
            vec![
                EditOp {
                    op_id: "op_sp_360".into(),
                    op_type: OpType::SplitClip,
                    target_clip_id: "clp_dance_D".into(),
                    split_time: Some(frames_t(360)),
                    resulting_clip_ids: vec!["clp_d_300_360".into(), "clp_d_360_420".into()],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "split 360".into(),
                },
                EditOp {
                    op_id: "op_sp_302".into(),
                    op_type: OpType::SplitClip,
                    target_clip_id: "clp_d_300_360".into(),
                    split_time: Some(frames_t(302)),
                    resulting_clip_ids: vec!["clp_flash_2f".into(), "clp_d_302_360".into()],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "2f flash".into(),
                },
            ],
            vec![],
        );
        let out_a = s.apply_bundles(&intent_a, &branch_a, &req_a).unwrap();
        match out_a {
            CommandOutcome::ReviewPending {
                reason,
                pending_flash_ranges,
                diagnostics,
                ..
            } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                assert_eq!(reason, PendingReason::UnconfirmedFlashFragment);
                assert_eq!(pending_flash_ranges, vec![frames(300, 302)]);
            }
            other => panic!("expected Flash ReviewPending, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);

        // C: with explicit flash confirm -> Committed
        let (intent_c, branch_c, req_c) = single_op_ai_pack(
            s.project(),
            "r1_flash_c",
            vec![frames(300, 360)],
            branch_a.bundles[0].ops.clone(),
            vec![frames(300, 302)],
        );
        assert!(matches!(
            s.apply_bundles(&intent_c, &branch_c, &req_c).unwrap(),
            CommandOutcome::Committed { .. }
        ));

        // B & D: 4f segment commits cleanly; partial confirmation still pauses on unconfirmed one
        let mut s_d = Session::new(mv_v0.clone());
        let (intent_d, branch_d, req_d) = single_op_ai_pack(
            s_d.project(),
            "r1_flash_d",
            vec![frames(300, 360)],
            vec![
                EditOp {
                    op_id: "op_sp_360".into(),
                    op_type: OpType::SplitClip,
                    target_clip_id: "clp_dance_D".into(),
                    split_time: Some(frames_t(360)),
                    resulting_clip_ids: vec!["clp_d_300_360".into(), "clp_d_360_420".into()],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "split 360".into(),
                },
                EditOp {
                    op_id: "op_sp_302".into(),
                    op_type: OpType::SplitClip,
                    target_clip_id: "clp_d_300_360".into(),
                    split_time: Some(frames_t(302)),
                    resulting_clip_ids: vec!["clp_flash_2f".into(), "clp_d_302_360".into()],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "2f flash".into(),
                },
                EditOp {
                    op_id: "op_sp_305".into(),
                    op_type: OpType::SplitClip,
                    target_clip_id: "clp_d_302_360".into(),
                    split_time: Some(frames_t(305)),
                    resulting_clip_ids: vec!["clp_flash_3f".into(), "clp_d_305_360".into()],
                    new_clip_id: None,
                    new_asset_id: None,
                    new_src_range: None,
                    new_speed: None,
                    new_audio_muted: None,
                    reason: "3f flash".into(),
                },
            ],
            vec![frames(300, 302)],
        );
        match s_d.apply_bundles(&intent_d, &branch_d, &req_d).unwrap() {
            CommandOutcome::ReviewPending {
                pending_flash_ranges,
                ..
            } => assert_eq!(pending_flash_ranges, vec![frames(302, 305)]),
            other => panic!("expected partial flash pending, got {other:?}"),
        }

        // E: Manual <=3f split succeeds with warning
        let mut s_m = Session::new(mv_v0.clone());
        let out_m = s_m
            .execute_manual(ManualCommand::SplitClip {
                clip_id: "clp_dance_D".into(),
                split_time: frames_t(302),
                left_clip_id: "clp_m_2f".into(),
                right_clip_id: "clp_m_rem".into(),
            })
            .unwrap();
        match out_m {
            CommandOutcome::Committed { warnings, .. } => {
                collect_codes(&warnings, &mut emitted_codes);
                assert!(
                    warnings
                        .iter()
                        .any(|w| w.diagnostic.primary_code == ConflictCode::FlashFrame)
                );
            }
            other => panic!("expected manual <=3f commit with warning, got {other:?}"),
        }
        verified_case_ids.insert("R1-flash".into());
    }

    // 10. X1-stale: 4 stale variants + fresh V1 submit
    {
        let mut s = Session::new(mv_v1.clone());
        let hist = load_mv_history();
        let (mut intent, mut branch, mut req) = (
            hist.edit_intent.clone(),
            hist.candidate_branch.clone(),
            hist.apply_request.clone(),
        );
        // mv_v0 intent (base_rev = 0) applied on mv_v1 (current_rev = 1) -> stale!
        let before = s.clone();
        let out_rev = s.apply_bundles(&intent, &branch, &req).unwrap();
        match out_rev {
            CommandOutcome::Rejected { diagnostics, .. } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::StaleRevision
                );
            }
            other => panic!("expected X1-stale rev mismatch, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
        rejection_checks += 1;

        // Corrupt payload_hash on current rev -> stale
        intent.base_rev = mv_v1.current_rev;
        branch.parent_rev = mv_v1.current_rev;
        req.base_rev = mv_v1.current_rev;
        req.payload_hash =
            "sha256:0000000000000000000000000000000000000000000000000000000000000000".into();
        let out_ph = s.apply_bundles(&intent, &branch, &req).unwrap();
        assert!(matches!(out_ph, CommandOutcome::Rejected { .. }));
        rejection_checks += 1;

        // Branch status Stale -> stale
        let mut stale_br = branch.clone();
        stale_br.status = BranchStatus::Stale;
        req.payload_hash = payload_hash(&stale_br, &req.selected_bundle_ids, &[]).unwrap();
        assert!(matches!(
            s.apply_bundles(&intent, &stale_br, &req).unwrap(),
            CommandOutcome::Rejected { .. }
        ));
        rejection_checks += 1;

        // Intent ID mismatch -> stale
        let mut bad_int = intent.clone();
        bad_int.intent_id = "int_other".into();
        assert!(matches!(
            s.apply_bundles(&bad_int, &branch, &req).unwrap(),
            CommandOutcome::Rejected { .. }
        ));
        rejection_checks += 1;
        verified_case_ids.insert("X1-stale".into());
    }

    // 11. shorts-ripple & 12. history summary checks in u03_inputs registry
    {
        let mut s_sh = Session::new(shorts);
        let before = s_sh.clone();
        let out_sh = s_sh
            .execute_manual(ManualCommand::TrimEdge {
                clip_id: "clp_speaker".into(),
                edge: ClipEdge::End,
                new_time: frames_t(186),
                ripple: true,
            })
            .unwrap();
        match out_sh {
            CommandOutcome::Rejected { diagnostics, .. } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::RippleBlocked
                );
            }
            other => panic!("expected shorts-ripple reject, got {other:?}"),
        }
        assert_6state_immutable(&before, &s_sh);
        verified_case_ids.insert("shorts-ripple".into());

        // history: MV-R1 apply -> Undo restores exact mv_v0 state_hash
        let mut s_h = Session::new(mv_v0.clone());
        let hist = load_mv_history();
        s_h.apply_bundles(
            &hist.edit_intent,
            &hist.candidate_branch,
            &hist.apply_request,
        )
        .unwrap();
        let u = s_h.undo().unwrap().unwrap();
        assert_eq!(u.state_hash, state_hash(&mv_v0).unwrap());
        verified_case_ids.insert("history".into());
    }

    // Extra coverage to emit ALL 13 ConflictCodes
    {
        // GuideAudioLeak: enable export on vocal guide track
        let mut s_g = Session::new(mv_v0.clone());
        let guide_trk = s_g
            .project()
            .timeline
            .tracks
            .iter()
            .find(|t| matches!(t.kind, TrackKind::AudioVocalGuide | TrackKind::AudioMrGuide))
            .unwrap()
            .track_id
            .clone();
        let out_g = s_g
            .execute_manual(ManualCommand::SetTrackExportEnabled {
                track_id: guide_trk,
                enabled: true,
            })
            .unwrap();
        match out_g {
            CommandOutcome::Rejected { diagnostics, .. } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::GuideAudioLeak
                );
            }
            other => panic!("expected GuideAudioLeak, got {other:?}"),
        }

        // UnusableOrIsolated: ast_bad_take; AssetOffline: offline asset
        let mut p_off = mv_v0.clone();
        p_off.assets[0].status = AssetStatus::Offline;
        let bad_asset_id = p_off.assets[0].asset_id.clone();
        let _s_off = Session::new(p_off);
        // Assign offline video asset (or find an unused video asset and mark it offline)
        let mut p_off2 = mv_v0.clone();
        let a_ref = p_off2
            .assets
            .iter_mut()
            .find(|a| a.asset_id == "ast_end_L")
            .unwrap();
        a_ref.status = AssetStatus::Offline;
        a_ref.pool_status = PoolStatus::ActiveValid;
        let _ = bad_asset_id;
        let mut s_off2 = Session::new(p_off2);
        let out_off = s_off2
            .execute_manual(ManualCommand::OverwriteClip {
                track_id: "trk_v1".into(),
                tl_range: frames(300, 360),
                asset_id: "ast_end_L".into(),
                src_range: frames(0, 60),
                new_clip_id: "clp_off".into(),
                role_hint: None,
            })
            .unwrap();
        match out_off {
            CommandOutcome::Rejected { diagnostics, .. } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::AssetOffline
                );
            }
            other => panic!("expected AssetOffline, got {other:?}"),
        }

        // UnapprovedSpeed: replace 30f clp_end_E with 60f of ast_dance_D at 2x speed without approval
        let mut s_sp = Session::new(mv_v0.clone());
        let out_sp = s_sp
            .execute_manual(ManualCommand::ReplaceSameLength {
                target_clip_id: "clp_end_E".into(),
                new_clip_id: "clp_sp_unapp".into(),
                new_asset_id: "ast_dance_D".into(),
                new_src_range: frames(0, 60),
                new_speed: Some(Speed { num: 2, den: 1 }),
                speed_approved: false,
                new_audio_muted: Some(true),
            })
            .unwrap();
        match out_sp {
            CommandOutcome::Rejected { diagnostics, .. } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::UnapprovedSpeed
                );
            }
            other => panic!("expected UnapprovedSpeed, got {other:?}"),
        }

        // GapOrDuration: deleting clp_dance_D (non-ripple) creates gap on video_primary
        let mut s_gap = Session::new(mv_v0.clone());
        let out_gap = s_gap
            .execute_manual(ManualCommand::DeleteClip {
                clip_id: "clp_dance_D".into(),
                ripple: false,
            })
            .unwrap();
        match out_gap {
            CommandOutcome::Rejected { diagnostics, .. } => {
                collect_codes(&diagnostics, &mut emitted_codes);
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::GapOrDuration
                );
            }
            other => panic!("expected GapOrDuration, got {other:?}"),
        }
    }

    assert_eq!(verified_case_ids.len(), 12);
    assert_eq!(
        emitted_codes.len(),
        13,
        "all 13 ConflictCodes must be emitted: {emitted_codes:?}"
    );

    println!("U03_INPUTS_CASES: {}/12", verified_case_ids.len());
    println!("CONFLICT_CODES_EMITTED: {}/13", emitted_codes.len());
    println!("REJECTION_6STATE_IMMUTABLE: {rejection_checks} cases passed");
}
