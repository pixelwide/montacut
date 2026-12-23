mod common;

use common::{
    assert_6state_immutable, assert_all_15_invariants_clean, assert_spot, build_mv_r2_pack, frames,
    frames_t, load_json, load_mv_history, load_project,
};
use montacut_core::{CommandOutcome, ManualCommand, Session, check_preserved_by_split};
use montacut_ir::model::{ConflictCode, LockEntry, Transition, TransitionKind};

#[test]
fn mv_r0_prep_lock_unlock_and_299_bleed() {
    // Prepare unlocked copy of V0 (before explicit locks lck_expr_F / lck_expr_edges are applied)
    let mut prep = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let explicit_locks: Vec<LockEntry> = prep
        .lock_table
        .iter()
        .filter(|l| l.lock_id == "lck_expr_F" || l.lock_id == "lck_expr_edges")
        .cloned()
        .collect();
    prep.lock_table
        .retain(|l| l.lock_id != "lck_expr_F" && l.lock_id != "lck_expr_edges");
    prep.cumulative_protected_set
        .protected_lock_id_set
        .retain(|id| id != "lck_expr_F" && id != "lck_expr_edges");
    prep.cumulative_protected_set
        .entries
        .retain(|e| e.lock_id != "lck_expr_F" && e.lock_id != "lck_expr_edges");

    let mut session = Session::new(prep);
    let initial_hash = session.state_hash().unwrap();

    // 1. Before explicit locks: RollEdit F/D 300 -> 298 succeeds, Undo restores
    let roll = session
        .execute_manual(ManualCommand::RollEdit {
            left_clip_id: "clp_expr_F".into(),
            right_clip_id: "clp_dance_D".into(),
            new_boundary_time: frames_t(298),
        })
        .unwrap();
    match roll {
        CommandOutcome::Committed { diff_report, .. } => {
            assert_all_15_invariants_clean(&diff_report);
        }
        other => panic!("expected Committed on unlocked roll, got {other:?}"),
    }
    assert_spot(session.project(), 297, "ast_expr_F", 97);
    assert_spot(session.project(), 298, "ast_dance_D", 98);

    let undone = session.undo().unwrap().expect("undo roll");
    assert_eq!(undone.state_hash, initial_hash);
    assert_spot(session.project(), 299, "ast_expr_F", 99);
    assert_spot(session.project(), 300, "ast_dance_D", 100);

    // 2. Apply explicit LOCK-03 and LOCK-04 on F
    for l in explicit_locks {
        let out = session
            .execute_manual(ManualCommand::LockHard {
                lock: l,
                origin_case: "MV-R0".into(),
            })
            .unwrap();
        assert!(matches!(out, CommandOutcome::Committed { .. }));
    }

    // 3. A direct human roll on the HARD_LOCK clip now commits and refreshes
    //    the lock scope; the untouched session keeps boundary 300 for the bleed test.
    let mut probe = session.clone();
    let rolled = probe
        .execute_manual(ManualCommand::RollEdit {
            left_clip_id: "clp_expr_F".into(),
            right_clip_id: "clp_dance_D".into(),
            new_boundary_time: frames_t(298),
        })
        .unwrap();
    assert!(
        matches!(rolled, CommandOutcome::Committed { .. }),
        "direct roll of locked clip must commit: {rolled:?}"
    );
    let refreshed = probe
        .project()
        .lock_table
        .iter()
        .find(|l| l.lock_id == "lck_expr_F")
        .unwrap();
    assert_eq!(refreshed.scope.tl_range, frames(240, 298));
    assert_eq!(session.project().timeline.clips.iter().find(|c| c.clip_id == "clp_expr_F").unwrap().tl_range, frames(240, 300));
    let snap_before = session.clone();

    // 4. 299 bleed via transition_in on clp_dance_D is blocked with CONFLICT_BOUNDARY_INTRUSION
    let bleed = session
        .execute_manual(ManualCommand::SetClipAttachment {
            clip_id: "clp_dance_D".into(),
            transition_in: Some(Transition {
                kind: TransitionKind::Dissolve,
                duration: frames_t(2),
                spans_adjacent_frames: 1,
                approved: true,
            }),
            transition_out: None,
            l_cut_offset: None,
            audio_tail_range: None,
            speed_ramp: None,
            audio_muted: None,
        })
        .unwrap();
    match bleed {
        CommandOutcome::Rejected { diagnostics, .. } => {
            assert_eq!(
                diagnostics[0].diagnostic.primary_code,
                ConflictCode::BoundaryIntrusion
            );
            assert_eq!(diagnostics[0].detail.boundary_time, Some(frames_t(300)));
            assert_eq!(diagnostics[0].detail.at_time, Some(frames_t(299)));
        }
        other => panic!("expected Rejected on 299 bleed, got {other:?}"),
    }
    assert_6state_immutable(&snap_before, &session);

    // 5. Explicit UnlockHard allows 300 -> 298 again
    let u1 = session
        .execute_manual(ManualCommand::UnlockHard {
            lock_id: "lck_expr_F".into(),
        })
        .unwrap();
    assert!(matches!(u1, CommandOutcome::Committed { .. }));
    let u2 = session
        .execute_manual(ManualCommand::UnlockHard {
            lock_id: "lck_expr_edges".into(),
        })
        .unwrap();
    assert!(matches!(u2, CommandOutcome::Committed { .. }));
    let roll_after_unlock = session
        .execute_manual(ManualCommand::RollEdit {
            left_clip_id: "clp_expr_F".into(),
            right_clip_id: "clp_dance_D".into(),
            new_boundary_time: frames_t(298),
        })
        .unwrap();
    assert!(matches!(
        roll_after_unlock,
        CommandOutcome::Committed { .. }
    ));
}

