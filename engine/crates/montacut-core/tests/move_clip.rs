mod common;

use common::load_project;
use montacut_core::{CommandOutcome, PointerIntent, Session};

fn clip_start(session: &Session, clip_id: &str) -> i64 {
    session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == clip_id)
        .unwrap()
        .tl_range
        .start
        .num
}

#[test]
fn drag_move_clip_reorders_contiguous_track() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let fps = project.timeline.sequence.fps;
    let mut session = Session::new(project);
    // clp_dance_D [300,420) dragged past clp_conn_B [420,600) midpoint:
    // magnetic reorder => conn shifts to [300,480), dance lands [480,600).
    let outcome = session
        .execute_pointer(PointerIntent::DragMoveClip {
            clip_id: "clp_dance_D".into(),
            target_time: montacut_ir::time::RationalTime::frames(480, fps.num),
            snap_targets: vec![],
        })
        .unwrap();
    assert!(
        matches!(outcome, CommandOutcome::Committed { .. }),
        "move must commit: {outcome:?}"
    );
    assert_eq!(clip_start(&session, "clp_conn_B"), 300);
    assert_eq!(clip_start(&session, "clp_dance_D"), 480);
    assert_eq!(clip_start(&session, "clp_vocal_S"), 600);
}

#[test]
fn drag_move_hard_locked_clip_is_rejected() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let fps = project.timeline.sequence.fps;
    let mut session = Session::new(project);
    // clp_expr_F [240,300) is HARD_LOCK; moving it must be rejected and
    // leave the timeline untouched.
    let outcome = session
        .execute_pointer(PointerIntent::DragMoveClip {
            clip_id: "clp_expr_F".into(),
            target_time: montacut_ir::time::RationalTime::frames(600, fps.num),
            snap_targets: vec![],
        })
        .unwrap();
    assert!(
        matches!(outcome, CommandOutcome::Rejected { .. }),
        "locked move must reject: {outcome:?}"
    );
    assert_eq!(clip_start(&session, "clp_expr_F"), 240);
}

#[test]
fn drag_move_negative_start_is_rejected() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let fps = project.timeline.sequence.fps;
    let mut session = Session::new(project);
    let outcome = session
        .execute_pointer(PointerIntent::DragMoveClip {
            clip_id: "clp_dance_D".into(),
            target_time: montacut_ir::time::RationalTime::frames(-30, fps.num),
            snap_targets: vec![],
        })
        .unwrap();
    assert!(matches!(outcome, CommandOutcome::Rejected { .. }));
    assert_eq!(clip_start(&session, "clp_dance_D"), 300);
}

#[test]
fn drag_move_contiguous_track_with_odd_clip_duration_is_exact() {
    let mut project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let fps = project.timeline.sequence.fps;
    let mut a = project
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_dance_D")
        .cloned()
        .unwrap();
    let mut b = project
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_conn_B")
        .cloned()
        .unwrap();
    // Contiguous pair with an odd 121f left clip (sources stay in bounds).
    a.tl_range = montacut_ir::time::TimeRange {
        start: montacut_ir::time::RationalTime::frames(0, fps.num),
        end: montacut_ir::time::RationalTime::frames(121, fps.num),
    };
    a.src_range = a.tl_range;
    b.tl_range = montacut_ir::time::TimeRange {
        start: montacut_ir::time::RationalTime::frames(121, fps.num),
        end: montacut_ir::time::RationalTime::frames(300, fps.num),
    };
    b.src_range = montacut_ir::time::TimeRange {
        start: montacut_ir::time::RationalTime::frames(0, fps.num),
        end: montacut_ir::time::RationalTime::frames(179, fps.num),
    };
    project.timeline.clips = vec![a, b];
    project.lock_table.clear();
    project.cumulative_protected_set.entries.clear();
    project.cumulative_protected_set.protected_lock_id_set.clear();
    let mut session = Session::new(project);
    let outcome = session
        .execute_pointer(PointerIntent::DragMoveClip {
            clip_id: "clp_dance_D".into(),
            target_time: montacut_ir::time::RationalTime::frames(200, fps.num),
            snap_targets: vec![],
        })
        .unwrap();
    assert!(
        matches!(outcome, CommandOutcome::Committed { .. }),
        "odd-duration move must commit: {outcome:?}"
    );
    // Dropping dance's center past conn's midpoint reorders the contiguous chain.
    assert_eq!(clip_start(&session, "clp_conn_B"), 0);
    assert_eq!(clip_start(&session, "clp_dance_D"), 179);
}
