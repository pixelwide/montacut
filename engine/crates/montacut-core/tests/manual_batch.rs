mod common;

use common::{assert_all_15_invariants_clean, frames_t, load_project};
use montacut_core::{CommandOutcome, ManualCommand, ProjectStore, Session};
use montacut_ir::model::{Beat, BeatKind, MarkerSource};

fn beat(id: &str, frame: i64) -> Beat {
    Beat {
        beat_id: id.into(),
        kind: BeatKind::DownbeatGrid,
        time: frames_t(frame),
        bar_index: Some(0),
        beat_in_bar: Some(0),
        is_downbeat: Some(true),
        cut_intent: true,
        source: MarkerSource::Auto,
        human_verified: false,
    }
}

#[test]
fn manual_batch_commits_atomically_as_one_undo_unit() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let initial_hash = {
        let s = Session::new(project.clone());
        s.state_hash().unwrap()
    };
    let mut session = Session::new(project);
    let cmds = vec![
        ManualCommand::SyncBeatMarkers {
            beats: vec![beat("beat_auto_batch", 30)],
            replace_auto: true,
        },
        ManualCommand::SplitClip {
            clip_id: "clp_intro_I".into(),
            split_time: frames_t(60),
            left_clip_id: "clp_batch_l".into(),
            right_clip_id: "clp_batch_r".into(),
        },
    ];
    let out = session.execute_manual_batch(cmds).unwrap();
    match out {
        CommandOutcome::Committed { diff_report, .. } => {
            assert_all_15_invariants_clean(&diff_report)
        }
        other => panic!("expected commit, got {other:?}"),
    }
    assert_eq!(session.undo_stack().len(), 1);
    let ids: Vec<&str> = session
        .project()
        .timeline
        .clips
        .iter()
        .map(|c| c.clip_id.as_str())
        .collect();
    assert!(ids.contains(&"clp_batch_l"));
    assert!(ids.contains(&"clp_batch_r"));
    assert!(session
        .project()
        .timeline
        .markers
        .beats
        .iter()
        .any(|b| b.beat_id == "beat_auto_batch"));

    session.undo().unwrap();
    assert_eq!(session.state_hash().unwrap(), initial_hash);
    assert!(session.undo_stack().is_empty());
}

#[test]
fn manual_batch_rejection_leaves_session_untouched() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mut session = Session::new(project);
    let before_hash = session.state_hash().unwrap();
    let out = session
        .execute_manual_batch(vec![
            ManualCommand::SyncBeatMarkers {
                beats: vec![beat("beat_auto_batch_reject", 30)],
                replace_auto: true,
            },
            ManualCommand::SplitClip {
                clip_id: "clp_missing".into(),
                split_time: frames_t(60),
                left_clip_id: "clp_missing_l".into(),
                right_clip_id: "clp_missing_r".into(),
            },
        ])
        .unwrap();
    assert!(matches!(out, CommandOutcome::Rejected { .. }));
    assert_eq!(session.state_hash().unwrap(), before_hash);
    assert!(session.undo_stack().is_empty());
    assert!(!session
        .project()
        .timeline
        .markers
        .beats
        .iter()
        .any(|b| b.beat_id == "beat_auto_batch_reject"));
}

#[test]
fn manual_batch_replays_from_store_op_log() {
    let dir = std::env::temp_dir().join(format!(
        "montacut-manual-batch-store-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mut session = Session::new(project);
    let (mut store, _) = ProjectStore::init_handle(&dir, &session).expect("init store");
    let out = store
        .commit_manual_batch(
            &mut session,
            vec![ManualCommand::SyncBeatMarkers {
                beats: vec![beat("beat_auto_replay", 30)],
                replace_auto: true,
            }],
            false,
        )
        .expect("commit batch");
    assert!(matches!(out, CommandOutcome::Committed { .. }));
    let expected_hash = session.state_hash().unwrap();
    drop(store);
    let (reopened, report) = ProjectStore::open(&dir).expect("reopen store");
    assert_eq!(report.replayed_tail_entries, 1);
    assert_eq!(reopened.state_hash().unwrap(), expected_hash);
    assert!(reopened
        .project()
        .timeline
        .markers
        .beats
        .iter()
        .any(|b| b.beat_id == "beat_auto_replay"));
    let _ = std::fs::remove_dir_all(&dir);
}
