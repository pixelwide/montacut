use montacut_core::session::Session;
use montacut_desktop_lib::project_host::ProjectHost;
use montacut_desktop_lib::selection_host::{
    SelectionEditReq, SelectionMoveSpec, SelectionOperation, execute_selection_edit,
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

fn start_of(host: &ProjectHost, clip_id: &str) -> Option<i64> {
    host.session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == clip_id)
        .map(|c| c.tl_range.start.num)
}

#[test]
fn selection_recipe_select_move_toggle_delete_duplicate() {
    let mut host = fixture_host();
    let res = execute_selection_edit(
        &mut host,
        &SelectionEditReq {
            operations: vec![
                SelectionOperation::Select {
                    clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
                    mode: Some("replace".into()),
                },
                SelectionOperation::Move {
                    clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
                    delta_frames: Some(30),
                    target_track_id: None,
                    moves: None,
                },
            ],
            selected_clip_ids: vec![],
        },
    )
    .unwrap();
    assert_eq!(res.selected_clip_ids.len(), 2);
    assert_eq!(start_of(&host, "clp_intro_I"), Some(30));
    assert_eq!(start_of(&host, "clp_dance_D"), Some(330));
    assert_eq!(host.session.undo_stack().len(), 1);
    host.session.undo().unwrap().expect("single undo for move");
    assert_eq!(start_of(&host, "clp_intro_I"), Some(0));

    let res = execute_selection_edit(
        &mut host,
        &SelectionEditReq {
            operations: vec![SelectionOperation::Toggle {
                clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
                enabled: None,
            }],
            selected_clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
        },
    )
    .unwrap();
    assert_eq!(res.selected_clip_ids.len(), 2);
    assert!(host
        .session
        .project()
        .timeline
        .clips
        .iter()
        .filter(|c| c.clip_id == "clp_intro_I" || c.clip_id == "clp_dance_D")
        .all(|c| !c.enabled));
    host.session.undo().unwrap().expect("single undo for toggle");

    let res = execute_selection_edit(
        &mut host,
        &SelectionEditReq {
            operations: vec![SelectionOperation::Duplicate {
                clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
                offset_frames: None,
            }],
            selected_clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
        },
    )
    .unwrap();
    assert_eq!(res.new_clip_ids.len(), 2);
    assert_eq!(res.selected_clip_ids, res.new_clip_ids);
    assert!(start_of(&host, "clp_intro_I_copy").is_some());
    assert!(start_of(&host, "clp_dance_D_copy").is_some());
    host.session.undo().unwrap().expect("single undo for duplicate");
    assert_eq!(start_of(&host, "clp_intro_I_copy"), None);

    let res = execute_selection_edit(
        &mut host,
        &SelectionEditReq {
            operations: vec![SelectionOperation::Delete {
                clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
                ripple: false,
            }],
            selected_clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
        },
    )
    .unwrap();
    assert_eq!(res.selected_clip_ids.len(), 0);
    assert_eq!(start_of(&host, "clp_intro_I"), None);
    assert_eq!(start_of(&host, "clp_dance_D"), None);
    host.session.undo().unwrap().expect("single undo for delete");
    assert!(start_of(&host, "clp_intro_I").is_some());
}

#[test]
fn selection_recipe_explicit_moves_preserve_relative_layout() {
    let mut host = fixture_host();
    let res = execute_selection_edit(
        &mut host,
        &SelectionEditReq {
            operations: vec![SelectionOperation::Move {
                clip_ids: vec![],
                delta_frames: None,
                target_track_id: None,
                moves: Some(vec![
                    SelectionMoveSpec {
                        clip_id: "clp_intro_I".into(),
                        new_start_frame: Some(60),
                        new_start: None,
                        target_track_id: None,
                    },
                    SelectionMoveSpec {
                        clip_id: "clp_dance_D".into(),
                        new_start_frame: Some(360),
                        new_start: None,
                        target_track_id: None,
                    },
                ]),
            }],
            selected_clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
        },
    )
    .unwrap();
    assert_eq!(start_of(&host, "clp_intro_I"), Some(60));
    assert_eq!(start_of(&host, "clp_dance_D"), Some(360));
    assert_eq!(res.selected_clip_ids.len(), 2);
}

#[test]
fn selection_multi_operation_failure_rolls_back_to_pre_state_hash() {
    let mut host = fixture_host();
    let before_hash = host.session.state_hash().unwrap();
    let before_rev = host.session.project().current_rev;
    let err = execute_selection_edit(
        &mut host,
        &SelectionEditReq {
            operations: vec![
                SelectionOperation::Move {
                    clip_ids: vec!["clp_intro_I".into()],
                    delta_frames: Some(30),
                    target_track_id: None,
                    moves: None,
                },
                SelectionOperation::Move {
                    clip_ids: vec![],
                    delta_frames: None,
                    target_track_id: None,
                    moves: Some(vec![SelectionMoveSpec {
                        clip_id: "clp_missing".into(),
                        new_start_frame: Some(60),
                        new_start: None,
                        target_track_id: None,
                    }]),
                },
            ],
            selected_clip_ids: vec!["clp_intro_I".into()],
        },
    );
    assert!(err.unwrap_err().contains("unknown clip"));
    assert_eq!(host.session.state_hash().unwrap(), before_hash);
    assert_eq!(host.session.project().current_rev, before_rev);
    assert_eq!(start_of(&host, "clp_intro_I"), Some(0));
    assert!(host.session.undo_stack().is_empty());
}
