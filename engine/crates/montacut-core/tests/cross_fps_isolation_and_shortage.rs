mod common;

use common::{assert_6state_immutable, assert_all_15_invariants_clean};
use montacut_core::{ClipEdge, CommandOutcome, ManualCommand, Session, diff_projects};
use montacut_ir::canon::payload_hash;
use montacut_ir::model::{
    ApplyRequest, ApprovalSource, AssetRole, AssetStatus, AudioLink, BeatGridStatus,
    BranchStatus, CandidateBranch, Clip, ClipOrigin, ConflictCode, CreatedBy,
    CumulativeProtectedSet, Decision, EditIntent, EditOp, Markers, MediaAsset, MediaKind, OpType,
    OutputPolicy, PoolStatus, Project, QuarantineReason, ReviewBundle, SCHEMA_VERSION, Sequence,
    SequenceKind, SyncParent, TimelineState, Track, TrackKind, Transform,
};
use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};

fn fr25_t(n: i64) -> RationalTime {
    RationalTime::new(n, 25, 1)
}

fn fr25(a: i64, b: i64) -> TimeRange {
    TimeRange {
        start: fr25_t(a),
        end: fr25_t(b),
    }
}

fn fr30_t(n: i64) -> RationalTime {
    RationalTime::new(n, 30, 1)
}

fn fr30(a: i64, b: i64) -> TimeRange {
    TimeRange {
        start: fr30_t(a),
        end: fr30_t(b),
    }
}

fn sr48_t(n: i64) -> RationalTime {
    RationalTime::new(n, 48_000, 1)
}

fn make_asset(
    asset_id: &str,
    media_kind: MediaKind,
    role: AssetRole,
    pool_status: PoolStatus,
    status: AssetStatus,
    duration: RationalTime,
) -> MediaAsset {
    let quarantine_reason = match pool_status {
        PoolStatus::ReferenceIsolated | PoolStatus::UnusableQuarantined => {
            Some(QuarantineReason::StyleMismatch)
        }
        PoolStatus::ActiveValid | PoolStatus::ReserveUnselected => None,
    };
    MediaAsset {
        asset_id: asset_id.to_string(),
        rel_path: format!("src/{asset_id}.mp4"),
        content_sha256: format!("sha256:{asset_id}"),
        media_kind,
        role,
        sub_role: None,
        source_part_id: None,
        pool_status,
        quarantine_reason,
        stream_timebase: duration.timebase,
        source_start: RationalTime::new(0, duration.timebase, duration.rate_den),
        duration,
        embedded_audio_present: media_kind == MediaKind::Video,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status,
        rights_note: "synthetic_cross_fps_test".into(),
    }
}

fn make_clip(
    clip_id: &str,
    track_id: &str,
    asset_id: &str,
    role: AssetRole,
    src_range: TimeRange,
    tl_range: TimeRange,
) -> Clip {
    Clip {
        clip_id: clip_id.to_string(),
        track_id: track_id.to_string(),
        asset_id: asset_id.to_string(),
        role_hint: Some(role),
        sub_role_hint: None,
        src_range,
        tl_range,
        speed: Speed::ONE,
        speed_approved: false,
        freeze_pad_frames: 0,
        freeze_pad_approved: false,
        enabled: true,
        transform: Transform::identity(),
        audio_link: AudioLink {
            linked_audio_clip_id: None,
            gain_milli_db: 0,
            muted: true,
            l_cut_offset: fr25_t(0),
            audio_tail_range: None,
        },
        sync_parent: SyncParent {
            parent_clip_id: None,
            offset: fr25_t(0),
        },
        transition_in: None,
        transition_out: None,
        speed_ramp: None,
        origin: ClipOrigin {
            created_by: CreatedBy::Human,
            created_at_rev: 0,
            split_from_clip_id: None,
        },
        effects: Vec::new(),
    }
}

