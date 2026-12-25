mod common;

use common::{
    assert_6state_immutable, assert_all_15_invariants_clean, frames, frames_t, load_project,
};
use montacut_core::{ClipEdge, CommandOutcome, ManualCommand, Session, ordered_codes};
use montacut_ir::canon::{payload_hash, state_hash};
use montacut_ir::framemap::{frame_map_hash, video_source_frame};
use montacut_ir::model::{
    ApplyRequest, ApprovalSource, BranchStatus, CandidateBranch, ConflictCode, Decision,
    EditIntent, EditOp, OpType, ReviewBundle, TrackKind,
};
use montacut_ir::time::Speed;

#[test]
fn shorts_lock05_paths_positive_edit_and_undo() {
    let shorts = load_project("fixtures/synthetic/exchange/shorts.project.json");
    assert_eq!(shorts.timeline.sequence.target_duration, frames_t(450));
    assert_eq!(shorts.timeline.sequence.audio_sample_rate, 48_000);

    let mut passed_subcases = 0usize;

    // 1. LOCK-05 block path #1: 180 reversal ripple push -> RippleBlocked(180)
    {
        let mut s = Session::new(shorts.clone());
        let before = s.clone();
        let out = s
            .execute_manual(ManualCommand::TrimEdge {
                clip_id: "clp_speaker".into(),
                edge: ClipEdge::End,
                new_time: frames_t(186),
                ripple: true,
            })
            .unwrap();
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::RippleBlocked
                );
                assert_eq!(
                    diagnostics[0].detail.first_displaced_lock_boundary,
                    Some(frames_t(180))
                );
            }
            other => panic!("expected RippleBlocked at 180, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
        passed_subcases += 1;
    }

    // 2. LOCK-05 block path #2: pause [150,180) shortened to 29f (<30f) -> LockViolation
    {
        let mut s = Session::new(shorts.clone());
        let before = s.clone();
        // Extend dialogue clip on audio track past 150 into 151 (leaving only 29f pause before 180)
        let dlg_clip = shorts
            .timeline
            .clips
            .iter()
            .find(|c| c.asset_id == "ast_dialogue")
            .unwrap();
        let out = s
            .execute_manual(ManualCommand::OverwriteClip {
                track_id: dlg_clip.track_id.clone(),
                tl_range: frames(120, 151),
                asset_id: "ast_dialogue".into(),
                src_range: frames(120, 151),
                new_clip_id: "clp_dlg_short_pause".into(),
                role_hint: None,
            })
            .unwrap();
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert!(
                    diagnostics.iter().any(
                        |d| ordered_codes(&d.diagnostic).contains(&ConflictCode::LockViolation)
                    )
                );
            }
            other => panic!("expected pause <30f LockViolation, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
        passed_subcases += 1;
    }

    // 3. LOCK-05 block path #3: 150 dialogue end boundary intrusion
    {
        let mut s = Session::new(shorts.clone());
        let before = s.clone();
        let dlg_clip = shorts
            .timeline
            .clips
            .iter()
            .find(|c| c.asset_id == "ast_dialogue")
            .unwrap();
        let out = s
            .execute_manual(ManualCommand::DeleteClip {
                clip_id: dlg_clip.clip_id.clone(),
                ripple: false,
            })
            .unwrap();
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert!(
                    diagnostics.iter().any(
                        |d| ordered_codes(&d.diagnostic).contains(&ConflictCode::LockViolation)
                    )
                );
            }
            other => panic!("expected dialogue end LockViolation, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
        passed_subcases += 1;
    }

    // 4. LOCK-05 block path #4: speaker [0,180) AI replacement forbidden -> LockViolation
    {
        let mut s = Session::new(shorts.clone());
        let before = s.clone();
        let intent = EditIntent {
            intent_id: "int_sh_sp".into(),
            case_id: "shorts-speaker".into(),
            base_rev: s.project().current_rev,
            target_tracks: vec!["trk_v1".into()],
            allowed_ranges: vec![frames(0, 180)],
            allowed_properties: vec!["asset_selection".into()],
            respected_locks: vec![],
            prompt_summary: "replace speaker".into(),
            ruleset_version: "shorts-rule/0.2".into(),
            requested_by: "human".into(),
        };
        let sp_clip = shorts
            .timeline
            .clips
            .iter()
            .find(|c| c.asset_id == "ast_speaker")
            .unwrap();
        let branch = CandidateBranch {
            branch_id: "br_sh_sp".into(),
            intent_id: intent.intent_id.clone(),
            parent_rev: s.project().current_rev,
            hypothesis_label: "replace speaker".into(),
            status: BranchStatus::Ready,
            available_for_redo: false,
            bundles: vec![ReviewBundle {
                bundle_id: "bnd_sh_sp".into(),
                tl_range: frames(0, 180),
                requires_split_at: vec![],
                cross_boundary_dependencies: vec![],
                new_short_fragments_le_3f: vec![],
                ops: vec![EditOp {
                    op_id: "op_rep_sp".into(),
                    op_type: OpType::ReplaceClip,
                    target_clip_id: sp_clip.clip_id.clone(),
                    split_time: None,
                    resulting_clip_ids: vec![],
                    new_clip_id: Some("clp_sp_bad".into()),
                    new_asset_id: Some("ast_ending".into()),
                    new_src_range: Some(frames(0, 180)),
                    new_speed: Some(Speed::ONE),
                    new_audio_muted: Some(true),
                    reason: "intrude speaker".into(),
                }],
                auto_locks_on_accept: vec![],
                dependencies: vec![],
                decision: Decision::Accept,
            }],
            rejection_log: vec![],
        };
        let selected = vec!["bnd_sh_sp".into()];
        let req = ApplyRequest {
            request_id: "req_sh_sp".into(),
            idempotency_key: "idem_sh_sp".into(),
            project_id: s.project().project_id.clone(),
            intent_id: intent.intent_id.clone(),
            base_rev: s.project().current_rev,
            branch_id: branch.branch_id.clone(),
            selected_bundle_ids: selected.clone(),
            explicit_flash_confirm_ranges: vec![],
            payload_hash: payload_hash(&branch, &selected, &[]).unwrap(),
            approval_source: ApprovalSource::GuiHuman,
        };
        match s.apply_bundles(&intent, &branch, &req).unwrap() {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert!(
                    diagnostics.iter().any(
                        |d| ordered_codes(&d.diagnostic).contains(&ConflictCode::LockViolation)
                    )
                );
            }
            other => panic!("expected speaker AI LockViolation, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
        passed_subcases += 1;
    }

    // 5. Guide track export flag is allowed (guide is auto-excluded from output)
    {
        let mut s = Session::new(shorts.clone());
        let guide_trk = shorts
            .timeline
            .tracks
            .iter()
            .find(|t| matches!(t.kind, TrackKind::AudioVocalGuide | TrackKind::AudioMrGuide))
            .unwrap();
        match s
            .execute_manual(ManualCommand::SetTrackExportEnabled {
                track_id: guide_trk.track_id.clone(),
                enabled: true,
            })
            .unwrap()
        {
            CommandOutcome::Committed { .. } => {
                assert!(
                    s.project()
                        .timeline
                        .tracks
                        .iter()
                        .find(|t| t.track_id == guide_trk.track_id)
                        .unwrap()
                        .export_enabled
                );
            }
            other => panic!("expected guide export commit, got {other:?}"),
        }
        passed_subcases += 1;
    }

    // 6. Positive [210, 270) reaction replacement (ast_reaction -> ast_reaction_alt) + Undo
    {
        let mut s = Session::new(shorts.clone());
        let reaction_clip = shorts
            .timeline
            .clips
            .iter()
            .find(|c| c.asset_id == "ast_reaction")
            .unwrap();
        let out_rep = s
            .execute_manual(ManualCommand::ReplaceSameLength {
                target_clip_id: reaction_clip.clip_id.clone(),
                new_clip_id: "clp_reaction_alt".into(),
                new_asset_id: "ast_reaction_alt".into(),
                new_src_range: frames(0, 60),
                new_speed: None,
                speed_approved: false,
                new_audio_muted: Some(true),
            })
            .unwrap();
        match out_rep {
            CommandOutcome::Committed { diff_report, .. } => {
                assert_all_15_invariants_clean(&diff_report);
            }
            other => panic!("expected reaction alt commit, got {other:?}"),
        }
        let spot = video_source_frame(s.project(), "trk_v1", 220)
            .unwrap()
            .unwrap();
        assert_eq!(spot.0, "ast_reaction_alt");
        assert_eq!(spot.1, 10);

        let before_fm = frame_map_hash(&shorts).unwrap();
        assert_ne!(s.frame_map_hash().unwrap(), before_fm);

        // Positive subtitle edit (sub_02) and Undo twice -> back to exact golden state_hash
        if let Some(sub2) = shorts.timeline.subtitles.get(1) {
            let out_sub = s
                .execute_manual(ManualCommand::UpdateSubtitle {
                    subtitle_id: sub2.subtitle_id.clone(),
                    new_tl_range: sub2.tl_range,
                    new_text: "리액션 자막 수정".into(),
                    new_style: None,
                })
                .unwrap();
            assert!(matches!(out_sub, CommandOutcome::Committed { .. }));
            s.undo().unwrap().unwrap();
        }
        let u = s.undo().unwrap().unwrap();
        assert_eq!(u.state_hash, state_hash(&shorts).unwrap());
        assert_eq!(u.frame_map_hash, before_fm);
        passed_subcases += 1;
    }

    println!("SHORTS_CASES: {passed_subcases}/6 passed");
}
