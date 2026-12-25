use montacut_ir::canon::sha256_hex;
use montacut_ir::model::{
    AssetRole, AssetStatus, AudioLink, Beat, BeatGridStatus, BeatKind, Clip, ClipOrigin, CreatedBy,
    CumulativeProtectedSet, LockCode, LockConstraints, LockEntry, LockScope, LockStrength,
    LockType, MarkerSource, Markers, MediaAsset, MediaKind, OutputPolicy, PoolStatus, Project,
    ProtectedEntry, SCHEMA_VERSION, SegmentTag, Sequence, SequenceKind, SongSection, Subtitle,
    SyncParent, TagTier, TimelineState, Track, TrackKind, Transform, Usability,
};
use montacut_ir::synthetic::fingerprint;
use montacut_ir::time::{Fps, RationalTime, Speed, TimeRange};
use montacut_ir::validate::validate_project;

pub struct SplitMix64(pub u64);

impl SplitMix64 {
    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    }

    pub fn gen_range(&mut self, low: usize, high_inclusive: usize) -> usize {
        if high_inclusive <= low {
            return low;
        }
        low + (self.next_u64() as usize) % (high_inclusive - low + 1)
    }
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

fn synth_sha(label: &str) -> String {
    format!("sha256:{}", sha256_hex(label.as_bytes()))
}

fn default_transform() -> Transform {
    Transform::identity()
}

fn no_sync_parent() -> SyncParent {
    SyncParent {
        parent_clip_id: None,
        offset: t30(0),
    }
}

fn default_audio_link(muted: bool) -> AudioLink {
    AudioLink {
        linked_audio_clip_id: None,
        muted,
        gain_milli_db: 0,
        l_cut_offset: t30(0),
        audio_tail_range: None,
    }
}