fn build_25fps_project_with_30fps_assets() -> Project {
    let assets = vec![
        make_asset(
            "ast_25_base",
            MediaKind::Video,
            AssetRole::Drama,
            PoolStatus::ActiveValid,
            AssetStatus::Online,
            fr25_t(250),
        ),
        // Exact R02 reproduction: 30fps, 694 frames = 347/15 sec (1735/3 frames at 25fps -> NotRepresentable)
        make_asset(
            "ast_30_blind_ref",
            MediaKind::Video,
            AssetRole::Reaction,
            PoolStatus::ReferenceIsolated,
            AssetStatus::Online,
            fr30_t(694),
        ),
        make_asset(
            "ast_30_unusable",
            MediaKind::Video,
            AssetRole::Reaction,
            PoolStatus::UnusableQuarantined,
            AssetStatus::Online,
            fr30_t(694),
        ),
        make_asset(
            "ast_30_offline",
            MediaKind::Video,
            AssetRole::Reaction,
            PoolStatus::ActiveValid,
            AssetStatus::Offline,
            fr30_t(694),
        ),
        // ActiveValid 30fps asset long enough for 50f/60f 25fps slots (floor(1735/3) = 578f)
        make_asset(
            "ast_30_active_694f",
            MediaKind::Video,
            AssetRole::Reaction,
            PoolStatus::ActiveValid,
            AssetStatus::Online,
            fr30_t(694),
        ),
        // ActiveValid 30fps asset shorter than 25f/50f 25fps slot (29/30s = 24.1667f -> floor 24f)
        make_asset(
            "ast_30_short_29f",
            MediaKind::Video,
            AssetRole::Reaction,
            PoolStatus::ActiveValid,
            AssetStatus::Online,
            fr30_t(29),
        ),
        // ActiveValid 30fps asset for R2-shortage cross-fps (69/30s = 57.5f -> floor 57f < 60f)
        make_asset(
            "ast_30_short_69f",
            MediaKind::Video,
            AssetRole::Reaction,
            PoolStatus::ActiveValid,
            AssetStatus::Online,
            fr30_t(69),
        ),
        // ActiveValid 48kHz audio asset not aligned to 25fps (45744/48000s = 23.825f)
        make_asset(
            "ast_48k_sfx",
            MediaKind::Audio,
            AssetRole::Sfx,
            PoolStatus::ActiveValid,
            AssetStatus::Online,
            sr48_t(45_744),
        ),
    ];

    let tracks = vec![
        Track {
            track_id: "trk_v1".into(),
            kind: TrackKind::VideoPrimary,
            order: 0,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        },
        Track {
            track_id: "trk_v2".into(),
            kind: TrackKind::VideoOverlay,
            order: 1,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        },
        Track {
            track_id: "trk_a_sfx".into(),
            kind: TrackKind::AudioSfx,
            order: 2,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        },
    ];

    let clips = vec![
        make_clip(
            "clp_slot_50",
            "trk_v1",
            "ast_25_base",
            AssetRole::Drama,
            fr25(0, 50),
            fr25(0, 50),
        ),
        make_clip(
            "clp_slot_60",
            "trk_v1",
            "ast_25_base",
            AssetRole::Drama,
            fr25(50, 110),
            fr25(50, 110),
        ),
        make_clip(
            "clp_tail",
            "trk_v1",
            "ast_25_base",
            AssetRole::Drama,
            fr25(110, 120),
            fr25(110, 120),
        ),
        make_clip(
            "clp_overlay_short",
            "trk_v2",
            "ast_30_short_29f",
            AssetRole::Reaction,
            fr25(0, 20),
            fr25(0, 20),
        ),
        make_clip(
            "clp_sfx_48k",
            "trk_a_sfx",
            "ast_48k_sfx",
            AssetRole::Sfx,
            TimeRange {
                start: sr48_t(0),
                end: sr48_t(45_744),
            },
            TimeRange {
                start: fr25_t(0),
                end: sr48_t(45_744),
            },
        ),
        make_clip(
            "clp_sfx_48k_grid",
            "trk_a_sfx",
            "ast_48k_sfx",
            AssetRole::Sfx,
            TimeRange {
                start: sr48_t(0),
                end: sr48_t(38_400),
            },
            fr25(25, 45),
        ),
    ];

    Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_25fps_cross_rate".into(),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        assets,
        segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false,
            sequence: Sequence {
                sequence_id: "seq_25fps".into(),
                name: "Cross-fps regression 25fps".into(),
                kind: SequenceKind::Shorts,
                width: 1080,
                height: 1920,
                aspect_ratio: "9:16".into(),
                fps: Fps { num: 25, den: 1 },
                audio_sample_rate: 48_000,
                color_space: "BT.709_SDR".into(),
                target_duration: fr25_t(120),
                origin_binding: None,
                template_version: Some("shorts-template/0".into()),
                output_policy: OutputPolicy {
                    allowed_audio_roles: vec![
                        AssetRole::Dialogue,
                        AssetRole::Sfx,
                        AssetRole::Bgm,
                    ],
                    embedded_audio_allowed: false,
                },
            },
            tracks,
            clips,
            subtitles: Vec::new(),
            markers: Markers {
                beat_grid_status: BeatGridStatus::Missing,
                beats: Vec::new(),
                song_sections: Vec::new(),
                vocal_sync_anchors: Vec::new(),
                dialogue_segments: Vec::new(),
                dialogue_pauses: Vec::new(),
                reversal_points: Vec::new(),
            },
        },
        lock_table: Vec::new(),
        cumulative_protected_set: CumulativeProtectedSet {
            as_of_rev: 0,
            protected_lock_id_set: Vec::new(),
            entries: Vec::new(),
        },
        marker_layer: Default::default(),
    }
}

