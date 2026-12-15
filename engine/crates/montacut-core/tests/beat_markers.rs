mod common;

use common::{assert_all_15_invariants_clean, frames_t, load_project};
use montacut_core::{CommandOutcome, ManualCommand, ProjectStore, Session};
use montacut_ir::model::{Beat, BeatKind, ConflictCode, MarkerSource};
use montacut_ir::time::RationalTime;
use std::fs;
use std::path::PathBuf;

fn temp_store_dir(name: &str) -> PathBuf {
    let base = std::env::temp_dir()
        .join("montacut-core-beat-markers")
        .join(name);
    if base.exists() {
        fs::remove_dir_all(&base).expect("clean old test store dir");
    }
    fs::create_dir_all(&base).expect("create test store dir");
    base
}

fn make_beat(id: &str, frame: i64, cut_intent: bool) -> Beat {
    Beat {
        beat_id: id.into(),
        kind: BeatKind::ChoreoCue,
        time: frames_t(frame),
        bar_index: None,
        beat_in_bar: None,
        is_downbeat: Some(frame % 60 == 0),
        cut_intent,
        source: MarkerSource::Manual,
        human_verified: true,
    }
}

#[test]
fn beat_marker_upsert_move_delete_undo_redo_and_store_roundtrip() {
    let mv_v0 = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let store_dir = temp_store_dir("upsert_move_delete");
    let mut session = Session::new(mv_v0);
    let (mut store, _meta) = ProjectStore::init_handle(&store_dir, &session).expect("init store");

    let initial_hash = session.state_hash().unwrap();

    // 1. Insert beat at frame 300
    let out1 = store
        .commit_manual(
            &mut session,
            ManualCommand::UpsertBeatMarker {
                beat: make_beat("bm_u07_a", 300, true),
            },
            true,
        )
        .unwrap();
    let diff1 = match out1 {
        CommandOutcome::Committed { diff_report, .. } => diff_report,
        other => panic!("expected beat insert commit, got {other:?}"),
    };
    assert_all_15_invariants_clean(&diff1);

    // 2. Insert beat at frame 120 -> sorted before frame 300
    let out2 = store
        .commit_manual(
            &mut session,
            ManualCommand::UpsertBeatMarker {
                beat: make_beat("bm_u07_b", 120, false),
            },
            false,
        )
        .unwrap();
    assert!(matches!(out2, CommandOutcome::Committed { .. }));
    let beat_frames: Vec<i64> = session
        .project()
        .timeline
        .markers
        .beats
        .iter()
        .filter(|b| b.beat_id.starts_with("bm_u07_"))
        .map(|b| b.time.num)
        .collect();
    assert_eq!(beat_frames, vec![120, 300]);

    // 3. Move bm_u07_a from 300 -> 90 via UpsertBeatMarker (reusing beat_id)
    let mut moved = make_beat("bm_u07_a", 90, false);
    moved.kind = BeatKind::PartBoundary;
    let out3 = store
        .commit_manual(&mut session, ManualCommand::UpsertBeatMarker { beat: moved }, false)
        .unwrap();
    assert!(matches!(out3, CommandOutcome::Committed { .. }));
    let after_move: Vec<(&str, i64)> = session
        .project()
        .timeline
        .markers
        .beats
        .iter()
        .filter(|b| b.beat_id.starts_with("bm_u07_"))
        .map(|b| (b.beat_id.as_str(), b.time.num))
        .collect();
    assert_eq!(after_move, vec![("bm_u07_a", 90), ("bm_u07_b", 120)]);

    // 4. Reject invalid beat markers (empty id, negative frame, past target_duration)
    let empty_id_rej = store
        .commit_manual(
            &mut session,
            ManualCommand::UpsertBeatMarker {
                beat: make_beat("  ", 10, true),
            },
            false,
        )
        .unwrap();
    assert!(matches!(
        empty_id_rej,
        CommandOutcome::Rejected { ref diagnostics, .. }
            if diagnostics[0].diagnostic.primary_code == ConflictCode::GapOrDuration
    ));

    let negative_rej = store
        .commit_manual(
            &mut session,
            ManualCommand::UpsertBeatMarker {
                beat: Beat {
                    time: RationalTime::new(-1, 30, 1),
                    ..make_beat("bm_neg", 0, false)
                },
            },
            false,
        )
        .unwrap();
    assert!(matches!(negative_rej, CommandOutcome::Rejected { .. }));

    let max_frame = session.project().timeline.sequence.target_duration.num;
    let oob_rej = store
        .commit_manual(
            &mut session,
            ManualCommand::UpsertBeatMarker {
                beat: make_beat("bm_oob", max_frame + 1, false),
            },
            false,
        )
        .unwrap();
    assert!(matches!(oob_rej, CommandOutcome::Rejected { .. }));

    // 5. Delete bm_u07_b & reject missing beat_id
    let del_ok = store
        .commit_manual(
            &mut session,
            ManualCommand::DeleteBeatMarker {
                beat_id: "bm_u07_b".into(),
            },
            true,
        )
        .unwrap();
    assert!(matches!(del_ok, CommandOutcome::Committed { .. }));
    assert!(
        !session
            .project()
            .timeline
            .markers
            .beats
            .iter()
            .any(|b| b.beat_id == "bm_u07_b")
    );

    let del_missing = store
        .commit_manual(
            &mut session,
            ManualCommand::DeleteBeatMarker {
                beat_id: "bm_nonexistent".into(),
            },
            false,
        )
        .unwrap();
    assert!(matches!(del_missing, CommandOutcome::Rejected { .. }));

    // 6. Store reopen matches live state hash, and full Undo/Redo round-trips identically
    let hash_before_reopen = session.state_hash().unwrap();
    drop(store);
    let (mut store, mut session, _report) =
        ProjectStore::open_store(&store_dir).expect("reopen store");
    assert_eq!(session.state_hash().unwrap(), hash_before_reopen);

    for _ in 0..4 {
        store.commit_undo(&mut session, false).unwrap();
    }
    assert_eq!(session.state_hash().unwrap(), initial_hash);

    for _ in 0..4 {
        store.commit_redo(&mut session, false).unwrap();
    }
    assert_eq!(session.state_hash().unwrap(), hash_before_reopen);

    drop(store);
    let _ = fs::remove_dir_all(&store_dir);
}
