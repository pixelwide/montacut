mod common;

use common::{frames_t, load_project};
use montacut_core::{
    ClipMoveSpec, CommandOutcome, ManualCommand, Session, SessionViewIntent,
};
use montacut_ir::model::Project;

fn unlocked_mv() -> Project {
    let mut project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    project.lock_table.clear();
    project.cumulative_protected_set.protected_lock_id_set.clear();
    project.cumulative_protected_set.entries.clear();
    project
}

fn clip_start(session: &Session, clip_id: &str) -> Option<i64> {
    session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == clip_id)
        .map(|c| c.tl_range.start.num)
}

fn clip_enabled(session: &Session, clip_id: &str) -> Option<bool> {
    session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == clip_id)
        .map(|c| c.enabled)
}

#[test]
fn multi_selection_move_is_one_revision_and_undoes_atomically() {
    let mut session = Session::new(unlocked_mv());
    session
        .apply_view_intent(SessionViewIntent::SelectClips(vec![
            "clp_intro_I".into(),
            "clp_dance_D".into(),
        ]))
        .unwrap();
    let out = session
        .execute_manual(ManualCommand::MoveClips {
            moves: vec![
                ClipMoveSpec {
                    clip_id: "clp_intro_I".into(),
                    new_start: frames_t(30),
                    target_track_id: None,
                },
                ClipMoveSpec {
                    clip_id: "clp_dance_D".into(),
                    new_start: frames_t(330),
                    target_track_id: None,
                },
            ],
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { rev: 1, .. }), "{out:?}");
    assert_eq!(clip_start(&session, "clp_intro_I"), Some(30));
    assert_eq!(clip_start(&session, "clp_dance_D"), Some(330));
    assert_eq!(session.undo_stack().len(), 1);
    assert_eq!(session.view_state().selected_clip_ids.len(), 2);

    session.undo().unwrap().expect("one undo restores both clips");
    assert_eq!(clip_start(&session, "clp_intro_I"), Some(0));
    assert_eq!(clip_start(&session, "clp_dance_D"), Some(300));
    assert!(session.undo_stack().is_empty());

    session.redo().unwrap().expect("one redo moves both clips");
    assert_eq!(clip_start(&session, "clp_intro_I"), Some(30));
    assert_eq!(clip_start(&session, "clp_dance_D"), Some(330));
}

#[test]
fn multi_selection_delete_and_toggle_are_atomic() {
    let mut session = Session::new(unlocked_mv());
    let out = session
        .execute_manual(ManualCommand::RangeDelete {
            clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
            ripple: false,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { rev: 1, .. }), "{out:?}");
    assert_eq!(clip_start(&session, "clp_intro_I"), None);
    assert_eq!(clip_start(&session, "clp_dance_D"), None);
    assert_eq!(session.undo_stack().len(), 1);
    session.undo().unwrap().expect("one undo restores both clips");
    assert_eq!(clip_start(&session, "clp_intro_I"), Some(0));
    assert_eq!(clip_start(&session, "clp_dance_D"), Some(300));

    let out = session
        .execute_manual(ManualCommand::SetClipEnabled {
            clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
            enabled: None,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { rev: 2, .. }), "{out:?}");
    assert_eq!(clip_enabled(&session, "clp_intro_I"), Some(false));
    assert_eq!(clip_enabled(&session, "clp_dance_D"), Some(false));
    assert_eq!(session.undo_stack().len(), 1);
    session.undo().unwrap().expect("one undo re-enables both");
    assert_eq!(clip_enabled(&session, "clp_intro_I"), Some(true));
    assert_eq!(clip_enabled(&session, "clp_dance_D"), Some(true));
}

#[test]
fn multi_selection_duplicate_is_one_revision_and_undoes_atomically() {
    let mut session = Session::new(unlocked_mv());
    let before = session.project().timeline.clips.len();
    let out = session
        .execute_manual(ManualCommand::DuplicateClips {
            clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
            offset_frames: None,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { rev: 1, .. }), "{out:?}");
    let clips = &session.project().timeline.clips;
    assert_eq!(clips.len(), before + 2);
    let intro_copy = clips.iter().find(|c| c.clip_id == "clp_intro_I_copy").unwrap();
    let dance_copy = clips.iter().find(|c| c.clip_id == "clp_dance_D_copy").unwrap();
    assert_eq!(intro_copy.tl_range.start.num, 420);
    assert_eq!(intro_copy.tl_range.end.num, 660);
    assert_eq!(dance_copy.tl_range.start.num, 720);
    assert_eq!(dance_copy.tl_range.end.num, 840);
    assert_eq!(session.undo_stack().len(), 1);

    session.undo().unwrap().expect("one undo removes both copies");
    assert_eq!(session.project().timeline.clips.len(), before);
    assert!(session
        .project()
        .timeline
        .clips
        .iter()
        .all(|c| !c.clip_id.ends_with("_copy")));

    session.redo().unwrap().expect("one redo restores both copies");
    assert_eq!(session.project().timeline.clips.len(), before + 2);
}

#[test]
fn multi_selection_command_json_shape_is_stable() {
    let move_cmd: ManualCommand = serde_json::from_value(serde_json::json!({
        "MoveClips": {
            "moves": [
                { "clip_id": "clp_intro_I", "new_start": { "num": 30, "timebase": 30, "rate_den": 1 } },
                { "clip_id": "clp_dance_D", "new_start": { "num": 330, "timebase": 30, "rate_den": 1 }, "target_track_id": "trk_v1" }
            ]
        }
    }))
    .unwrap();
    assert_eq!(
        move_cmd,
        ManualCommand::MoveClips {
            moves: vec![
                ClipMoveSpec {
                    clip_id: "clp_intro_I".into(),
                    new_start: frames_t(30),
                    target_track_id: None,
                },
                ClipMoveSpec {
                    clip_id: "clp_dance_D".into(),
                    new_start: frames_t(330),
                    target_track_id: Some("trk_v1".into()),
                },
            ]
        }
    );
    let dup_cmd: ManualCommand = serde_json::from_value(serde_json::json!({
        "DuplicateClips": { "clip_ids": ["clp_intro_I", "clp_dance_D"] }
    }))
    .unwrap();
    assert_eq!(
        dup_cmd,
        ManualCommand::DuplicateClips {
            clip_ids: vec!["clp_intro_I".into(), "clp_dance_D".into()],
            offset_frames: None,
        }
    );
}
