mod common;

use common::{frames, frames_t, load_project};
use montacut_core::{
    ClipEdge, CommandOutcome, KeyboardIntent, ManualCommand, PointerIntent, Session,
};
use montacut_ir::model::ConflictCode;
use montacut_ir::validate::validate_project;

fn describe(out: &CommandOutcome) -> String {
    match out {
        CommandOutcome::Committed { rev, .. } => format!("Committed(rev={rev})"),
        CommandOutcome::ReviewPending { reason, diagnostics, .. } => format!(
            "ReviewPending({reason:?}:{})",
            diagnostics
                .first()
                .map(|d| format!("{:?}", d.diagnostic.primary_code))
                .unwrap_or_default()
        ),
        CommandOutcome::Rejected { diagnostics, .. } => diagnostics
            .iter()
            .map(|d| {
                let mut s = format!("{:?}", d.diagnostic.primary_code);
                if !d.diagnostic.secondary_codes.is_empty() {
                    s.push('+');
                    s.push_str(
                        &d.diagnostic
                            .secondary_codes
                            .iter()
                            .map(|c| format!("{c:?}"))
                            .collect::<Vec<_>>()
                            .join("+"),
                    );
                }
                if !d.detail.violated_lock_ids.is_empty() {
                    s.push_str(&format!("[{}]", d.detail.violated_lock_ids.join(",")));
                }
                s
            })
            .collect::<Vec<_>>()
            .join(" | "),
    }
}

fn fresh() -> Session {
    Session::new(load_project("fixtures/synthetic/exchange/mv_v0.project.json"))
}

fn assert_clean(session: &Session, label: &str) {
    let violations: Vec<_> = validate_project(session.project())
        .into_iter()
        .filter(|v| !v.kind.is_output_gate_only())
        .collect();
    assert!(
        violations.is_empty(),
        "{label}: project must validate clean: {violations:?}"
    );
    let clip_ids: Vec<&str> = session
        .project()
        .timeline
        .clips
        .iter()
        .map(|c| c.clip_id.as_str())
        .collect();
    for lock in &session.project().lock_table {
        for cid in &lock.scope.clip_ids {
            assert!(
                clip_ids.contains(&cid.as_str()),
                "{label}: lock {} references missing clip {cid}",
                lock.lock_id
            );
        }
    }
}

fn assert_committed(session: &mut Session, label: &str, out: CommandOutcome) {
    println!("{label} => {}", describe(&out));
    assert!(
        matches!(out, CommandOutcome::Committed { .. }),
        "{label}: expected Committed, got {out:?}"
    );
    assert_clean(session, label);
}

fn manual_case(name: &str, cmd: ManualCommand) -> Session {
    let mut s = fresh();
    let out = s.execute_manual(cmd).unwrap();
    assert_committed(&mut s, name, out);
    s
}

