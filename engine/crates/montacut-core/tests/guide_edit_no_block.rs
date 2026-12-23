mod common;

use common::{frames, frames_t, load_project};
use montacut_core::{CommandOutcome, ManualCommand, ProjectStore, Session};
use montacut_ir::model::{AssetRole, TrackKind};
use montacut_ir::time::RationalTime;
use std::fs;
use std::path::PathBuf;

fn assert_committed(outcome: CommandOutcome, label: &str) -> montacut_ir::model::DiffReport {
    match outcome {
        CommandOutcome::Committed { diff_report, .. } => diff_report,
        other => panic!("{label}: expected Committed, got {other:?}"),
    }
}

fn shorts_with_exported_guide() -> montacut_ir::model::Project {
    let mut project = load_project("fixtures/synthetic/exchange/shorts.project.json");
    for t in &mut project.timeline.tracks {
        if matches!(t.kind, TrackKind::AudioVocalGuide | TrackKind::AudioMrGuide) {
            t.export_enabled = true;
            t.muted = false;
        }
    }
    project
}

#[test]
fn guide_project_allows_insert_overwrite_move_and_mix_with_disallowed_audio_role() {
    let mut project = shorts_with_exported_guide();
    // A non-guide audio role outside shorts allowed_audio_roles ([bgm, dialogue, sfx]).
    // Before the fix, every edit on this exported audio clip was rejected with
    // CONFLICT_GUIDE_AUDIO_LEAK even though output auto-excludes guide stems.
    let mut extra = project
        .assets
        .iter()
        .find(|a| a.asset_id == "ast_bgm")
        .unwrap()
        .clone();
    extra.asset_id = "ast_master_extra".into();
    extra.role = AssetRole::MasterAudio;
    project.assets.push(extra);

    let mut session = Session::new(project);

    let _ = assert_committed(
        session
            .execute_manual(ManualCommand::InsertClip {
                track_id: "trk_a_sfx".into(),
                at_time: frames_t(0),
                asset_id: "ast_master_extra".into(),
                src_range: frames(0, 30),
                new_clip_id: "clp_master_extra".into(),
                role_hint: None,
                ripple_override: Some(true),
            })
            .unwrap(),
        "insert audio clip into guide project",
    );
    assert!(
        session
            .project()
            .timeline
            .clips
            .iter()
            .any(|c| c.clip_id == "clp_master_extra")
    );

    let _ = assert_committed(
        session
            .execute_manual(ManualCommand::MoveClip {
                clip_id: "clp_master_extra".into(),
                new_start: frames_t(60),
            target_track_id: None,
            })
            .unwrap(),
        "move audio clip in guide project",
    );
    let moved = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_master_extra")
        .unwrap();
    assert_eq!(moved.tl_range, frames(60, 90));

    let _ = assert_committed(
        session
            .execute_manual(ManualCommand::SetClipAudioMix {
                clip_id: "clp_master_extra".into(),
                gain_milli_db: -1_000,
                muted: false,
                fade_in_frames: 0,
                fade_out_frames: 0,
            })
            .unwrap(),
        "unmute/mix audio clip in guide project",
    );

    let _ = assert_committed(
        session
            .execute_manual(ManualCommand::OverwriteClip {
                track_id: "trk_a_bgm".into(),
                tl_range: frames(0, 30),
                asset_id: "ast_master_extra".into(),
                src_range: frames(0, 30),
                new_clip_id: "clp_master_overwrite".into(),
                role_hint: None,
            })
            .unwrap(),
        "overwrite audio clip in guide project",
    );
    assert!(
        session
            .project()
            .timeline
            .clips
            .iter()
            .any(|c| c.clip_id == "clp_master_overwrite")
    );
}

