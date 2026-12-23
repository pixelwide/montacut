mod common;

use common::load_project;
use montacut_core::{CommandOutcome, PointerIntent, ProjectStore, Session};
use montacut_ir::time::{RationalTime, TimeRange};
use montacut_ir::validate::validate_project;
use std::fs;

#[test]
fn dropping_24fps_asset_into_30fps_timeline_saves_and_reopens_without_offgrid() {
    let mut project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let asset = project
        .assets
        .iter_mut()
        .find(|a| a.asset_id == "ast_dance_A")
        .expect("fixture asset");
    asset.source_start = RationalTime::new(0, 24, 1);
    asset.duration = RationalTime::new(159, 24, 1);
    asset.stream_timebase = 24;

    let mut session = Session::new(project);
    // UI drop computes 198 frames at 30fps from 159 frames @24fps (198.75 floored).
    // The engine snaps the clip to the shared 5-frame grid (195f@30 = 156f@24).
    let out = session
        .execute_pointer(PointerIntent::DropAssetOverwrite {
            track_id: "trk_v1".into(),
            target_time: RationalTime::new(0, 30, 1),
            duration: RationalTime::new(198, 30, 1),
            asset_id: "ast_dance_A".into(),
            src_range: TimeRange {
                start: RationalTime::new(0, 30, 1),
                end: RationalTime::new(198, 30, 1),
            },
            new_clip_id: "clp_drop_24fps".into(),
            role_hint: None,
            snap_targets: Vec::new(),
        })
        .expect("drop executes");
    assert!(
        matches!(out, CommandOutcome::Committed { .. }),
        "drop should commit: {out:?}"
    );

    let violations: Vec<_> = validate_project(session.project())
        .into_iter()
        .filter(|v| !v.kind.is_output_gate_only())
        .collect();
    assert!(violations.is_empty(), "project must validate clean: {violations:?}");
    let dropped = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_drop_24fps")
        .expect("dropped clip");
    assert_eq!(dropped.tl_range.end.num, 195);
    assert_eq!(dropped.src_range.end.num, 195);

    let base = std::env::temp_dir().join(format!(
        "montacut_offgrid_store_{}_{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let store_dir = base.join("store");
    let (mut store, _meta) =
        ProjectStore::init_handle(&store_dir, &session).expect("init store with 24fps drop");
    let saved = store
        .save_generation(&session)
        .expect("save generation with 24fps drop");
    assert!(saved.generation >= 2);
    drop(store);

    let (reopened, report) = ProjectStore::open(&store_dir).expect("reopen saved store");
    assert!(!report.fallback_used);
    assert!(reopened
        .project()
        .timeline
        .clips
        .iter()
        .any(|c| c.clip_id == "clp_drop_24fps"));
    let violations: Vec<_> = validate_project(reopened.project())
        .into_iter()
        .filter(|v| !v.kind.is_output_gate_only())
        .collect();
    assert!(violations.is_empty(), "reopened project must validate clean: {violations:?}");
    let _ = fs::remove_dir_all(&base);
}
