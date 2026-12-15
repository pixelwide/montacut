mod common;

use common::{frames, frames_t, load_project};
use montacut_core::{
    ClipEdge, CommandOutcome, DragPreview, KeyboardIntent, PlaybackDirection, PointerIntent,
    Session, SessionViewIntent, SnapTarget, TransportAction, normalize_keyboard, normalize_pointer,
    project_pointer_to_frame, snap_pointer_time,
};
use montacut_ir::time::RationalTime;

fn assert_key_pointer_parity(
    base: &montacut_ir::model::Project,
    setup_view: impl Fn(&mut Session),
    key: KeyboardIntent,
    ptr: PointerIntent,
) {
    let mut sk = Session::new(base.clone());
    let mut sp = Session::new(base.clone());
    setup_view(&mut sk);
    setup_view(&mut sp);

    let cmd_k = normalize_keyboard(sk.project(), sk.view_state(), key.clone()).unwrap();
    let cmd_p = normalize_pointer(sp.project(), sp.view_state(), ptr.clone()).unwrap();
    assert_eq!(cmd_k, cmd_p, "normalized ManualCommand must match exactly");

    let imp_k = sk.preview_manual_impact(&cmd_k).unwrap();
    let imp_p = sp.preview_manual_impact(&cmd_p).unwrap();
    assert_eq!(imp_k, imp_p, "ImpactPlan must match");

    let out_k = sk.execute_keyboard(key).unwrap();
    let out_p = sp.execute_pointer(ptr).unwrap();
    assert_eq!(
        out_k, out_p,
        "CommandOutcome (including DiffReport & RevisionRecord) must match"
    );
    assert_eq!(sk.state_hash().unwrap(), sp.state_hash().unwrap());
    assert_eq!(sk.frame_map_hash().unwrap(), sp.frame_map_hash().unwrap());
    assert_eq!(sk.undo_stack(), sp.undo_stack());
    assert_eq!(sk.redo_stack(), sp.redo_stack());
}