fn build_replace_pack(
    p: &Project,
    case_id: &str,
    tl_range: TimeRange,
    target_clip_id: &str,
    new_asset_id: Option<&str>,
    new_src_range: TimeRange,
) -> (EditIntent, CandidateBranch, ApplyRequest) {
    let intent = EditIntent {
        intent_id: format!("int_{case_id}"),
        case_id: case_id.to_string(),
        base_rev: p.current_rev,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![tl_range],
        allowed_properties: vec!["asset_selection".into(), "src_range".into()],
        respected_locks: Vec::new(),
        prompt_summary: format!("cross-fps apply {case_id}"),
        ruleset_version: "shorts-rule/0.2".into(),
        requested_by: "human".into(),
    };
    let branch = CandidateBranch {
        branch_id: format!("br_{case_id}"),
        intent_id: intent.intent_id.clone(),
        parent_rev: p.current_rev,
        hypothesis_label: format!("hyp {case_id}"),
        status: BranchStatus::Ready,
        available_for_redo: false,
        bundles: vec![ReviewBundle {
            bundle_id: format!("bnd_{case_id}"),
            tl_range,
            requires_split_at: Vec::new(),
            cross_boundary_dependencies: Vec::new(),
            new_short_fragments_le_3f: Vec::new(),
            ops: vec![EditOp {
                op_id: format!("op_{case_id}"),
                op_type: OpType::ReplaceClip,
                target_clip_id: target_clip_id.to_string(),
                split_time: None,
                resulting_clip_ids: Vec::new(),
                new_clip_id: Some(format!("clp_{case_id}")),
                new_asset_id: new_asset_id.map(str::to_string),
                new_src_range: Some(new_src_range),
                new_speed: Some(Speed::ONE),
                new_audio_muted: Some(true),
                reason: "cross-fps replace clip test".into(),
            }],
            auto_locks_on_accept: Vec::new(),
            dependencies: Vec::new(),
            decision: Decision::Accept,
        }],
        rejection_log: Vec::new(),
    };
    let selected = vec![format!("bnd_{case_id}")];
    let ph = payload_hash(&branch, &selected, &[]).unwrap();
    let req = ApplyRequest {
        request_id: format!("req_{case_id}"),
        idempotency_key: format!("idem_{case_id}"),
        project_id: p.project_id.clone(),
        intent_id: intent.intent_id.clone(),
        base_rev: p.current_rev,
        branch_id: branch.branch_id.clone(),
        selected_bundle_ids: selected,
        explicit_flash_confirm_ranges: Vec::new(),
        payload_hash: ph,
        approval_source: ApprovalSource::GuiHuman,
    };
    (intent, branch, req)
}

