use montacut_core::session::Session;
use montacut_desktop_lib::project_host::ProjectHost;
use montacut_desktop_lib::track_host::{
    TrackControlOperation, TrackControlReq, execute_track_control, track_output_state,
};
use montacut_ir::model::Project;
use std::path::Path;

fn fixture_host() -> ProjectHost {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../fixtures/synthetic/exchange/mv_v0.project.json");
    let raw = std::fs::read(&path).expect("fixture readable");
    let mut project: Project = serde_json::from_slice(&raw).expect("fixture parses");
    project.lock_table.clear();
    project.cumulative_protected_set.entries.clear();
    project.cumulative_protected_set.protected_lock_id_set.clear();
    let session = Session::new(project);
    let last_saved_view = session.view_state().clone();
    ProjectHost {
        session,
        store: None,
        store_dir: None,
        media_root: None,
        project_root: None,
        open_report: None,
        last_saved_rev: 0,
        last_saved_view,
        review_sidecar: Default::default(),
        workflow_sidecar: montacut_desktop_lib::workflow_host::WorkflowState::default(),
        wedding_sidecar: montacut_desktop_lib::wedding_host::WeddingState::default(),
        title_plate: montacut_desktop_lib::title_plate_host::TitlePlateState::default(),
        preview_cache: Default::default(),
    }
}

fn flags(host: &ProjectHost, id: &str) -> (bool, bool) {
    let t = host
        .session
        .project()
        .timeline
        .tracks
        .iter()
        .find(|t| t.track_id == id)
        .unwrap();
    (t.muted, t.solo)
}

#[test]
fn track_control_recipe_mutes_solos_and_undoes() {
    let mut host = fixture_host();
    let res = execute_track_control(
        &mut host,
        &TrackControlReq {
            operations: vec![
                TrackControlOperation::Mute {
                    track_ids: vec!["trk_v1".into()],
                    track_id: None,
                },
                TrackControlOperation::Solo {
                    track_ids: vec!["trk_a_master".into()],
                    track_id: None,
                },
            ],
        },
    )
    .unwrap();
    assert_eq!(flags(&host, "trk_v1"), (true, false));
    assert_eq!(flags(&host, "trk_a_master"), (false, true));
    assert_eq!(res.applied.len(), 2);
    let state = track_output_state(host.session.project());
    let active: Vec<&str> = state
        .iter()
        .filter(|s| s["output_active"].as_bool() == Some(true))
        .map(|s| s["track_id"].as_str().unwrap())
        .collect();
    assert_eq!(active, vec!["trk_a_master"]);

    // Both operations in one recipe commit as a single atomic undo unit.
    host.session.undo().unwrap().expect("undo multi-operation batch");
    assert_eq!(flags(&host, "trk_a_master"), (false, false));
    assert_eq!(flags(&host, "trk_v1"), (false, false));

    let res = execute_track_control(
        &mut host,
        &TrackControlReq {
            operations: vec![
                TrackControlOperation::ToggleMute {
                    track_ids: vec![],
                    track_id: Some("trk_v1".into()),
                },
                TrackControlOperation::ToggleSolo {
                    track_ids: vec![],
                    track_id: Some("trk_v1".into()),
                },
            ],
        },
    )
    .unwrap();
    assert_eq!(flags(&host, "trk_v1"), (true, true));
    assert_eq!(res.applied.len(), 2);

    let err = execute_track_control(
        &mut host,
        &TrackControlReq {
            operations: vec![TrackControlOperation::Set {
                track_ids: vec!["missing".into()],
                track_id: None,
                muted: Some(true),
                solo: None,
            }],
        },
    );
    assert!(err.unwrap_err().contains("unknown track"));
}

#[test]
fn track_control_multi_operation_failure_rolls_back_to_pre_state_hash() {
    let mut host = fixture_host();
    let before_hash = host.session.state_hash().unwrap();
    let before_rev = host.session.project().current_rev;
    let err = execute_track_control(
        &mut host,
        &TrackControlReq {
            operations: vec![
                TrackControlOperation::Mute {
                    track_ids: vec!["trk_v1".into()],
                    track_id: None,
                },
                TrackControlOperation::Set {
                    track_ids: vec!["missing".into()],
                    track_id: None,
                    muted: Some(true),
                    solo: None,
                },
            ],
        },
    );
    assert!(err.unwrap_err().contains("unknown track"));
    assert_eq!(host.session.state_hash().unwrap(), before_hash);
    assert_eq!(host.session.project().current_rev, before_rev);
    assert_eq!(flags(&host, "trk_v1"), (false, false));
    assert!(host.session.undo_stack().is_empty());
}
