//! Deterministic 500-asset pool synthetic project builder and Stage 1+2 / Stage 1+2+3
//! latency percentile benchmark (`p50`, `p95`, `p99`, `max`).
//!
//! `std::time::Instant` is isolated solely inside this benchmark measurement module;
//! `montacut-solver` core stages never consult any wall clock.

use montacut_ir::canon::sha256_hex;
use montacut_ir::model::{
    AssetRole, AssetStatus, AudioLink, Beat, BeatGridStatus, BeatKind, Clip, ClipOrigin, CreatedBy,
    CumulativeProtectedSet, EditIntent, HypothesisPreset, LockCode, LockConstraints, LockEntry,
    LockScope, LockStrength, LockType, MarkerSource, Markers, MediaAsset, MediaKind,
    MontageRuleset, OutputPolicy, PoolStatus, Project, ProtectedEntry, QuarantineReason,
    SCHEMA_VERSION, SectionRoleRule, SegmentTag, Sequence, SequenceKind, SongSection, SyncParent,
    TagTier, TimelineState, Track, TrackKind, Transform, Usability,
};
use montacut_ir::synthetic::fingerprint;
use montacut_ir::time::{Fps, Fraction, RationalTime, Speed, TimeRange};
use montacut_ir::validate::validate_project;
use serde::{Deserialize, Serialize};
use std::time::Instant;

use crate::stage1::{Stage1Overrides, prepare_stage1};
use crate::stage2::{Stage2Outcome, plan_stage2};
use crate::stage3::{DEFAULT_SEARCH_NODE_BUDGET, Stage3Outcome, solve_stage3};
use crate::{SolverError, Stage1Summary};