#[test]
fn normal_edit_matrix_commits_and_validates() {
    // --- Trim (gapless video track, source/sequence clamp, overlap push) ---
    let s = manual_case(
        "trim_end_inward_video",
        ManualCommand::TrimEdge {
            clip_id: "clp_conn_B".into(),
            edge: ClipEdge::End,
            new_time: frames_t(599),
            ripple: false,
        },
    );
    assert_eq!(
        s.project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_conn_B")
            .unwrap()
            .tl_range
            .end,
        frames_t(599)
    );
    let s = manual_case(
        "trim_start_inward_video",
        ManualCommand::TrimEdge {
            clip_id: "clp_intro_I".into(),
            edge: ClipEdge::Start,
            new_time: frames_t(1),
            ripple: false,
        },
    );
    assert_eq!(
        s.project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_intro_I")
            .unwrap()
            .tl_range
            .start,
        frames_t(1)
    );
    let s = manual_case(
        "trim_end_outward_overlap_video",
        ManualCommand::TrimEdge {
            clip_id: "clp_dance_D".into(),
            edge: ClipEdge::End,
            new_time: frames_t(421),
            ripple: false,
        },
    );
    let dance = s
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_dance_D")
        .unwrap();
    assert_eq!(dance.tl_range.end, frames_t(420));
    let s = manual_case(
        "trim_end_outward_last_outside",
        ManualCommand::TrimEdge {
            clip_id: "clp_end_G".into(),
            edge: ClipEdge::End,
            new_time: frames_t(901),
            ripple: false,
        },
    );
    assert_eq!(
        s.project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_end_G")
            .unwrap()
            .tl_range
            .end,
        frames_t(900)
    );

    // --- Delete (gap allowed, ripple falls back without RippleBlocked, locked direct) ---
    let s = manual_case(
        "delete_gap_video",
        ManualCommand::DeleteClip {
            clip_id: "clp_intro_I".into(),
            ripple: false,
        },
    );
    assert!(!s
        .project()
        .timeline
        .clips
        .iter()
        .any(|c| c.clip_id == "clp_intro_I"));
    let s = manual_case(
        "delete_ripple_video",
        ManualCommand::DeleteClip {
            clip_id: "clp_intro_I".into(),
            ripple: true,
        },
    );
    // Locked vocal_S stays at its protected position; delete falls back to a gap.
    assert_eq!(
        s.project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_vocal_S")
            .unwrap()
            .tl_range
            .start,
        frames_t(600)
    );
    let _ = manual_case(
        "delete_ripple_dance",
        ManualCommand::DeleteClip {
            clip_id: "clp_dance_D".into(),
            ripple: true,
        },
    );
    let s = manual_case(
        "delete_hard_locked_expr",
        ManualCommand::DeleteClip {
            clip_id: "clp_expr_F".into(),
            ripple: false,
        },
    );
    assert!(!s
        .project()
        .lock_table
        .iter()
        .any(|l| l.scope.clip_ids.contains(&"clp_expr_F".to_string())));
    let _ = manual_case(
        "delete_hard_locked_vocal",
        ManualCommand::DeleteClip {
            clip_id: "clp_vocal_S".into(),
            ripple: false,
        },
    );

    // --- Move (same-track reorder, cross-track overlap push/new track, bounds clamp) ---
    let _ = manual_case(
        "move_same_track_intro_to_500",
        ManualCommand::MoveClip {
            clip_id: "clp_intro_I".into(),
            new_start: frames_t(500),
            target_track_id: None,
        },
    );
    let _ = manual_case(
        "move_same_track_dance_to_10",
        ManualCommand::MoveClip {
            clip_id: "clp_dance_D".into(),
            new_start: frames_t(10),
            target_track_id: None,
        },
    );
    let s = manual_case(
        "move_cross_track_to_master_overlap",
        ManualCommand::MoveClip {
            clip_id: "clp_intro_I".into(),
            new_start: frames_t(60),
            target_track_id: Some("trk_a_master".into()),
        },
    );
    let moved = s
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I")
        .unwrap();
    assert_eq!(moved.tl_range, frames(60, 300));
    // Master audio clip stays untouched and protected.
    assert_eq!(
        s.project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_master_audio")
            .unwrap()
            .tl_range,
        frames(0, 900)
    );
    let _ = manual_case(
        "move_cross_track_to_guide_overlap",
        ManualCommand::MoveClip {
            clip_id: "clp_intro_I".into(),
            new_start: frames_t(60),
            target_track_id: Some("trk_a_mr_guide".into()),
        },
    );
    let s = manual_case(
        "move_cross_track_to_guide_beyond_end",
        ManualCommand::MoveClip {
            clip_id: "clp_dance_D".into(),
            new_start: frames_t(950),
            target_track_id: Some("trk_a_mr_guide".into()),
        },
    );
    assert_eq!(
        s.project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_dance_D")
            .unwrap()
            .tl_range
            .end,
        frames_t(900)
    );

    // --- Insert (ripple blocked by locks / inside clip / beyond sequence) ---
    let s = manual_case(
        "insert_video_at_60_ripple_default",
        ManualCommand::InsertClip {
            track_id: "trk_v1".into(),
            at_time: frames_t(60),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 30),
            new_clip_id: "clp_ins".into(),
            role_hint: None,
            ripple_override: None,
        },
    );
    assert!(s
        .project()
        .timeline
        .clips
        .iter()
        .any(|c| c.clip_id == "clp_ins"));
    let _ = manual_case(
        "insert_video_at_60_no_ripple",
        ManualCommand::InsertClip {
            track_id: "trk_v1".into(),
            at_time: frames_t(60),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 30),
            new_clip_id: "clp_ins".into(),
            role_hint: None,
            ripple_override: Some(false),
        },
    );
    let _ = manual_case(
        "insert_video_at_60_ripple_before_locks",
        ManualCommand::InsertClip {
            track_id: "trk_v1".into(),
            at_time: frames_t(60),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 30),
            new_clip_id: "clp_ins".into(),
            role_hint: None,
            ripple_override: Some(true),
        },
    );
    let _ = manual_case(
        "insert_audio_at_0_guide_ripple",
        ManualCommand::InsertClip {
            track_id: "trk_a_mr_guide".into(),
            at_time: frames_t(0),
            asset_id: "ast_master_audio".into(),
            src_range: frames(0, 30),
            new_clip_id: "clp_ins_a".into(),
            role_hint: None,
            ripple_override: None,
        },
    );
    let s = manual_case(
        "insert_beyond_sequence",
        ManualCommand::InsertClip {
            track_id: "trk_v1".into(),
            at_time: frames_t(880),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 60),
            new_clip_id: "clp_ins_end".into(),
            role_hint: None,
            ripple_override: None,
        },
    );
    let inserted = s
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_ins_end")
        .unwrap();
    assert_eq!(inserted.tl_range, frames(880, 900));

    // --- Overwrite (locked clip -> new track, middle split, sequence clamp) ---
    let s = manual_case(
        "overwrite_video_on_locked_expr",
        ManualCommand::OverwriteClip {
            track_id: "trk_v1".into(),
            tl_range: frames(240, 300),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 60),
            new_clip_id: "clp_ovw".into(),
            role_hint: None,
        },
    );
    assert_eq!(
        s.project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_expr_F")
            .unwrap()
            .tl_range,
        frames(240, 300)
    );
    assert!(s
        .project()
        .timeline
        .clips
        .iter()
        .any(|c| c.clip_id == "clp_ovw"));
    let _ = manual_case(
        "overwrite_video_on_intro_middle",
        ManualCommand::OverwriteClip {
            track_id: "trk_v1".into(),
            tl_range: frames(60, 120),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 60),
            new_clip_id: "clp_ovw".into(),
            role_hint: None,
        },
    );
    let _ = manual_case(
        "overwrite_audio_on_locked_master",
        ManualCommand::OverwriteClip {
            track_id: "trk_a_master".into(),
            tl_range: frames(0, 60),
            asset_id: "ast_master_audio".into(),
            src_range: frames(0, 60),
            new_clip_id: "clp_ovw_a".into(),
            role_hint: None,
        },
    );
    let s = manual_case(
        "overwrite_video_beyond_sequence",
        ManualCommand::OverwriteClip {
            track_id: "trk_v1".into(),
            tl_range: frames(870, 960),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 90),
            new_clip_id: "clp_ovw_end".into(),
            role_hint: None,
        },
    );
    let ovw = s
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_ovw_end")
        .unwrap();
    assert!(ovw.tl_range.end.cmp_time(&frames_t(900)).unwrap() == std::cmp::Ordering::Equal);

    // --- Replace same length (locked target direct commit) ---
    let _ = manual_case(
        "replace_same_length_locked",
        ManualCommand::ReplaceSameLength {
            target_clip_id: "clp_expr_F".into(),
            new_clip_id: "clp_rep".into(),
            new_asset_id: "ast_dance_A".into(),
            new_src_range: frames(0, 60),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: None,
        },
    );

    // --- Split / roll / audio mix / speed ---
    let _ = manual_case(
        "split_locked_expr_at_270",
        ManualCommand::SplitClip {
            clip_id: "clp_expr_F".into(),
            split_time: frames_t(270),
            left_clip_id: "clp_expr_F".into(),
            right_clip_id: "clp_expr_F_R".into(),
        },
    );
    let _ = manual_case(
        "split_locked_vocal_at_660",
        ManualCommand::SplitClip {
            clip_id: "clp_vocal_S".into(),
            split_time: frames_t(660),
            left_clip_id: "clp_vocal_S".into(),
            right_clip_id: "clp_vocal_S_R".into(),
        },
    );
    let _ = manual_case(
        "split_locked_vocal_at_620",
        ManualCommand::SplitClip {
            clip_id: "clp_vocal_S".into(),
            split_time: frames_t(620),
            left_clip_id: "clp_vocal_S".into(),
            right_clip_id: "clp_vocal_S_R".into(),
        },
    );
    let _ = manual_case(
        "roll_expr_dance_298",
        ManualCommand::RollEdit {
            left_clip_id: "clp_expr_F".into(),
            right_clip_id: "clp_dance_D".into(),
            new_boundary_time: frames_t(298),
        },
    );
    let _ = manual_case(
        "roll_intro_expr_238",
        ManualCommand::RollEdit {
            left_clip_id: "clp_intro_I".into(),
            right_clip_id: "clp_expr_F".into(),
            new_boundary_time: frames_t(238),
        },
    );
    let s = manual_case(
        "mix_on_master_audio_track",
        ManualCommand::SetClipAudioMix {
            clip_id: "clp_master_audio".into(),
            gain_milli_db: -1000,
            muted: false,
            fade_in_frames: 0,
            fade_out_frames: 0,
        },
    );
    assert_eq!(
        s.project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_master_audio")
            .unwrap()
            .audio_link
            .gain_milli_db,
        -1000
    );
    let _ = manual_case(
        "mix_on_video_clip",
        ManualCommand::SetClipAudioMix {
            clip_id: "clp_intro_I".into(),
            gain_milli_db: -1000,
            muted: false,
            fade_in_frames: 0,
            fade_out_frames: 0,
        },
    );
    let _ = manual_case(
        "speed_video_2x_no_ripple",
        ManualCommand::SetClipSpeed {
            clip_id: "clp_dance_D".into(),
            speed: montacut_ir::time::Speed { num: 2, den: 1 },
            ripple: false,
        },
    );
    let _ = manual_case(
        "speed_video_2x_ripple",
        ManualCommand::SetClipSpeed {
            clip_id: "clp_dance_D".into(),
            speed: montacut_ir::time::Speed { num: 2, den: 1 },
            ripple: true,
        },
    );

    // --- Pointer / keyboard / media-drop paths used by the GUI ---
    let mut s = fresh();
    let out = s
        .execute_pointer(PointerIntent::DragMoveClip {
            clip_id: "clp_intro_I".into(),
            target_time: frames_t(60),
            target_track_id: Some("trk_a_master".into()),
            snap_targets: vec![],
        })
        .unwrap();
    assert_committed(&mut s, "pointer_drag_move_cross_overlap", out);

    let mut s = fresh();
    let out = s
        .execute_pointer(PointerIntent::DragEdge {
            clip_id: "clp_conn_B".into(),
            edge: ClipEdge::End,
            target_time: frames_t(599),
            ripple: false,
            snap_targets: vec![],
        })
        .unwrap();
    assert_committed(&mut s, "pointer_drag_edge_inward", out);

    let mut s = fresh();
    let out = s
        .execute_pointer(PointerIntent::RazorClick {
            track_id: "trk_v1".into(),
            clip_id: Some("clp_vocal_S".into()),
            target_time: frames_t(660),
            left_clip_id: "clp_vocal_S".into(),
            right_clip_id: "clp_vocal_S_R".into(),
            snap_targets: vec![],
        })
        .unwrap();
    assert_committed(&mut s, "pointer_razor_locked_vocal", out);

    // Media bin drag/drop near sequence end and onto a hard-locked audio track.
    let mut s = fresh();
    let out = s
        .execute_pointer(PointerIntent::DropAssetOverwrite {
            track_id: "trk_v1".into(),
            target_time: frames_t(870),
            duration: frames_t(90),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 90),
            new_clip_id: "clp_drop_end".into(),
            role_hint: None,
            snap_targets: vec![],
        })
        .unwrap();
    assert_committed(&mut s, "pointer_media_drop_beyond_end", out);
    let dropped = s
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_drop_end")
        .unwrap();
    assert_eq!(dropped.tl_range.end, frames_t(900));

    let mut s = fresh();
    let out = s
        .execute_pointer(PointerIntent::DropAssetOverwrite {
            track_id: "trk_a_master".into(),
            target_time: frames_t(0),
            duration: frames_t(60),
            asset_id: "ast_master_audio".into(),
            src_range: frames(0, 60),
            new_clip_id: "clp_drop_master".into(),
            role_hint: None,
            snap_targets: vec![],
        })
        .unwrap();
    assert_committed(&mut s, "pointer_media_drop_on_locked_master", out);

    // Source-monitor insert/overwrite keyboard intents.
    let mut s = fresh();
    let out = s
        .execute_keyboard(KeyboardIntent::InsertRange {
            track_id: "trk_v1".into(),
            at_time: frames_t(60),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 30),
            new_clip_id: "clp_kb_ins".into(),
            role_hint: None,
            ripple_override: None,
        })
        .unwrap();
    assert_committed(&mut s, "keyboard_insert_range", out);
    let mut s = fresh();
    let out = s
        .execute_keyboard(KeyboardIntent::OverwriteRange {
            track_id: "trk_v1".into(),
            tl_range: frames(240, 300),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 60),
            new_clip_id: "clp_kb_ovw".into(),
            role_hint: None,
        })
        .unwrap();
    assert_committed(&mut s, "keyboard_overwrite_range_locked", out);
    let mut s = fresh();
    let out = s
        .execute_keyboard(KeyboardIntent::ReplaceSelectedSameLength {
            target_clip_id: "clp_expr_F".into(),
            new_clip_id: "clp_kb_rep".into(),
            new_asset_id: "ast_dance_A".into(),
            new_src_range: frames(0, 60),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: None,
        })
        .unwrap();
    assert_committed(&mut s, "keyboard_replace_locked", out);
}

