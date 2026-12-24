use montacut_ir::canon::state_hash;
use montacut_ir::model::{
    AssetRole, AssetStatus, AudioLink, Beat, BeatGridStatus, BeatKind, Clip, ClipOrigin,
    ConflictCode, CreatedBy, CumulativeProtectedSet, EditIntent, HypothesisPreset, LockCode,
    LockConstraints, LockEntry, LockScope, LockStrength, LockType, MarkerSource, Markers,
    MediaAsset, MediaKind, MontageRuleset, OutputPolicy, PoolStatus, Project, ProtectedEntry,
    QuarantineReason, SCHEMA_VERSION, SectionRoleRule, SegmentTag, Sequence, SequenceKind,
    SongSection, SyncParent, TagTier, TimelineState, Track, TrackKind, Transform, Transition,
    TransitionKind, Usability, VerifiedBy, VocalSyncAnchor,
};
use montacut_ir::synthetic::fingerprint;
use montacut_ir::time::{Fps, Fraction, RationalTime, Speed, TimeRange};
use montacut_ir::validate::validate_project;
use montacut_solver::{
    SolverOutcomeKind, Stage1Overrides, report_contains_conflict_code, run_solver_pipeline,
};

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

fn rebuild_cps(project: &mut Project) {
    let mut ids = Vec::new();
    let mut entries = Vec::new();
    for l in &project.lock_table {
        ids.push(l.lock_id.clone());
        entries.push(ProtectedEntry {
            lock_id: l.lock_id.clone(),
            since_rev: 0,
            origin_case: "IMP".into(),
            strength: l.strength,
            frame_fingerprint: fingerprint(&project.timeline.clips, l),
        });
    }
    project.cumulative_protected_set = CumulativeProtectedSet {
        as_of_rev: 0,
        protected_lock_id_set: ids,
        entries,
    };
}