#[test]
fn replace_same_length_rejects_cross_fps_isolated_asset_with_unusable_or_isolated() {
    let base = build_25fps_project_with_30fps_assets();

    // 1. Exact U12-R02 reproduction: 30fps (694f) ReferenceIsolated asset on 25fps sequence
    {
        let mut s = Session::new(base.clone());
        let before = s.clone();
        let out = s
            .execute_manual(ManualCommand::ReplaceSameLength {
                target_clip_id: "clp_slot_50".into(),
                new_clip_id: "clp_bad_iso".into(),
                new_asset_id: "ast_30_blind_ref".into(),
                new_src_range: fr25(0, 50),
                new_speed: None,
                speed_approved: false,
                new_audio_muted: Some(true),
            })
            .expect("must return Rejected, not TimeError::NotRepresentable");
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::UnusableOrIsolated
                );
            }
            other => panic!("expected UnusableOrIsolated, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
    }

    // 2. UnusableQuarantined with native 30fps non-25fps-aligned src_range -> still UnusableOrIsolated
    {
        let mut s = Session::new(base.clone());
        let before = s.clone();
        let out = s
            .execute_manual(ManualCommand::ReplaceSameLength {
                target_clip_id: "clp_slot_50".into(),
                new_clip_id: "clp_bad_unusable".into(),
                new_asset_id: "ast_30_unusable".into(),
                new_src_range: fr30(0, 50),
                new_speed: None,
                speed_approved: false,
                new_audio_muted: Some(true),
            })
            .expect("must return Rejected, not TimeError::NotRepresentable");
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::UnusableOrIsolated
                );
            }
            other => panic!("expected UnusableOrIsolated, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
    }

    // 3. Offline 30fps asset -> AssetOffline
    {
        let mut s = Session::new(base.clone());
        let before = s.clone();
        let out = s
            .execute_manual(ManualCommand::ReplaceSameLength {
                target_clip_id: "clp_slot_50".into(),
                new_clip_id: "clp_bad_off".into(),
                new_asset_id: "ast_30_offline".into(),
                new_src_range: fr25(0, 50),
                new_speed: None,
                speed_approved: false,
                new_audio_muted: Some(true),
            })
            .expect("must return Rejected, not TimeError::NotRepresentable");
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::AssetOffline
                );
            }
            other => panic!("expected AssetOffline, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
    }

    // 4. ActiveValid 30fps (694f) asset long enough for 50f slot -> Committed
    {
        let mut s = Session::new(base.clone());
        let out = s
            .execute_manual(ManualCommand::ReplaceSameLength {
                target_clip_id: "clp_slot_50".into(),
                new_clip_id: "clp_ok_30".into(),
                new_asset_id: "ast_30_active_694f".into(),
                new_src_range: fr25(0, 50),
                new_speed: None,
                speed_approved: false,
                new_audio_muted: Some(true),
            })
            .expect("ActiveValid 30fps asset should not fail duration conversion");
        match out {
            CommandOutcome::Committed { diff_report, .. } => {
                assert_all_15_invariants_clean(&diff_report);
            }
            other => panic!("expected Committed, got {other:?}"),
        }
    }

    // 5. ActiveValid 30fps (29f = 24.1667f at 25fps -> floor 24f) for 50f slot -> SourceShortage(26)
    {
        let mut s = Session::new(base.clone());
        let before = s.clone();
        let out = s
            .execute_manual(ManualCommand::ReplaceSameLength {
                target_clip_id: "clp_slot_50".into(),
                new_clip_id: "clp_short_30".into(),
                new_asset_id: "ast_30_short_29f".into(),
                new_src_range: fr25(0, 50),
                new_speed: None,
                speed_approved: false,
                new_audio_muted: Some(true),
            })
            .expect("short ActiveValid 30fps asset must return SourceShortage");
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::SourceShortage
                );
                assert_eq!(diagnostics[0].detail.shortage_frames, Some(26));
            }
            other => panic!("expected SourceShortage, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
    }

    // 6. ActiveValid 48kHz audio asset (45744 samples = 0.953s, non-25fps-aligned) -> Committed
    {
        let mut s = Session::new(base);
        let out = s
            .execute_manual(ManualCommand::ReplaceSameLength {
                target_clip_id: "clp_sfx_48k_grid".into(),
                new_clip_id: "clp_sfx_48k_slipped".into(),
                new_asset_id: "ast_48k_sfx".into(),
                new_src_range: TimeRange {
                    start: sr48_t(100),
                    end: sr48_t(38_500),
                },
                new_speed: None,
                speed_approved: false,
                new_audio_muted: Some(false),
            })
            .expect("ActiveValid 48kHz audio asset should not fail duration conversion");
        match out {
            CommandOutcome::Committed { diff_report, .. } => {
                assert_all_15_invariants_clean(&diff_report);
            }
            other => panic!("expected Committed on 48kHz audio slip, got {other:?}"),
        }
    }
}

