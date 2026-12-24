mod common;
use common::load_project;
use montacut_core::command::{CommandOutcome, ManualCommand};
use montacut_core::session::Session;

#[test]
fn set_sequence_format_commits_and_undoes_canvas() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let original_w = project.timeline.sequence.width;
    let original_h = project.timeline.sequence.height;
    let mut session = Session::new(project);
    let before_hash = session.state_hash().unwrap();
    let outcome = session
        .execute_manual(ManualCommand::SetSequenceFormat {
            width: 1080,
            height: 1920,
            aspect_ratio: "9:16".into(),
        })
        .unwrap();
    assert!(matches!(outcome, CommandOutcome::Committed { .. }));
    assert_eq!(session.project().timeline.sequence.width, 1080);
    assert_eq!(session.project().timeline.sequence.height, 1920);
    assert_eq!(session.project().timeline.sequence.aspect_ratio, "9:16");
    assert_ne!(session.state_hash().unwrap(), before_hash);
    assert!(session.undo().unwrap().is_some());
    assert_eq!(session.project().timeline.sequence.width, original_w);
    assert_eq!(session.project().timeline.sequence.height, original_h);
    assert_eq!(session.state_hash().unwrap(), before_hash);
}

#[test]
fn set_sequence_format_rejects_odd_or_out_of_range_sizes() {
    let mut session = Session::new(load_project("fixtures/synthetic/exchange/shorts.project.json"));
    let before = session.project().clone();
    for (w, h, ratio) in [(1081, 1920, "9:16"), (8, 1920, "9:16"), (1080, 1920, "  ")] {
        let outcome = session
            .execute_manual(ManualCommand::SetSequenceFormat {
                width: w,
                height: h,
                aspect_ratio: ratio.into(),
            })
            .unwrap();
        assert!(matches!(outcome, CommandOutcome::Rejected { .. }), "{w}x{h} {ratio:?}");
    }
    assert_eq!(session.project().timeline.sequence.width, before.timeline.sequence.width);
    assert_eq!(session.project().timeline.sequence.height, before.timeline.sequence.height);
}

#[test]
fn sequence_format_roundtrips_through_snapshot() {
    let mut session = Session::new(load_project("fixtures/synthetic/exchange/mv_v0.project.json"));
    session
        .execute_manual(ManualCommand::SetSequenceFormat {
            width: 2520,
            height: 1080,
            aspect_ratio: "21:9".into(),
        })
        .unwrap();
    let snap = session.export_snapshot();
    let restored = Session::from_snapshot(snap).unwrap();
    assert_eq!(restored.project().timeline.sequence.width, 2520);
    assert_eq!(restored.project().timeline.sequence.height, 1080);
    assert_eq!(restored.project().timeline.sequence.aspect_ratio, "21:9");
    assert_eq!(restored.state_hash().unwrap(), session.state_hash().unwrap());
}

#[test]
fn odd_loaded_canvas_is_canonicalized_to_even_like_popup() {
    let mut session = Session::new(load_project("fixtures/synthetic/exchange/mv_v0.project.json"));
    {
        let mut p = session.project().clone();
        p.timeline.sequence.width = 1001;
        p.timeline.sequence.height = 563;
        p.timeline.sequence.aspect_ratio = "16:9".into();
        session = Session::new(p);
    }
    assert!(session.normalize_sequence_canvas_even());
    assert_eq!(session.project().timeline.sequence.width, 1002);
    assert_eq!(session.project().timeline.sequence.height, 564);
    assert!(!session.normalize_sequence_canvas_even());
}
