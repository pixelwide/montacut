mod common;

use common::{frames_t, load_project};
use montacut_core::{
    CommandOutcome, ManualCommand, ProjectStore, Session, SessionViewIntent,
};
use montacut_ir::canon::state_hash;
use montacut_ir::framemap::{frame_map_hash, video_source_frame};
use montacut_ir::model::ConflictCode;
use std::fs;
use std::path::PathBuf;

fn runtime_tmp_dir(name: &str) -> PathBuf {
    let base = common::repo_root()
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join(".build-cache/montacut-runtime-cache/clip-disable");
    let dir = base.join(name);
    if dir.exists() {
        fs::remove_dir_all(&dir).expect("clean prior test dir");
    }
    fs::create_dir_all(&dir).expect("create tmp test dir");
    dir
}

fn clip_enabled(session: &Session, clip_id: &str) -> bool {
    session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == clip_id)
        .map(|c| c.enabled)
        .expect("clip exists")
}

#[test]
fn toggle_single_and_multi_selection_is_atomic_undoable_and_saved() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    assert!(project.timeline.clips.iter().all(|c| c.enabled));
    let mut session = Session::new(project);
    let h0 = state_hash(session.project()).unwrap();
    let fm0 = frame_map_hash(session.project()).unwrap();

    // Explicit multi-select disable is one commit/undo step.
    let out = session
        .execute_manual(ManualCommand::SetClipEnabled {
            clip_ids: vec!["clp_intro_I".into(), "clp_expr_F".into()],
            enabled: Some(false),
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { rev: 1, .. }));
    assert!(!clip_enabled(&session, "clp_intro_I"));
    assert!(!clip_enabled(&session, "clp_expr_F"));
    assert!(clip_enabled(&session, "clp_dance_D"));
    let h1 = state_hash(session.project()).unwrap();
    let fm1 = frame_map_hash(session.project()).unwrap();
    assert_ne!(h1, h0);
    assert_ne!(fm1, fm0);
    // Disabled clip no longer maps to a source frame; enabled neighbor still does.
    assert_eq!(video_source_frame(session.project(), "trk_v1", 10).unwrap(), None);
    assert!(video_source_frame(session.project(), "trk_v1", 310).unwrap().is_some());

    // Omitted enabled toggles batch: mixed selection (one off, one on) -> all enabled.
    let out = session
        .execute_manual(ManualCommand::SetClipEnabled {
            clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
            enabled: None,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { rev: 2, .. }));
    assert!(clip_enabled(&session, "clp_intro_I"));
    assert!(clip_enabled(&session, "clp_dance_D"));

    // All-enabled batch toggles all off; repeat toggles all on.
    session
        .execute_manual(ManualCommand::SetClipEnabled {
            clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
            enabled: None,
        })
        .unwrap();
    assert!(!clip_enabled(&session, "clp_intro_I"));
    assert!(!clip_enabled(&session, "clp_dance_D"));
    session
        .execute_manual(ManualCommand::SetClipEnabled {
            clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
            enabled: None,
        })
        .unwrap();
    assert!(clip_enabled(&session, "clp_intro_I"));
    assert!(clip_enabled(&session, "clp_dance_D"));

    // Undo/redo restores the clip enabled state across every step.
    session.undo().unwrap().expect("undo toggle");
    assert!(!clip_enabled(&session, "clp_intro_I"));
    assert!(!clip_enabled(&session, "clp_dance_D"));
    session.undo().unwrap().expect("undo toggle");
    assert!(clip_enabled(&session, "clp_intro_I"));
    assert!(clip_enabled(&session, "clp_dance_D"));
    session.redo().unwrap().expect("redo toggle");
    assert!(!clip_enabled(&session, "clp_intro_I"));
    assert!(!clip_enabled(&session, "clp_dance_D"));
    session.redo().unwrap().expect("redo toggle");
    assert!(clip_enabled(&session, "clp_intro_I"));
    assert!(clip_enabled(&session, "clp_dance_D"));

    // Unknown / empty / duplicate ids are validated deterministically.
    let rejected = session
        .execute_manual(ManualCommand::SetClipEnabled {
            clip_ids: vec!["missing".into()],
            enabled: Some(false),
        })
        .unwrap();
    assert!(matches!(
        rejected,
        CommandOutcome::Rejected { diagnostics, .. }
            if diagnostics[0].diagnostic.primary_code == ConflictCode::GapOrDuration
    ));
    assert!(matches!(
        session
            .execute_manual(ManualCommand::SetClipEnabled {
                clip_ids: vec![],
                enabled: None,
            })
            .unwrap(),
        CommandOutcome::Rejected { .. }
    ));
    // Duplicate ids dedupe to one clip in one commit.
    let out = session
        .execute_manual(ManualCommand::SetClipEnabled {
            clip_ids: vec!["clp_intro_I".into(), "clp_intro_I".into()],
            enabled: Some(false),
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { .. }));
    assert!(!clip_enabled(&session, "clp_intro_I"));

    // Persist generation and reopen: disabled state survives save/resume.
    let dir = runtime_tmp_dir("persist");
    let store_dir = dir.join("store");
    let (mut store, _meta) = ProjectStore::init_handle(&store_dir, &session).expect("init store");
    store.save_generation(&session).expect("save generation");
    drop(store);
    let (reopened, report) = ProjectStore::open(&store_dir).expect("reopen store");
    assert_eq!(report.migrated_from, None);
    assert!(!clip_enabled(&reopened, "clp_intro_I"));
    assert!(!clip_enabled(&reopened, "clp_expr_F"));
    assert!(clip_enabled(&reopened, "clp_dance_D"));
    assert_eq!(
        state_hash(reopened.project()).unwrap(),
        state_hash(session.project()).unwrap()
    );

    // Session view selection API + view intent stays intact while toggling via keyboard path.
    let mut s2 = Session::new(load_project("fixtures/synthetic/exchange/mv_v0.project.json"));
    s2.apply_view_intent(SessionViewIntent::SelectClips(vec![
        "clp_intro_I".into(),
        "clp_expr_F".into(),
    ]))
    .unwrap();
    assert_eq!(s2.view_state().selected_clip_ids.len(), 2);
    let _ = frames_t(0);
}

