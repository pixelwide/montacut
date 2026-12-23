mod common;

use common::{frames, load_project};
use montacut_core::{
    ClipEdge, CommandOutcome, KeyboardIntent, ManualCommand, PointerIntent, Session,
    SessionViewIntent, TransportAction,
};
use montacut_ir::model::{
    ConflictCode, LockCode, LockConstraints, LockEntry, LockScope, LockStrength, LockType, Project,
};
use montacut_ir::time::RationalTime;

fn frames_t(n: i64) -> RationalTime {
    RationalTime::new(n, 30, 1)
}

/// Reproduction fixture: a 900-frame sequence whose only clip covers 198 frames
/// `[0, 198)` on `trk_v1` (the rest of the sequence is a pre-existing gap).
fn sparse_900f_with_198f_clip() -> Project {
    let mut project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    assert_eq!(project.timeline.sequence.target_duration, frames_t(900));

    let mut clip = project
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I")
        .cloned()
        .expect("mv_v0 intro clip");
    clip.clip_id = "clp_single_198".into();
    clip.tl_range = frames(0, 198);
    clip.src_range = frames(0, 198);
    clip.transition_in = None;
    clip.transition_out = None;

    project.timeline.clips = vec![clip];
    project.lock_table.clear();
    project.cumulative_protected_set.protected_lock_id_set.clear();
    project.cumulative_protected_set.entries.clear();
    project
}

fn hard_lock_for(clip_id: &str, range: montacut_ir::time::TimeRange) -> LockEntry {
    LockEntry {
        lock_id: "lck_sparse_198".into(),
        lock_code: LockCode::L01,
        lock_type: LockType::TimeContentAbsolute,
        strength: LockStrength::HardLock,
        scope: LockScope {
            track_ids: vec!["trk_v1".into()],
            clip_ids: vec![clip_id.to_string()],
            tl_range: range,
            edge_times: vec![range.start, range.end],
        },
        constraints: LockConstraints {
            sync_policy: None,
            anchor_ids: vec![],
            tolerance_frames: 0,
            allow_speed_change: false,
            allow_ripple_shift: false,
            guard_adjacent_transition: false,
            guard_audio_overlap: false,
            guard_speed_ramp: false,
            preserve_clip_id: true,
            relative_anchor: None,
        },
        created_at_rev: 0,
        created_by: "test".into(),
        reason: "sparse timeline hard lock".into(),
    }
}

#[test]
fn sparse_900f_sequence_with_198f_clip_allows_split_move_trim_and_place() {
    // SplitAtPlayhead inside the 198f clip must commit despite the [198, 900) gap.
    {
        let mut session = Session::new(sparse_900f_with_198f_clip());
        session
            .apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(99)))
            .unwrap();
        let outcome = session
            .execute_keyboard(KeyboardIntent::SplitAtPlayhead {
                track_id: "trk_v1".into(),
                clip_id: None,
                left_clip_id: "clp_split_left".into(),
                right_clip_id: "clp_split_right".into(),
            })
            .unwrap();
        assert!(
            matches!(outcome, CommandOutcome::Committed { .. }),
            "SplitAtPlayhead must commit on a sparse timeline: {outcome:?}"
        );
        assert_eq!(session.project().timeline.clips.len(), 2);
        let left = session
            .project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_split_left")
            .unwrap();
        let right = session
            .project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_split_right")
            .unwrap();
        assert_eq!(left.tl_range, frames(0, 99));
        assert_eq!(right.tl_range, frames(99, 198));
    }

    // Moving the clip within the 900f sequence must commit and keep the gap allowed.
    {
        let mut session = Session::new(sparse_900f_with_198f_clip());
        let outcome = session
            .execute_pointer(PointerIntent::DragMoveClip {
                clip_id: "clp_single_198".into(),
                target_time: frames_t(300),
                target_track_id: None,
                snap_targets: vec![],
            })
            .unwrap();
        assert!(
            matches!(outcome, CommandOutcome::Committed { .. }),
            "DragMoveClip must commit on a sparse timeline: {outcome:?}"
        );
        let clip = session
            .project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_single_198")
            .unwrap();
        assert_eq!(clip.tl_range, frames(300, 498));
    }

    // Non-ripple trims at both edges must commit even though the tail gap remains.
    {
        let mut session = Session::new(sparse_900f_with_198f_clip());
        let trim_end = session
            .execute_manual(ManualCommand::TrimEdge {
                clip_id: "clp_single_198".into(),
                edge: ClipEdge::End,
                new_time: frames_t(150),
                ripple: false,
            })
            .unwrap();
        assert!(
            matches!(trim_end, CommandOutcome::Committed { .. }),
            "TrimEdge End must commit on a sparse timeline: {trim_end:?}"
        );
        let trim_start = session
            .execute_manual(ManualCommand::TrimEdge {
                clip_id: "clp_single_198".into(),
                edge: ClipEdge::Start,
                new_time: frames_t(30),
                ripple: false,
            })
            .unwrap();
        assert!(
            matches!(trim_start, CommandOutcome::Committed { .. }),
            "TrimEdge Start must commit on a sparse timeline: {trim_start:?}"
        );
        let clip = session
            .project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_single_198")
            .unwrap();
        assert_eq!(clip.tl_range, frames(30, 150));
    }

    // Placing another clip into an empty region of the same sparse track must commit.
    {
        let mut session = Session::new(sparse_900f_with_198f_clip());
        let outcome = session
            .execute_manual(ManualCommand::OverwriteClip {
                track_id: "trk_v1".into(),
                tl_range: frames(300, 498),
                asset_id: "ast_intro_I".into(),
                src_range: frames(0, 198),
                new_clip_id: "clp_placed_198".into(),
                role_hint: None,
            })
            .unwrap();
        assert!(
            matches!(outcome, CommandOutcome::Committed { .. }),
            "OverwriteClip placement must commit on a sparse timeline: {outcome:?}"
        );
        assert_eq!(session.project().timeline.clips.len(), 2);
        let placed = session
            .project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_placed_198")
            .unwrap();
        assert_eq!(placed.tl_range, frames(300, 498));
    }
}

