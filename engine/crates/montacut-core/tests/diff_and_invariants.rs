mod common;

use common::{assert_all_15_invariants_clean, frames, frames_t, load_project};
use montacut_core::{
    CommandOutcome, ManualCommand, Session, check_preserved_by_split, diff_projects,
    find_first_mismatch_against_expected,
};
use montacut_ir::model::{
    AssetStatus, LockCode, LockConstraints, LockEntry, LockScope, LockStrength, LockType,
    PoolStatus, SpeedRamp, SpeedRampKind, SyncParent, Transition, TransitionKind,
};
use montacut_ir::time::Speed;

#[test]
fn preserved_by_split_8_conditions_plus_clip_id_and_15_invariants() {
    let mv_v0 = load_project("fixtures/synthetic/exchange/mv_v0.project.json");

    // Split [240, 420) clp_dance_D at t=360 via ManualCommand::SplitClip -> all 8 conditions true on preserve part
    let mut s = Session::new(mv_v0.clone());
    let out = s
        .execute_manual(ManualCommand::SplitClip {
            clip_id: "clp_dance_D".into(),
            split_time: frames_t(360),
            left_clip_id: "clp_dance_D_l".into(),
            right_clip_id: "clp_dance_D_r".into(),
        })
        .unwrap();
    let diff = match out {
        CommandOutcome::Committed { diff_report, .. } => diff_report,
        other => panic!("expected split commit, got {other:?}"),
    };
    assert_all_15_invariants_clean(&diff);

    let after_split = s.project().clone();
    let chk =
        check_preserved_by_split(&mv_v0, &after_split, "clp_dance_D", "clp_dance_D_r").unwrap();
    assert!(
        chk.all_preserved(),
        "all 8 PRESERVED_BY_SPLIT conditions must pass"
    );

    // Inject each of the 8 fault modes + preserve_clip_id violation individually
    for fault in 0..9 {
        let mut before = mv_v0.clone();
        let mut after = after_split.clone();
        match fault {
            0 => {
                // Cond 1: asset_id differs
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_dance_D_r")
                    .unwrap()
                    .asset_id = "ast_dance_A".into();
                assert!(
                    !check_preserved_by_split(&before, &after, "clp_dance_D", "clp_dance_D_r")
                        .unwrap()
                        .cond1_same_asset
                );
            }
            1 => {
                // Cond 2: src_range offset mismatch
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_dance_D_r")
                    .unwrap()
                    .src_range
                    .start = frames_t(121);
                assert!(
                    !check_preserved_by_split(&before, &after, "clp_dance_D", "clp_dance_D_r")
                        .unwrap()
                        .cond2_exact_src_frames
                );
            }
            2 => {
                // Cond 3: speed/freeze violation
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_dance_D_r")
                    .unwrap()
                    .freeze_pad_frames = 2;
                assert!(
                    !check_preserved_by_split(&before, &after, "clp_dance_D", "clp_dance_D_r")
                        .unwrap()
                        .cond3_speed_and_freeze_zero
                );
            }
            3 => {
                // Cond 4: transform differs
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_dance_D_r")
                    .unwrap()
                    .transform
                    .scale_x_micro = 2_000_000;
                assert!(
                    !check_preserved_by_split(&before, &after, "clp_dance_D", "clp_dance_D_r")
                        .unwrap()
                        .cond4_transform_equal
                );
            }
            4 => {
                // Cond 5: audio_link differs
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_dance_D_r")
                    .unwrap()
                    .audio_link
                    .muted = false;
                assert!(
                    !check_preserved_by_split(&before, &after, "clp_dance_D", "clp_dance_D_r")
                        .unwrap()
                        .cond5_audio_link_equal
                );
            }
            5 => {
                // Cond 6: sync_parent differs
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_dance_D_r")
                    .unwrap()
                    .sync_parent = SyncParent {
                    parent_clip_id: Some("changed".into()),
                    offset: frames_t(1),
                };
                assert!(
                    !check_preserved_by_split(&before, &after, "clp_dance_D", "clp_dance_D_r")
                        .unwrap()
                        .cond6_sync_parent_equal
                );
            }
            6 => {
                // Cond 7: overlapping lock differs
                after.lock_table.push(LockEntry {
                    lock_id: "lck_extra_r".into(),
                    lock_code: LockCode::L03,
                    lock_type: LockType::VisualSelection,
                    strength: LockStrength::AiGuard,
                    scope: LockScope {
                        track_ids: vec!["trk_v1".into()],
                        clip_ids: vec![],
                        tl_range: frames(360, 420),
                        edge_times: vec![],
                    },
                    constraints: LockConstraints {
                        sync_policy: None,
                        anchor_ids: vec![],
                        tolerance_frames: 0,
                        allow_speed_change: false,
                        allow_ripple_shift: false,
                        guard_adjacent_transition: true,
                        guard_audio_overlap: true,
                        guard_speed_ramp: true,
                        preserve_clip_id: false,
                        relative_anchor: None,
                    },
                    created_at_rev: 0,
                    created_by: "test".into(),
                    reason: "test".into(),
                });
                assert!(
                    !check_preserved_by_split(&before, &after, "clp_dance_D", "clp_dance_D_r")
                        .unwrap()
                        .cond7_locks_equal
                );
            }
            7 => {
                // Cond 8: adjacent transition differs
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_dance_D_r")
                    .unwrap()
                    .transition_out = Some(Transition {
                    kind: TransitionKind::FadeOut,
                    duration: frames_t(5),
                    spans_adjacent_frames: 1,
                    approved: true,
                });
                assert!(
                    !check_preserved_by_split(&before, &after, "clp_dance_D", "clp_dance_D_r")
                        .unwrap()
                        .cond8_adjacent_effects_equal
                );
            }
            8 => {
                // Locked preserve_clip_id violation
                before.lock_table.push(LockEntry {
                    lock_id: "lck_pres_id".into(),
                    lock_code: LockCode::L03,
                    lock_type: LockType::VisualSelection,
                    strength: LockStrength::HardLock,
                    scope: LockScope {
                        track_ids: vec!["trk_v1".into()],
                        clip_ids: vec!["clp_dance_D".into()],
                        tl_range: frames(360, 420),
                        edge_times: vec![],
                    },
                    constraints: LockConstraints {
                        sync_policy: None,
                        anchor_ids: vec![],
                        tolerance_frames: 0,
                        allow_speed_change: false,
                        allow_ripple_shift: false,
                        guard_adjacent_transition: true,
                        guard_audio_overlap: true,
                        guard_speed_ramp: true,
                        preserve_clip_id: true,
                        relative_anchor: None,
                    },
                    created_at_rev: 0,
                    created_by: "test".into(),
                    reason: "test".into(),
                });
                let res = check_preserved_by_split(&before, &after, "clp_dance_D", "clp_dance_D_r")
                    .unwrap();
                assert!(!res.locked_clip_id_preserved);
            }
            _ => unreachable!(),
        }
    }

    // All 15 InvariantsCheck fault-injection checks
    for field_idx in 0..15 {
        let mut before = mv_v0.clone();
        let mut after = mv_v0.clone();
        let allowed = vec![frames(300, 360)];
        match field_idx {
            0 => {
                // outside_allowed_range_frame_diffs
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_dance_D")
                    .unwrap()
                    .asset_id = "ast_dance_A".into();
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(d.invariants_check.outside_allowed_range_frame_diffs > 0);
            }
            1 => {
                // cumulative_lock_violations (existing CPS entry removed or altered)
                assert!(!after.cumulative_protected_set.entries.is_empty());
                after.cumulative_protected_set.entries.pop();
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(d.invariants_check.cumulative_lock_violations > 0);
            }
            2 => {
                // locked_clip_id_changes
                let mut lk = mv_v0.lock_table[0].clone();
                lk.lock_id = "lck_cid".into();
                lk.scope.clip_ids = vec!["clp_dance_D".into()];
                lk.constraints.preserve_clip_id = true;
                before.lock_table.push(lk.clone());
                after.lock_table.push(lk);
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_dance_D")
                    .unwrap()
                    .clip_id = "clp_dance_D_renamed".into();
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(d.invariants_check.locked_clip_id_changes > 0);
            }
            3 => {
                // gap_frames_introduced
                after.timeline.clips.retain(|c| c.clip_id != "clp_dance_D");
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(d.invariants_check.gap_frames_introduced > 0);
            }
            4 => {
                // overlap_frames_introduced
                let mut c = after
                    .timeline
                    .clips
                    .iter()
                    .find(|c| c.clip_id == "clp_dance_D")
                    .unwrap()
                    .clone();
                c.tl_range = frames(410, 600);
                c.clip_id = "clp_overlap".into();
                after.timeline.clips.push(c);
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(d.invariants_check.overlap_frames_introduced > 0);
            }
            5 => {
                // freeze_pad_frames_introduced
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_dance_D")
                    .unwrap()
                    .freeze_pad_frames = 3;
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(d.invariants_check.freeze_pad_frames_introduced > 0);
            }
            6 => {
                // reverse_ripple_events (earlier start while src_range.start unchanged)
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_conn_B")
                    .unwrap()
                    .tl_range = frames(418, 598);
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(d.invariants_check.reverse_ripple_events > 0);
            }
            7 => {
                // duration_delta_frames
                after.timeline.sequence.target_duration = frames_t(905);
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert_ne!(d.invariants_check.duration_delta_frames, 0);
            }
            8 => {
                // unapproved_speed_changes
                let c = after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_dance_D")
                    .unwrap();
                c.speed = Speed { num: 2, den: 1 };
                c.speed_approved = false;
                c.speed_ramp = Some(SpeedRamp {
                    kind: SpeedRampKind::Interpolated,
                    tl_range: frames(240, 420),
                });
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(d.invariants_check.unapproved_speed_changes > 0);
            }
            9 => {
                // unconfirmed_new_flash_frames_detected
                let mut f_clip = after
                    .timeline
                    .clips
                    .iter()
                    .find(|c| c.clip_id == "clp_dance_D")
                    .unwrap()
                    .clone();
                f_clip.clip_id = "clp_flash_2f".into();
                f_clip.tl_range = frames(300, 302);
                f_clip.src_range = frames(0, 2);
                after.timeline.clips.push(f_clip);
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(d.invariants_check.unconfirmed_new_flash_frames_detected > 0);
            }
            10 => {
                // unusable_take_selected
                after
                    .assets
                    .iter_mut()
                    .find(|a| a.asset_id == "ast_dance_D")
                    .unwrap()
                    .pool_status = PoolStatus::UnusableQuarantined;
                after
                    .assets
                    .iter_mut()
                    .find(|a| a.asset_id == "ast_dance_D")
                    .unwrap()
                    .status = AssetStatus::Offline;
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(d.invariants_check.unusable_take_selected > 0);
            }
            11 => {
                // embedded_video_audio_unmuted
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_dance_D")
                    .unwrap()
                    .audio_link
                    .muted = false;
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(d.invariants_check.embedded_video_audio_unmuted > 0);
            }
            12 => {
                // guide_audio_export_leaks
                after.timeline.tracks.iter_mut().for_each(|t| {
                    if matches!(
                        t.kind,
                        montacut_ir::model::TrackKind::AudioVocalGuide
                            | montacut_ir::model::TrackKind::AudioMrGuide
                    ) {
                        t.export_enabled = true;
                    }
                });
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(d.invariants_check.guide_audio_export_leaks > 0);
            }
            13 => {
                // master_audio_integrity_equal == false
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.asset_id == "ast_master_audio")
                    .unwrap()
                    .tl_range
                    .end = frames_t(899);
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(!d.invariants_check.master_audio_integrity_equal);
            }
            14 => {
                // all_tracks_outside_allowed_hash_equal == false
                after
                    .timeline
                    .clips
                    .iter_mut()
                    .find(|c| c.clip_id == "clp_intro_I")
                    .unwrap()
                    .asset_id = "ast_vocal_S".into();
                let d = diff_projects(&before, &after, &allowed, &[]).unwrap();
                assert!(!d.invariants_check.all_tracks_outside_allowed_hash_equal);
            }
            _ => unreachable!(),
        }
    }

    // Deterministic FirstMismatch time -> track ordering against expected (both 240 and 300 changed -> 240 wins)
    let mut bad_actual = mv_v0.clone();
    bad_actual
        .timeline
        .clips
        .iter_mut()
        .find(|c| c.clip_id == "clp_dance_D")
        .unwrap()
        .src_range = frames(5, 125);
    bad_actual
        .timeline
        .clips
        .iter_mut()
        .find(|c| c.clip_id == "clp_expr_F")
        .unwrap()
        .src_range = frames(0, 60);
    let mismatch = find_first_mismatch_against_expected(&mv_v0, &bad_actual)
        .unwrap()
        .expect("mismatch detected");
    assert_eq!(mismatch.at_time, frames_t(240));

    println!("PRESERVED_BY_SPLIT_8: 8/8 + preserve_clip_id verified; 15/15 invariants verified");
}