#[test]
fn api_json_shape_and_old_021_project_default_to_enabled() {
    let explicit: ManualCommand = serde_json::from_value(serde_json::json!({
        "SetClipEnabled": { "clip_ids": ["clp_intro_I", "clp_expr_F"], "enabled": false }
    }))
    .unwrap();
    assert_eq!(
        explicit,
        ManualCommand::SetClipEnabled {
            clip_ids: vec!["clp_intro_I".into(), "clp_expr_F".into()],
            enabled: Some(false),
        }
    );
    let toggle: ManualCommand = serde_json::from_value(serde_json::json!({
        "SetClipEnabled": { "clip_ids": ["clp_intro_I"] }
    }))
    .unwrap();
    assert_eq!(
        toggle,
        ManualCommand::SetClipEnabled {
            clip_ids: vec!["clp_intro_I".into()],
            enabled: None,
        }
    );

    // Legacy 0.2.1 JSON without `enabled` deserializes as enabled=true.
    let raw = std::fs::read_to_string(
        common::repo_root().join("fixtures/synthetic/exchange/mv_v0.project.json"),
    )
    .unwrap();
    let mut v: serde_json::Value = serde_json::from_str(&raw).unwrap();
    for clip in v["timeline"]["clips"].as_array_mut().unwrap() {
        clip.as_object_mut().unwrap().remove("enabled");
    }
    let project: montacut_ir::model::Project = serde_json::from_value(v).unwrap();
    assert!(project.timeline.clips.iter().all(|c| c.enabled));
}