pub const DEFAULT_RULESET_TARGET_P95_MS: u64 = 100;
pub const DEFAULT_SEARCH_TARGET_P95_MS: u64 = 500;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LatencySummary {
    pub repeat: usize,
    pub min_ms_thousandths: u64,
    pub p50_ms_thousandths: u64,
    pub p95_ms_thousandths: u64,
    pub p99_ms_thousandths: u64,
    pub max_ms_thousandths: u64,
    pub target_p95_ms: u64,
    pub passed_target: bool,
    pub samples_ms_thousandths: Vec<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BenchReport {
    pub machine_id: String,
    pub seed: u64,
    pub asset_count: usize,
    pub tag_count: usize,
    pub track_count: usize,
    pub lock_count: usize,
    pub feasible_runs: usize,
    pub distinct_branch_a_hashes: usize,
    pub ruleset_only: LatencySummary,
    pub full_search: LatencySummary,
    pub summary_stage1: Stage1Summary,
    pub overall_pass: bool,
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

struct SplitMix64(u64);

impl SplitMix64 {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    }
}

/// Generates a deterministic 500-asset, 1,500-tag, 8-track, 20-lock project
/// paired with a portable `MontageRuleset` and a chorus `EditIntent`.
pub fn build_synthetic_500_pool_project(
    pool_size: usize,
    seed: u64,
) -> Result<(Project, MontageRuleset, EditIntent), SolverError> {
    if pool_size < 10 {
        return Err(SolverError::InvalidInput(
            "pool_size must be >= 10 for benchmark".into(),
        ));
    }

    let mut rng = SplitMix64(seed ^ (pool_size as u64).wrapping_mul(0x517cc1b727220a95));
    let total_frames = 2400i64; // 80s @ 30fps
    let audio_samples_total = total_frames * 1600; // 48kHz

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
            track_id: "trk_v1".into(),
            kind: TrackKind::VideoPrimary,
            order: 3,
            muted: false,
            solo: false,
            export_enabled: true,
            magnetic_mode: true,
        },
        Track {
            track_id: "trk_v2".into(),
            kind: TrackKind::VideoOverlay,
            order: 4,
            muted: false,
            solo: false,
            export_enabled: true,
            magnetic_mode: false,
        },
        Track {
            track_id: "trk_a_sfx".into(),
            kind: TrackKind::AudioSfx,
            order: 5,
            muted: false,
            solo: false,
            export_enabled: true,
            magnetic_mode: false,
        },
        Track {
            track_id: "trk_a_bgm".into(),
            kind: TrackKind::AudioBgm,
            order: 6,
            muted: true,
            solo: false,
            export_enabled: false,
            magnetic_mode: false,
        },
        Track {
            track_id: "trk_sub".into(),
            kind: TrackKind::Subtitle,
            order: 7,
            muted: false,
            solo: false,
            export_enabled: true,
            magnetic_mode: false,
        },
    ];

    // 3 fixed audio assets + (pool_size - 3) video assets = exact `pool_size` assets
    // and exact `pool_size * 3` SegmentTags (e.g. 500 assets & 1,500 tags).
    let mut assets = Vec::with_capacity(pool_size);
    let mut segment_tags = Vec::with_capacity(pool_size * 3);

    assets.push(MediaAsset {
        asset_id: "ast_master_audio".into(),
        rel_path: "audio/master.wav".into(),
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
        rights_note: "bench".into(),
    });
    assets.push(MediaAsset {
        asset_id: "ast_vocal_guide".into(),
        rel_path: "audio/vocal_guide.wav".into(),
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
        rights_note: "bench".into(),
    });
    assets.push(MediaAsset {
        asset_id: "ast_mr_guide".into(),
        rel_path: "audio/mr_guide.wav".into(),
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
        rights_note: "bench".into(),
    });

    // Give the 3 audio assets 3 reference tags each (=9 tags) so total tags == pool_size * 3.
    for aid in ["ast_master_audio", "ast_vocal_guide", "ast_mr_guide"] {
        for j in 0..3usize {
            let role = match aid {
                "ast_master_audio" => AssetRole::MasterAudio,
                "ast_vocal_guide" => AssetRole::VocalGuide,
                _ => AssetRole::MrGuide,
            };
            segment_tags.push(SegmentTag {
                tag_id: format!("tag_{aid}_{j}"),
                asset_id: aid.into(),
                src_range: r30((j as i64) * 120, (j as i64) * 120 + 120),
                role,
                sub_role: None,
                tier: TagTier::Min,
                category: "audio".into(),
                value: "stem".into(),
                confidence_ppm: 990_000,
                usability: Usability::Usable,
                unusable_reason: None,
                evidence_time: t30((j as i64) * 120 + 60),
                human_verified: true,
            });
        }
    }

    let video_count = pool_size - 3;
    for i in 0..video_count {
        let aid = format!("ast_pool_{i:04}");
        let role = match i % 5 {
            0 | 1 => AssetRole::Dance,
            2 => AssetRole::Singer1,
            3 => AssetRole::Singer2,
            _ => AssetRole::Drama,
        };
        let quarantined = i >= 20 && i % 25 == 24;
        let pool_status = if quarantined {
            PoolStatus::UnusableQuarantined
        } else {
            PoolStatus::ActiveValid
        };
        let duration_frames = 360 + ((rng.next_u64() % 180) as i64);

        assets.push(MediaAsset {
            asset_id: aid.clone(),
            rel_path: format!("video/{aid}.mp4"),
            content_sha256: synth_sha(&aid),
            media_kind: MediaKind::Video,
            role,
            sub_role: if i % 2 == 0 {
                Some("restrained_turn".into())
            } else {
                Some("calm".into())
            },
            source_part_id: Some(format!("part_{:02}", i % 8)),
            pool_status,
            quarantine_reason: quarantined.then_some(QuarantineReason::Artifact),
            stream_timebase: 30,
            source_start: t30(0),
            duration: t30(duration_frames),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "bench".into(),
        });

        for j in 0..3usize {
            let seg_len = duration_frames / 3;
            let ss = (j as i64) * seg_len;
            let se = ss + seg_len;
            let tag_unusable = quarantined || (i >= 20 && i % 17 == 16 && j == 2);
            segment_tags.push(SegmentTag {
                tag_id: format!("tag_{i:04}_{j}"),
                asset_id: aid.clone(),
                src_range: r30(ss, se),
                role,
                sub_role: if i % 2 == 0 {
                    Some("restrained_turn".into())
                } else {
                    Some("calm".into())
                },
                tier: if j == 0 { TagTier::Min } else { TagTier::Extended },
                category: "chorus".into(),
                value: format!("opt_{j}"),
                confidence_ppm: 920_000 - ((j as i64) * 40_000),
                usability: if tag_unusable {
                    Usability::Unusable
                } else {
                    Usability::Usable
                },
                unusable_reason: tag_unusable.then_some(QuarantineReason::Other),
                evidence_time: t30(ss + seg_len / 2),
                human_verified: i < 16 && j == 0,
            });
        }
    }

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

    // Audio clips + 25 contiguous video cuts on trk_v1 (each 96 frames = 2400f total).
    // Cut 0 ([0,96))..Cut 24 ([2304,2400)); cut 2 ([192,288)) & cut 3 ([288,384)) stay UNLOCKED for edit intent.
    let mut clips = vec![
        Clip {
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
    ];

    let num_v1_cuts = 25usize;
    let cut_len = total_frames / (num_v1_cuts as i64); // 96f
    let mut beats = Vec::new();
    for i in 0..num_v1_cuts {
        let s = (i as i64) * cut_len;
        let e = s + cut_len;
        let aid = format!("ast_pool_{:04}", i % 10);
        clips.push(Clip {
            clip_id: format!("clp_v1_{i:04}"),
            track_id: "trk_v1".into(),
            asset_id: aid,
            src_range: r30(0, cut_len),
            tl_range: r30(s, e),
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
        });
        // Add 24-frame beat grid ticks inside each cut (0, 24, 48, 72)
        for sub in 0..4i64 {
            let bf = s + sub * 24;
            beats.push(Beat {
                beat_id: format!("beat_{i:02}_{sub}"),
                time: t30(bf),
                bar_index: Some(i as i64),
                beat_in_bar: Some(sub + 1),
                is_downbeat: Some(sub == 0),
                kind: if sub == 0 {
                    BeatKind::DownbeatGrid
                } else {
                    BeatKind::ChoreoCue
                },
                source: MarkerSource::Manual,
                human_verified: true,
                cut_intent: sub == 0 || sub == 2,
            });
        }
    }

    clips.sort_by(|a, b| a.clip_id.cmp(&b.clip_id));

    // Exact 20 locks: 1 master audio lock + 19 HardLocks on trk_v1 cuts (leaving cuts 1..=3 unlocked)
    let mut lock_table = Vec::with_capacity(20);
    lock_table.push(LockEntry {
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
        created_by: "bench".into(),
        reason: "master audio lock".into(),
    });

    // Lock cut 0 and cuts 7..25 (1 + 18 = 19 clip locks -> total 20 locks)
    let mut locked_cut_indices = vec![0usize];
    locked_cut_indices.extend(7..25);
    for idx in locked_cut_indices {
        let s = (idx as i64) * cut_len;
        let e = s + cut_len;
        let cid = format!("clp_v1_{idx:04}");
        lock_table.push(LockEntry {
            lock_id: format!("lck_v1_{idx:04}"),
            lock_code: LockCode::L03,
            lock_type: LockType::VisualSelection,
            strength: LockStrength::HardLock,
            scope: LockScope {
                track_ids: vec!["trk_v1".into()],
                clip_ids: vec![cid],
                tl_range: r30(s, e),
                edge_times: vec![t30(s), t30(e)],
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
            created_by: "bench".into(),
            reason: "locked reference cut".into(),
        });
    }

    let protected_lock_id_set: Vec<String> = lock_table.iter().map(|l| l.lock_id.clone()).collect();
    let entries: Vec<ProtectedEntry> = lock_table
        .iter()
        .map(|l| ProtectedEntry {
            lock_id: l.lock_id.clone(),
            since_rev: 0,
            origin_case: "BENCH-500".into(),
            strength: l.strength,
            frame_fingerprint: fingerprint(&clips, l),
        })
        .collect();

    let project = Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: format!("proj_u09_bench_{pool_size}_{seed}"),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        marker_layer: Default::default(),
        assets,
        timeline: TimelineState {
            overlap_mode: false,
            sequence: Sequence {
                sequence_id: "seq_bench_500".into(),
                name: "U09 500-Asset Pool Bench".into(),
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
            subtitles: Vec::new(),
            markers: Markers {
                beat_grid_status: BeatGridStatus::CompleteFrozen,
                beats,
                song_sections: vec![SongSection {
                    section_id: "sec_chorus".into(),
                    label: "chorus".into(),
                    tl_range: r30(0, total_frames),
                    evidence_source: "bench_500".into(),
                }],
                vocal_sync_anchors: Vec::new(),
                dialogue_segments: Vec::new(),
                reversal_points: Vec::new(),
                dialogue_pauses: Vec::new(),
            },
        },
        segment_tags,
        lock_table: lock_table.clone(),
        cumulative_protected_set: CumulativeProtectedSet {
            as_of_rev: 0,
            protected_lock_id_set,
            entries,
        },
    };

    let violations = validate_project(&project);
    if !violations.is_empty() {
        return Err(SolverError::InvalidInput(format!(
            "500-pool project failed validation: {:?}",
            &violations[..violations.len().min(3)]
        )));
    }

    let ruleset = MontageRuleset {
        ruleset_id: "bench-500-ruleset".into(),
        version: "0.2".into(),
        section_role_rules: vec![
            SectionRoleRule {
                rule_id: "rule_chorus_dance".into(),
                section_role: "chorus".into(),
                clip_role: AssetRole::Dance,
                relative_length: Fraction { num: 1, den: 4 },
                alignment: "on_downbeat".into(),
                protection_policy_template: "ai_guard_on_accept".into(),
                style: "restrained_turn".into(),
            },
            SectionRoleRule {
                rule_id: "rule_chorus_singer1".into(),
                section_role: "chorus".into(),
                clip_role: AssetRole::Singer1,
                relative_length: Fraction { num: 1, den: 8 },
                alignment: "on_choreo_cue".into(),
                protection_policy_template: "hard_on_explicit_lock".into(),
                style: "calm".into(),
            },
        ],
        hypothesis_presets: vec![
            HypothesisPreset {
                preset_id: "preset_a".into(),
                label: "안정 동작 우선".into(),
                rule_ids: vec!["rule_chorus_dance".into()],
            },
            HypothesisPreset {
                preset_id: "preset_b".into(),
                label: "비트 교차 대비".into(),
                rule_ids: vec!["rule_chorus_dance".into(), "rule_chorus_singer1".into()],
            },
        ],
        forbidden_conditions: vec!["unusable_take".into(), "quarantined_asset".into()],
        fallback_order: vec!["same_role_other_take".into(), "NEEDS_HUMAN_PICK".into()],
    };

    // Unlocked span cuts 2 & 3 -> [192, 384)
    let intent = EditIntent {
        intent_id: format!("int_bench_{pool_size}"),
        case_id: "U09-BENCH-500".into(),
        base_rev: 0,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![r30(cut_len * 2, cut_len * 4)],
        allowed_properties: vec![
            "asset_selection".into(),
            "src_range".into(),
            "internal_cuts".into(),
        ],
        respected_locks: lock_table.into_iter().map(|l| l.lock_id).collect(),
        prompt_summary: "500-asset chorus solve latency benchmark".into(),
        ruleset_version: ruleset.version.clone(),
        requested_by: "bench".into(),
    };

    Ok((project, ruleset, intent))
}

fn summarize_samples(mut samples: Vec<u64>, target_p95_ms: u64) -> LatencySummary {
    let repeat = samples.len();
    let unsorted = samples.clone();
    samples.sort_unstable();
    let pct = |p: usize| -> u64 {
        if samples.is_empty() {
            return 0;
        }
        let idx = ((p * samples.len() + 99) / 100)
            .saturating_sub(1)
            .min(samples.len() - 1);
        samples[idx]
    };
    let p95 = pct(95);
    LatencySummary {
        repeat,
        min_ms_thousandths: *samples.first().unwrap_or(&0),
        p50_ms_thousandths: pct(50),
        p95_ms_thousandths: p95,
        p99_ms_thousandths: pct(99),
        max_ms_thousandths: *samples.last().unwrap_or(&0),
        target_p95_ms,
        passed_target: p95 <= target_p95_ms * 1_000,
        samples_ms_thousandths: unsorted,
    }
}

pub fn run_benchmark(
    pool_size: usize,
    repeat: usize,
    seed: u64,
    machine_id: &str,
) -> Result<BenchReport, SolverError> {
    if repeat == 0 {
        return Err(SolverError::InvalidInput("repeat must be >= 1".into()));
    }
    let (project, ruleset, intent) = build_synthetic_500_pool_project(pool_size, seed)?;
    let overrides = Stage1Overrides::default();

    let mut ruleset_samples = Vec::with_capacity(repeat);
    let mut full_samples = Vec::with_capacity(repeat);
    let mut feasible_runs = 0usize;
    let mut distinct_hashes = std::collections::BTreeSet::new();
    let mut last_summary = None;

    for _ in 0..repeat {
        let t0 = Instant::now();
        let s1 = prepare_stage1(&project, None, &overrides)?;
        let s2 = plan_stage2(&s1, &intent, &ruleset, None);
        let dt_ruleset = t0.elapsed().as_micros() as u64; // 1us = 1/1000 ms = ms_thousandths!
        ruleset_samples.push(dt_ruleset);

        let plans = match s2 {
            Stage2Outcome::Planned { summary, plans, .. } => {
                last_summary = Some(summary);
                plans
            }
            Stage2Outcome::LintFailed { diagnostics } => {
                return Err(SolverError::InvalidInput(format!(
                    "bench ruleset lint failed: {diagnostics:?}"
                )));
            }
        };

        let s3 = solve_stage3(&s1, &intent, &plans, DEFAULT_SEARCH_NODE_BUDGET)?;
        let dt_full = t0.elapsed().as_micros() as u64;
        full_samples.push(dt_full);

        if let Stage3Outcome::Feasible {
            verifications, ..
        } = s3
        {
            if verifications.len() >= 2
                && verifications.iter().all(|v| v.all_15_invariants_clean)
            {
                feasible_runs += 1;
                distinct_hashes.insert(verifications[0].frame_map_hash.clone());
            }
        }
    }

    let ruleset_only = summarize_samples(ruleset_samples, DEFAULT_RULESET_TARGET_P95_MS);
    let full_search = summarize_samples(full_samples, DEFAULT_SEARCH_TARGET_P95_MS);
    let summary_stage1 = last_summary.ok_or_else(|| {
        SolverError::InvalidInput("benchmark did not produce Stage1Summary".into())
    })?;

    let overall_pass = ruleset_only.passed_target
        && full_search.passed_target
        && feasible_runs == repeat
        && distinct_branch_a_len_ok(&distinct_hashes);

    Ok(BenchReport {
        machine_id: machine_id.to_string(),
        seed,
        asset_count: project.assets.len(),
        tag_count: project.segment_tags.len(),
        track_count: project.timeline.tracks.len(),
        lock_count: project.lock_table.len(),
        feasible_runs,
        distinct_branch_a_hashes: distinct_hashes.len(),
        ruleset_only,
        full_search,
        summary_stage1,
        overall_pass,
    })
}

fn distinct_branch_a_len_ok(hashes: &std::collections::BTreeSet<String>) -> bool {
    hashes.len() == 1
}
