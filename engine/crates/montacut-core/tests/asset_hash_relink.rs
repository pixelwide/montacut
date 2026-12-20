mod common;

use common::{assert_6state_immutable, frames_t, load_project};
use montacut_core::{
    ProjectStore, RelinkCandidate, RelinkError, RelinkHashPolicy, RelinkRejectReason, Session,
    VirtualMediaCatalog, relink_asset_with_policy,
};
use montacut_ir::model::{AssetStatus, MediaKind};
use std::fs;
use std::path::PathBuf;

fn runtime_tmp_dir(name: &str) -> PathBuf {
    let base = common::repo_root()
        .parent()
        .unwrap()
        .join(".build-cache/montacut-runtime-cache/asset-hash");
    let dir = base.join(name);
    if dir.exists() {
        fs::remove_dir_all(&dir).expect("clean prior test dir");
    }
    fs::create_dir_all(&dir).expect("create tmp test dir");
    dir
}

#[test]
fn hash_mismatch_explicit_relink_updates_hash_and_preserves_integrity() {
    let dir = runtime_tmp_dir("core_hash_relink");
    let store_dir = dir.join("store");
    let mv_v1 = load_project("fixtures/synthetic/exchange/mv_v1.project.json");
    let mut s = Session::new(mv_v1);
    let (mut store, _) = ProjectStore::init_handle(&store_dir, &s).expect("init v1 store");

    let asset_id = "ast_conn_B";
    let before_asset = s
        .project()
        .assets
        .iter()
        .find(|a| a.asset_id == asset_id)
        .unwrap()
        .clone();
    let stale_hash = before_asset.content_sha256.clone();
    let actual_hash = "sha256:1111111111111111111111111111111111111111111111111111111111111111".to_string();

    // Scan detects HashMismatch: actual file hash differs from project JSON hash.
    let mut catalog = VirtualMediaCatalog::from_project_online(s.project());
    catalog
        .files_by_rel_path
        .get_mut(&before_asset.rel_path)
        .unwrap()
        .actual_sha256 = actual_hash.clone();
    let scan = s.sync_virtual_media_status(&catalog).expect("sync status");
    assert!(scan
        .iter()
        .any(|e| e.asset_id == asset_id && e.new_status == AssetStatus::HashMismatch));

    assert_eq!(before_asset.stream_timebase, 30);
    let candidate = RelinkCandidate {
        new_rel_path: before_asset.rel_path.clone(),
        actual_sha256: actual_hash.clone(),
        media_kind: before_asset.media_kind,
        stream_timebase: 12288,
        duration: before_asset.duration,
    };

    // Default Verify policy still rejects HashMismatch (no silent auto-update).
    let before_reject = s.clone();
    let mut reject_clone = s.project().clone();
    let err = relink_asset_with_policy(
        &mut reject_clone,
        asset_id,
        &candidate,
        RelinkHashPolicy::Verify,
    )
    .expect_err("verify policy must reject mismatched hash");
    assert_eq!(reject_clone, *s.project());
    assert!(matches!(
        err,
        RelinkError::Rejected(RelinkRejectReason::HashMismatch { .. })
    ));
    assert_6state_immutable(&before_reject, &s);

    // With a matching hash, default Verify still rejects a stale container timebase.
    let hash_matching_wrong_tb = RelinkCandidate {
        actual_sha256: before_asset.content_sha256.clone(),
        ..candidate.clone()
    };
    let mut tb_reject_clone = s.project().clone();
    let tb_err = relink_asset_with_policy(
        &mut tb_reject_clone,
        asset_id,
        &hash_matching_wrong_tb,
        RelinkHashPolicy::Verify,
    )
    .expect_err("verify policy must reject mismatched stream_timebase");
    assert_eq!(tb_reject_clone, *s.project());
    assert!(matches!(
        tb_err,
        RelinkError::Rejected(RelinkRejectReason::TimebaseMismatch {
            expected: 30,
            actual: 12288,
        })
    ));

    let state_hash_before = s.state_hash().unwrap();
    let frame_map_before = s.frame_map_hash().unwrap();
    let lock_before = s.project().lock_table.clone();
    let cps_before = s.project().cumulative_protected_set.clone();

    // Explicit AcceptMismatchAndUpdate refreshes content_sha256 and returns Online.
    let report = store
        .commit_relink_asset_with_policy(
            &mut s,
            asset_id,
            &candidate,
            RelinkHashPolicy::AcceptMismatchAndUpdate,
            false,
        )
        .expect("explicit hash refresh relink");
    assert!(report.hash_updated);
    assert!(report.timebase_updated);
    assert_eq!(report.previous_content_sha256, stale_hash);
    assert_eq!(report.new_content_sha256, actual_hash);
    assert_eq!(report.previous_stream_timebase, 30);
    assert_eq!(report.new_stream_timebase, 12288);
    assert_eq!(report.new_status, AssetStatus::Online);
    assert_eq!(report.new_rel_path, before_asset.rel_path);

    let after_asset = s
        .project()
        .assets
        .iter()
        .find(|a| a.asset_id == asset_id)
        .unwrap()
        .clone();
    assert_eq!(after_asset.content_sha256, actual_hash);
    assert_eq!(after_asset.stream_timebase, 12288);
    assert_eq!(after_asset.status, AssetStatus::Online);
    assert_eq!(s.project().lock_table, lock_before);
    assert_eq!(s.project().cumulative_protected_set, cps_before);
    assert_eq!(s.state_hash().unwrap(), state_hash_before);
    assert_eq!(s.frame_map_hash().unwrap(), frame_map_before);

    // Media kind / duration checks are still enforced in update mode.
    for (label, bad_candidate, predicate) in [
        (
            "media_kind",
            RelinkCandidate {
                media_kind: MediaKind::Audio,
                ..candidate.clone()
            },
            (|r: &RelinkRejectReason| matches!(r, RelinkRejectReason::MediaKindMismatch { .. }))
                as fn(&RelinkRejectReason) -> bool,
        ),
        (
            "duration",
            RelinkCandidate {
                duration: frames_t(1),
                ..candidate.clone()
            },
            (|r: &RelinkRejectReason| matches!(r, RelinkRejectReason::DurationInsufficient { .. }))
                as fn(&RelinkRejectReason) -> bool,
        ),
    ] {
        let mut cloned = s.project().clone();
        let err = relink_asset_with_policy(
            &mut cloned,
            asset_id,
            &bad_candidate,
            RelinkHashPolicy::AcceptMismatchAndUpdate,
        )
        .expect_err(label);
        match err {
            RelinkError::Rejected(reason) => assert!(predicate(&reason), "{label}: {reason:?}"),
            other => panic!("{label}: unexpected error {other:?}"),
        }
    }

    // Persistence/replay: reopen from op_log without snapshot must preserve the hash update.
    drop(store);
    let (reopened, _) = ProjectStore::open(&store_dir).expect("reopen store after hash relink");
    let reopened_asset = reopened
        .project()
        .assets
        .iter()
        .find(|a| a.asset_id == asset_id)
        .unwrap();
    assert_eq!(reopened_asset.content_sha256, actual_hash);
    assert_eq!(reopened_asset.stream_timebase, 12288);
    assert_eq!(reopened_asset.status, AssetStatus::Online);
    assert_eq!(reopened.state_hash().unwrap(), state_hash_before);
    assert_eq!(reopened.frame_map_hash().unwrap(), frame_map_before);
}