#[test]
fn keyboard_and_pointer_equivalence_and_session_view_navigation() {
    let mv_v0 = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    let fps = mv_v0.timeline.sequence.fps;
    let mut equiv_ops = 0usize;

    // 1. Split
    assert_key_pointer_parity(
        &mv_v0,
        |s| {
            s.apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(
                360,
            )))
            .unwrap();
        },
        KeyboardIntent::SplitAtPlayhead {
            track_id: "trk_v1".into(),
            clip_id: Some("clp_dance_D".into()),
            left_clip_id: "clp_d_l".into(),
            right_clip_id: "clp_d_r".into(),
        },
        PointerIntent::RazorClick {
            track_id: "trk_v1".into(),
            clip_id: Some("clp_dance_D".into()),
            target_time: frames_t(360),
            left_clip_id: "clp_d_l".into(),
            right_clip_id: "clp_d_r".into(),
            snap_targets: vec![],
        },
    );
    equiv_ops += 1;

    // 2. TrimStart (no ripple)
    assert_key_pointer_parity(
        &mv_v0,
        |_| {},
        KeyboardIntent::NudgeTrimEdge {
            clip_id: "clp_conn_B".into(),
            edge: ClipEdge::Start,
            delta_frames: 4,
            ripple: false,
        },
        PointerIntent::DragEdge {
            clip_id: "clp_conn_B".into(),
            edge: ClipEdge::Start,
            target_time: frames_t(424),
            ripple: false,
            snap_targets: vec![],
        },
    );
    equiv_ops += 1;

    // 3. TrimEnd (no ripple)
    assert_key_pointer_parity(
        &mv_v0,
        |_| {},
        KeyboardIntent::NudgeTrimEdge {
            clip_id: "clp_conn_B".into(),
            edge: ClipEdge::End,
            delta_frames: -3,
            ripple: false,
        },
        PointerIntent::DragEdge {
            clip_id: "clp_conn_B".into(),
            edge: ClipEdge::End,
            target_time: frames_t(597),
            ripple: false,
            snap_targets: vec![],
        },
    );
    equiv_ops += 1;

    // 4. RollEdit
    assert_key_pointer_parity(
        &mv_v0,
        |_| {},
        KeyboardIntent::NudgeRoll {
            left_clip_id: "clp_dance_D".into(),
            right_clip_id: "clp_conn_B".into(),
            delta_frames: -2,
        },
        PointerIntent::DragRoll {
            left_clip_id: "clp_dance_D".into(),
            right_clip_id: "clp_conn_B".into(),
            target_time: frames_t(418),
            snap_targets: vec![],
        },
    );
    equiv_ops += 1;

    // 5. RippleTrim (tested for rejected parity at 600 lock boundary too!)
    assert_key_pointer_parity(
        &mv_v0,
        |_| {},
        KeyboardIntent::NudgeTrimEdge {
            clip_id: "clp_conn_B".into(),
            edge: ClipEdge::End,
            delta_frames: 6,
            ripple: true,
        },
        PointerIntent::DragEdge {
            clip_id: "clp_conn_B".into(),
            edge: ClipEdge::End,
            target_time: frames_t(606),
            ripple: true,
            snap_targets: vec![],
        },
    );
    equiv_ops += 1;

    // 6. Overwrite
    assert_key_pointer_parity(
        &mv_v0,
        |_| {},
        KeyboardIntent::OverwriteRange {
            track_id: "trk_v1".into(),
            tl_range: frames(300, 360),
            asset_id: "ast_dance_A".into(),
            src_range: frames(40, 100),
            new_clip_id: "clp_ow".into(),
            role_hint: None,
        },
        PointerIntent::DropAssetOverwrite {
            track_id: "trk_v1".into(),
            target_time: frames_t(300),
            duration: frames_t(60),
            asset_id: "ast_dance_A".into(),
            src_range: frames(40, 100),
            new_clip_id: "clp_ow".into(),
            role_hint: None,
            snap_targets: vec![],
        },
    );
    equiv_ops += 1;

    // 7. Insert
    assert_key_pointer_parity(
        &mv_v0,
        |_| {},
        KeyboardIntent::InsertRange {
            track_id: "trk_v1".into(),
            at_time: frames_t(420),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 30),
            new_clip_id: "clp_ins".into(),
            role_hint: None,
            ripple_override: Some(false),
        },
        PointerIntent::DropAssetInsert {
            track_id: "trk_v1".into(),
            target_time: frames_t(420),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 30),
            new_clip_id: "clp_ins".into(),
            role_hint: None,
            ripple_override: Some(false),
            snap_targets: vec![],
        },
    );
    equiv_ops += 1;

    // 8. ReplaceSameLength
    assert_key_pointer_parity(
        &mv_v0,
        |_| {},
        KeyboardIntent::ReplaceSelectedSameLength {
            target_clip_id: "clp_conn_B".into(),
            new_clip_id: "clp_conn_B_6".into(),
            new_asset_id: "ast_conn_B".into(),
            new_src_range: frames(6, 186),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: Some(true),
        },
        PointerIntent::DropAssetReplace {
            target_clip_id: "clp_conn_B".into(),
            new_clip_id: "clp_conn_B_6".into(),
            new_asset_id: "ast_conn_B".into(),
            new_src_range: frames(6, 186),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: Some(true),
        },
    );
    equiv_ops += 1;

    // 9. Delete
    assert_key_pointer_parity(
        &mv_v0,
        |_| {},
        KeyboardIntent::DeleteSelected {
            clip_id: "clp_end_G".into(),
            ripple: false,
        },
        PointerIntent::ContextDelete {
            clip_id: "clp_end_G".into(),
            ripple: false,
        },
    );
    equiv_ops += 1;

    // Single grid projection & deterministic snap tie-breaking + non-hashed SessionViewIntent
    let projected = project_pointer_to_frame(3001, 300, fps).unwrap(); // 10.00333s -> 300f
    assert_eq!(projected, RationalTime::new(300, 30, 1));
    let snapped = snap_pointer_time(
        &frames_t(361),
        fps,
        true,
        4,
        &[
            SnapTarget {
                target_id: "b_target".into(),
                time: frames_t(363),
            },
            SnapTarget {
                target_id: "a_target".into(),
                time: frames_t(359), // both distance 2 -> tie-break by target_id
            },
        ],
    )
    .unwrap();
    assert_eq!(snapped, frames_t(359));

    let mut sv = Session::new(mv_v0.clone());
    let h0 = sv.state_hash().unwrap();
    let f0 = sv.frame_map_hash().unwrap();
    sv.apply_view_intent(SessionViewIntent::Transport(TransportAction::JReverse))
        .unwrap();
    sv.apply_view_intent(SessionViewIntent::Transport(TransportAction::LForward))
        .unwrap();
    sv.apply_view_intent(SessionViewIntent::Transport(TransportAction::KStop))
        .unwrap();
    assert_eq!(sv.view_state().playback_direction, PlaybackDirection::Stop);
    sv.apply_view_intent(SessionViewIntent::Transport(TransportAction::NextCut))
        .unwrap();
    assert!(sv.view_state().playhead.num > 0);
    sv.apply_view_intent(SessionViewIntent::Transport(TransportAction::PrevCut))
        .unwrap();
    sv.apply_view_intent(SessionViewIntent::SetInPoint(Some(frames_t(300))))
        .unwrap();
    sv.apply_view_intent(SessionViewIntent::SetOutPoint(Some(frames_t(360))))
        .unwrap();
    sv.apply_view_intent(SessionViewIntent::UpdateDragPreview(DragPreview {
        clip_id: Some("clp_dance_D".into()),
        target_time: frames_t(350),
    }))
    .unwrap();
    sv.apply_view_intent(SessionViewIntent::CancelDraft)
        .unwrap();
    assert!(sv.view_state().drag_preview.is_none());
    assert_eq!(sv.state_hash().unwrap(), h0);
    assert_eq!(sv.frame_map_hash().unwrap(), f0);
    assert_eq!(sv.project().current_rev, 0);
    assert_eq!(sv.project().audit_seq, 0);

    // Also verify split + execute_keyboard produces identical commit state
    let mut s_check = Session::new(mv_v0);
    s_check
        .apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(
            360,
        )))
        .unwrap();
    assert!(matches!(
        s_check
            .execute_keyboard(KeyboardIntent::SplitAtPlayhead {
                track_id: "trk_v1".into(),
                clip_id: Some("clp_dance_D".into()),
                left_clip_id: "clp_d_l".into(),
                right_clip_id: "clp_d_r".into(),
            })
            .unwrap(),
        CommandOutcome::Committed { .. }
    ));

    println!("KEY_POINTER_EQUIV: {equiv_ops}/9 ops identical");
}
