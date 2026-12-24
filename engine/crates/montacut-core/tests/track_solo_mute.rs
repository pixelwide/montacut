mod common;

use common::load_project;
use montacut_core::{CommandOutcome, ManualCommand, ProjectStore, Session};
use montacut_ir::canon::state_hash;
use montacut_ir::framemap::frame_map_hash;
use std::fs;
use std::path::PathBuf;

fn runtime_tmp_dir(name: &str) -> PathBuf {
    let base = common::repo_root()
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join(".build-cache/montacut-runtime-cache/track-solo-mute");
    let dir = base.join(name);
    if dir.exists() {
        fs::remove_dir_all(&dir).expect("clean prior test dir");
    }
    fs::create_dir_all(&dir).expect("create tmp test dir");
    dir
}

fn track<'a>(session: &'a Session, id: &str) -> &'a montacut_ir::model::Track {
    session
        .project()
        .timeline
        .tracks
        .iter()
        .find(|t| t.track_id == id)
        .expect("track exists")
}

#[test]
fn mute_solo_commands_are_persisted_undoable_and_effective() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mut session = Session::new(project);
    let h0 = state_hash(session.project()).unwrap();
    let fm0 = frame_map_hash(session.project()).unwrap();

    let out = session
        .execute_manual(ManualCommand::SetTrackMuted {
            track_id: "trk_v1".into(),
            enabled: true,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { rev: 1, .. }));
    assert!(track(&session, "trk_v1").muted);
    assert!(!session.project().is_track_output_active(track(&session, "trk_v1")));
    assert!(session.project().is_track_output_active(track(&session, "trk_a_master")));
    let h1 = state_hash(session.project()).unwrap();
    let fm1 = frame_map_hash(session.project()).unwrap();
    assert_ne!(h1, h0);
    assert_ne!(fm1, fm0);

    let out = session
        .execute_manual(ManualCommand::SetTrackSolo {
            track_id: "trk_a_master".into(),
            enabled: true,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { rev: 2, .. }));
    assert!(session.project().any_track_solo());
    assert!(session.project().is_track_output_active(track(&session, "trk_a_master")));
    // Solo masks every non-solo track, including video and guide audio.
    assert!(!session.project().is_track_output_active(track(&session, "trk_v1")));
    assert!(!session.project().is_track_output_active(track(&session, "trk_a_vocal_guide")));
    // Mute wins over solo on the same track.
    session
        .execute_manual(ManualCommand::SetTrackMuted {
            track_id: "trk_a_master".into(),
            enabled: true,
        })
        .unwrap();
    assert!(!session.project().is_track_output_active(track(&session, "trk_a_master")));

    // Undo/redo covers both flags as single-command history units.
    session.undo().unwrap().expect("undo mute");
    assert!(session.project().is_track_output_active(track(&session, "trk_a_master")));
    session.undo().unwrap().expect("undo solo");
    assert!(!session.project().any_track_solo());
    assert!(session.project().is_track_output_active(track(&session, "trk_a_master")));
    session.redo().unwrap().expect("redo solo");
    assert!(session.project().any_track_solo());

    // Persist and reopen: solo/mute survive save/resume.
    let dir = runtime_tmp_dir("persist");
    let store_dir = dir.join("store");
    let (mut store, _meta) = ProjectStore::init_handle(&store_dir, &session).expect("init store");
    store.save_generation(&session).expect("save generation");
    drop(store);
    let (reopened, report) = ProjectStore::open(&store_dir).expect("reopen store");
    assert_eq!(report.migrated_from, None);
    assert!(track(&reopened, "trk_v1").muted);
    assert!(track(&reopened, "trk_a_master").solo);
    assert_eq!(
        state_hash(reopened.project()).unwrap(),
        state_hash(session.project()).unwrap()
    );

    // JSON API command shape for AI callers.
    let cmd: ManualCommand = serde_json::from_value(serde_json::json!({
        "SetTrackMuted": { "track_id": "trk_v1", "enabled": false }
    }))
    .unwrap();
    assert_eq!(
        cmd,
        ManualCommand::SetTrackMuted {
            track_id: "trk_v1".into(),
            enabled: false
        }
    );
    let cmd: ManualCommand = serde_json::from_value(serde_json::json!({
        "SetTrackSolo": { "track_id": "trk_v1", "enabled": true }
    }))
    .unwrap();
    assert_eq!(
        cmd,
        ManualCommand::SetTrackSolo {
            track_id: "trk_v1".into(),
            enabled: true
        }
    );

    // Unknown track is rejected deterministically.
    let rejected = session
        .execute_manual(ManualCommand::SetTrackSolo {
            track_id: "missing".into(),
            enabled: true,
        })
        .unwrap();
    assert!(matches!(rejected, CommandOutcome::Rejected { .. }));
}
