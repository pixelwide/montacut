mod common;

use common::load_project;
use montacut_core::{CommandOutcome, ManualCommand, Session};
use montacut_ir::model::{
    AssetRole, AssetStatus, MediaAsset, MediaKind, PoolStatus,
};
use montacut_ir::time::RationalTime;

fn asset(id: &str) -> MediaAsset {
    MediaAsset {
        asset_id: id.to_string(),
        rel_path: format!("imported/{id}.mp4"),
        content_sha256: format!("sha256:{id}"),
        media_kind: MediaKind::Video,
        role: AssetRole::Other,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::ActiveValid,
        quarantine_reason: None,
        stream_timebase: 24,
        source_start: RationalTime::new(0, 24, 1),
        duration: RationalTime::new(48, 24, 1),
        embedded_audio_present: false,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status: AssetStatus::Online,
        rights_note: "batch_import_test".into(),
    }
}

#[test]
fn batch_add_assets_commits_once_and_undo_removes_all() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mut s = Session::new(project);
    let before_rev = s.project().current_rev;
    let before_audit = s.project().audit_seq;
    let before_assets = s.project().assets.len();

    let out = s
        .execute_manual(ManualCommand::AddAssets {
            assets: vec![asset("ast_batch_a"), asset("ast_batch_b")],
        })
        .expect("batch add executes");
    assert!(matches!(out, CommandOutcome::Committed { .. }));
    assert_eq!(s.project().current_rev, before_rev + 1);
    assert_eq!(s.project().audit_seq, before_audit + 1);
    assert_eq!(s.project().assets.len(), before_assets + 2);
    assert_eq!(s.undo_stack().len(), 1);
    assert!(s.project().assets.iter().any(|a| a.asset_id == "ast_batch_a"));
    assert!(s.project().assets.iter().any(|a| a.asset_id == "ast_batch_b"));

    let undo = s.undo().expect("undo executes").expect("undo available");
    assert_eq!(undo.rev, before_rev);
    assert_eq!(s.project().assets.len(), before_assets);
    assert!(!s.project().assets.iter().any(|a| a.asset_id == "ast_batch_a"));
    assert!(!s.project().assets.iter().any(|a| a.asset_id == "ast_batch_b"));

    let redo = s.redo().expect("redo executes").expect("redo available");
    assert_eq!(redo.rev, before_rev + 1);
    assert_eq!(s.project().assets.len(), before_assets + 2);
}

#[test]
fn batch_add_assets_rejects_duplicate_ids_atomically() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mut s = Session::new(project);
    let before = s.project().clone();

    let out = s
        .execute_manual(ManualCommand::AddAssets {
            assets: vec![asset("ast_batch_dup"), asset("ast_batch_dup")],
        })
        .expect("batch add executes");
    assert!(matches!(out, CommandOutcome::Rejected { .. }));
    assert_eq!(*s.project(), before);
    assert!(s.undo_stack().is_empty());
}
