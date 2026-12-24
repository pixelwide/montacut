mod common;

use common::load_project;
use montacut_core::{CommandOutcome, ManualCommand, ProjectStore, Session};
use montacut_ir::canon::state_hash;
use montacut_ir::framemap::is_audio_kind;
use montacut_ir::model::Project;
use montacut_ir::validate::validate_project;
use std::fs;
use std::path::PathBuf;

fn runtime_tmp_dir(name: &str) -> PathBuf {
    let base = common::repo_root()
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join(".build-cache/montacut-runtime-cache/audio-detach");
    let dir = base.join(name);
    if dir.exists() {
        fs::remove_dir_all(&dir).expect("clean prior test dir");
    }
    fs::create_dir_all(&dir).expect("create tmp test dir");
    dir
}

fn clean_fixture() -> Project {
    let mut p = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    p.lock_table.clear();
    p.cumulative_protected_set.entries.clear();
    p.cumulative_protected_set.protected_lock_id_set.clear();
    p
}

fn find_clip<'a>(session: &'a Session, id: &str) -> &'a montacut_ir::model::Clip {
    session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == id)
        .expect("clip exists")
}

#[test]
fn detach_audio_creates_linked_audio_clip_and_is_atomic_undoable() {
    let mut session = Session::new(clean_fixture());
    let h0 = state_hash(session.project()).unwrap();

    let out = session
        .execute_manual(ManualCommand::DetachAudio {
            clip_ids: vec!["clp_intro_I".into()],
            target_track_id: None,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { rev: 1, .. }));
    assert_eq!(session.undo_stack().len(), 1);

    let video = find_clip(&session, "clp_intro_I").clone();
    let audio_id = video
        .audio_link
        .linked_audio_clip_id
        .clone()
        .expect("video linked to audio");
    let audio = find_clip(&session, &audio_id).clone();
    assert!(video.audio_link.muted);
    assert_eq!(audio.asset_id, video.asset_id);
    assert_eq!(audio.tl_range, video.tl_range);
    assert_eq!(audio.src_range, video.src_range);
    assert_eq!(audio.audio_link.linked_audio_clip_id.as_deref(), Some("clp_intro_I"));
    assert!(!audio.audio_link.muted);
    let audio_track = session
        .project()
        .timeline
        .tracks
        .iter()
        .find(|t| t.track_id == audio.track_id)
        .expect("audio track exists");
    assert!(is_audio_kind(audio_track.kind));
    assert_ne!(audio.track_id, video.track_id);
    assert_ne!(state_hash(session.project()).unwrap(), h0);
    assert!(
        validate_project(session.project()).is_empty(),
        "validate: {:?}",
        validate_project(session.project())
    );

    // Undo/redo are one history unit for the whole detach.
    session.undo().unwrap().expect("undo detach");
    assert_eq!(find_clip(&session, "clp_intro_I").audio_link.linked_audio_clip_id, None);
    assert_eq!(find_clip(&session, "clp_intro_I").audio_link.muted, true);
    assert!(session.project().timeline.clips.iter().all(|c| c.clip_id != audio_id));
    assert_eq!(state_hash(session.project()).unwrap(), h0);
    session.redo().unwrap().expect("redo detach");
    assert_eq!(
        find_clip(&session, "clp_intro_I").audio_link.linked_audio_clip_id.as_deref(),
        Some(audio_id.as_str())
    );
    assert!(session.project().timeline.clips.iter().any(|c| c.clip_id == audio_id));

    // Reattach removes the standalone audio clip and restores the video audio.
    let out = session
        .execute_manual(ManualCommand::ReattachAudio {
            clip_ids: vec![audio_id.clone()],
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { .. }));
    let video = find_clip(&session, "clp_intro_I");
    assert_eq!(video.audio_link.linked_audio_clip_id, None);
    assert!(!video.audio_link.muted);
    assert!(session.project().timeline.clips.iter().all(|c| c.clip_id != audio_id));
    assert!(
        validate_project(session.project()).is_empty(),
        "validate: {:?}",
        validate_project(session.project())
    );
    session.undo().unwrap().expect("undo reattach");
    assert!(session.project().timeline.clips.iter().any(|c| c.clip_id == audio_id));
    assert_eq!(
        find_clip(&session, "clp_intro_I").audio_link.linked_audio_clip_id.as_deref(),
        Some(audio_id.as_str())
    );
    session.redo().unwrap().expect("redo reattach");
    assert!(session.project().timeline.clips.iter().all(|c| c.clip_id != audio_id));
}