#[test]
fn trim_edge_handles_cross_fps_isolated_and_shortage_without_time_error() {
    // 1. Existing clip backed by ReferenceIsolated 30fps (694f) asset trimmed past bounds -> UnusableOrIsolated
    {
        let mut p = build_25fps_project_with_30fps_assets();
        p.timeline
            .clips
            .iter_mut()
            .find(|c| c.clip_id == "clp_overlay_short")
            .unwrap()
            .asset_id = "ast_30_blind_ref".into();
        let mut s = Session::new(p);
        let before = s.clone();
        let out = s
            .execute_manual(ManualCommand::TrimEdge {
                clip_id: "clp_overlay_short".into(),
                edge: ClipEdge::End,
                new_time: fr25_t(600),
                ripple: false,
            })
            .expect("TrimEdge on isolated 30fps asset must return Rejected");
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::UnusableOrIsolated
                );
            }
            other => panic!("expected UnusableOrIsolated, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
    }

    // 2. ActiveValid 30fps (29f -> floor 24f at 25fps) trimmed to 26f -> SourceShortage(2)
    {
        let base = build_25fps_project_with_30fps_assets();
        let mut s = Session::new(base);
        let before = s.clone();
        let out = s
            .execute_manual(ManualCommand::TrimEdge {
                clip_id: "clp_overlay_short".into(),
                edge: ClipEdge::End,
                new_time: fr25_t(26),
                ripple: false,
            })
            .expect("TrimEdge past 30fps asset bounds must return SourceShortage");
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::SourceShortage
                );
                assert_eq!(diagnostics[0].detail.shortage_frames, Some(2));
            }
            other => panic!("expected SourceShortage, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
    }

    // 3. ActiveValid 48kHz audio (45744 samples = 0.953s) trimmed to 1.0s (25f)
    //    now auto-clamps to the largest representable source frame (23f = 44160 samples)
    //    instead of blocking the normal trim with SourceShortage.
    {
        let base = build_25fps_project_with_30fps_assets();
        let mut s = Session::new(base);
        let out = s
            .execute_manual(ManualCommand::TrimEdge {
                clip_id: "clp_sfx_48k".into(),
                edge: ClipEdge::End,
                new_time: sr48_t(48_000),
                ripple: false,
            })
            .expect("TrimEdge past 48kHz audio bounds must auto-clamp");
        match out {
            CommandOutcome::Committed { .. } => {
                let clip = s
                    .project()
                    .timeline
                    .clips
                    .iter()
                    .find(|c| c.clip_id == "clp_sfx_48k")
                    .unwrap();
                assert_eq!(
                    clip.tl_range.end.cmp_time(&fr25_t(23)).unwrap(),
                    std::cmp::Ordering::Equal
                );
                assert_eq!(
                    clip.src_range.end.cmp_time(&sr48_t(44_160)).unwrap(),
                    std::cmp::Ordering::Equal
                );
            }
            other => panic!("expected Committed clamped trim, got {other:?}"),
        }
    }
}

