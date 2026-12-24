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

#[test]
fn sync_beat_markers_preserves_verified_and_document_queue_markers() {
    let mut project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mut verified = beat("beat_auto_verified", 90, MarkerSource::Auto, true);
    verified.human_verified = true;
    let mut doc = beat("doc_cue_1", 120, MarkerSource::DocumentCue, false);
    doc.kind = BeatKind::DownbeatGrid;
    let mut queue = beat("beat_auto_queue", 150, MarkerSource::Auto, false);
    queue.kind = BeatKind::ChoreoCue;
    project.timeline.markers.beats.extend([verified, doc, queue]);
    let mut session = Session::new(project);

    let out = session
        .execute_manual(ManualCommand::SyncBeatMarkers {
            beats: vec![beat("beat_auto_000030", 30, MarkerSource::Auto, true)],
            replace_auto: true,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { .. }));
    let by_id: std::collections::BTreeMap<&str, &Beat> = session
        .project()
        .timeline
        .markers
        .beats
        .iter()
        .map(|b| (b.beat_id.as_str(), b))
        .collect();
    assert!(by_id.contains_key("beat_auto_verified"));
    assert!(by_id["beat_auto_verified"].human_verified);
    assert!(by_id.contains_key("doc_cue_1"));
    assert!(by_id.contains_key("beat_auto_queue"));
    assert!(by_id.contains_key("beat_auto_000030"));
    assert!(by_id.contains_key("B01"));
}

#[test]
fn sync_beat_markers_does_not_overwrite_manual_marker_with_auto_id() {
    let mut project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mut manual = beat("beat_auto_000030", 33, MarkerSource::Manual, true);
    manual.human_verified = true;
    project.timeline.markers.beats.push(manual);
    let mut session = Session::new(project);

    let out = session
        .execute_manual(ManualCommand::SyncBeatMarkers {
            beats: vec![beat("beat_auto_000030", 30, MarkerSource::Auto, false)],
            replace_auto: true,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { .. }));
    let matching: Vec<&Beat> = session
        .project()
        .timeline
        .markers
        .beats
        .iter()
        .filter(|b| b.beat_id == "beat_auto_000030")
        .collect();
    assert_eq!(matching.len(), 1);
    assert_eq!(matching[0].source, MarkerSource::Manual);
    assert_eq!(matching[0].time.num, 33);
    assert!(matching[0].human_verified);
}

#[test]
fn sync_beat_markers_rejects_duplicate_ids_without_mutation() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mut session = Session::new(project);
    let before = session.state_hash().unwrap();
    let rejected = session
        .execute_manual(ManualCommand::SyncBeatMarkers {
            beats: vec![
                beat("beat_auto_dup", 30, MarkerSource::Auto, true),
                beat("beat_auto_dup", 60, MarkerSource::Auto, false),
            ],
            replace_auto: true,
        })
        .unwrap();
    assert!(matches!(rejected, CommandOutcome::Rejected { .. }));
    assert_eq!(session.state_hash().unwrap(), before);
    assert!(session.undo_stack().is_empty());
}