#[test]
fn detached_audio_is_independently_movable_trimable_and_volume_adjustable() {
    let mut session = Session::new(clean_fixture());
    session
        .execute_manual(ManualCommand::DetachAudio {
            clip_ids: vec!["clp_intro_I".into()],
            target_track_id: None,
        })
        .unwrap();
    let audio_id = find_clip(&session, "clp_intro_I")
        .audio_link
        .linked_audio_clip_id
        .clone()
        .unwrap();
    let video_before = find_clip(&session, "clp_intro_I").clone();

    // Move only the detached audio clip.
    let out = session
        .execute_manual(ManualCommand::MoveClips {
            moves: vec![montacut_core::ClipMoveSpec {
                clip_id: audio_id.clone(),
                new_start: montacut_ir::time::RationalTime::frames(30, 30),
                target_track_id: None,
            }],
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { .. }));
    let audio = find_clip(&session, &audio_id);
    assert_eq!(audio.tl_range.start.num, 30);
    assert_eq!(find_clip(&session, "clp_intro_I").tl_range, video_before.tl_range);

    // Trim only the detached audio clip's end edge.
    let new_end = montacut_ir::time::RationalTime::frames(180, 30);
    let out = session
        .execute_manual(ManualCommand::TrimEdge {
            clip_id: audio_id.clone(),
            edge: montacut_core::ClipEdge::End,
            new_time: new_end,
            ripple: false,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { .. }));
    let audio = find_clip(&session, &audio_id);
    assert_eq!(audio.tl_range.end.num, 180);
    assert_eq!(audio.tl_range.start.num, 30);
    assert_eq!(find_clip(&session, "clp_intro_I").tl_range, video_before.tl_range);

    // Adjust detached audio volume without touching the video clip.
    let out = session
        .execute_manual(ManualCommand::SetClipAudioMix {
            clip_id: audio_id.clone(),
            gain_milli_db: -6000,
            muted: false,
            fade_in_frames: 0,
            fade_out_frames: 0,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { .. }));
    assert_eq!(find_clip(&session, &audio_id).audio_link.gain_milli_db, -6000);
    assert_eq!(find_clip(&session, "clp_intro_I").audio_link.gain_milli_db, 0);
    assert!(
        validate_project(session.project()).is_empty(),
        "validate: {:?}",
        validate_project(session.project())
    );
}

#[test]
fn detach_state_persists_across_save_and_reopen_and_recipe_json_parses() {
    let mut session = Session::new(clean_fixture());
    session
        .execute_manual(ManualCommand::DetachAudio {
            clip_ids: vec!["clp_intro_I".into()],
            target_track_id: None,
        })
        .unwrap();
    let audio_id = find_clip(&session, "clp_intro_I")
        .audio_link
        .linked_audio_clip_id
        .clone()
        .unwrap();

    let dir = runtime_tmp_dir("persist");
    let store_dir = dir.join("store");
    let (mut store, _meta) = ProjectStore::init_handle(&store_dir, &session).expect("init store");
    store.save_generation(&session).expect("save generation");
    drop(store);
    let (reopened, report) = ProjectStore::open(&store_dir).expect("reopen store");
    assert_eq!(report.migrated_from, None);
    assert_eq!(
        state_hash(reopened.project()).unwrap(),
        state_hash(session.project()).unwrap()
    );
    let video = reopened
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I")
        .unwrap();
    assert!(video.audio_link.muted);
    assert_eq!(video.audio_link.linked_audio_clip_id.as_deref(), Some(audio_id.as_str()));
    assert!(reopened.project().timeline.clips.iter().any(|c| c.clip_id == audio_id));

    let cmd: ManualCommand = serde_json::from_value(serde_json::json!({
        "DetachAudio": { "clip_ids": ["clp_intro_I"] }
    }))
    .unwrap();
    assert_eq!(
        cmd,
        ManualCommand::DetachAudio {
            clip_ids: vec!["clp_intro_I".into()],
            target_track_id: None
        }
    );
    let cmd: ManualCommand = serde_json::from_value(serde_json::json!({
        "ReattachAudio": { "clip_ids": ["clp_audio_clp_intro_I"] }
    }))
    .unwrap();
    assert_eq!(
        cmd,
        ManualCommand::ReattachAudio {
            clip_ids: vec!["clp_audio_clp_intro_I".into()]
        }
    );
}

#[test]
fn detach_rejects_ineligible_clips_and_invalid_targets() {
    let mut session = Session::new(clean_fixture());
    let rejected = session
        .execute_manual(ManualCommand::DetachAudio {
            clip_ids: vec!["clp_master_audio".into()],
            target_track_id: None,
        })
        .unwrap();
    assert!(matches!(rejected, CommandOutcome::Rejected { .. }));
    let rejected = session
        .execute_manual(ManualCommand::DetachAudio {
            clip_ids: vec!["clp_intro_I".into()],
            target_track_id: Some("trk_v1".into()),
        })
        .unwrap();
    assert!(matches!(rejected, CommandOutcome::Rejected { .. }));
    let rejected = session
        .execute_manual(ManualCommand::ReattachAudio {
            clip_ids: vec!["clp_intro_I".into()],
        })
        .unwrap();
    assert!(matches!(rejected, CommandOutcome::Rejected { .. }));
    assert_eq!(session.project().current_rev, 0);
}
