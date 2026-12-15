mod common;

use common::{assert_6state_immutable, build_mv_r2_pack, frames_t, load_mv_history, load_project};
use montacut_core::{
    ClipEdge, CommandOutcome, ManualCommand, Session, SessionViewIntent, TransportAction,
};
use montacut_ir::canon::{payload_hash, state_hash};
use montacut_ir::framemap::frame_map_hash;
use montacut_ir::model::{ActionKind, ConflictCode, Decision};

#[test]
fn history_double_undo_redo_recovery_idempotency_and_replay() {
    let mv_v0 = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mv_v1 = load_project("fixtures/synthetic/exchange/mv_v1.project.json");
    let hist = load_mv_history();
    let v0_hash = state_hash(&mv_v0).unwrap();
    let v0_fm = frame_map_hash(&mv_v0).unwrap();

    // 1. Empty undo/redo return Ok(None) cleanly
    let mut s = Session::new(mv_v0.clone());
    assert!(s.undo().unwrap().is_none());
    assert!(s.redo().unwrap().is_none());

    // 2. Idempotency replay: MV-R1 twice with same key & payload_hash returns cached outcome
    let out1 = s
        .apply_bundles(
            &hist.edit_intent,
            &hist.candidate_branch,
            &hist.apply_request,
        )
        .unwrap();
    let out2 = s
        .apply_bundles(
            &hist.edit_intent,
            &hist.candidate_branch,
            &hist.apply_request,
        )
        .unwrap();
    assert_eq!(out1, out2);
    assert_eq!(s.project().current_rev, 1);
    assert_eq!(s.project().audit_seq, 1);
    assert_eq!(s.frame_map_hash().unwrap(), frame_map_hash(&mv_v1).unwrap());

    // Same idempotency_key with different payload_hash rejects StaleRevision without mutating state
    let mut bad_req = hist.apply_request.clone();
    bad_req.payload_hash =
        "sha256:1111111111111111111111111111111111111111111111111111111111111111".into();
    let before_dup = s.clone();
    assert!(matches!(
        s.apply_bundles(&hist.edit_intent, &hist.candidate_branch, &bad_req)
            .unwrap(),
        CommandOutcome::Rejected { diagnostics, .. }
            if diagnostics[0].diagnostic.primary_code == ConflictCode::StaleRevision
    ));
    assert_6state_immutable(&before_dup, &s);

    // 3. MV-R2 -> Double Undo -> Double Redo
    let (intent_r2, branch_r2, req_r2) = build_mv_r2_pack(s.project());
    s.register_branch(branch_r2.clone());
    let out_r2 = s.apply_bundles(&intent_r2, &branch_r2, &req_r2).unwrap();
    let v2_hash = s.state_hash().unwrap();
    assert!(matches!(
        out_r2,
        CommandOutcome::Committed {
            rev: 2,
            audit_seq: 2,
            ..
        }
    ));

    let u1 = s.undo().unwrap().unwrap();
    assert_eq!(u1.restored_target_rev, 1);
    let u2 = s.undo().unwrap().unwrap();
    assert_eq!(u2.restored_target_rev, 0);
    assert_eq!(u2.state_hash, v0_hash);
    assert_eq!(u2.frame_map_hash, v0_fm);
    assert_eq!(s.project().audit_seq, 4);

    let r1 = s.redo().unwrap().unwrap();
    assert_eq!(r1.restored_target_rev, 1);
    let r2 = s.redo().unwrap().unwrap();
    assert_eq!(r2.restored_target_rev, 2);
    assert_eq!(r2.state_hash, v2_hash);
    assert_eq!(s.project().audit_seq, 6);

    // 4. Undo -> new edit gets max_issued_rev + 1 (= 3) and clears redo_stack while preserving CandidateStore
    s.undo().unwrap().unwrap();
    assert!(!s.redo_stack().is_empty());
    let out_new = s
        .execute_manual(ManualCommand::ReplaceSameLength {
            target_clip_id: "clp_conn_B".into(),
            new_clip_id: "clp_conn_B_s4".into(),
            new_asset_id: "ast_conn_B".into(),
            new_src_range: common::frames(4, 184),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: Some(true),
        })
        .unwrap();
    match out_new {
        CommandOutcome::Committed { rev, audit_seq, .. } => {
            assert_eq!(rev, 3);
            assert_eq!(audit_seq, 8);
        }
        other => panic!("expected new branch rev=3, got {other:?}"),
    }
    assert!(s.redo_stack().is_empty());
    assert!(s.candidate_store().contains_key(&branch_r2.branch_id));

    // 5. Non-revising preview branch / bundle decision isolation
    let h_pre = s.state_hash().unwrap();
    let rev_pre = s.project().current_rev;
    s.select_preview_branch(Some(branch_r2.branch_id.clone()));
    s.set_bundle_decision(&branch_r2.branch_id, "bnd_r2_end", Decision::Undecided)
        .unwrap();
    s.apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(
        10,
    )))
    .unwrap();
    assert_eq!(s.state_hash().unwrap(), h_pre);
    assert_eq!(s.project().current_rev, rev_pre);

    // 6. Snapshot / PersistedLogEntry replay equivalence
    let snap = s.export_snapshot();
    let s_restored = Session::from_snapshot(snap).unwrap();
    assert_eq!(s_restored.state_hash().unwrap(), s.state_hash().unwrap());
    assert_eq!(s_restored.max_issued_rev(), s.max_issued_rev());

    // 7. MV-X-RECOVER: Rejection keeps 6-state immutable, manual recovery commits & Undoes cleanly
    let mut sr = Session::new(mv_v1);
    let before_rej = sr.clone();
    let out_fail = sr
        .execute_manual(ManualCommand::TrimEdge {
            clip_id: "clp_conn_B".into(),
            edge: ClipEdge::End,
            new_time: frames_t(606),
            ripple: true,
        })
        .unwrap();
    assert!(matches!(out_fail, CommandOutcome::Rejected { .. }));
    assert_6state_immutable(&before_rej, &sr);
    assert!(!sr.attempt_log().is_empty());

    assert!(matches!(
        sr.execute_manual(ManualCommand::ReplaceSameLength {
            target_clip_id: "clp_conn_B".into(),
            new_clip_id: "clp_conn_B_rec".into(),
            new_asset_id: "ast_conn_B".into(),
            new_src_range: common::frames(6, 186),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: Some(true),
        })
        .unwrap(),
        CommandOutcome::Committed { rev: 2, .. }
    ));
    let u_rec = sr.undo().unwrap().unwrap();
    assert_eq!(u_rec.revision_record.action_kind, ActionKind::Undo);

    // Also test PersistedLogEntry Undo/Redo replay
    let meta = sr.export_snapshot_meta().unwrap();
    assert_eq!(meta.snapshot_rev, 1);
    let log_redo = montacut_core::PersistedLogEntry {
        audit_seq: sr.project().audit_seq + 1,
        kind: montacut_core::PersistedEntryKind::Redo,
    };
    let mut sr_copy = sr.clone();
    sr_copy.replay_log_entry(&log_redo).unwrap();
    assert_eq!(sr_copy.project().current_rev, 2);

    // Silence unused import warning if any
    let _ = payload_hash(&branch_r2, &[], &[]);
}