#[test]
fn guide_clip_insert_and_move_commit_with_guide_export_enabled() {
    let mut project = shorts_with_exported_guide();
    let guide = project
        .timeline
        .clips
        .iter_mut()
        .find(|c| c.clip_id == "clp_vocal_guide")
        .unwrap();
    guide.src_range = montacut_ir::time::TimeRange {
        start: RationalTime::new(0, 48_000, 1),
        end: RationalTime::new(96_000, 48_000, 1),
    };
    guide.tl_range = frames(0, 60);

    let mut session = Session::new(project);
    let moved_report = assert_committed(
        session
            .execute_manual(ManualCommand::MoveClip {
                clip_id: "clp_vocal_guide".into(),
                new_start: frames_t(30),
            target_track_id: None,
            })
            .unwrap(),
        "move guide clip",
    );
    assert_eq!(moved_report.invariants_check.guide_audio_export_leaks, 0);
    let inserted_report = assert_committed(
        session
            .execute_manual(ManualCommand::InsertClip {
                track_id: "trk_a_guide".into(),
                at_time: frames_t(0),
                asset_id: "ast_vocal_guide".into(),
                src_range: frames(0, 30),
                new_clip_id: "clp_guide_inserted".into(),
                role_hint: Some(AssetRole::VocalGuide),
                ripple_override: Some(true),
            })
            .unwrap(),
        "insert guide clip",
    );
    assert_eq!(inserted_report.invariants_check.guide_audio_export_leaks, 0);
    let clips = &session.project().timeline.clips;
    assert!(clips.iter().any(|c| c.clip_id == "clp_guide_inserted"));
    let moved = clips
        .iter()
        .find(|c| c.clip_id == "clp_vocal_guide")
        .unwrap();
    assert_eq!(moved.tl_range, frames(60, 120));
}

fn temp_store_dir(name: &str) -> PathBuf {
    let base = std::env::temp_dir()
        .join("montacut-core-guide-edit-no-block")
        .join(format!("{name}_{}", std::process::id()));
    if base.exists() {
        fs::remove_dir_all(&base).expect("clean old test store dir");
    }
    fs::create_dir_all(&base).expect("create test store dir");
    base
}

#[test]
fn guide_project_with_disallowed_audio_role_persists_and_reopens() {
    let mut project = shorts_with_exported_guide();
    let mut extra = project
        .assets
        .iter()
        .find(|a| a.asset_id == "ast_bgm")
        .unwrap()
        .clone();
    extra.asset_id = "ast_master_extra".into();
    extra.role = AssetRole::MasterAudio;
    project.assets.push(extra);

    let store_dir = temp_store_dir("disallowed_role_roundtrip");
    let mut session = Session::new(project);
    let (mut store, _) = ProjectStore::init_handle(&store_dir, &session).expect("init store");

    let insert = ManualCommand::InsertClip {
        track_id: "trk_a_sfx".into(),
        at_time: frames_t(0),
        asset_id: "ast_master_extra".into(),
        src_range: frames(0, 30),
        new_clip_id: "clp_master_extra".into(),
        role_hint: None,
        ripple_override: Some(true),
    };
    let outcome = store
        .commit_manual(&mut session, insert.clone(), false)
        .expect("commit insert with disallowed role");
    assert_committed(outcome, "store insert audio clip in guide project");

    drop(store);

    // Reopen through op_log tail replay: AudioSourceNotAllowed is output-gate only.
    let (mut reopened_store, reopened, report) =
        ProjectStore::open_store(&store_dir).expect("reopen store via replay");
    assert_eq!(reopened.project().current_rev, session.project().current_rev);
    assert!(
        reopened
            .project()
            .timeline
            .clips
            .iter()
            .any(|c| c.clip_id == "clp_master_extra")
    );
    assert!(report.replayed_tail_entries >= 1);

    // Snapshot with the same output-gate diagnostic must also reopen cleanly.
    reopened_store
        .save_generation(&reopened)
        .expect("save generation");
    drop(reopened_store);
    let (reopened_snapshot, _) =
        ProjectStore::open(&store_dir).expect("reopen store from snapshot");
    assert!(
        reopened_snapshot
            .project()
            .timeline
            .clips
            .iter()
            .any(|c| c.clip_id == "clp_master_extra")
    );

    let _ = fs::remove_dir_all(&store_dir);
}