#[test]
fn genuine_impossible_cases_still_reject_with_specific_details() {
    // Short source for same-length replace: impossible without speed/freeze.
    let mut s = fresh();
    let out = s
        .execute_manual(ManualCommand::ReplaceSameLength {
            target_clip_id: "clp_conn_B".into(),
            new_clip_id: "clp_rep".into(),
            new_asset_id: "ast_dance_A".into(),
            new_src_range: frames(0, 140),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: None,
        })
        .unwrap();
    println!("replace_same_length_short_source => {}", describe(&out));
    match out {
        CommandOutcome::Rejected { diagnostics, .. } => {
            let d = &diagnostics[0];
            assert_eq!(d.diagnostic.primary_code, ConflictCode::SourceShortage);
            assert_eq!(d.detail.asset_id.as_deref(), Some("ast_dance_A"));
            assert!(d.detail.shortage_frames.unwrap_or(0) > 0);
        }
        other => panic!("expected SourceShortage, got {other:?}"),
    }

    // Invalid user input remains rejected with concrete asset/clip info.
    let mut s = fresh();
    let out = s
        .execute_manual(ManualCommand::SetClipAudioMix {
            clip_id: "clp_intro_I".into(),
            gain_milli_db: 30_000,
            muted: false,
            fade_in_frames: 0,
            fade_out_frames: 0,
        })
        .unwrap();
    match out {
        CommandOutcome::Rejected { diagnostics, .. } => {
            assert_eq!(diagnostics[0].diagnostic.primary_code, ConflictCode::GapOrDuration);
            assert_eq!(diagnostics[0].detail.asset_id.as_deref(), Some("clp_intro_I"));
        }
        other => panic!("expected invalid gain reject, got {other:?}"),
    }

    // Offline asset edit stays blocked with the asset id and relink hint.
    let mut project = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    project
        .assets
        .iter_mut()
        .find(|a| a.asset_id == "ast_conn_B")
        .unwrap()
        .status = montacut_ir::model::AssetStatus::Offline;
    let mut s = Session::new(project);
    let out = s
        .execute_manual(ManualCommand::TrimEdge {
            clip_id: "clp_conn_B".into(),
            edge: ClipEdge::End,
            new_time: frames_t(599),
            ripple: false,
        })
        .unwrap();
    match out {
        CommandOutcome::Rejected { diagnostics, .. } => {
            assert_eq!(diagnostics[0].diagnostic.primary_code, ConflictCode::AssetOffline);
            assert_eq!(diagnostics[0].detail.asset_id.as_deref(), Some("ast_conn_B"));
        }
        other => panic!("expected AssetOffline reject, got {other:?}"),
    }

    // A transition bleeding 1f into a hard-locked boundary is a genuine boundary guard.
    let mut s = fresh();
    let out = s
        .execute_manual(ManualCommand::SetClipAttachment {
            clip_id: "clp_dance_D".into(),
            transition_in: Some(montacut_ir::model::Transition {
                kind: montacut_ir::model::TransitionKind::Dissolve,
                duration: frames_t(2),
                spans_adjacent_frames: 1,
                approved: true,
            }),
            transition_out: None,
            l_cut_offset: None,
            audio_tail_range: None,
            speed_ramp: None,
            audio_muted: None,
        })
        .unwrap();
    match out {
        CommandOutcome::Rejected { diagnostics, .. } => {
            assert_eq!(
                diagnostics[0].diagnostic.primary_code,
                ConflictCode::BoundaryIntrusion
            );
            assert!(diagnostics[0].detail.boundary_time.is_some());
        }
        other => panic!("expected BoundaryIntrusion reject, got {other:?}"),
    }

    // LOCK-05 relative timing invariants remain protected (genuine constraint).
    let mut shorts = Session::new(load_project("fixtures/synthetic/exchange/shorts.project.json"));
    let out = shorts
        .execute_manual(ManualCommand::DeleteClip {
            clip_id: "clp_speaker".into(),
            ripple: false,
        })
        .unwrap();
    match out {
        CommandOutcome::Rejected { diagnostics, .. } => {
            assert_eq!(
                diagnostics[0].diagnostic.primary_code,
                ConflictCode::LockViolation
            );
            assert!(!diagnostics[0].detail.violated_lock_ids.is_empty());
        }
        other => panic!("expected LOCK-05 LockViolation reject, got {other:?}"),
    }
}

