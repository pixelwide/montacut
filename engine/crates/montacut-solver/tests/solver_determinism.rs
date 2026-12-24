use montacut_ir::canon::state_hash;
use montacut_ir::model::{
    AssetRole, AssetStatus, AudioLink, Beat, BeatGridStatus, BeatKind, Clip, ClipOrigin, CreatedBy,
    CumulativeProtectedSet, EditIntent, HypothesisPreset, LockCode, LockConstraints, LockEntry,
    LockScope, LockStrength, LockType, MarkerSource, Markers, MediaAsset, MediaKind,
    MontageRuleset, OutputPolicy, PoolStatus, Project, ProtectedEntry, QuarantineReason,
    SCHEMA_VERSION, SectionRoleRule, SegmentTag, Sequence, SequenceKind, SongSection, SyncParent,
    TagTier, TimelineState, Track, TrackKind, Transform, Usability, VerifiedBy, VocalSyncAnchor,
};
use montacut_ir::synthetic::fingerprint;
use montacut_ir::time::{Fps, Fraction, RationalTime, Speed, TimeRange};
use montacut_ir::validate::validate_project;
use montacut_solver::{
    AbstractHypothesisPlan, IntentPlannerPlugin, PlannerError, SolverOutcomeKind, Stage1Overrides,
    Stage1Summary, prepare_stage1, run_solver_pipeline,
};
use serde_json::Value;
use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;

fn repo_fixture_str(rel: &str) -> String {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let path = manifest_dir
        .join("../../../fixtures/synthetic/exchange")
        .join(rel);
    fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("failed to read fixture {}: {e}", path.display()))
}

fn t30(n: i64) -> RationalTime {
    RationalTime::new(n, 30, 1)
}

fn r30(a: i64, b: i64) -> TimeRange {
    TimeRange {
        start: t30(a),
        end: t30(b),
    }
}

fn sha(tag: &str) -> String {
    format!("sha256:{tag:0<64}")
}

/// Computes all unlocked video ranges on the first Video track (`trk_v1` preferred)
/// that do not overlap any lock in `lock_table`.
fn unlocked_video_ranges_for_project(project: &Project) -> (String, Vec<TimeRange>) {
    let fps = project.timeline.sequence.fps;
    let track_id = project
        .timeline
        .tracks
        .iter()
        .find(|t| t.track_id == "trk_v1")
        .or_else(|| {
            project
                .timeline
                .tracks
                .iter()
                .find(|t| t.kind == TrackKind::VideoPrimary)
        })
        .map(|t| t.track_id.clone())
        .expect("project must have a video track");

    let mut locked: Vec<(i64, i64)> = project
        .lock_table
        .iter()
        .filter(|l| l.scope.track_ids.is_empty() || l.scope.track_ids.contains(&track_id))
        .filter_map(|l| {
            let s = l.scope.tl_range.start.frame_index(fps.num, fps.den).ok()?;
            let e = l.scope.tl_range.end.frame_index(fps.num, fps.den).ok()?;
            (e > s).then_some((s, e))
        })
        .collect();
    locked.sort_unstable();

    let locked_clip_ids: BTreeSet<&str> = project
        .lock_table
        .iter()
        .flat_map(|l| l.scope.clip_ids.iter().map(|s| s.as_str()))
        .collect();

    let mut clips: Vec<&Clip> = project
        .timeline
        .clips
        .iter()
        .filter(|c| c.track_id == track_id)
        .collect();
    clips.sort_by_key(|c| c.tl_range.start.frame_index(fps.num, fps.den).unwrap_or(0));

    let mut ranges = Vec::new();
    for c in clips {
        if locked_clip_ids.contains(c.clip_id.as_str())
            || c.transition_in.is_some()
            || c.transition_out.is_some()
            || c.audio_link.l_cut_offset.num != 0
            || c.speed_ramp.is_some()
        {
            continue;
        }
        let cs = c.tl_range.start.frame_index(fps.num, fps.den).unwrap();
        let ce = c.tl_range.end.frame_index(fps.num, fps.den).unwrap();
        let overlaps_lock = locked.iter().any(|&(ls, le)| ls < ce && cs < le);
        if !overlaps_lock && (ce - cs) >= 8 {
            ranges.push(c.tl_range);
        }
    }
    (track_id, ranges)
}