#[test]
fn apply_bundles_replace_clip_handles_cross_fps_isolated_and_shortage_without_time_error() {
    let base = build_25fps_project_with_30fps_assets();

    // 1. ReplaceClip referencing 30fps (694f) ReferenceIsolated asset -> UnusableOrIsolated
    {
        let mut s = Session::new(base.clone());
        let before = s.clone();
        let (intent, branch, req) = build_replace_pack(
            s.project(),
            "iso_new_id",
            fr25(0, 50),
            "clp_slot_50",
            Some("ast_30_blind_ref"),
            fr25(0, 50),
        );
        let out = s
            .apply_bundles(&intent, &branch, &req)
            .expect("apply_bundles on isolated 30fps asset must return Rejected");
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::UnusableOrIsolated
                );
            }
            other => panic!("expected UnusableOrIsolated, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
    }

    // 2. ReplaceClip with new_asset_id = None where target clip's asset is ReferenceIsolated 30fps -> UnusableOrIsolated
    {
        let mut p = base.clone();
        p.timeline
            .clips
            .iter_mut()
            .find(|c| c.clip_id == "clp_slot_50")
            .unwrap()
            .asset_id = "ast_30_blind_ref".into();
        let mut s = Session::new(p);
        let before = s.clone();
        let (intent, branch, req) = build_replace_pack(
            s.project(),
            "iso_inherited_id",
            fr25(0, 50),
            "clp_slot_50",
            None,
            fr25(0, 50),
        );
        let out = s
            .apply_bundles(&intent, &branch, &req)
            .expect("apply_bundles inheriting isolated 30fps asset must return Rejected");
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::UnusableOrIsolated
                );
            }
            other => panic!("expected UnusableOrIsolated, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
    }

    // 3. ActiveValid 30fps (694f) asset replacing 50f 25fps slot -> Committed
    {
        let mut s = Session::new(base.clone());
        let (intent, branch, req) = build_replace_pack(
            s.project(),
            "ok_30fps",
            fr25(0, 50),
            "clp_slot_50",
            Some("ast_30_active_694f"),
            fr25(0, 50),
        );
        let out = s
            .apply_bundles(&intent, &branch, &req)
            .expect("ActiveValid 30fps asset should commit cleanly");
        match out {
            CommandOutcome::Committed { diff_report, .. } => {
                assert_all_15_invariants_clean(&diff_report);
            }
            other => panic!("expected Committed, got {other:?}"),
        }
    }

    // 4. ActiveValid 30fps (69f = 57.5f at 25fps -> floor 57f) with 58f clip in 60f bundle -> SourceShortage(3)
    {
        let mut s = Session::new(base);
        let before = s.clone();
        let (intent, branch, req) = build_replace_pack(
            s.project(),
            "short_30fps",
            fr25(50, 110),
            "clp_slot_60",
            Some("ast_30_short_69f"),
            fr25(0, 58),
        );
        let out = s
            .apply_bundles(&intent, &branch, &req)
            .expect("short ActiveValid 30fps asset must return SourceShortage");
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::SourceShortage
                );
                assert_eq!(diagnostics[0].detail.shortage_frames, Some(3));
            }
            other => panic!("expected SourceShortage, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
    }
}

