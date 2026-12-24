mod common;

use common::load_project;
use montacut_core::overlap::{collect_overlap_transitions, is_overlap_layer};
use montacut_core::{CommandOutcome, ManualCommand, Session};
use montacut_ir::model::{EffectKind, Project};
use montacut_ir::time::{RationalTime, TimeRange};

fn overlap_fixture() -> Project {
    let mut p = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    p.lock_table.clear();
    p.cumulative_protected_set.entries.clear();
    p.cumulative_protected_set.protected_lock_id_set.clear();
    // Two video clips on trk_v1: intro [0,60), expr [60,120) (no initial overlap).
    for clip in &mut p.timeline.clips {
        if clip.clip_id == "clp_intro_I" {
            clip.tl_range = TimeRange::new(RationalTime::frames(0, 30), RationalTime::frames(60, 30)).unwrap();
            clip.src_range = TimeRange::new(RationalTime::frames(0, 30), RationalTime::frames(60, 30)).unwrap();
            clip.effects.clear();
        }
        if clip.clip_id == "clp_expr_F" {
            clip.tl_range = TimeRange::new(RationalTime::frames(60, 30), RationalTime::frames(120, 30)).unwrap();
            clip.src_range = TimeRange::new(RationalTime::frames(0, 30), RationalTime::frames(60, 30)).unwrap();
            clip.effects.clear();
        }
    }
    p.timeline.overlap_mode = false;
    p
}

#[test]
fn overlap_mode_command_syncs_non_destructive_layers_and_undoes() {
    let p = overlap_fixture();
    let mut session = Session::new(p);
    let out = session
        .execute_manual(ManualCommand::SetOverlapMode { enabled: true })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { .. }), "{out:?}");
    assert!(session.project().timeline.overlap_mode);
    session
        .execute_manual(ManualCommand::MoveClip {
            clip_id: "clp_expr_F".into(),
            new_start: RationalTime::frames(30, 30),
            target_track_id: None,
        })
        .unwrap();
    let intro = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I")
        .unwrap();
    let expr = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_expr_F")
        .unwrap();
    assert!(intro.effects.iter().any(|l| l.kind == EffectKind::Video && is_overlap_layer(l)));
    assert!(expr.effects.iter().any(|l| l.kind == EffectKind::Audio && is_overlap_layer(l)));
    let trs = collect_overlap_transitions(session.project());
    let video: Vec<_> = trs.iter().filter(|t| t.kind == EffectKind::Video).collect();
    assert_eq!(video.len(), 1);
    assert_eq!(video[0].start_frame, 30);
    assert_eq!(video[0].end_frame, 60);
    assert_eq!(video[0].duration_frames, 30);

    // Mode OFF bypasses layers without deleting them (old topmost behavior restored).
    let layer_count = intro.effects.len();
    session
        .execute_manual(ManualCommand::SetOverlapMode { enabled: false })
        .unwrap();
    assert!(!session.project().timeline.overlap_mode);
    let intro_off = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I")
        .unwrap();
    assert_eq!(intro_off.effects.len(), layer_count);
    assert!(intro_off.effects.iter().filter(|l| is_overlap_layer(l)).all(|l| !l.enabled));
    assert!(collect_overlap_transitions(session.project()).is_empty());

    // Undo restores ON state/layers.
    assert!(session.undo().unwrap().is_some());
    assert!(session.project().timeline.overlap_mode);
    assert!(!collect_overlap_transitions(session.project()).is_empty());
}

#[test]
fn overlap_mode_allows_same_track_drag_overlap_and_auto_applies_transition() {
    let mut p = overlap_fixture();
    // Start without overlap: expr at [60,120), then drag onto intro with overlap mode ON.
    for clip in &mut p.timeline.clips {
        if clip.clip_id == "clp_expr_F" {
            clip.tl_range = TimeRange::new(RationalTime::frames(60, 30), RationalTime::frames(120, 30)).unwrap();
        }
    }
    let mut session = Session::new(p);
    session
        .execute_manual(ManualCommand::SetOverlapMode { enabled: true })
        .unwrap();
    assert!(collect_overlap_transitions(session.project()).is_empty());
    let out = session
        .execute_manual(ManualCommand::MoveClip {
            clip_id: "clp_expr_F".into(),
            new_start: RationalTime::frames(45, 30),
            target_track_id: None,
        })
        .unwrap();
    assert!(matches!(out, CommandOutcome::Committed { .. }), "{out:?}");
    let expr = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_expr_F")
        .unwrap();
    assert_eq!(expr.tl_range.start.num, 45, "overlap mode keeps exact drop position");
    let trs = collect_overlap_transitions(session.project());
    let video = trs.iter().find(|t| t.kind == EffectKind::Video).unwrap();
    assert_eq!((video.start_frame, video.end_frame), (45, 60));
    assert_eq!(video.duration_frames, 15);

    // Remove one side's video layer => transition disappears (non-destructive removal).
    let layer_id = session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I")
        .unwrap()
        .effects
        .iter()
        .find(|l| l.kind == EffectKind::Video && is_overlap_layer(l))
        .unwrap()
        .id
        .clone();
    session
        .execute_manual(ManualCommand::RemoveClipEffect {
            clip_id: "clp_intro_I".into(),
            effect_id: layer_id,
        })
        .unwrap();
    assert!(collect_overlap_transitions(session.project())
        .iter()
        .all(|t| t.kind != EffectKind::Video));

    // Clear overlap layers removes both clips' overlap layers.
    session
        .execute_manual(ManualCommand::ClearOverlapTransitions { clip_ids: vec![] })
        .unwrap();
    assert!(session
        .project()
        .timeline
        .clips
        .iter()
        .all(|c| c.effects.iter().all(|l| !is_overlap_layer(l))));
}
