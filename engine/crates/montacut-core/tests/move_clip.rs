mod common;

use common::load_project;
use montacut_core::{CommandOutcome, PointerIntent, Session};
use montacut_ir::model::Track;
use montacut_ir::validate::validate_project;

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
    let mut project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let fps = project.timeline.sequence.fps;
    for track in &mut project.timeline.tracks {
        if track.track_id == "trk_v1" {
            track.magnetic_mode = true;
        }
    }
    let mut session = Session::new(project);
    // clp_dance_D [300,420) dragged past clp_conn_B [420,600) midpoint:
    // magnetic reorder => conn shifts to [300,480), dance lands [480,600).
    let outcome = session
        .execute_pointer(PointerIntent::DragMoveClip {
            clip_id: "clp_dance_D".into(),
            target_time: montacut_ir::time::RationalTime::frames(480, fps.num),
                target_track_id: None,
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
fn drag_move_hard_locked_clip_commits_and_refreshes_lock() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let fps = project.timeline.sequence.fps;
    let mut session = Session::new(project);
    // clp_expr_F [240,300) is HARD_LOCK; a direct human move commits and the
    // lock scope follows the clip instead of blocking with a modal.
    let outcome = session
        .execute_pointer(PointerIntent::DragMoveClip {
            clip_id: "clp_expr_F".into(),
            target_time: montacut_ir::time::RationalTime::frames(600, fps.num),
            target_track_id: None,
            snap_targets: vec![],
        })
        .unwrap();
    assert!(
        matches!(outcome, CommandOutcome::Committed { .. }),
        "direct locked move must commit: {outcome:?}"
    );
    let moved = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_expr_F")
        .unwrap();
    let lock = session
        .project()
        .lock_table
        .iter()
        .find(|l| l.lock_id == "lck_expr_F")
        .unwrap();
    assert_eq!(lock.scope.tl_range, moved.tl_range);
}

#[test]
fn drag_move_negative_start_clamps_to_zero() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let fps = project.timeline.sequence.fps;
    let mut session = Session::new(project);
    let outcome = session
        .execute_pointer(PointerIntent::DragMoveClip {
            clip_id: "clp_dance_D".into(),
            target_time: montacut_ir::time::RationalTime::frames(-30, fps.num),
            target_track_id: None,
            snap_targets: vec![],
        })
        .unwrap();
    assert!(
        matches!(outcome, CommandOutcome::Committed { .. }),
        "negative drag clamps to 0 instead of blocking: {outcome:?}"
    );
    assert_eq!(clip_start(&session, "clp_dance_D"), 0);
}

#[test]
fn drag_move_contiguous_track_with_odd_clip_duration_is_exact() {
    let mut project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let fps = project.timeline.sequence.fps;
    for track in &mut project.timeline.tracks {
        if track.track_id == "trk_v1" {
            track.magnetic_mode = true;
        }
    }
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
                target_track_id: None,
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

#[test]
fn drag_move_clip_to_another_combined_track_keeps_exact_start() {
    let mut project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let fps = project.timeline.sequence.fps;
    project.timeline.tracks.push(Track {
        track_id: "trk_combined_2".into(),
        kind: montacut_ir::model::TrackKind::AudioBgm,
        order: 9,
        magnetic_mode: false,
        muted: false,
        solo: false,
        export_enabled: true,
    });
    let mut session = Session::new(project);
    let outcome = session
        .execute_pointer(PointerIntent::DragMoveClip {
            clip_id: "clp_intro_I".into(),
            target_time: montacut_ir::time::RationalTime::frames(60, fps.num),
            target_track_id: Some("trk_combined_2".into()),
            snap_targets: vec![],
        })
        .unwrap();
    assert!(
        matches!(outcome, CommandOutcome::Committed { .. }),
        "cross-track move must commit: {outcome:?}"
    );
    let moved = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I")
        .unwrap();
    assert_eq!(moved.track_id, "trk_combined_2");
    assert_eq!(moved.tl_range.start.num, 60);
    assert_eq!(moved.tl_range.end.num, 300);
    let violations = validate_project(session.project());
    assert!(
        !violations
            .iter()
            .any(|v| v.kind == montacut_ir::validate::ViolationKind::TrackKindMismatch),
        "video clip on audio-kind combined track must validate: {violations:?}"
    );
}


#[test]
fn drag_move_with_magnetic_off_keeps_exact_position_and_gap() {
    let mut project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let fps = project.timeline.sequence.fps;
    let mut a = project
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I")
        .cloned()
        .unwrap();
    let mut b = project
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_dance_D")
        .cloned()
        .unwrap();
    a.tl_range = montacut_ir::time::TimeRange {
        start: montacut_ir::time::RationalTime::frames(0, fps.num),
        end: montacut_ir::time::RationalTime::frames(60, fps.num),
    };
    a.src_range = a.tl_range;
    b.tl_range = montacut_ir::time::TimeRange {
        start: montacut_ir::time::RationalTime::frames(60, fps.num),
        end: montacut_ir::time::RationalTime::frames(120, fps.num),
    };
    b.src_range = b.tl_range;
    project.timeline.clips = vec![a, b];
    project.lock_table.clear();
    project.cumulative_protected_set.entries.clear();
    project.cumulative_protected_set.protected_lock_id_set.clear();
    for track in &mut project.timeline.tracks {
        track.magnetic_mode = false;
    }

    // Moving the second clip right leaves a black gap [60,90) and must stay at 90.
    let mut session = Session::new(project.clone());
    let outcome = session
        .execute_pointer(PointerIntent::DragMoveClip {
            clip_id: "clp_dance_D".into(),
            target_time: montacut_ir::time::RationalTime::frames(90, fps.num),
            target_track_id: None,
            snap_targets: vec![],
        })
        .unwrap();
    assert!(
        matches!(outcome, CommandOutcome::Committed { .. }),
        "gap-creating move must commit: {outcome:?}"
    );
    assert_eq!(clip_start(&session, "clp_intro_I"), 0);
    assert_eq!(clip_start(&session, "clp_dance_D"), 90);
    let moved = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_dance_D")
        .unwrap();
    assert_eq!(moved.tl_range.end.num, 150);

    // Moving the first clip right creates a leading gap [0,20) and pushes the
    // overlapping neighbor right instead of snapping the moved clip back to 0.
    let mut session2 = Session::new(project);
    let outcome2 = session2
        .execute_pointer(PointerIntent::DragMoveClip {
            clip_id: "clp_intro_I".into(),
            target_time: montacut_ir::time::RationalTime::frames(20, fps.num),
            target_track_id: None,
            snap_targets: vec![],
        })
        .unwrap();
    assert!(
        matches!(outcome2, CommandOutcome::Committed { .. }),
        "leading-gap move must commit: {outcome2:?}"
    );
    assert_eq!(clip_start(&session2, "clp_intro_I"), 20);
    assert_eq!(clip_start(&session2, "clp_dance_D"), 80);
}