fn build_synthetic_mv_with_sync_fixture() -> (Project, MontageRuleset, EditIntent) {
    let total_frames = 360i64; // 12s @ 30fps
    let audio_samples = total_frames * 1600;
    let default_audio = |muted: bool| AudioLink {
        linked_audio_clip_id: None,
        muted,
        gain_milli_db: 0,
        l_cut_offset: t30(0),
        audio_tail_range: None,
    };
    let no_sync = SyncParent {
        parent_clip_id: None,
        offset: t30(0),
    };

    let tracks = vec![
        Track {
            track_id: "trk_a_master".into(),
            kind: TrackKind::AudioMaster,
            order: 0,
            muted: false,
            solo: false,
            export_enabled: true,
            magnetic_mode: false,
        },
        Track {
            track_id: "trk_a_vocal_guide".into(),
            kind: TrackKind::AudioVocalGuide,
            order: 1,
            muted: false,
            solo: false,
            export_enabled: false,
            magnetic_mode: false,
        },
        Track {
            track_id: "trk_v1".into(),
            kind: TrackKind::VideoPrimary,
            order: 2,
            muted: false,
            solo: false,
            export_enabled: true,
            magnetic_mode: true,
        },
    ];

    let assets = vec![
        MediaAsset {
            asset_id: "ast_master_audio".into(),
            rel_path: "audio/master.wav".into(),
            content_sha256: sha("astmaster"),
            media_kind: MediaKind::Audio,
            role: AssetRole::MasterAudio,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 48_000,
            source_start: RationalTime::new(0, 48_000, 1),
            duration: RationalTime::new(audio_samples, 48_000, 1),
            embedded_audio_present: false,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "test".into(),
        },
        MediaAsset {
            asset_id: "ast_vocal_guide".into(),
            rel_path: "audio/vocal.wav".into(),
            content_sha256: sha("astvocal"),
            media_kind: MediaKind::Audio,
            role: AssetRole::VocalGuide,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 48_000,
            source_start: RationalTime::new(0, 48_000, 1),
            duration: RationalTime::new(audio_samples, 48_000, 1),
            embedded_audio_present: false,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "test".into(),
        },
        // Intentional index-0 quarantined take so D_beat_role_only falls into quarantine trap
        MediaAsset {
            asset_id: "ast_dance_00_quarantined".into(),
            rel_path: "video/dance_bad.mp4".into(),
            content_sha256: sha("astd00"),
            media_kind: MediaKind::Video,
            role: AssetRole::Dance,
            sub_role: Some("restrained_turn".into()),
            source_part_id: Some("p1".into()),
            pool_status: PoolStatus::UnusableQuarantined,
            quarantine_reason: Some(QuarantineReason::Blur),
            stream_timebase: 30,
            source_start: t30(0),
            duration: t30(240),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "test".into(),
        },
        MediaAsset {
            asset_id: "ast_dance_01".into(),
            rel_path: "video/dance_1.mp4".into(),
            content_sha256: sha("astd01"),
            media_kind: MediaKind::Video,
            role: AssetRole::Dance,
            sub_role: Some("restrained_turn".into()),
            source_part_id: Some("p1".into()),
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 30,
            source_start: t30(0),
            duration: t30(300),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "test".into(),
        },
        MediaAsset {
            asset_id: "ast_dance_02".into(),
            rel_path: "video/dance_2.mp4".into(),
            content_sha256: sha("astd02"),
            media_kind: MediaKind::Video,
            role: AssetRole::Dance,
            sub_role: Some("restrained_turn".into()),
            source_part_id: Some("p1".into()),
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 30,
            source_start: t30(0),
            duration: t30(300),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "test".into(),
        },
        MediaAsset {
            asset_id: "ast_singer_01".into(),
            rel_path: "video/singer_1.mp4".into(),
            content_sha256: sha("asts01"),
            media_kind: MediaKind::Video,
            role: AssetRole::Singer1,
            sub_role: Some("calm".into()),
            source_part_id: Some("p2".into()),
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 30,
            source_start: t30(0),
            duration: t30(300),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "test".into(),
        },
        MediaAsset {
            asset_id: "ast_singer_02".into(),
            rel_path: "video/singer_2.mp4".into(),
            content_sha256: sha("asts02"),
            media_kind: MediaKind::Video,
            role: AssetRole::Singer1,
            sub_role: Some("calm".into()),
            source_part_id: Some("p2".into()),
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 30,
            source_start: t30(0),
            duration: t30(300),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "test".into(),
        },
    ];

    let segment_tags = vec![
        SegmentTag {
            tag_id: "tag_d1_a".into(),
            asset_id: "ast_dance_01".into(),
            src_range: r30(0, 240),
            role: AssetRole::Dance,
            sub_role: Some("restrained_turn".into()),
            tier: TagTier::Min,
            category: "choreo".into(),
            value: "chorus_a".into(),
            confidence_ppm: 950_000,
            usability: Usability::Usable,
            unusable_reason: None,
            evidence_time: t30(120),
            human_verified: true,
        },
        SegmentTag {
            tag_id: "tag_d2_a".into(),
            asset_id: "ast_dance_02".into(),
            src_range: r30(0, 240),
            role: AssetRole::Dance,
            sub_role: Some("restrained_turn".into()),
            tier: TagTier::Min,
            category: "choreo".into(),
            value: "chorus_b".into(),
            confidence_ppm: 910_000,
            usability: Usability::Usable,
            unusable_reason: None,
            evidence_time: t30(120),
            human_verified: false,
        },
        SegmentTag {
            tag_id: "tag_s1_a".into(),
            asset_id: "ast_singer_01".into(),
            src_range: r30(0, 240),
            role: AssetRole::Singer1,
            sub_role: Some("calm".into()),
            tier: TagTier::Min,
            category: "vocal".into(),
            value: "lip".into(),
            confidence_ppm: 970_000,
            usability: Usability::Usable,
            unusable_reason: None,
            evidence_time: t30(100),
            human_verified: true,
        },
        SegmentTag {
            tag_id: "tag_s2_a".into(),
            asset_id: "ast_singer_02".into(),
            src_range: r30(0, 240),
            role: AssetRole::Singer1,
            sub_role: Some("calm".into()),
            tier: TagTier::Min,
            category: "vocal".into(),
            value: "lip_b".into(),
            confidence_ppm: 900_000,
            usability: Usability::Usable,
            unusable_reason: None,
            evidence_time: t30(100),
            human_verified: false,
        },
    ];

    let mut clips = vec![
        Clip {
            clip_id: "clp_master_audio".into(),
            track_id: "trk_a_master".into(),
            asset_id: "ast_master_audio".into(),
            src_range: TimeRange {
                start: RationalTime::new(0, 48_000, 1),
                end: RationalTime::new(audio_samples, 48_000, 1),
            },
            tl_range: r30(0, total_frames),
            speed: Speed::ONE,
            speed_approved: false,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            role_hint: Some(AssetRole::MasterAudio),
            sub_role_hint: None,
            transform: Transform::identity(),
            audio_link: default_audio(false),
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            sync_parent: no_sync.clone(),
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 0,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        },
        Clip {
            clip_id: "clp_vocal_guide".into(),
            track_id: "trk_a_vocal_guide".into(),
            asset_id: "ast_vocal_guide".into(),
            src_range: TimeRange {
                start: RationalTime::new(0, 48_000, 1),
                end: RationalTime::new(audio_samples, 48_000, 1),
            },
            tl_range: r30(0, total_frames),
            speed: Speed::ONE,
            speed_approved: false,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            role_hint: Some(AssetRole::VocalGuide),
            sub_role_hint: None,
            transform: Transform::identity(),
            audio_link: default_audio(false),
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            sync_parent: no_sync.clone(),
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 0,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        },
        // Locked opener [0, 96)
        Clip {
            clip_id: "clp_v1_00".into(),
            track_id: "trk_v1".into(),
            asset_id: "ast_dance_01".into(),
            src_range: r30(0, 96),
            tl_range: r30(0, 96),
            speed: Speed::ONE,
            speed_approved: false,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            role_hint: Some(AssetRole::Dance),
            sub_role_hint: None,
            transform: Transform::identity(),
            audio_link: default_audio(true),
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            sync_parent: no_sync.clone(),
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 0,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        },
        // Unlocked Dance [96, 192)
        Clip {
            clip_id: "clp_v1_01".into(),
            track_id: "trk_v1".into(),
            asset_id: "ast_dance_01".into(),
            src_range: r30(0, 96),
            tl_range: r30(96, 192),
            speed: Speed::ONE,
            speed_approved: false,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            role_hint: Some(AssetRole::Dance),
            sub_role_hint: None,
            transform: Transform::identity(),
            audio_link: default_audio(true),
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            sync_parent: no_sync.clone(),
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 0,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        },
        // Unlocked Singer1 [192, 288)
        Clip {
            clip_id: "clp_v1_02".into(),
            track_id: "trk_v1".into(),
            asset_id: "ast_singer_01".into(),
            src_range: r30(0, 96),
            tl_range: r30(192, 288),
            speed: Speed::ONE,
            speed_approved: false,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            role_hint: Some(AssetRole::Singer1),
            sub_role_hint: None,
            transform: Transform::identity(),
            audio_link: default_audio(true),
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            sync_parent: no_sync.clone(),
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 0,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        },
        // Tail [288, 360)
        Clip {
            clip_id: "clp_v1_03".into(),
            track_id: "trk_v1".into(),
            asset_id: "ast_dance_02".into(),
            src_range: r30(0, 72),
            tl_range: r30(288, 360),
            speed: Speed::ONE,
            speed_approved: false,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            role_hint: Some(AssetRole::Dance),
            sub_role_hint: None,
            transform: Transform::identity(),
            audio_link: default_audio(true),
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            sync_parent: no_sync,
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 0,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        },
    ];
    clips.sort_by(|a, b| a.clip_id.cmp(&b.clip_id));

    let locks = vec![
        LockEntry {
            lock_id: "lck_master_audio".into(),
            lock_code: LockCode::L01,
            lock_type: LockType::TimeContentAbsolute,
            strength: LockStrength::HardLock,
            scope: LockScope {
                track_ids: vec!["trk_a_master".into()],
                clip_ids: vec!["clp_master_audio".into()],
                tl_range: r30(0, total_frames),
                edge_times: vec![t30(0), t30(total_frames)],
            },
            constraints: LockConstraints {
                sync_policy: None,
                anchor_ids: Vec::new(),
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
            created_by: "human".into(),
            reason: "master".into(),
        },
        LockEntry {
            lock_id: "lck_v1_00".into(),
            lock_code: LockCode::L03,
            lock_type: LockType::VisualSelection,
            strength: LockStrength::HardLock,
            scope: LockScope {
                track_ids: vec!["trk_v1".into()],
                clip_ids: vec!["clp_v1_00".into()],
                tl_range: r30(0, 96),
                edge_times: vec![t30(0), t30(96)],
            },
            constraints: LockConstraints {
                sync_policy: None,
                anchor_ids: Vec::new(),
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
            created_by: "human".into(),
            reason: "locked opener".into(),
        },
    ];
    let cps_entries: Vec<ProtectedEntry> = locks
        .iter()
        .map(|l| ProtectedEntry {
            lock_id: l.lock_id.clone(),
            since_rev: 0,
            origin_case: "TEST".into(),
            strength: l.strength,
            frame_fingerprint: fingerprint(&clips, l),
        })
        .collect();

    let project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_u09_det_mv".into(),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        assets,
        timeline: TimelineState {
            overlap_mode: false,
            sequence: Sequence {
                sequence_id: "seq_det".into(),
                name: "Det MV".into(),
                kind: SequenceKind::Mv,
                width: 1344,
                height: 768,
                fps: Fps { num: 30, den: 1 },
                aspect_ratio: "7:4".into(),
                color_space: "BT.709_SDR".into(),
                audio_sample_rate: 48_000,
                target_duration: t30(total_frames),
                output_policy: OutputPolicy {
                    allowed_audio_roles: vec![AssetRole::MasterAudio],
                    embedded_audio_allowed: false,
                },
                origin_binding: None,
                template_version: None,
            },
            tracks,
            clips,
            subtitles: Vec::new(),
            markers: Markers {
                beat_grid_status: BeatGridStatus::CompleteFrozen,
                beats: vec![96, 120, 144, 168, 192, 216, 240, 264, 288]
                    .into_iter()
                    .enumerate()
                    .map(|(i, bf)| Beat {
                        beat_id: format!("beat_{i:02}"),
                        time: t30(bf),
                        bar_index: Some(i as i64 / 4),
                        beat_in_bar: Some((i % 4 + 1) as i64),
                        is_downbeat: Some(i % 2 == 0),
                        kind: BeatKind::DownbeatGrid,
                        source: MarkerSource::Manual,
                        human_verified: true,
                        cut_intent: i % 2 == 0,
                    })
                    .collect(),
                song_sections: vec![SongSection {
                    section_id: "sec_chorus".into(),
                    label: "chorus".into(),
                    tl_range: r30(0, total_frames),
                    evidence_source: "test".into(),
                }],
                vocal_sync_anchors: vec![VocalSyncAnchor {
                    anchor_id: "anc_s1_220".into(),
                    asset_id: "ast_singer_01".into(),
                    // song_time = 220 (28f after clip start 192) -> requires src_start = 10 to put src_time 38 at 220
                    src_time: t30(38),
                    song_time: t30(220),
                    phoneme_or_lyric: "shine".into(),
                    quality_tolerance_frames: 2,
                    verified_by: VerifiedBy::Human,
                    verification_note: "exact sync offset +10f".into(),
                }],
                dialogue_segments: Vec::new(),
                reversal_points: Vec::new(),
                dialogue_pauses: Vec::new(),
            },
        },
        segment_tags,
        lock_table: locks.clone(),
        cumulative_protected_set: CumulativeProtectedSet {
            as_of_rev: 0,
            protected_lock_id_set: locks.iter().map(|l| l.lock_id.clone()).collect(),
            entries: cps_entries,
        },
        marker_layer: Default::default(),
    };
    assert!(
        validate_project(&project).is_empty(),
        "synthetic MV test fixture must validate"
    );

    let ruleset = MontageRuleset {
        ruleset_id: "u09-det-rule".into(),
        version: "0.2".into(),
        section_role_rules: vec![
            SectionRoleRule {
                rule_id: "r_dance".into(),
                section_role: "chorus".into(),
                clip_role: AssetRole::Dance,
                relative_length: Fraction { num: 1, den: 2 },
                alignment: "on_downbeat".into(),
                protection_policy_template: "ai_guard_on_accept".into(),
                style: "restrained_turn".into(),
            },
            SectionRoleRule {
                rule_id: "r_singer".into(),
                section_role: "chorus".into(),
                clip_role: AssetRole::Singer1,
                relative_length: Fraction { num: 1, den: 2 },
                alignment: "after_lyric_end".into(),
                protection_policy_template: "hard_on_explicit_lock".into(),
                style: "calm".into(),
            },
        ],
        hypothesis_presets: vec![
            HypothesisPreset {
                preset_id: "preset_a".into(),
                label: "보컬 앵커 우선".into(),
                rule_ids: vec!["r_dance".into(), "r_singer".into()],
            },
            HypothesisPreset {
                preset_id: "preset_b".into(),
                label: "비트 분할 교차".into(),
                rule_ids: vec!["r_dance".into(), "r_singer".into()],
            },
        ],
        forbidden_conditions: vec!["unusable_take".into()],
        fallback_order: vec!["same_role_other_take".into(), "NEEDS_HUMAN_PICK".into()],
    };

    let intent = EditIntent {
        intent_id: "int_det_mv".into(),
        case_id: "U09-DET-MV".into(),
        base_rev: 0,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![r30(96, 288)],
        allowed_properties: vec![
            "asset_selection".into(),
            "src_range".into(),
            "internal_cuts".into(),
        ],
        respected_locks: locks.into_iter().map(|l| l.lock_id).collect(),
        prompt_summary: "deterministic A/B chorus edit".into(),
        ruleset_version: ruleset.version.clone(),
        requested_by: "test".into(),
    };

    (project, ruleset, intent)
}

#[test]
fn u09_synthetic_mv_100x_determinism_contrast_and_baseline() {
    let (project, ruleset, intent) = build_synthetic_mv_with_sync_fixture();
    let orig_hash = state_hash(&project).unwrap();
    let overrides = Stage1Overrides::default();

    let first = run_solver_pipeline(&project, &intent, &ruleset, None, &overrides, None).unwrap();
    assert_eq!(first.outcome, SolverOutcomeKind::Feasible);
    assert!(!first.project_mutated);
    assert_eq!(first.original_state_hash, orig_hash);
    assert_eq!(state_hash(&project).unwrap(), orig_hash);
    assert!(first.stage3_entered);
    assert_eq!(first.branches.len(), 2);
    assert_eq!(first.branch_verifications.len(), 2);
    assert_ne!(
        first.branch_verifications[0].frame_map_hash,
        first.branch_verifications[1].frame_map_hash,
        "A and B must yield distinct rendered frame_map_hash values"
    );
    for v in &first.branch_verifications {
        assert!(v.all_15_invariants_clean);
        assert!(v.individual_bundle_apply_ok);
    }

    let cmp = first
        .baseline_comparison
        .as_ref()
        .expect("baseline comparison report expected");
    assert!(cmp.ai_beats_baseline, "AI branches must beat D_beat_role_only: {}", cmp.winner_summary);
    assert!(!cmp.d_beat_role_only.feasible, "greedy D_beat_role_only should hit quarantine/sync failures");

    // Verify quarantined index-0 take appears in excluded_sources
    assert!(first
        .excluded_sources
        .iter()
        .any(|e| e.asset_id == "ast_dance_00_quarantined"));

    // Run 99 more times -> 100 identical canonical_sha256 values
    for i in 1..100 {
        let next = run_solver_pipeline(&project, &intent, &ruleset, None, &overrides, None).unwrap();
        assert_eq!(
            next.canonical_sha256, first.canonical_sha256,
            "run {i} canonical_sha256 drifted!"
        );
    }
}

#[test]
fn u09_mv_v0_exchange_fixture_determinism() {
    let project: Project = serde_json::from_str(&repo_fixture_str("mv_v0.project.json")).unwrap();
    let ruleset: MontageRuleset = serde_json::from_str(&repo_fixture_str("ruleset.json")).unwrap();
    let (track_id, unlocked) = unlocked_video_ranges_for_project(&project);
    assert!(!unlocked.is_empty(), "mv_v0 must have at least one unlocked clip");

    let intent = EditIntent {
        intent_id: "int_mv_v0_u09".into(),
        case_id: "U09-MV-V0".into(),
        base_rev: project.current_rev,
        target_tracks: vec![track_id],
        allowed_ranges: vec![unlocked[0]],
        allowed_properties: vec![
            "asset_selection".into(),
            "src_range".into(),
            "internal_cuts".into(),
        ],
        respected_locks: project
            .lock_table
            .iter()
            .map(|l| l.lock_id.clone())
            .collect(),
        prompt_summary: "U09 mv_v0 exchange determinism".into(),
        ruleset_version: ruleset.version.clone(),
        requested_by: "test".into(),
    };

    let overrides = Stage1Overrides::default();
    let first = run_solver_pipeline(&project, &intent, &ruleset, None, &overrides, None).unwrap();
    assert!(!first.project_mutated);
    assert!(
        matches!(
            first.outcome,
            SolverOutcomeKind::Feasible | SolverOutcomeKind::SingleSolution
        ),
        "mv_v0 unlocked edit expected Feasible or SingleSolution, got {:?}",
        first.outcome
    );
    for v in &first.branch_verifications {
        assert!(v.all_15_invariants_clean);
        assert!(v.individual_bundle_apply_ok);
    }
    for _ in 0..20 {
        let r = run_solver_pipeline(&project, &intent, &ruleset, None, &overrides, None).unwrap();
        assert_eq!(r.canonical_sha256, first.canonical_sha256);
    }
}

#[test]
fn u09_shorts_reaction_fixture_determinism() {
    let project: Project = serde_json::from_str(&repo_fixture_str("shorts.project.json")).unwrap();
    let (track_id, unlocked) = unlocked_video_ranges_for_project(&project);
    assert!(
        !unlocked.is_empty(),
        "shorts.project.json must have unlocked reaction/ending clips"
    );

    // Derive ruleset roles matching active online video assets present in shorts.project.json
    let active_roles: Vec<AssetRole> = project
        .assets
        .iter()
        .filter(|a| {
            a.media_kind == MediaKind::Video
                && a.pool_status == PoolStatus::ActiveValid
                && a.status == AssetStatus::Online
        })
        .map(|a| a.role)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    assert!(!active_roles.is_empty());

    let rule_ids: Vec<String> = active_roles
        .iter()
        .enumerate()
        .map(|(i, _)| format!("r_sh_{i}"))
        .collect();
    let section_role_rules: Vec<SectionRoleRule> = active_roles
        .iter()
        .enumerate()
        .map(|(i, role)| SectionRoleRule {
            rule_id: format!("r_sh_{i}"),
            section_role: "reaction".into(),
            clip_role: *role,
            relative_length: Fraction { num: 1, den: 2 },
            alignment: "on_pause_boundary".into(),
            protection_policy_template: "ai_guard_on_accept".into(),
            style: "snappy".into(),
        })
        .collect();

    let ruleset = MontageRuleset {
        ruleset_id: "shorts-u09-rule".into(),
        version: "0.2".into(),
        section_role_rules,
        hypothesis_presets: vec![
            HypothesisPreset {
                preset_id: "sh_snappy".into(),
                label: "스내피 리액션".into(),
                rule_ids: rule_ids.clone(),
            },
            HypothesisPreset {
                preset_id: "sh_hold".into(),
                label: "홀드 대비".into(),
                rule_ids,
            },
        ],
        forbidden_conditions: vec!["unusable_take".into()],
        fallback_order: vec!["same_role_other_take".into()],
    };

    let intent = EditIntent {
        intent_id: "int_shorts_u09".into(),
        case_id: "U09-SHORTS".into(),
        base_rev: project.current_rev,
        target_tracks: vec![track_id],
        allowed_ranges: vec![unlocked[0]],
        allowed_properties: vec![
            "asset_selection".into(),
            "src_range".into(),
            "internal_cuts".into(),
        ],
        respected_locks: project
            .lock_table
            .iter()
            .map(|l| l.lock_id.clone())
            .collect(),
        prompt_summary: "shorts unlocked edit".into(),
        ruleset_version: ruleset.version.clone(),
        requested_by: "test".into(),
    };

    let res1 = run_solver_pipeline(
        &project,
        &intent,
        &ruleset,
        None,
        &Stage1Overrides::default(),
        None,
    )
    .unwrap();
    let res2 = run_solver_pipeline(
        &project,
        &intent,
        &ruleset,
        None,
        &Stage1Overrides::default(),
        None,
    )
    .unwrap();
    assert_eq!(res1.canonical_sha256, res2.canonical_sha256);
    assert!(!res1.project_mutated);
    for v in &res1.branch_verifications {
        assert!(v.all_15_invariants_clean);
    }
}

#[test]
fn u09_stage1_pcm_wav_onset_extraction_when_beat_grid_missing() {
    let (mut project, ruleset, intent) = build_synthetic_mv_with_sync_fixture();
    project.timeline.markers.beat_grid_status = BeatGridStatus::Missing;
    project.timeline.markers.beats.clear();

    // Synthesize a minimal 16-bit mono 48kHz PCM WAV with sharp impulse bursts every 0.5s
    let sample_rate = 48_000u32;
    let total_secs = 4u32;
    let num_samples = (sample_rate * total_secs) as usize;
    let mut samples = vec![0i16; num_samples];
    for burst_sec in [0.5_f64, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5] {
        let idx = (burst_sec * (sample_rate as f64)) as usize;
        for k in 0..800 {
            if idx + k < num_samples {
                samples[idx + k] = if k % 2 == 0 { 24_000 } else { -24_000 };
            }
        }
    }

    let data_bytes = (num_samples * 2) as u32;
    let mut wav = Vec::with_capacity(44 + data_bytes as usize);
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes()); // PCM
    wav.extend_from_slice(&1u16.to_le_bytes()); // mono
    wav.extend_from_slice(&sample_rate.to_le_bytes());
    wav.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    wav.extend_from_slice(&2u16.to_le_bytes());
    wav.extend_from_slice(&16u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_bytes.to_le_bytes());
    for s in samples {
        wav.extend_from_slice(&s.to_le_bytes());
    }

    let wav_path = std::env::temp_dir().join(format!("u09_wav_onset_{}.wav", std::process::id()));
    fs::write(&wav_path, &wav).unwrap();

    let s1 = prepare_stage1(&project, Some(&wav_path), &Stage1Overrides::default()).unwrap();
    let _ = fs::remove_file(&wav_path);

    assert!(s1.wav_beats_generated >= 4, "expected >=4 beats from WAV, got {}", s1.wav_beats_generated);
    assert!(s1.beat_grid_unverified);
    assert_eq!(
        s1.prepared_project.timeline.markers.beat_grid_status,
        BeatGridStatus::PartialCuesOnly
    );

    // Full solver still succeeds deterministically on WAV-bootstrapped beats
    let res = run_solver_pipeline(
        &s1.prepared_project,
        &intent,
        &ruleset,
        None,
        &Stage1Overrides::default(),
        None,
    )
    .unwrap();
    assert_eq!(res.outcome, SolverOutcomeKind::Feasible);
}