/// Generates a deterministic 8-track realistic MV project with `cuts` primary cuts,
/// 20% overlay track coverage, 20% locked segments, SFX, muted BGM, guide tracks, and Korean subs.
pub fn generate_synthetic_project(cuts: usize, seed: u64) -> Result<Project, String> {
    if cuts == 0 {
        return Err("cuts must be >= 1".into());
    }
    let mut rng = SplitMix64(seed ^ (cuts as u64).wrapping_mul(0x9e3779b9));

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
            track_id: "trk_a_mr_guide".into(),
            kind: TrackKind::AudioMrGuide,
            order: 2,
            muted: false,
            solo: false,
            export_enabled: false,
            magnetic_mode: false,
        },
        Track {
            track_id: "trk_a_sfx".into(),
            kind: TrackKind::AudioSfx,
            order: 3,
            muted: false,
            solo: false,
            export_enabled: true,
            magnetic_mode: false,
        },
        Track {
            track_id: "trk_a_bgm".into(),
            kind: TrackKind::AudioBgm,
            order: 4,
            muted: true,
            solo: false,
            export_enabled: false,
            magnetic_mode: false,
        },
        Track {
            track_id: "trk_sub".into(),
            kind: TrackKind::Subtitle,
            order: 5,
            muted: false,
            solo: false,
            export_enabled: true,
            magnetic_mode: false,
        },
        Track {
            track_id: "trk_v1".into(),
            kind: TrackKind::VideoPrimary,
            order: 6,
            muted: false,
            solo: false,
            export_enabled: true,
            magnetic_mode: false,
        },
        Track {
            track_id: "trk_v2".into(),
            kind: TrackKind::VideoOverlay,
            order: 7,
            muted: false,
            solo: false,
            export_enabled: true,
            magnetic_mode: false,
        },
    ];
    assert_eq!(tracks.len(), 8);

    // 1. Cut durations (30..=90 frames each at 30fps)
    let mut cut_ranges = Vec::with_capacity(cuts);
    let mut cursor = 0i64;
    for _ in 0..cuts {
        let len = rng.gen_range(30, 90) as i64;
        cut_ranges.push((cursor, cursor + len));
        cursor += len;
    }
    let total_frames = cursor;
    let audio_samples_total = total_frames * 1600; // 48000 / 30 = 1600 samples per frame

    // 2. Pool of reusable video takes + audio assets + 1 reserve + 1 quarantined
    let take_pool_size = 12usize;
    let mut assets = Vec::new();
    for i in 0..take_pool_size {
        let aid = format!("ast_take_{i:02}");
        let role = match i % 3 {
            0 => AssetRole::Dance,
            1 => AssetRole::Drama,
            _ => AssetRole::Singer1,
        };
        assets.push(MediaAsset {
            asset_id: aid.clone(),
            rel_path: format!("src/{aid}.frames"),
            content_sha256: synth_sha(&aid),
            media_kind: MediaKind::Video,
            role,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 30,
            source_start: t30(0),
            duration: t30(360),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "synthetic_bench".into(),
        });
    }
    assets.push(MediaAsset {
        asset_id: "ast_reserve_alt".into(),
        rel_path: "src/ast_reserve_alt.frames".into(),
        content_sha256: synth_sha("ast_reserve_alt"),
        media_kind: MediaKind::Video,
        role: AssetRole::Dance,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::ReserveUnselected,
        quarantine_reason: None,
        stream_timebase: 30,
        source_start: t30(0),
        duration: t30(240),
        embedded_audio_present: true,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status: AssetStatus::Online,
        rights_note: "synthetic_bench".into(),
    });
    assets.push(MediaAsset {
        asset_id: "ast_master_audio".into(),
        rel_path: "src/ast_master_audio.wav".into(),
        content_sha256: synth_sha("ast_master_audio"),
        media_kind: MediaKind::Audio,
        role: AssetRole::MasterAudio,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::ActiveValid,
        quarantine_reason: None,
        stream_timebase: 48_000,
        source_start: RationalTime::new(0, 48_000, 1),
        duration: RationalTime::new(audio_samples_total, 48_000, 1),
        embedded_audio_present: false,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status: AssetStatus::Online,
        rights_note: "synthetic_bench".into(),
    });
    assets.push(MediaAsset {
        asset_id: "ast_vocal_guide".into(),
        rel_path: "src/ast_vocal_guide.wav".into(),
        content_sha256: synth_sha("ast_vocal_guide"),
        media_kind: MediaKind::Audio,
        role: AssetRole::VocalGuide,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::ActiveValid,
        quarantine_reason: None,
        stream_timebase: 48_000,
        source_start: RationalTime::new(0, 48_000, 1),
        duration: RationalTime::new(audio_samples_total, 48_000, 1),
        embedded_audio_present: false,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status: AssetStatus::Online,
        rights_note: "synthetic_bench".into(),
    });
    assets.push(MediaAsset {
        asset_id: "ast_mr_guide".into(),
        rel_path: "src/ast_mr_guide.wav".into(),
        content_sha256: synth_sha("ast_mr_guide"),
        media_kind: MediaKind::Audio,
        role: AssetRole::MrGuide,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::ActiveValid,
        quarantine_reason: None,
        stream_timebase: 48_000,
        source_start: RationalTime::new(0, 48_000, 1),
        duration: RationalTime::new(audio_samples_total, 48_000, 1),
        embedded_audio_present: false,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status: AssetStatus::Online,
        rights_note: "synthetic_bench".into(),
    });
    assets.push(MediaAsset {
        asset_id: "ast_sfx_hit".into(),
        rel_path: "src/ast_sfx_hit.wav".into(),
        content_sha256: synth_sha("ast_sfx_hit"),
        media_kind: MediaKind::Audio,
        role: AssetRole::Sfx,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::ActiveValid,
        quarantine_reason: None,
        stream_timebase: 48_000,
        source_start: RationalTime::new(0, 48_000, 1),
        duration: RationalTime::new(48_000, 48_000, 1),
        embedded_audio_present: false,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status: AssetStatus::Online,
        rights_note: "synthetic_bench".into(),
    });
    assets.push(MediaAsset {
        asset_id: "ast_bgm_bed".into(),
        rel_path: "src/ast_bgm_bed.wav".into(),
        content_sha256: synth_sha("ast_bgm_bed"),
        media_kind: MediaKind::Audio,
        role: AssetRole::Bgm,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::ActiveValid,
        quarantine_reason: None,
        stream_timebase: 48_000,
        source_start: RationalTime::new(0, 48_000, 1),
        duration: RationalTime::new(audio_samples_total, 48_000, 1),
        embedded_audio_present: false,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status: AssetStatus::Online,
        rights_note: "synthetic_bench".into(),
    });

    // 3. Build clips across trk_v1, trk_v2 (20% overlay), audio tracks, and subtitles
    let mut clips = Vec::new();
    let mut subtitles = Vec::new();
    let mut beats = Vec::new();
    let mut segment_tags = Vec::new();

    clips.push(Clip {
        clip_id: "clp_master_audio".into(),
        track_id: "trk_a_master".into(),
        asset_id: "ast_master_audio".into(),
        src_range: TimeRange {
            start: RationalTime::new(0, 48_000, 1),
            end: RationalTime::new(audio_samples_total, 48_000, 1),
        },
        tl_range: r30(0, total_frames),
        speed: Speed::ONE,
        speed_approved: false,
        freeze_pad_frames: 0,
        freeze_pad_approved: false,
        enabled: true,
        role_hint: Some(AssetRole::MasterAudio),
        sub_role_hint: None,
        transform: default_transform(),
        audio_link: default_audio_link(false),
        transition_in: None,
        transition_out: None,
        speed_ramp: None,
        sync_parent: no_sync_parent(),
        origin: ClipOrigin {
            created_by: CreatedBy::Human,
            created_at_rev: 0,
            split_from_clip_id: None,
        },
        effects: Vec::new(),
    });
    clips.push(Clip {
        clip_id: "clp_vocal_guide".into(),
        track_id: "trk_a_vocal_guide".into(),
        asset_id: "ast_vocal_guide".into(),
        src_range: TimeRange {
            start: RationalTime::new(0, 48_000, 1),
            end: RationalTime::new(audio_samples_total, 48_000, 1),
        },
        tl_range: r30(0, total_frames),
        speed: Speed::ONE,
        speed_approved: false,
        freeze_pad_frames: 0,
        freeze_pad_approved: false,
        enabled: true,
        role_hint: Some(AssetRole::VocalGuide),
        sub_role_hint: None,
        transform: default_transform(),
        audio_link: default_audio_link(false),
        transition_in: None,
        transition_out: None,
        speed_ramp: None,
        sync_parent: no_sync_parent(),
        origin: ClipOrigin {
            created_by: CreatedBy::Human,
            created_at_rev: 0,
            split_from_clip_id: None,
        },
        effects: Vec::new(),
    });
    clips.push(Clip {
        clip_id: "clp_mr_guide".into(),
        track_id: "trk_a_mr_guide".into(),
        asset_id: "ast_mr_guide".into(),
        src_range: TimeRange {
            start: RationalTime::new(0, 48_000, 1),
            end: RationalTime::new(audio_samples_total, 48_000, 1),
        },
        tl_range: r30(0, total_frames),
        speed: Speed::ONE,
        speed_approved: false,
        freeze_pad_frames: 0,
        freeze_pad_approved: false,
        enabled: true,
        role_hint: Some(AssetRole::MrGuide),
        sub_role_hint: None,
        transform: default_transform(),
        audio_link: default_audio_link(false),
        transition_in: None,
        transition_out: None,
        speed_ramp: None,
        sync_parent: no_sync_parent(),
        origin: ClipOrigin {
            created_by: CreatedBy::Human,
            created_at_rev: 0,
            split_from_clip_id: None,
        },
        effects: Vec::new(),
    });

    for (idx, &(s_f, e_f)) in cut_ranges.iter().enumerate() {
        let dur = e_f - s_f;
        let take_idx = idx % take_pool_size;
        let aid = format!("ast_take_{take_idx:02}");
        let src_off = ((idx * 17) % 180) as i64;
        let v1_id = format!("clp_v1_{idx:04}");
        clips.push(Clip {
            clip_id: v1_id.clone(),
            track_id: "trk_v1".into(),
            asset_id: aid.clone(),
            src_range: r30(src_off, src_off + dur),
            tl_range: r30(s_f, e_f),
            speed: Speed::ONE,
            speed_approved: false,
            freeze_pad_frames: 0,
            freeze_pad_approved: false,
            enabled: true,
            role_hint: Some(if take_idx.is_multiple_of(3) {
                AssetRole::Dance
            } else {
                AssetRole::Drama
            }),
            sub_role_hint: None,
            transform: default_transform(),
            audio_link: default_audio_link(true),
            transition_in: None,
            transition_out: None,
            speed_ramp: None,
            sync_parent: no_sync_parent(),
            origin: ClipOrigin {
                created_by: CreatedBy::Human,
                created_at_rev: 0,
                split_from_clip_id: None,
            },
            effects: Vec::new(),
        });

        // 20% overlay cuts on trk_v2 (every 5th cut)
        if idx % 5 == 2 {
            let ov_aid = format!("ast_take_{:02}", (take_idx + 1) % take_pool_size);
            clips.push(Clip {
                clip_id: format!("clp_v2_{idx:04}"),
                track_id: "trk_v2".into(),
                asset_id: ov_aid,
                src_range: r30(0, dur),
                tl_range: r30(s_f, e_f),
                speed: Speed::ONE,
                speed_approved: false,
                freeze_pad_frames: 0,
                freeze_pad_approved: false,
                enabled: true,
                role_hint: Some(AssetRole::Singer1),
                sub_role_hint: None,
                transform: default_transform(),
                audio_link: default_audio_link(true),
                transition_in: None,
                transition_out: None,
                speed_ramp: None,
                sync_parent: no_sync_parent(),
                origin: ClipOrigin {
                    created_by: CreatedBy::Human,
                    created_at_rev: 0,
                    split_from_clip_id: None,
                },
                effects: Vec::new(),
            });
        }

        // Periodic SFX hits every 8th cut (duration 15f = 24000 samples)
        if idx % 8 == 3 && dur >= 15 {
            clips.push(Clip {
                clip_id: format!("clp_sfx_{idx:04}"),
                track_id: "trk_a_sfx".into(),
                asset_id: "ast_sfx_hit".into(),
                src_range: TimeRange {
                    start: RationalTime::new(0, 48_000, 1),
                    end: RationalTime::new(15 * 1600, 48_000, 1),
                },
                tl_range: r30(s_f, s_f + 15),
                speed: Speed::ONE,
                speed_approved: false,
                freeze_pad_frames: 0,
                freeze_pad_approved: false,
                enabled: true,
                role_hint: Some(AssetRole::Sfx),
                sub_role_hint: None,
                transform: default_transform(),
                audio_link: default_audio_link(false),
                transition_in: None,
                transition_out: None,
                speed_ramp: None,
                sync_parent: no_sync_parent(),
                origin: ClipOrigin {
                    created_by: CreatedBy::Human,
                    created_at_rev: 0,
                    split_from_clip_id: None,
                },
                effects: Vec::new(),
            });
        }

        // Korean subtitle every 6th cut
        if idx % 6 == 1 {
            subtitles.push(Subtitle {
                subtitle_id: format!("sub_{idx:04}"),
                track_id: "trk_sub".into(),
                tl_range: r30(s_f, e_f),
                text: format!("합성 테스트 컷 {idx:04} 자막"),
                language: "ko".into(),
                font_sha256: None,
                style: None,
            });
        }

        // Beat cue + tag sample every 4th cut
        if idx % 4 == 0 {
            beats.push(Beat {
                beat_id: format!("beat_{idx:04}"),
                time: t30(s_f),
                bar_index: Some((idx / 4) as i64),
                beat_in_bar: Some(1),
                is_downbeat: Some(true),
                kind: BeatKind::DownbeatGrid,
                source: MarkerSource::Auto,
                human_verified: true,
                cut_intent: true,
            });
            segment_tags.push(SegmentTag {
                tag_id: format!("tag_{idx:04}"),
                asset_id: aid,
                src_range: r30(src_off, src_off + dur),
                role: AssetRole::Dance,
                sub_role: None,
                tier: TagTier::Min,
                category: "choreo".into(),
                value: "chorus".into(),
                confidence_ppm: 950_000,
                usability: Usability::Usable,
                unusable_reason: None,
                evidence_time: t30(src_off + dur / 2),
                human_verified: false,
            });
        }
    }

    // Sort clips lexicographically by clip_id as IR 0.2.1 prefers
    clips.sort_by(|a, b| a.clip_id.cmp(&b.clip_id));

    // 4. Locks: master audio + ~20% locked v1 cuts (starting from idx % 5 == 0, skipping idx 0..=4 if needed so cut 1 is always unlocked for benchmark edits!)
    let mut lock_table = Vec::new();
    let master_lock = LockEntry {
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
        created_by: "human_explicit_lock".into(),
        reason: "bench master lock".into(),
    };
    lock_table.push(master_lock);

    for (idx, &(s_f, e_f)) in cut_ranges.iter().enumerate() {
        // Leave idx 0..=3 unlocked so benchmark manual/apply edits on cut 1 have unlocked neighbors!
        if idx >= 4 && idx % 5 == 4 {
            let cid = format!("clp_v1_{idx:04}");
            lock_table.push(LockEntry {
                lock_id: format!("lck_cut_{idx:04}"),
                lock_code: LockCode::L03,
                lock_type: LockType::VisualSelection,
                strength: LockStrength::HardLock,
                scope: LockScope {
                    track_ids: vec!["trk_v1".into()],
                    clip_ids: vec![cid],
                    tl_range: r30(s_f, e_f),
                    edge_times: vec![t30(s_f), t30(e_f)],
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
                created_by: "human_explicit_lock".into(),
                reason: "bench 20% lock".into(),
            });
        }
    }

    let mut protected_lock_id_set = Vec::with_capacity(lock_table.len());
    let mut cps_entries = Vec::with_capacity(lock_table.len());
    for l in &lock_table {
        protected_lock_id_set.push(l.lock_id.clone());
        cps_entries.push(ProtectedEntry {
            lock_id: l.lock_id.clone(),
            since_rev: 0,
            origin_case: "BENCH".into(),
            strength: l.strength,
            frame_fingerprint: fingerprint(&clips, l),
        });
    }

    let project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: format!("proj_bench_{cuts}cuts_{seed}"),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        assets,
        timeline: TimelineState {
            overlap_mode: false,
            sequence: Sequence {
                sequence_id: format!("seq_bench_{cuts}"),
                name: format!("Bench {cuts} cuts"),
                kind: SequenceKind::Mv,
                width: 1344,
                height: 768,
                fps: Fps { num: 30, den: 1 },
                aspect_ratio: "7:4".into(),
                color_space: "BT.709_SDR".into(),
                audio_sample_rate: 48_000,
                target_duration: t30(total_frames),
                output_policy: OutputPolicy {
                    allowed_audio_roles: vec![AssetRole::MasterAudio, AssetRole::Sfx],
                    embedded_audio_allowed: false,
                },
                origin_binding: None,
                template_version: None,
            },
            tracks,
            clips,
            subtitles,
            markers: Markers {
                beat_grid_status: BeatGridStatus::CompleteFrozen,
                beats,
                song_sections: vec![SongSection {
                    section_id: "sec_full".into(),
                    label: "full".into(),
                    tl_range: r30(0, total_frames),
                    evidence_source: "synthetic_bench".into(),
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
            protected_lock_id_set,
            entries: cps_entries,
        },
        marker_layer: Default::default(),
    };

    let violations = validate_project(&project);
    if !violations.is_empty() {
        return Err(format!(
            "generated {cuts}-cut project failed validation: {:?}",
            &violations[..violations.len().min(5)]
        ));
    }

    Ok(project)
}