#[test]
fn sparse_timeline_keeps_hard_lock_protection() {
    let mut session = Session::new(sparse_900f_with_198f_clip());
    let lock_out = session
        .execute_manual(ManualCommand::LockHard {
            lock: hard_lock_for("clp_single_198", frames(0, 198)),
            origin_case: "test".into(),
        })
        .unwrap();
    assert!(
        matches!(lock_out, CommandOutcome::Committed { .. }),
        "LockHard must commit on sparse timeline: {lock_out:?}"
    );

    let move_out = session
        .execute_manual(ManualCommand::MoveClip {
            clip_id: "clp_single_198".into(),
            new_start: frames_t(300),
            target_track_id: None,
        })
        .unwrap();
    assert!(
        matches!(move_out, CommandOutcome::Committed { .. }),
        "direct human move of a locked clip must commit and refresh its lock: {move_out:?}"
    );
    let moved = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_single_198")
        .unwrap();
    assert_eq!(moved.tl_range, frames(300, 498));
    let lock = session
        .project()
        .lock_table
        .iter()
        .find(|l| l.lock_id == "lck_sparse_198")
        .unwrap();
    assert_eq!(lock.scope.tl_range, frames(300, 498));
    assert!(session
        .project()
        .cumulative_protected_set
        .protected_lock_id_set
        .contains(&"lck_sparse_198".to_string()));
}

#[test]
fn locked_clip_manual_split_keeps_original_id_and_commits() {
    let mut session = Session::new(sparse_900f_with_198f_clip());
    let lock_out = session
        .execute_manual(ManualCommand::LockHard {
            lock: hard_lock_for("clp_single_198", frames(0, 198)),
            origin_case: "test".into(),
        })
        .unwrap();
    assert!(matches!(lock_out, CommandOutcome::Committed { .. }));
    session
        .apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(99)))
        .unwrap();
    let out = session
        .execute_keyboard(KeyboardIntent::SplitAtPlayhead {
            track_id: "trk_v1".into(),
            clip_id: Some("clp_single_198".into()),
            left_clip_id: "clp_single_198".into(),
            right_clip_id: "clp_single_198_r".into(),
        })
        .unwrap();
    assert!(
        matches!(out, CommandOutcome::Committed { .. }),
        "manual split of a locked clip must commit when preserving the original id: {out:?}"
    );
    assert_eq!(session.project().timeline.clips.len(), 2);
    assert!(session
        .project()
        .timeline
        .clips
        .iter()
        .any(|c| c.clip_id == "clp_single_198" && c.tl_range == frames(0, 99)));
    assert!(session
        .project()
        .timeline
        .clips
        .iter()
        .any(|c| c.clip_id == "clp_single_198_r" && c.tl_range == frames(99, 198)));
}

#[test]
fn fully_covered_timeline_allows_intentional_non_ripple_gap() {
    let project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let mut session = Session::new(project);
    let outcome = session
        .execute_manual(ManualCommand::DeleteClip {
            clip_id: "clp_dance_D".into(),
            ripple: false,
        })
        .unwrap();
    assert!(
        matches!(outcome, CommandOutcome::Committed { .. }),
        "non-ripple delete on a fully covered timeline must commit with a gap: {outcome:?}"
    );
    assert!(!session
        .project()
        .timeline
        .clips
        .iter()
        .any(|c| c.clip_id == "clp_dance_D"));
}