#[test]
fn lock_scope_follows_direct_edit_and_removes_on_delete() {
    let mut s = fresh();
    let out = s
        .execute_manual(ManualCommand::TrimEdge {
            clip_id: "clp_expr_F".into(),
            edge: ClipEdge::End,
            new_time: frames_t(290),
            ripple: false,
        })
        .unwrap();
    assert_committed(&mut s, "trim_hard_locked_expr", out);
    let lock = s
        .project()
        .lock_table
        .iter()
        .find(|l| l.lock_id == "lck_expr_F")
        .unwrap();
    assert_eq!(lock.scope.tl_range, frames(240, 290));
    assert_eq!(lock.scope.edge_times, vec![frames_t(240), frames_t(290)]);

    let mut s = fresh();
    let out = s
        .execute_manual(ManualCommand::DeleteClip {
            clip_id: "clp_expr_F".into(),
            ripple: false,
        })
        .unwrap();
    assert_committed(&mut s, "delete_hard_locked_expr_lock_removed", out);
    assert!(!s
        .project()
        .lock_table
        .iter()
        .any(|l| l.lock_id == "lck_expr_F" || l.lock_id == "lck_expr_edges"));
    assert!(!s
        .project()
        .cumulative_protected_set
        .protected_lock_id_set
        .contains(&"lck_expr_F".to_string()));
}