#[test]
fn mv_r1_r1b_r2_golden_flow_and_roundtrip() {
    let manifest = load_json("fixtures/synthetic/exchange/manifest.json");
    let docs = manifest["documents"].as_array().unwrap();
    let hash_for = |name: &str, key: &str| -> String {
        docs.iter().find(|d| d["name"] == name).unwrap()["hashes"][key]
            .as_str()
            .unwrap()
            .to_string()
    };

    let v0 = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let v1_golden = load_project("fixtures/synthetic/exchange/mv_v1.project.json");
    let v2_golden = load_project("fixtures/synthetic/exchange/mv_v2.project.json");
    let exp_v1 = load_json("fixtures/synthetic/expected/mv_v1.json");
    let exp_v2 = load_json("fixtures/synthetic/expected/mv_v2.json");
    let hist = load_mv_history();

    let v0_state_hash = hash_for("mv_v0.project", "state_hash");
    let v1_fm_hash = hash_for("mv_v1.project", "frame_map_hash");
    let v2_fm_hash = hash_for("mv_v2.project", "frame_map_hash");

    let mut session = Session::new(v0.clone());
    assert_eq!(session.state_hash().unwrap(), v0_state_hash);
    assert_eq!(session.project().active_branch_id, None);

    // ---- MV-R1: V0 -> V1 ----
    let out1 = session
        .apply_bundles(
            &hist.edit_intent,
            &hist.candidate_branch,
            &hist.apply_request,
        )
        .unwrap();
    let (v1_state_hash, v1_rev1_audit) = match out1 {
        CommandOutcome::Committed {
            rev,
            audit_seq,
            diff_report,
            revision_record,
            warnings,
            ..
        } => {
            assert_eq!(rev, 1);
            assert_eq!(audit_seq, 1);
            assert!(warnings.is_empty());
            assert_all_15_invariants_clean(&diff_report);
            assert_eq!(revision_record.prev_active_branch_id, None);
            assert_eq!(revision_record.frame_map_hash, v1_fm_hash);
            (revision_record.state_hash, audit_seq)
        }
        other => panic!("MV-R1 failed: {other:?}"),
    };
    assert_eq!(session.frame_map_hash().unwrap(), v1_fm_hash);
    assert_eq!(
        session.project().active_branch_id.as_deref(),
        Some("br_r1_A")
    );

    // Verify expected/mv_v1.json spots and PRESERVED_BY_SPLIT 8 conditions
    for spot in exp_v1["spot"].as_array().unwrap() {
        assert_spot(
            session.project(),
            spot["frame"].as_i64().unwrap(),
            spot["asset"].as_str().unwrap(),
            spot["src_frame"].as_i64().unwrap(),
        );
    }
    let split_chk =
        check_preserved_by_split(&v0, session.project(), "clp_dance_D", "clp_dance_D_R").unwrap();
    assert!(split_chk.all_preserved());

    // Compare locks & CPS fingerprints against golden mv_v1 (excluding canonical AutoLock.reason text)
    assert_eq!(
        session.project().lock_table.len(),
        v1_golden.lock_table.len()
    );
    for (actual_l, gold_l) in session
        .project()
        .lock_table
        .iter()
        .zip(v1_golden.lock_table.iter())
    {
        assert_eq!(actual_l.lock_id, gold_l.lock_id);
        assert_eq!(actual_l.lock_code, gold_l.lock_code);
        assert_eq!(actual_l.lock_type, gold_l.lock_type);
        assert_eq!(actual_l.strength, gold_l.strength);
        assert_eq!(actual_l.scope, gold_l.scope);
        assert_eq!(actual_l.constraints, gold_l.constraints);
    }
    assert_eq!(
        session.project().cumulative_protected_set,
        v1_golden.cumulative_protected_set
    );

    // Undo(V1 -> V0) restores golden V0 state_hash & removes 360 boundary
    let u1 = session.undo().unwrap().expect("undo V1->V0");
    assert_eq!(u1.rev, 0);
    assert_eq!(u1.audit_seq, v1_rev1_audit + 1);
    assert_eq!(u1.active_branch_id, None);
    assert_eq!(u1.state_hash, v0_state_hash);
    assert!(
        session
            .project()
            .timeline
            .clips
            .iter()
            .any(|c| c.clip_id == "clp_dance_D" && c.tl_range == frames(300, 420))
    );

    // Redo(V0 -> V1) restores V1 byte-identically
    let r1 = session.redo().unwrap().expect("redo V0->V1");
    assert_eq!(r1.rev, 1);
    assert_eq!(r1.audit_seq, u1.audit_seq + 1);
    assert_eq!(r1.active_branch_id.as_deref(), Some("br_r1_A"));
    assert_eq!(r1.state_hash, v1_state_hash);
    assert_eq!(r1.frame_map_hash, v1_fm_hash);

    // ---- MV-R1b on independent V1 clone ----
    {
        let mut r1b_session = Session::new(session.project().clone());
        let before_r1b_hash = r1b_session.state_hash().unwrap();
        let before_cps: Vec<_> = r1b_session
            .project()
            .cumulative_protected_set
            .entries
            .iter()
            .filter(|e| e.lock_id != "lck_dance_A_front")
            .cloned()
            .collect();

        let r1b_out = r1b_session
            .execute_manual(ManualCommand::RollEdit {
                left_clip_id: "clp_dance_A_front".into(),
                right_clip_id: "clp_dance_D_R".into(),
                new_boundary_time: frames_t(359),
            })
            .unwrap();
        match r1b_out {
            CommandOutcome::Committed {
                diff_report,
                revision_record,
                ..
            } => {
                assert_all_15_invariants_clean(&diff_report);
                assert_eq!(
                    revision_record.directly_edited_lock_ids,
                    vec!["lck_dance_A_front".to_string()]
                );
            }
            other => panic!("MV-R1b failed: {other:?}"),
        }
        assert_spot(r1b_session.project(), 358, "ast_dance_A", 78);
        assert_spot(r1b_session.project(), 359, "ast_dance_D", 159);
        let l_a = r1b_session
            .project()
            .lock_table
            .iter()
            .find(|l| l.lock_id == "lck_dance_A_front")
            .unwrap();
        assert_eq!(l_a.scope.tl_range, frames(300, 359));
        let after_cps: Vec<_> = r1b_session
            .project()
            .cumulative_protected_set
            .entries
            .iter()
            .filter(|e| e.lock_id != "lck_dance_A_front")
            .cloned()
            .collect();
        assert_eq!(before_cps, after_cps);

        let r1b_undo = r1b_session.undo().unwrap().expect("undo MV-R1b");
        assert_eq!(r1b_undo.state_hash, before_r1b_hash);
    }

    // ---- MV-R2: V1 -> V2 ----
    let (r2_intent, r2_branch, r2_req) = build_mv_r2_pack(session.project());
    let out2 = session
        .apply_bundles(&r2_intent, &r2_branch, &r2_req)
        .unwrap();
    let v2_state_hash = match out2 {
        CommandOutcome::Committed {
            rev,
            audit_seq,
            diff_report,
            revision_record,
            warnings,
            ..
        } => {
            assert_eq!(rev, 2);
            assert_eq!(audit_seq, 4);
            assert!(warnings.is_empty());
            assert_all_15_invariants_clean(&diff_report);
            assert_eq!(
                revision_record.prev_active_branch_id.as_deref(),
                Some("br_r1_A")
            );
            assert_eq!(revision_record.frame_map_hash, v2_fm_hash);
            revision_record.state_hash
        }
        other => panic!("MV-R2 failed: {other:?}"),
    };
    assert_eq!(session.frame_map_hash().unwrap(), v2_fm_hash);
    assert_eq!(
        session.project().active_branch_id.as_deref(),
        Some("br_r2_L")
    );
    assert!(
        !session
            .project()
            .timeline
            .clips
            .iter()
            .any(|c| c.clip_id == "clp_end_G")
    );
    for spot in exp_v2["spot"].as_array().unwrap() {
        assert_spot(
            session.project(),
            spot["frame"].as_i64().unwrap(),
            spot["asset"].as_str().unwrap(),
            spot["src_frame"].as_i64().unwrap(),
        );
    }
    assert_eq!(
        session.project().cumulative_protected_set,
        v2_golden.cumulative_protected_set
    );

    // Undo(V2 -> V1) & Redo(V1 -> V2)
    let u2 = session.undo().unwrap().expect("undo V2->V1");
    assert_eq!(u2.rev, 1);
    assert_eq!(u2.active_branch_id.as_deref(), Some("br_r1_A"));
    assert_eq!(u2.state_hash, v1_state_hash);
    assert!(
        !session
            .project()
            .lock_table
            .iter()
            .any(|l| l.lock_id == "lck_end_L")
    );
    assert!(
        session
            .project()
            .lock_table
            .iter()
            .any(|l| l.lock_id == "lck_dance_A_front")
    );
    assert!(
        session
            .candidate_store()
            .get("br_r2_L")
            .unwrap()
            .available_for_redo
    );

    let r2 = session.redo().unwrap().expect("redo V1->V2");
    assert_eq!(r2.rev, 2);
    assert_eq!(r2.active_branch_id.as_deref(), Some("br_r2_L"));
    assert_eq!(r2.state_hash, v2_state_hash);
    assert_eq!(r2.frame_map_hash, v2_fm_hash);

    // Verify audit_seq strictly monotonically increasing across all 5 records
    let seqs: Vec<i64> = session.revision_log().iter().map(|r| r.audit_seq).collect();
    assert_eq!(seqs, vec![1, 2, 3, 4, 5, 6]);
    println!(
        "MV_NORMAL_FLOW: MV-R0 MV-R1 MV-R1b MV-R2 PASS (state_hash_v0={v0_state_hash} fm_v1={v1_fm_hash} fm_v2={v2_fm_hash})"
    );
}
