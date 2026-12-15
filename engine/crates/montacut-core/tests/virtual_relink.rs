mod common;

use common::{assert_6state_immutable, build_mv_r2_pack, frames, frames_t, load_project};
use montacut_core::{
    CommandOutcome, ManualCommand, ProjectStore, RelinkCandidate, RelinkError, RelinkRejectReason,
    Session, StoreError, VirtualMediaCatalog, four_state_hashes,
};
use montacut_ir::model::{AssetStatus, ConflictCode, MediaKind};
use montacut_ir::time::Speed;
use std::fs;
use std::path::PathBuf;

fn runtime_tmp_dir(name: &str) -> PathBuf {
    let base = common::repo_root()
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join(".build-cache/montacut-runtime-cache/u04/tmp");
    let dir = base.join(name);
    if dir.exists() {
        fs::remove_dir_all(&dir).expect("clean prior test dir");
    }
    fs::create_dir_all(&dir).expect("create tmp test dir");
    dir
}

#[test]
fn virtual_media_offline_hash_mismatch_reject_valid_relink_and_undo_reopen() {
    let dir = runtime_tmp_dir("virtual_relink");
    let store_dir = dir.join("mv_v1_relink_store");

    let mv_v1 = load_project("fixtures/synthetic/exchange/mv_v1.project.json");
    let mut s = Session::new(mv_v1.clone());
    let (mut store, _) = ProjectStore::init_handle(&store_dir, &s).expect("init v1 store");

    // Commit an initial split edit so undo/redo stack has history!
    let split_res = store
        .commit_manual(
            &mut s,
            ManualCommand::SplitClip {
                clip_id: "clp_conn_B".into(),
                split_time: frames_t(510),
                left_clip_id: "clp_conn_B_a".into(),
                right_clip_id: "clp_conn_B_b".into(),
            },
            false,
        )
        .expect("initial split edit");
    assert!(matches!(split_res, CommandOutcome::Committed { .. }));
    let rev1_hashes = s.four_state_hashes().unwrap();

    // A. Simulate ast_end_L missing (Offline) + ast_conn_B hash changed (HashMismatch) + ast_dance_D Offline
    let mut catalog = VirtualMediaCatalog::from_project_online(s.project());
    catalog.remove("src/ast_end_L.frames").unwrap();
    catalog.remove("src/ast_dance_D.frames").unwrap();
    if let Some(conn_b_file) = catalog.files_by_rel_path.get_mut("src/ast_conn_B.frames") {
        conn_b_file.actual_sha256 =
            "sha256:0000000000000000000000000000000000000000000000000000000000000000".into();
    }

    let scan = s.sync_virtual_media_status(&catalog).expect("sync status");
    assert!(
        scan.iter()
            .any(|e| e.asset_id == "ast_end_L" && e.new_status == AssetStatus::Offline)
    );
    assert!(
        scan.iter()
            .any(|e| e.asset_id == "ast_dance_D" && e.new_status == AssetStatus::Offline)
    );
    assert!(
        scan.iter()
            .any(|e| e.asset_id == "ast_conn_B" && e.new_status == AssetStatus::HashMismatch)
    );

    // Note: four_state_hashes excludes rel_path/status so state_hash & frame_map_hash stayed invariant!
    assert_eq!(s.four_state_hashes().unwrap(), rev1_hashes);

    // B1. ApplyBundles referencing Offline ast_end_L (MV-R2) -> rejected CONFLICT_ASSET_OFFLINE + 6-state immutable
    let (r2_intent, r2_branch, r2_req) = build_mv_r2_pack(s.project());
    store
        .commit_register_branch(&mut s, r2_branch.clone(), false)
        .expect("register r2 branch");
    let before_apply_fail = s.clone();
    let apply_blocked = store
        .commit_apply(&mut s, &r2_intent, &r2_branch, &r2_req, false)
        .expect("commit apply blocked");
    match apply_blocked {
        CommandOutcome::Rejected { diagnostics, .. } => {
            assert_eq!(
                diagnostics[0].diagnostic.primary_code,
                ConflictCode::AssetOffline
            );
        }
        other => panic!("expected AssetOffline on offline MV-R2, got {other:?}"),
    }
    assert_6state_immutable(&before_apply_fail, &s);

    // B2. Manual edit touching offline clip clp_dance_D_R -> CONFLICT_ASSET_OFFLINE + 6-state immutable
    let before_manual_fail = s.clone();
    let manual_blocked = store
        .commit_manual(
            &mut s,
            ManualCommand::ReplaceSameLength {
                target_clip_id: "clp_dance_D_R".into(),
                new_clip_id: "clp_d_off".into(),
                new_asset_id: "ast_dance_D".into(),
                new_src_range: frames(10, 70),
                new_speed: Some(Speed::ONE),
                speed_approved: false,
                new_audio_muted: Some(true),
            },
            false,
        )
        .expect("manual blocked");
    match manual_blocked {
        CommandOutcome::Rejected { diagnostics, .. } => {
            assert_eq!(
                diagnostics[0].diagnostic.primary_code,
                ConflictCode::AssetOffline
            );
        }
        other => panic!("expected AssetOffline on offline clp_dance_D_R, got {other:?}"),
    }
    assert_6state_immutable(&before_manual_fail, &s);

    // B3. Manual split touching HashMismatch clip clp_conn_B_a -> CONFLICT_ASSET_OFFLINE + 6-state immutable
    let hm_blocked = store
        .commit_manual(
            &mut s,
            ManualCommand::SplitClip {
                clip_id: "clp_conn_B_a".into(),
                split_time: frames_t(465),
                left_clip_id: "clp_b_hm1".into(),
                right_clip_id: "clp_b_hm2".into(),
            },
            false,
        )
        .expect("hash mismatch blocked");
    match hm_blocked {
        CommandOutcome::Rejected { diagnostics, .. } => {
            assert_eq!(
                diagnostics[0].diagnostic.primary_code,
                ConflictCode::AssetOffline
            );
        }
        other => panic!("expected AssetOffline on HashMismatch clp_conn_B_a, got {other:?}"),
    }
    assert_6state_immutable(&before_manual_fail, &s);

    // C. Test 4 Relink Rejections on ast_end_L (all must keep session 100% unchanged)
    let target_l = s
        .project()
        .assets
        .iter()
        .find(|a| a.asset_id == "ast_end_L")
        .unwrap()
        .clone();

    let reject_cases = [
        (
            "HashMismatch",
            RelinkCandidate {
                new_rel_path: "relink/bad_sha.frames".into(),
                actual_sha256: "sha256:deadbeef".into(),
                media_kind: target_l.media_kind,
                stream_timebase: target_l.stream_timebase,
                duration: target_l.duration,
            },
            matches_hash_mismatch as fn(&RelinkRejectReason) -> bool,
        ),
        (
            "MediaKindMismatch",
            RelinkCandidate {
                new_rel_path: "relink/bad_kind.wav".into(),
                actual_sha256: target_l.content_sha256.clone(),
                media_kind: MediaKind::Audio,
                stream_timebase: target_l.stream_timebase,
                duration: target_l.duration,
            },
            (|r: &RelinkRejectReason| matches!(r, RelinkRejectReason::MediaKindMismatch { .. }))
                as fn(&RelinkRejectReason) -> bool,
        ),
        (
            "DurationInsufficient",
            RelinkCandidate {
                new_rel_path: "relink/short.frames".into(),
                actual_sha256: target_l.content_sha256.clone(),
                media_kind: target_l.media_kind,
                stream_timebase: target_l.stream_timebase,
                duration: frames_t(30),
            },
            (|r: &RelinkRejectReason| matches!(r, RelinkRejectReason::DurationInsufficient { .. }))
                as fn(&RelinkRejectReason) -> bool,
        ),
        (
            "TimebaseMismatch",
            RelinkCandidate {
                new_rel_path: "relink/bad_tb.frames".into(),
                actual_sha256: target_l.content_sha256.clone(),
                media_kind: target_l.media_kind,
                stream_timebase: 24,
                duration: target_l.duration,
            },
            (|r: &RelinkRejectReason| matches!(r, RelinkRejectReason::TimebaseMismatch { .. }))
                as fn(&RelinkRejectReason) -> bool,
        ),
    ];

    let before_relink_rej = s.clone();
    for (label, cand, pred) in reject_cases {
        let err = store
            .commit_relink_asset(&mut s, "ast_end_L", &cand, false)
            .expect_err(&format!("expected relink reject {label}"));
        match err {
            StoreError::Relink(RelinkError::Rejected(reason)) => {
                assert!(pred(&reason), "wrong reject reason for {label}: {reason:?}");
            }
            other => panic!("unexpected error for {label}: {other:?}"),
        }
        assert_6state_immutable(&before_relink_rej, &s);
        assert_eq!(
            s.project()
                .assets
                .iter()
                .find(|a| a.asset_id == "ast_end_L")
                .unwrap()
                .status,
            AssetStatus::Offline
        );
    }

    // D. Valid relinks: ast_end_L -> moved path with >= duration, ast_dance_D, ast_conn_B
    let dance_d = s
        .project()
        .assets
        .iter()
        .find(|a| a.asset_id == "ast_dance_D")
        .unwrap()
        .clone();
    let conn_b = s
        .project()
        .assets
        .iter()
        .find(|a| a.asset_id == "ast_conn_B")
        .unwrap()
        .clone();

    let lock_table_before = s.project().lock_table.clone();
    let cps_before = s.project().cumulative_protected_set.clone();
    let fm_before = s.frame_map_hash().unwrap();

    let r_l = store
        .commit_relink_asset(
            &mut s,
            "ast_end_L",
            &RelinkCandidate {
                new_rel_path: "relink/ast_end_L_new.frames".into(),
                actual_sha256: target_l.content_sha256,
                media_kind: target_l.media_kind,
                stream_timebase: target_l.stream_timebase,
                duration: frames_t(100), // longer than required is allowed!
            },
            false,
        )
        .expect("relink ast_end_L");
    assert_eq!(r_l.new_status, AssetStatus::Online);
    assert_eq!(r_l.new_rel_path, "relink/ast_end_L_new.frames");

    store
        .commit_relink_asset(
            &mut s,
            "ast_dance_D",
            &RelinkCandidate {
                new_rel_path: "relink/ast_dance_D_new.frames".into(),
                actual_sha256: dance_d.content_sha256,
                media_kind: dance_d.media_kind,
                stream_timebase: dance_d.stream_timebase,
                duration: dance_d.duration,
            },
            false,
        )
        .expect("relink ast_dance_D");

    store
        .commit_relink_asset(
            &mut s,
            "ast_conn_B",
            &RelinkCandidate {
                new_rel_path: "relink/ast_conn_B_restored.frames".into(),
                actual_sha256: conn_b.content_sha256,
                media_kind: conn_b.media_kind,
                stream_timebase: conn_b.stream_timebase,
                duration: conn_b.duration,
            },
            false,
        )
        .expect("relink ast_conn_B");

    assert_eq!(s.project().lock_table, lock_table_before);
    assert_eq!(s.project().cumulative_protected_set, cps_before);
    assert_eq!(s.frame_map_hash().unwrap(), fm_before);

    // E. Apply MV-R2 now succeeds cleanly!
    let (r2_intent2, r2_branch2, r2_req2) = build_mv_r2_pack(s.project());
    let apply_ok = store
        .commit_apply(&mut s, &r2_intent2, &r2_branch2, &r2_req2, false)
        .expect("MV-R2 after relink");
    assert!(matches!(apply_ok, CommandOutcome::Committed { .. }));
    let after_r2_hashes = four_state_hashes(s.project()).unwrap();

    // Undo / Redo preserves relinked Online status & new_rel_path
    let _ = store.commit_undo(&mut s, false).expect("undo R2");
    assert_eq!(
        s.project()
            .assets
            .iter()
            .find(|a| a.asset_id == "ast_end_L")
            .unwrap()
            .status,
        AssetStatus::Online
    );
    assert_eq!(
        s.project()
            .assets
            .iter()
            .find(|a| a.asset_id == "ast_end_L")
            .unwrap()
            .rel_path,
        "relink/ast_end_L_new.frames"
    );
    let _ = store.commit_redo(&mut s, true).expect("redo R2 + save");
    assert_eq!(four_state_hashes(s.project()).unwrap(), after_r2_hashes);

    drop(store);

    // Reopen from disk without snapshotting extra relink changes -> tail replay preserves relink + R2
    let (reopened, report) = ProjectStore::open(&store_dir).expect("reopen after relink");
    assert_eq!(
        four_state_hashes(reopened.project()).unwrap(),
        after_r2_hashes
    );
    assert_eq!(
        reopened
            .project()
            .assets
            .iter()
            .find(|a| a.asset_id == "ast_end_L")
            .unwrap()
            .rel_path,
        "relink/ast_end_L_new.frames"
    );
    assert_eq!(
        reopened
            .project()
            .assets
            .iter()
            .find(|a| a.asset_id == "ast_conn_B")
            .unwrap()
            .status,
        AssetStatus::Online
    );
    let _ = report;

    println!(
        "VIRTUAL_RELINK: MV-R1b + Offline/HashMismatch(AssetOffline) + 4-Reject + ValidRelink + Undo/Redo/Reopen PASS"
    );
}

fn matches_hash_mismatch(r: &RelinkRejectReason) -> bool {
    matches!(r, RelinkRejectReason::HashMismatch { .. })
}