#[test]
fn direct_move_of_pinned_sync_clip_clears_stale_anchor_lock() {
    let mut s = fresh();
    let out = s
        .execute_manual(ManualCommand::MoveClip {
            clip_id: "clp_vocal_S".into(),
            new_start: frames_t(610),
            target_track_id: None,
        })
        .unwrap();
    assert_committed(&mut s, "move_pinned_vocal_direct", out);
    // Next unrelated edit must not be blocked by pre-edit pinned drift.
    let out2 = s
        .execute_manual(ManualCommand::SetClipTransform {
            clip_id: "clp_intro_I".into(),
            transform: montacut_ir::model::Transform::identity(),
        })
        .unwrap();
    assert_committed(&mut s, "unrelated_edit_after_pinned_move", out2);
}

fn fresh_unlocked() -> Session {
    let mut p = load_project("fixtures/synthetic/exchange/mv_v0.project.json");
    p.lock_table.clear();
    p.cumulative_protected_set.protected_lock_id_set.clear();
    p.cumulative_protected_set.entries.clear();
    Session::new(p)
}

/// Regression (2026-12-27 boss report): inserting a clip into an existing
/// video track must not spawn a new automatic track. Ripple insert inside
/// a clip splits it and shifts later clips; the sequence grows.
#[test]
fn insert_into_existing_video_track_stays_on_track() {
    let mut s = fresh_unlocked();
    let tracks_before = s.project().timeline.tracks.len();
    let out = s
        .execute_manual(ManualCommand::InsertClip {
            track_id: "trk_v1".into(),
            at_time: frames_t(60),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 30),
            new_clip_id: "clp_ins_track".into(),
            role_hint: None,
            ripple_override: None,
        })
        .unwrap();
    assert_committed(&mut s, "insert_inside_clip_no_new_track", out);
    assert_eq!(s.project().timeline.tracks.len(), tracks_before);
    assert!(
        !s.project()
            .timeline
            .tracks
            .iter()
            .any(|t| t.track_id.starts_with("trk_auto"))
    );
    let inserted = s
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_ins_track")
        .unwrap();
    assert_eq!(inserted.track_id, "trk_v1");
    assert_eq!(inserted.tl_range, frames(60, 90));
    // Containing clip split: left 0-60, right resumes at 90.
    let left = s
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I")
        .unwrap();
    assert_eq!(left.tl_range, frames(0, 60));
    let right = s
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_intro_I_R")
        .unwrap();
    assert_eq!(right.track_id, "trk_v1");
    assert_eq!(right.tl_range, frames(90, 270));
    // Sequence grew by the inserted duration instead of diverting tracks.
    assert_eq!(
        s.project().timeline.sequence.target_duration,
        frames_t(930)
    );
}

#[test]
fn insert_no_ripple_over_existing_clip_stays_on_track() {
    let mut s = fresh_unlocked();
    let tracks_before = s.project().timeline.tracks.len();
    let out = s
        .execute_manual(ManualCommand::InsertClip {
            track_id: "trk_v1".into(),
            at_time: frames_t(60),
            asset_id: "ast_dance_A".into(),
            src_range: frames(0, 30),
            new_clip_id: "clp_ins_nr".into(),
            role_hint: None,
            ripple_override: Some(false),
        })
        .unwrap();
    assert_committed(&mut s, "insert_no_ripple_no_new_track", out);
    assert_eq!(s.project().timeline.tracks.len(), tracks_before);
    let inserted = s
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == "clp_ins_nr")
        .unwrap();
    assert_eq!(inserted.track_id, "trk_v1");
    assert_eq!(inserted.tl_range, frames(60, 90));
}
