mod common;

use common::{assert_all_15_invariants_clean, frames_t, load_project};
use montacut_core::{CommandOutcome, ManualCommand, Session};
use montacut_ir::model::{Beat, BeatKind, MarkerSource};
use montacut_ir::time::RationalTime;

fn beat(id: &str, frame: i64, source: MarkerSource, downbeat: bool) -> Beat {
    Beat {
        beat_id: id.into(),
        kind: BeatKind::DownbeatGrid,
        time: frames_t(frame),
        bar_index: Some(frame / 120),
        beat_in_bar: Some((frame / 30) % 4),
        is_downbeat: Some(downbeat),
        cut_intent: true,
        source,
        human_verified: false,
    }
}

#[test]
fn sync_beat_markers_replaces_only_auto_and_is_one_undo_unit() {
    let mv_v0 = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mut session = Session::new(mv_v0);
    let initial_hash = session.state_hash().unwrap();

    let out1 = session
        .execute_manual(ManualCommand::SyncBeatMarkers {
            beats: vec![
                beat("beat_auto_000030", 30, MarkerSource::Auto, true),
                beat("beat_auto_000060", 60, MarkerSource::Auto, false),
            ],
            replace_auto: true,
        })
        .unwrap();
    match out1 {
        CommandOutcome::Committed { diff_report, .. } => assert_all_15_invariants_clean(&diff_report),
        other => panic!("expected commit, got {other:?}"),
    }
    let after_first = session.state_hash().unwrap();
    assert_ne!(initial_hash, after_first);

    // Manual cue B01 must survive; old auto beats are replaced by new auto set.
    let out2 = session
        .execute_manual(ManualCommand::SyncBeatMarkers {
            beats: vec![beat("beat_auto_000090", 90, MarkerSource::Auto, true)],
            replace_auto: true,
        })
        .unwrap();
    assert!(matches!(out2, CommandOutcome::Committed { .. }));
    let ids: Vec<&str> = session
        .project()
        .timeline
        .markers
        .beats
        .iter()
        .map(|b| b.beat_id.as_str())
        .collect();
    assert!(ids.contains(&"B01"));
    assert!(ids.contains(&"beat_auto_000090"));
    assert!(!ids.contains(&"beat_auto_000030"));
    assert!(!ids.contains(&"beat_auto_000060"));

    // A single undo restores the previous auto beat grid atomically.
    session.undo().unwrap();
    assert_eq!(session.state_hash().unwrap(), after_first);

    // Reject out-of-range beat without mutating state.
    let hash_before_reject = session.state_hash().unwrap();
    let max = session.project().timeline.sequence.target_duration.num;
    let rejected = session
        .execute_manual(ManualCommand::SyncBeatMarkers {
            beats: vec![Beat {
                time: RationalTime::new(max + 1, 30, 1),
                ..beat("beat_auto_oob", 0, MarkerSource::Auto, false)
            }],
            replace_auto: true,
        })
        .unwrap();
    assert!(matches!(rejected, CommandOutcome::Rejected { .. }));
    assert_eq!(session.state_hash().unwrap(), hash_before_reject);
}