fn base_fixture() -> (Project, MontageRuleset, EditIntent) {
    let total = 288i64;
    let audio_samples = total * 1600;
    let audio_link = |muted: bool| AudioLink {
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
            asset_id: "ast_master".into(),
            rel_path: "audio/master.wav".into(),
            content_sha256: sha("m"),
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
            rights_note: "imp".into(),
        },
        MediaAsset {
            asset_id: "ast_guide".into(),
            rel_path: "audio/guide.wav".into(),
            content_sha256: sha("g"),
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
            rights_note: "imp".into(),
        },
        MediaAsset {
            asset_id: "ast_dance_1".into(),
            rel_path: "video/d1.mp4".into(),
            content_sha256: sha("d1"),
            media_kind: MediaKind::Video,
            role: AssetRole::Dance,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 30,
            source_start: t30(0),
            duration: t30(240),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "imp".into(),
        },
        MediaAsset {
            asset_id: "ast_dance_2".into(),
            rel_path: "video/d2.mp4".into(),
            content_sha256: sha("d2"),
            media_kind: MediaKind::Video,
            role: AssetRole::Dance,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 30,
            source_start: t30(0),
            duration: t30(240),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "imp".into(),
        },
    ];

    let segment_tags = vec![
        SegmentTag {
            tag_id: "t_d1".into(),
            asset_id: "ast_dance_1".into(),
            src_range: r30(0, 240),
            role: AssetRole::Dance,
            sub_role: None,
            tier: TagTier::Min,
            category: "choreo".into(),
            value: "a".into(),
            confidence_ppm: 950_000,
            usability: Usability::Usable,
            unusable_reason: None,
            evidence_time: t30(120),
            human_verified: true,
        },
        SegmentTag {
            tag_id: "t_d2".into(),
            asset_id: "ast_dance_2".into(),
            src_range: r30(0, 240),
            role: AssetRole::Dance,
            sub_role: None,
            tier: TagTier::Min,
            category: "choreo".into(),
            value: "b".into(),
            confidence_ppm: 920_000,
            usability: Usability::Usable,
            unusable_reason: None,
            evidence_time: t30(120),
            human_verified: false,
        },
    ];

    let clips = vec![
        Clip {
            clip_id: "clp_master".into(),
            track_id: "trk_a_master".into(),
            asset_id: "ast_master".into(),
            src_range: TimeRange {
                start: RationalTime::new(0, 48_000, 1),
                end: RationalTime::new(audio_samples, 48_000, 1),
            },
            tl_range: r30(0, total),
            speed: Speed::ONE,
            speed_approved: false,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            role_hint: Some(AssetRole::MasterAudio),
            sub_role_hint: None,
            transform: Transform::identity(),
            audio_link: audio_link(false),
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
            clip_id: "clp_guide".into(),
            track_id: "trk_a_vocal_guide".into(),
            asset_id: "ast_guide".into(),
            src_range: TimeRange {
                start: RationalTime::new(0, 48_000, 1),
                end: RationalTime::new(audio_samples, 48_000, 1),
            },
            tl_range: r30(0, total),
            speed: Speed::ONE,
            speed_approved: false,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            role_hint: Some(AssetRole::VocalGuide),
            sub_role_hint: None,
            transform: Transform::identity(),
            audio_link: audio_link(false),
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
            clip_id: "clp_v1_00".into(),
            track_id: "trk_v1".into(),
            asset_id: "ast_dance_1".into(),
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
            audio_link: audio_link(true),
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
            clip_id: "clp_v1_01".into(),
            track_id: "trk_v1".into(),
            asset_id: "ast_dance_1".into(),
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
            audio_link: audio_link(true),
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
            clip_id: "clp_v1_02".into(),
            track_id: "trk_v1".into(),
            asset_id: "ast_dance_2".into(),
            src_range: r30(0, 96),
            tl_range: r30(192, 288),
            speed: Speed::ONE,
            speed_approved: false,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            role_hint: Some(AssetRole::Dance),
            sub_role_hint: None,
            transform: Transform::identity(),
            audio_link: audio_link(true),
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

    let lock_table = vec![
        LockEntry {
            lock_id: "lck_master".into(),
            lock_code: LockCode::L01,
            lock_type: LockType::TimeContentAbsolute,
            strength: LockStrength::HardLock,
            scope: LockScope {
                track_ids: vec!["trk_a_master".into()],
                clip_ids: vec!["clp_master".into()],
                tl_range: r30(0, total),
                edge_times: vec![t30(0), t30(total)],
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
            lock_id: "lck_hard_00".into(),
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
            reason: "hard lock".into(),
        },
    ];

    let mut project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_imp".into(),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        assets,
        timeline: TimelineState {
            overlap_mode: false,
            sequence: Sequence {
                sequence_id: "seq_imp".into(),
                name: "Imp".into(),
                kind: SequenceKind::Mv,
                width: 1344,
                height: 768,
                fps: Fps { num: 30, den: 1 },
                aspect_ratio: "7:4".into(),
                color_space: "BT.709_SDR".into(),
                audio_sample_rate: 48_000,
                target_duration: t30(total),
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
                beats: vec![96, 144, 192]
                    .into_iter()
                    .enumerate()
                    .map(|(i, bf)| Beat {
                        beat_id: format!("b_{i}"),
                        time: t30(bf),
                        bar_index: Some(0),
                        beat_in_bar: Some((i + 1) as i64),
                        is_downbeat: Some(i == 0),
                        kind: BeatKind::DownbeatGrid,
                        source: MarkerSource::Manual,
                        human_verified: true,
                        cut_intent: true,
                    })
                    .collect(),
                song_sections: vec![SongSection {
                    section_id: "sec".into(),
                    label: "chorus".into(),
                    tl_range: r30(0, total),
                    evidence_source: "imp".into(),
                }],
                vocal_sync_anchors: Vec::new(),
                dialogue_segments: Vec::new(),
                reversal_points: Vec::new(),
                dialogue_pauses: Vec::new(),
            },
        },
        segment_tags,
        lock_table,
        cumulative_protected_set: CumulativeProtectedSet {
            as_of_rev: 0,
            protected_lock_id_set: Vec::new(),
            entries: Vec::new(),
        },
        marker_layer: Default::default(),
    };
    rebuild_cps(&mut project);

    let ruleset = MontageRuleset {
        ruleset_id: "imp-rule".into(),
        version: "0.2".into(),
        section_role_rules: vec![SectionRoleRule {
            rule_id: "r1".into(),
            section_role: "chorus".into(),
            clip_role: AssetRole::Dance,
            relative_length: Fraction { num: 1, den: 4 },
            alignment: "on_downbeat".into(),
            protection_policy_template: "ai_guard_on_accept".into(),
            style: String::new(),
        }],
        hypothesis_presets: vec![HypothesisPreset {
            preset_id: "p1".into(),
            label: "dance".into(),
            rule_ids: vec!["r1".into()],
        }],
        forbidden_conditions: vec!["unusable_take".into()],
        fallback_order: vec!["same_role_other_take".into()],
    };

    let intent = EditIntent {
        intent_id: "int_imp".into(),
        case_id: "IMP".into(),
        base_rev: 0,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![r30(96, 192)],
        allowed_properties: vec!["asset_selection".into(), "src_range".into()],
        respected_locks: vec!["lck_master".into(), "lck_hard_00".into()],
        prompt_summary: "imp test".into(),
        ruleset_version: ruleset.version.clone(),
        requested_by: "test".into(),
    };

    (project, ruleset, intent)
}

fn assert_no_solution(
    name: &str,
    project: &Project,
    ruleset: &MontageRuleset,
    intent: &EditIntent,
    expected_code: ConflictCode,
) {
    let before_hash = state_hash(project).unwrap();
    let res = run_solver_pipeline(
        project,
        intent,
        ruleset,
        None,
        &Stage1Overrides::default(),
        None,
    )
    .unwrap();
    assert_eq!(
        res.outcome, SolverOutcomeKind::NoSolution,
        "{name}: expected NoSolution, got {:?}",
        res.outcome
    );
    assert!(!res.project_mutated, "{name}: project must stay immutable");
    assert_eq!(res.original_state_hash, before_hash, "{name}");
    assert_eq!(state_hash(project).unwrap(), before_hash, "{name}");
    let rep = res.no_solution.as_ref().expect("no_solution report");
    assert!(!rep.project_mutated, "{name}");
    assert_eq!(rep.original_state_hash, before_hash, "{name}");
    assert_eq!(rep.after_state_hash, before_hash, "{name}");
    assert!(
        report_contains_conflict_code(rep, expected_code),
        "{name}: expected conflict code {expected_code:?}, got diagnostics={:?}, excluded={:?}",
        rep.primary_diagnostics,
        rep.excluded_candidates
    );
}

#[test]
fn imp_01_hard_lock_blocks_allowed_range() {
    let (project, ruleset, mut intent) = base_fixture();
    intent.allowed_ranges = vec![r30(0, 96)];
    assert_no_solution("IMP-01", &project, &ruleset, &intent, ConflictCode::LockViolation);
}

#[test]
fn imp_02_ai_guard_lock_blocks_allowed_range() {
    let (mut project, ruleset, intent) = base_fixture();
    project.lock_table.push(LockEntry {
        lock_id: "lck_ai_guard_01".into(),
        lock_code: LockCode::L03,
        lock_type: LockType::VisualSelection,
        strength: LockStrength::AiGuard,
        scope: LockScope {
            track_ids: vec!["trk_v1".into()],
            clip_ids: vec!["clp_v1_01".into()],
            tl_range: r30(96, 192),
            edge_times: vec![t30(96), t30(192)],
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
        created_by: "ai_accept".into(),
        reason: "ai guard".into(),
    });
    rebuild_cps(&mut project);
    assert_no_solution("IMP-02", &project, &ruleset, &intent, ConflictCode::LockViolation);
}

#[test]
fn imp_03_empty_allowed_ranges() {
    let (project, ruleset, mut intent) = base_fixture();
    intent.allowed_ranges.clear();
    assert_no_solution(
        "IMP-03",
        &project,
        &ruleset,
        &intent,
        ConflictCode::BoundaryIntrusion,
    );
}

#[test]
fn imp_04_reversed_allowed_range() {
    let (project, ruleset, mut intent) = base_fixture();
    intent.allowed_ranges = vec![r30(180, 120)];
    assert_no_solution("IMP-04", &project, &ruleset, &intent, ConflictCode::GapOrDuration);
}

#[test]
fn imp_05_allowed_range_exceeds_sequence_duration() {
    let (project, ruleset, mut intent) = base_fixture();
    intent.allowed_ranges = vec![r30(96, 400)];
    assert_no_solution(
        "IMP-05",
        &project,
        &ruleset,
        &intent,
        ConflictCode::BoundaryIntrusion,
    );
}

#[test]
fn imp_06_empty_target_tracks() {
    let (project, ruleset, mut intent) = base_fixture();
    intent.target_tracks.clear();
    assert_no_solution("IMP-06", &project, &ruleset, &intent, ConflictCode::GapOrDuration);
}

#[test]
fn imp_07_target_master_or_guide_audio_track_rejected() {
    let (project, ruleset, mut intent) = base_fixture();
    intent.target_tracks = vec!["trk_a_master".into()];
    assert_no_solution(
        "IMP-07",
        &project,
        &ruleset,
        &intent,
        ConflictCode::GuideAudioLeak,
    );
}

#[test]
fn imp_08_all_candidates_quarantined() {
    let (mut project, ruleset, intent) = base_fixture();
    for a in &mut project.assets {
        if a.media_kind == MediaKind::Video {
            a.pool_status = PoolStatus::UnusableQuarantined;
            a.quarantine_reason = Some(QuarantineReason::Other);
        }
    }
    assert_no_solution(
        "IMP-08",
        &project,
        &ruleset,
        &intent,
        ConflictCode::UnusableOrIsolated,
    );
}

#[test]
fn imp_09_all_candidates_offline() {
    let (mut project, ruleset, intent) = base_fixture();
    for a in &mut project.assets {
        if a.media_kind == MediaKind::Video {
            a.status = AssetStatus::Offline;
        }
    }
    assert_no_solution(
        "IMP-09",
        &project,
        &ruleset,
        &intent,
        ConflictCode::AssetOffline,
    );
}

#[test]
fn imp_10_all_segment_tags_explicitly_unusable() {
    let (mut project, ruleset, intent) = base_fixture();
    for tag in &mut project.segment_tags {
        tag.usability = Usability::Unusable;
        tag.unusable_reason = Some(QuarantineReason::Blur);
    }
    assert_no_solution(
        "IMP-10",
        &project,
        &ruleset,
        &intent,
        ConflictCode::UnusableOrIsolated,
    );
}

#[test]
fn imp_11_source_duration_shortage() {
    let (mut project, ruleset, intent) = base_fixture();
    for tag in &mut project.segment_tags {
        tag.src_range = r30(0, 40);
    }
    for a in &mut project.assets {
        if a.media_kind == MediaKind::Video {
            a.duration = t30(40);
        }
    }
    assert_no_solution(
        "IMP-11",
        &project,
        &ruleset,
        &intent,
        ConflictCode::SourceShortage,
    );
}

#[test]
fn imp_12_vocal_sync_anchor_out_of_source_bounds_sync_drift() {
    let (mut project, ruleset, intent) = base_fixture();
    // Retain only ast_dance_1 with a 120f tag, but require Human VocalSyncAnchor src_time=210 aligned to song_time=120 inside [96,192)
    project.assets.retain(|a| a.asset_id != "ast_dance_2");
    project.segment_tags.retain(|t| t.asset_id == "ast_dance_1");
    project.segment_tags[0].src_range = r30(0, 120);
    project.timeline.markers.vocal_sync_anchors = vec![VocalSyncAnchor {
        anchor_id: "anc_oob".into(),
        asset_id: "ast_dance_1".into(),
        src_time: t30(210),
        song_time: t30(120),
        phoneme_or_lyric: "ah".into(),
        quality_tolerance_frames: 2,
        verified_by: VerifiedBy::Human,
        verification_note: "anchor src_time exceeds usable segment".into(),
    }];
    assert_no_solution("IMP-12", &project, &ruleset, &intent, ConflictCode::SyncDrift);
}

#[test]
fn imp_13_conflicting_human_lip_sync_anchors_on_single_take() {
    let (mut project, ruleset, intent) = base_fixture();
    project.assets.retain(|a| a.asset_id != "ast_dance_2");
    project.segment_tags.retain(|t| t.asset_id == "ast_dance_1");
    project.timeline.markers.vocal_sync_anchors = vec![
        VocalSyncAnchor {
            anchor_id: "anc_1".into(),
            asset_id: "ast_dance_1".into(),
            src_time: t30(20),
            song_time: t30(110),
            phoneme_or_lyric: "la".into(),
            quality_tolerance_frames: 1,
            verified_by: VerifiedBy::Human,
            verification_note: "anchor 1".into(),
        },
        VocalSyncAnchor {
            anchor_id: "anc_2".into(),
            asset_id: "ast_dance_1".into(),
            src_time: t30(90),
            song_time: t30(140),
            phoneme_or_lyric: "ra".into(),
            quality_tolerance_frames: 1,
            verified_by: VerifiedBy::Human,
            verification_note: "incompatible anchor 2".into(),
        },
    ];
    assert_no_solution("IMP-13", &project, &ruleset, &intent, ConflictCode::SyncDrift);
}

#[test]
fn imp_14_unconfirmed_flash_frame_range() {
    let (project, ruleset, mut intent) = base_fixture();
    intent.allowed_ranges = vec![r30(96, 99)]; // 3 frames <= 3 without flash_frames permission
    assert_no_solution("IMP-14", &project, &ruleset, &intent, ConflictCode::FlashFrame);
}

#[test]
fn imp_15_split_creates_3f_flash_remainder() {
    let (project, ruleset, mut intent) = base_fixture();
    // clp_v1_01 is [96, 192); range [99, 192) leaves a 3f remainder [96, 99) on clp_v1_01
    intent.allowed_ranges = vec![r30(99, 192)];
    assert_no_solution("IMP-15", &project, &ruleset, &intent, ConflictCode::FlashFrame);
}

#[test]
fn imp_16_adjacent_transition_lock_boundary_intrusion() {
    let (mut project, ruleset, intent) = base_fixture();
    let c1 = project
        .timeline
        .clips
        .iter_mut()
        .find(|c| c.clip_id == "clp_v1_01")
        .unwrap();
    // clp_v1_01 starts at 96 where lck_hard_00 ([0, 96)) has guard_adjacent_transition = true
    c1.transition_in = Some(Transition {
        kind: TransitionKind::Dissolve,
        duration: t30(4),
        spans_adjacent_frames: 2,
        approved: true,
    });
    assert_no_solution(
        "IMP-16",
        &project,
        &ruleset,
        &intent,
        ConflictCode::BoundaryIntrusion,
    );
}

#[test]
fn imp_17_ruleset_lint_failed_never_enters_stage3() {
    let (project, mut ruleset, intent) = base_fixture();
    ruleset.forbidden_conditions.clear();
    let before_hash = state_hash(&project).unwrap();
    let res = run_solver_pipeline(
        &project,
        &intent,
        &ruleset,
        None,
        &Stage1Overrides::default(),
        None,
    )
    .unwrap();
    assert_eq!(res.outcome, SolverOutcomeKind::RulesetLintFailed);
    assert!(!res.stage3_entered, "IMP-17 must block before Stage 3");
    assert!(!res.ruleset_diagnostics.is_empty());
    assert!(!res.project_mutated);
    assert_eq!(res.original_state_hash, before_hash);
}

#[test]
fn imp_18_cumulative_protected_clip_preserve_clip_id_blocks_partial_edit() {
    let (mut project, ruleset, mut intent) = base_fixture();
    project.lock_table.push(LockEntry {
        lock_id: "lck_cps_v1_01".into(),
        lock_code: LockCode::L03,
        lock_type: LockType::VisualSelection,
        strength: LockStrength::HardLock,
        scope: LockScope {
            track_ids: vec!["trk_v1".into()],
            clip_ids: vec!["clp_v1_01".into()],
            // Even if lock tl_range only marks [96, 120), preserve_clip_id protects clp_v1_01 [96, 192)
            tl_range: r30(96, 120),
            edge_times: vec![t30(96), t30(120)],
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
        created_by: "cps".into(),
        reason: "preserve clip id".into(),
    });
    rebuild_cps(&mut project);
    intent.allowed_ranges = vec![r30(120, 192)];
    assert_no_solution("IMP-18", &project, &ruleset, &intent, ConflictCode::LockViolation);
}

#[test]
fn imp_19_stale_revision_rejected() {
    let (mut project, ruleset, mut intent) = base_fixture();
    project.current_rev = 5;
    intent.base_rev = 4;
    assert_no_solution(
        "IMP-19",
        &project,
        &ruleset,
        &intent,
        ConflictCode::StaleRevision,
    );
}

#[test]
fn imp_20_single_feasible_solution_reports_blockers_without_fake_second_branch() {
    let (mut project, ruleset, mut intent) = base_fixture();
    // Restrict eligible pool to 1 take of exact slot length 96f, and disable internal_cuts.
    // Rebind out-of-range clip clp_v1_02 from removed ast_dance_2 to ast_dance_1 so the project
    // remains IR-valid (otherwise DiffEngine always flags unusable_take_selected=1 outside allowed_ranges).
    project.assets.retain(|a| a.asset_id != "ast_dance_2");
    for c in &mut project.timeline.clips {
        if c.asset_id == "ast_dance_2" {
            c.asset_id = "ast_dance_1".into();
        }
    }
    project.segment_tags.retain(|t| t.asset_id == "ast_dance_1");
    project.segment_tags[0].src_range = r30(0, 96);
    for a in &mut project.assets {
        if a.asset_id == "ast_dance_1" {
            a.duration = t30(96);
        }
    }
    rebuild_cps(&mut project);
    assert!(
        validate_project(&project).is_empty(),
        "IMP-20 input project must be IR-valid"
    );
    intent.allowed_properties = vec!["asset_selection".into()];

    let before_hash = state_hash(&project).unwrap();
    let res = run_solver_pipeline(
        &project,
        &intent,
        &ruleset,
        None,
        &Stage1Overrides::default(),
        None,
    )
    .unwrap();
    assert_eq!(res.outcome, SolverOutcomeKind::SingleSolution);
    assert_eq!(res.branches.len(), 1);
    assert_eq!(res.branch_verifications.len(), 1);
    assert!(res.branch_verifications[0].all_15_invariants_clean);
    assert!(
        !res.single_solution_blockers.is_empty(),
        "IMP-20 must explain why 2nd contrasting branch is blocked"
    );
    assert!(!res.project_mutated);
    assert_eq!(res.original_state_hash, before_hash);
}