#[test]
fn u09_stage2_summary_has_no_timestamps_and_plugin_fallback_works() {
    struct ErrPlugin;
    impl IntentPlannerPlugin for ErrPlugin {
        fn plan_hypotheses(
            &self,
            _intent: &EditIntent,
            _ruleset: &MontageRuleset,
            _summary: &Stage1Summary,
        ) -> Result<Vec<AbstractHypothesisPlan>, PlannerError> {
            Err(PlannerError {
                message: "simulated plugin failure".into(),
            })
        }
    }

    struct EmptySlotPlugin;
    impl IntentPlannerPlugin for EmptySlotPlugin {
        fn plan_hypotheses(
            &self,
            _intent: &EditIntent,
            _ruleset: &MontageRuleset,
            _summary: &Stage1Summary,
        ) -> Result<Vec<AbstractHypothesisPlan>, PlannerError> {
            Ok(vec![AbstractHypothesisPlan {
                hypothesis_id: "BAD".into(),
                label: "bad".into(),
                preset_id: "bad".into(),
                priority_mode: montacut_solver::HypothesisPriorityMode::VocalAnchorPriority,
                slots: Vec::new(),
            }])
        }
    }

    let (project, ruleset, intent) = build_synthetic_mv_with_sync_fixture();
    let s1 = prepare_stage1(&project, None, &Stage1Overrides::default()).unwrap();
    let summary = Stage1Summary::from_stage1(&s1, &intent);
    let summary_json: Value = serde_json::to_value(&summary).unwrap();
    let dumped = summary_json.to_string();
    for forbidden_key in ["tl_range", "src_range", "start_frame", "end_frame", "RationalTime"] {
        assert!(
            !dumped.contains(forbidden_key),
            "Stage1Summary must not expose timestamp field {forbidden_key}"
        );
    }

    let r1 = run_solver_pipeline(
        &project,
        &intent,
        &ruleset,
        None,
        &Stage1Overrides::default(),
        Some(&ErrPlugin),
    )
    .unwrap();
    assert!(r1.planner_fallback_used);
    assert_eq!(r1.outcome, SolverOutcomeKind::Feasible);

    let r2 = run_solver_pipeline(
        &project,
        &intent,
        &ruleset,
        None,
        &Stage1Overrides::default(),
        Some(&EmptySlotPlugin),
    )
    .unwrap();
    assert!(r2.planner_fallback_used);
    assert_eq!(r2.outcome, SolverOutcomeKind::Feasible);
    assert_eq!(r1.canonical_sha256, r2.canonical_sha256);
}