#[test]
fn cross_fps_diff_and_native_src_range_regressions() {
    let base = build_25fps_project_with_30fps_assets();

    // 1. ActiveValid 30fps (694f) with non-25fps-aligned src_range.start (10/30s = 1/3s) -> Committed
    {
        let mut s = Session::new(base.clone());
        let out = s
            .execute_manual(ManualCommand::ReplaceSameLength {
                target_clip_id: "clp_slot_50".into(),
                new_clip_id: "clp_ok_30_offset".into(),
                new_asset_id: "ast_30_active_694f".into(),
                new_src_range: fr30(10, 70),
                new_speed: None,
                speed_approved: false,
                new_audio_muted: Some(true),
            })
            .expect("ActiveValid 30fps asset with 30fps offset src_range should commit cleanly");
        match out {
            CommandOutcome::Committed { diff_report, .. } => {
                assert_all_15_invariants_clean(&diff_report);
            }
            other => panic!("expected Committed, got {other:?}"),
        }
    }

    // 2. ActiveValid 30fps (29f) with native 30fps src_range fr30(0, 29) in 50f slot -> SourceShortage(26) + ALT_TAKE
    {
        let mut s = Session::new(base.clone());
        let before = s.clone();
        let out = s
            .execute_manual(ManualCommand::ReplaceSameLength {
                target_clip_id: "clp_slot_50".into(),
                new_clip_id: "clp_short_30_native".into(),
                new_asset_id: "ast_30_short_29f".into(),
                new_src_range: fr30(0, 29),
                new_speed: None,
                speed_approved: false,
                new_audio_muted: Some(true),
            })
            .expect("native 30fps short src_range must return SourceShortage, not TimeError");
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::SourceShortage
                );
                assert_eq!(diagnostics[0].detail.shortage_frames, Some(26));
                assert!(
                    diagnostics[0]
                        .detail
                        .suggested_resolutions
                        .iter()
                        .any(|r| r == "ALT_TAKE:ast_30_active_694f")
                );
            }
            other => panic!("expected SourceShortage, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
    }

    // 3. ApplyBundles ReplaceClip with ActiveValid 30fps (69f) and native fr30(0, 69) in 60f bundle -> SourceShortage(3)
    {
        let mut s = Session::new(base.clone());
        let before = s.clone();
        let (intent, branch, req) = build_replace_pack(
            s.project(),
            "short_30fps_native",
            fr25(50, 110),
            "clp_slot_60",
            Some("ast_30_short_69f"),
            fr30(0, 69),
        );
        let out = s
            .apply_bundles(&intent, &branch, &req)
            .expect("native 30fps short ReplaceClip must return SourceShortage, not TimeError");
        match out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::SourceShortage
                );
                assert_eq!(diagnostics[0].detail.shortage_frames, Some(3));
            }
            other => panic!("expected SourceShortage, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
    }

    // 4. SetClipAudioMix on non-25fps-aligned 48kHz audio clip clp_sfx_48k (23.825f -> floor 23f)
    {
        let mut s = Session::new(base.clone());
        let out = s
            .execute_manual(ManualCommand::SetClipAudioMix {
                clip_id: "clp_sfx_48k".into(),
                gain_milli_db: -3_000,
                muted: false,
                fade_in_frames: 2,
                fade_out_frames: 2,
            })
            .expect("SetClipAudioMix within floored frames of 48kHz clip should commit");
        match out {
            CommandOutcome::Committed { diff_report, .. } => {
                assert_eq!(diff_report.invariants_check.overlap_frames_introduced, 0);
                assert_eq!(diff_report.invariants_check.unusable_take_selected, 0);
            }
            other => panic!("expected Committed on 48kHz SetClipAudioMix, got {other:?}"),
        }

        let before = s.clone();
        let reject_out = s
            .execute_manual(ManualCommand::SetClipAudioMix {
                clip_id: "clp_sfx_48k".into(),
                gain_milli_db: 0,
                muted: false,
                fade_in_frames: 15,
                fade_out_frames: 10,
            })
            .expect("SetClipAudioMix exceeding floored 23f must reject cleanly");
        match reject_out {
            CommandOutcome::Rejected { diagnostics, .. } => {
                assert_eq!(
                    diagnostics[0].diagnostic.primary_code,
                    ConflictCode::GapOrDuration
                );
            }
            other => panic!("expected GapOrDuration, got {other:?}"),
        }
        assert_6state_immutable(&before, &s);
    }

    // 5. diff_projects detects unapproved overlap on non-25fps-aligned 48kHz audio clips without TimeError
    {
        let mut after = base.clone();
        after.timeline.clips.push(make_clip(
            "clp_sfx_overlap",
            "trk_a_sfx",
            "ast_48k_sfx",
            AssetRole::Sfx,
            TimeRange {
                start: sr48_t(0),
                end: sr48_t(19_900),
            },
            TimeRange {
                start: sr48_t(100),
                end: sr48_t(20_000),
            },
        ));
        let report = diff_projects(&base, &after, &[], &[])
            .expect("diff_projects must handle non-fps audio overlaps");
        assert!(report.invariants_check.overlap_frames_introduced > 0);
    }
}
