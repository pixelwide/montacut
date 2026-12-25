//! Deterministic synthetic specimens (U02): generation spec, media generator,
//! IR builders and the exchange documents that accompany the specimens.
//!
//! The generator reads only the generation spec. The independent expected
//! tables live in `fixtures/synthetic/expected/` and are never read here.

use crate::canon::{self, hash_value, sha256_hex, to_value};
use crate::framemap::frame_map_hash;
use crate::model::*;
use crate::time::{Fps, Fraction, OriginBinding, RationalTime, Speed, TimeRange};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

pub const FPS: u32 = 30;
pub const SAMPLE_RATE: u32 = 48_000;
pub const SAMPLES_PER_FRAME: i64 = 1_600;

/// Default external location for generated media (never the internal disk).
pub const RUNTIME_CACHE_DIR: &str =
    "/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache";

// ---------------------------------------------------------------- spec

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SourceSpec {
    pub asset_id: String,
    pub kind: MediaKind,
    pub role: AssetRole,
    pub pool_status: PoolStatus,
    pub quarantine_reason: Option<QuarantineReason>,
    /// Video sources: number of frames at the specimen frame rate.
    pub frames: Option<i64>,
    /// Audio sources: number of 48 kHz samples.
    pub samples: Option<i64>,
    pub embedded_audio: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SpecimenSpec {
    pub specimen_id: String,
    pub seed: u64,
    pub fps: u32,
    pub sample_rate: u32,
    pub width: u32,
    pub height: u32,
    pub sources: Vec<SourceSpec>,
}

impl SpecimenSpec {
    pub fn parse(text: &str) -> Result<SpecimenSpec, String> {
        let s: SpecimenSpec = serde_json::from_str(text).map_err(|e| e.to_string())?;
        if s.fps != FPS || s.sample_rate != SAMPLE_RATE {
            return Err("specimens are fixed at 30 fps / 48 kHz".into());
        }
        Ok(s)
    }

    pub fn source(&self, id: &str) -> &SourceSpec {
        self.sources
            .iter()
            .find(|s| s.asset_id == id)
            .unwrap_or_else(|| panic!("spec has no source {id}"))
    }
}

// ---------------------------------------------------------------- media generator

fn digest_bytes(seed: u64, asset_id: &str, tag: &str) -> Vec<u8> {
    use sha2::{Digest, Sha256};
    Sha256::digest(format!("{seed}:{asset_id}:{tag}").as_bytes()).to_vec()
}

/// Per-frame table: RGB colour of the source plus the frame number, for each frame.
pub fn video_frames_bytes(spec: &SpecimenSpec, s: &SourceSpec) -> Vec<u8> {
    let frames = s.frames.expect("video source needs frames") as u32;
    let d = digest_bytes(spec.seed, &s.asset_id, "color");
    let mut out = Vec::with_capacity(21 + frames as usize * 8);
    out.extend_from_slice(b"MCFRAMES1");
    out.extend_from_slice(&spec.width.to_le_bytes());
    out.extend_from_slice(&spec.height.to_le_bytes());
    out.extend_from_slice(&frames.to_le_bytes());
    for f in 0..frames {
        out.extend_from_slice(&[d[0], d[1], d[2], 0]);
        out.extend_from_slice(&f.to_le_bytes());
    }
    out
}

/// Distinct integer triangle wave per source: period and amplitude come from the id.
pub fn audio_samples(spec: &SpecimenSpec, s: &SourceSpec) -> Vec<i16> {
    let n = s.samples.expect("audio source needs samples") as usize;
    let d = digest_bytes(spec.seed, &s.asset_id, "tone");
    let period = 40 + (u16::from_le_bytes([d[0], d[1]]) as i64 % 600);
    let amp = 4000 + (d[2] as i64) * 40;
    let half = period / 2;
    (0..n as i64)
        .map(|i| {
            let ph = i % period;
            let up = if ph < half { ph } else { period - ph };
            ((up * 2 * amp / half.max(1)) - amp) as i16
        })
        .collect()
}

pub fn wav_bytes(samples: &[i16], sample_rate: u32) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + samples.len() * 2);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

pub fn source_bytes(spec: &SpecimenSpec, s: &SourceSpec) -> Vec<u8> {
    match s.kind {
        MediaKind::Video => video_frames_bytes(spec, s),
        _ => wav_bytes(&audio_samples(spec, s), spec.sample_rate),
    }
}

pub fn source_file_name(s: &SourceSpec) -> String {
    match s.kind {
        MediaKind::Video => format!("{}.frames", s.asset_id),
        _ => format!("{}.wav", s.asset_id),
    }
}

fn hash_cache() -> &'static Mutex<HashMap<(String, String), String>> {
    static C: OnceLock<Mutex<HashMap<(String, String), String>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

/// `sha256:` hash of the generated bytes of one source (cached per specimen).
pub fn source_hash(spec: &SpecimenSpec, s: &SourceSpec) -> String {
    let key = (spec.specimen_id.clone(), s.asset_id.clone());
    if let Some(h) = hash_cache().lock().unwrap().get(&key) {
        return h.clone();
    }
    let h = format!("sha256:{}", sha256_hex(&source_bytes(spec, s)));
    hash_cache().lock().unwrap().insert(key, h.clone());
    h
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GeneratedFile {
    pub asset_id: String,
    pub file: String,
    pub bytes: usize,
    pub sha256: String,
}

/// Directories for generated data must sit on an external volume.
pub fn ensure_external(dir: &Path) -> Result<(), String> {
    if dir.starts_with("/Volumes/") {
        Ok(())
    } else {
        Err(format!(
            "refusing to write generated media outside /Volumes: {}",
            dir.display()
        ))
    }
}

pub fn runtime_cache_dir() -> PathBuf {
    std::env::var_os("MONTACUT_RUNTIME_CACHE")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(RUNTIME_CACHE_DIR))
}

/// Write every source of the spec into `dir` (created; existing files are overwritten).
pub fn generate_to_dir(spec: &SpecimenSpec, dir: &Path) -> Result<Vec<GeneratedFile>, String> {
    ensure_external(dir)?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for s in &spec.sources {
        let bytes = source_bytes(spec, s);
        let file = source_file_name(s);
        std::fs::write(dir.join(&file), &bytes).map_err(|e| e.to_string())?;
        out.push(GeneratedFile {
            asset_id: s.asset_id.clone(),
            file,
            bytes: bytes.len(),
            sha256: format!("sha256:{}", sha256_hex(&bytes)),
        });
    }
    Ok(out)
}

/// PCM samples of a generated WAV (mono s16le, 44-byte header).
pub fn wav_pcm(bytes: &[u8]) -> Vec<i16> {
    bytes[44..]
        .chunks_exact(2)
        .map(|c| i16::from_le_bytes([c[0], c[1]]))
        .collect()
}

// ---------------------------------------------------------------- small constructors

pub fn frames_t(n: i64) -> RationalTime {
    RationalTime::new(n, FPS, 1)
}

pub fn frames(a: i64, b: i64) -> TimeRange {
    TimeRange {
        start: frames_t(a),
        end: frames_t(b),
    }
}

fn samples(a: i64, b: i64) -> TimeRange {
    TimeRange {
        start: RationalTime::new(a, SAMPLE_RATE, 1),
        end: RationalTime::new(b, SAMPLE_RATE, 1),
    }
}

fn media_asset(spec: &SpecimenSpec, s: &SourceSpec) -> MediaAsset {
    let (tb, dur) = match s.kind {
        MediaKind::Video => (FPS, s.frames.unwrap()),
        _ => (SAMPLE_RATE, s.samples.unwrap()),
    };
    MediaAsset {
        asset_id: s.asset_id.clone(),
        rel_path: format!("src/{}", source_file_name(s)),
        content_sha256: source_hash(spec, s),
        media_kind: s.kind,
        role: s.role,
        sub_role: None,
        source_part_id: None,
        pool_status: s.pool_status,
        quarantine_reason: s.quarantine_reason,
        stream_timebase: tb,
        source_start: RationalTime::new(0, tb, 1),
        duration: RationalTime::new(dur, tb, 1),
        embedded_audio_present: s.embedded_audio,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status: AssetStatus::Online,
        rights_note: "synthetic_generated".into(),
    }
}

fn track(id: &str, kind: TrackKind, order: u32, export: bool) -> Track {
    Track {
        track_id: id.into(),
        kind,
        order,
        magnetic_mode: false,
        muted: false,
        solo: false,
        export_enabled: export,
    }
}

struct ClipSpec<'a> {
    id: &'a str,
    track: &'a str,
    asset: &'a str,
    src: TimeRange,
    tl: TimeRange,
    role: Option<AssetRole>,
    created_by: CreatedBy,
    rev: i64,
    split_from: Option<&'a str>,
}

fn clip(c: ClipSpec) -> Clip {
    Clip {
        clip_id: c.id.into(),
        track_id: c.track.into(),
        asset_id: c.asset.into(),
        role_hint: c.role,
        sub_role_hint: None,
        src_range: c.src,
        tl_range: c.tl,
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
            l_cut_offset: frames_t(0),
            audio_tail_range: None,
        },
        sync_parent: SyncParent {
            parent_clip_id: None,
            offset: frames_t(0),
        },
        transition_in: None,
        transition_out: None,
        speed_ramp: None,
        origin: ClipOrigin {
            created_by: c.created_by,
            created_at_rev: c.rev,
            split_from_clip_id: c.split_from.map(str::to_string),
        },
        effects: Vec::new(),
    }
}

fn lock(
    id: &str,
    code: LockCode,
    ltype: LockType,
    strength: LockStrength,
    track: &str,
    clip_id: &str,
    tl: TimeRange,
    edges: &[i64],
    reason: &str,
) -> LockEntry {
    LockEntry {
        lock_id: id.into(),
        lock_code: code,
        lock_type: ltype,
        strength,
        scope: LockScope {
            track_ids: vec![track.into()],
            clip_ids: vec![clip_id.into()],
            tl_range: tl,
            edge_times: edges.iter().map(|e| frames_t(*e)).collect(),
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
        created_by: "human_explicit_lock".into(),
        reason: reason.into(),
    }
}

/// `frame_fingerprint`: hash of the scope range and the scoped clips at lock time.
pub fn fingerprint(clips: &[Clip], l: &LockEntry) -> String {
    let scoped: Vec<_> = clips
        .iter()
        .filter(|c| l.scope.clip_ids.contains(&c.clip_id))
        .map(|c| to_value(c).unwrap())
        .collect();
    hash_value(
        &serde_json::json!({ "tl_range": to_value(&l.scope.tl_range).unwrap(), "clips": scoped }),
    )
    .unwrap()
}

fn protected(
    locks: &[LockEntry],
    clips: &[Clip],
    since: &dyn Fn(&str) -> (i64, &'static str),
) -> CumulativeProtectedSet {
    let entries: Vec<ProtectedEntry> = locks
        .iter()
        .map(|l| {
            let (rev, case) = since(&l.lock_id);
            ProtectedEntry {
                lock_id: l.lock_id.clone(),
                since_rev: rev,
                origin_case: case.into(),
                strength: l.strength,
                frame_fingerprint: fingerprint(clips, l),
            }
        })
        .collect();
    CumulativeProtectedSet {
        as_of_rev: entries.iter().map(|e| e.since_rev).max().unwrap_or(0),
        protected_lock_id_set: locks.iter().map(|l| l.lock_id.clone()).collect(),
        entries,
    }
}

// ---------------------------------------------------------------- MV builders

/// Static expected MV states: revision 0 (V0), 1 (V1) or 2 (V2).
pub fn build_mv(spec: &SpecimenSpec, rev: i64) -> Project {
    assert!((0..=2).contains(&rev));
    let assets: Vec<MediaAsset> = spec.sources.iter().map(|s| media_asset(spec, s)).collect();
    let vt = "trk_v1";
    let v = |id: &str, asset: &str, src: (i64, i64), tl: (i64, i64), role: AssetRole| {
        clip(ClipSpec {
            id,
            track: vt,
            asset,
            src: frames(src.0, src.1),
            tl: frames(tl.0, tl.1),
            role: Some(role),
            created_by: CreatedBy::Human,
            rev: 0,
            split_from: None,
        })
    };
    let mut clips = vec![
        clip(ClipSpec {
            id: "clp_master_audio",
            track: "trk_a_master",
            asset: "ast_master_audio",
            src: samples(0, 1_440_000),
            tl: frames(0, 900),
            role: Some(AssetRole::MasterAudio),
            created_by: CreatedBy::Human,
            rev: 0,
            split_from: None,
        }),
        clip(ClipSpec {
            id: "clp_vocal_guide",
            track: "trk_a_vocal_guide",
            asset: "ast_vocal_guide",
            src: samples(0, 1_440_000),
            tl: frames(0, 900),
            role: Some(AssetRole::VocalGuide),
            created_by: CreatedBy::Human,
            rev: 0,
            split_from: None,
        }),
        clip(ClipSpec {
            id: "clp_mr_guide",
            track: "trk_a_mr_guide",
            asset: "ast_mr_guide",
            src: samples(0, 1_440_000),
            tl: frames(0, 900),
            role: Some(AssetRole::MrGuide),
            created_by: CreatedBy::Human,
            rev: 0,
            split_from: None,
        }),
        v(
            "clp_intro_I",
            "ast_intro_I",
            (0, 240),
            (0, 240),
            AssetRole::Drama,
        ),
        v(
            "clp_expr_F",
            "ast_expr_F",
            (40, 100),
            (240, 300),
            AssetRole::Singer1,
        ),
        v(
            "clp_conn_B",
            "ast_conn_B",
            (0, 180),
            (420, 600),
            AssetRole::Drama,
        ),
        v(
            "clp_vocal_S",
            "ast_vocal_S",
            (0, 240),
            (600, 840),
            AssetRole::Singer1,
        ),
    ];
    if rev == 0 {
        clips.push(v(
            "clp_dance_D",
            "ast_dance_D",
            (100, 220),
            (300, 420),
            AssetRole::Dance,
        ));
    } else {
        clips.push(clip(ClipSpec {
            id: "clp_dance_A_front",
            track: vt,
            asset: "ast_dance_A",
            src: frames(20, 80),
            tl: frames(300, 360),
            role: Some(AssetRole::Dance),
            created_by: CreatedBy::AiSolver,
            rev: 1,
            split_from: None,
        }));
        clips.push(clip(ClipSpec {
            id: "clp_dance_D_R",
            track: vt,
            asset: "ast_dance_D",
            src: frames(160, 220),
            tl: frames(360, 420),
            role: Some(AssetRole::Dance),
            created_by: CreatedBy::SplitPreserve,
            rev: 1,
            split_from: Some("clp_dance_D"),
        }));
    }
    if rev < 2 {
        clips.push(v(
            "clp_end_E",
            "ast_end_E",
            (0, 30),
            (840, 870),
            AssetRole::Dance,
        ));
        clips.push(v(
            "clp_end_G",
            "ast_end_G",
            (0, 30),
            (870, 900),
            AssetRole::Dance,
        ));
    } else {
        clips.push(clip(ClipSpec {
            id: "clp_end_L",
            track: vt,
            asset: "ast_end_L",
            src: frames(5, 65),
            tl: frames(840, 900),
            role: Some(AssetRole::Dance),
            created_by: CreatedBy::AiSolver,
            rev: 2,
            split_from: None,
        }));
    }

    let mut locks = vec![
        lock(
            "lck_master_audio",
            LockCode::L01,
            LockType::TimeContentAbsolute,
            LockStrength::HardLock,
            "trk_a_master",
            "clp_master_audio",
            frames(0, 900),
            &[0, 900],
            "원곡 마스터 전 구간 절대 고정",
        ),
        lock(
            "lck_vocal_S",
            LockCode::L02,
            LockType::SyncCorrespondence,
            LockStrength::HardLock,
            vt,
            "clp_vocal_S",
            frames(600, 840),
            &[600, 840],
            "고정 가창 화면·원곡 대응(S[60]↔660) 0f 보호",
        ),
        lock(
            "lck_expr_F",
            LockCode::L03,
            LockType::VisualSelection,
            LockStrength::HardLock,
            vt,
            "clp_expr_F",
            frames(240, 300),
            &[240, 300],
            "MV-R0 표정 F[40,100) 내용·오디오 대응 명시 잠금",
        ),
        lock(
            "lck_expr_edges",
            LockCode::L04,
            LockType::BoundaryManual,
            LockStrength::HardLock,
            vt,
            "clp_expr_F",
            frames(240, 300),
            &[240, 300],
            "MV-R0 수동 트림 양 경계 240·300 명시 잠금",
        ),
    ];
    locks[1].constraints.sync_policy = Some(SyncPolicy::PinnedFixed0f);
    locks[1].constraints.anchor_ids = vec!["vsync_S60_660".into()];
    if rev >= 1 {
        let mut l = lock(
            "lck_dance_A_front",
            LockCode::L03,
            LockType::VisualSelection,
            LockStrength::AiGuard,
            vt,
            "clp_dance_A_front",
            frames(300, 360),
            &[],
            "MV-R1 부분 채택 A[20,80) 보호",
        );
        l.created_at_rev = 1;
        l.created_by = "ai_partial_accept".into();
        locks.push(l);
    }
    if rev >= 2 {
        let mut l = lock(
            "lck_end_L",
            LockCode::L03,
            LockType::VisualSelection,
            LockStrength::AiGuard,
            vt,
            "clp_end_L",
            frames(840, 900),
            &[],
            "MV-R2 L[5,65) 채택 보호",
        );
        l.created_at_rev = 2;
        l.created_by = "ai_partial_accept".into();
        locks.push(l);
    }
    let cps = protected(&locks, &clips, &|id| match id {
        "lck_dance_A_front" => (1, "MV-R1"),
        "lck_end_L" => (2, "MV-R2"),
        _ => (0, "MV-R0"),
    });

    let tracks = vec![
        track("trk_a_master", TrackKind::AudioMaster, 0, true),
        track("trk_a_vocal_guide", TrackKind::AudioVocalGuide, 1, false),
        track("trk_a_mr_guide", TrackKind::AudioMrGuide, 2, false),
        track(vt, TrackKind::VideoPrimary, 3, true),
    ];
    let markers = Markers {
        beat_grid_status: BeatGridStatus::PartialCuesOnly,
        beats: vec![Beat {
            beat_id: "B01".into(),
            kind: BeatKind::ChoreoCue,
            time: frames_t(240),
            bar_index: None,
            beat_in_bar: None,
            is_downbeat: None,
            cut_intent: true,
            source: MarkerSource::DocumentCue,
            human_verified: false,
        }],
        song_sections: vec![SongSection {
            section_id: "sec_chorus_fixture".into(),
            label: "chorus".into(),
            tl_range: frames(0, 900),
            evidence_source: "synthetic_spec".into(),
        }],
        vocal_sync_anchors: vec![VocalSyncAnchor {
            anchor_id: "vsync_S60_660".into(),
            asset_id: "ast_vocal_S".into(),
            src_time: frames_t(60),
            song_time: frames_t(660),
            phoneme_or_lyric: "S60".into(),
            quality_tolerance_frames: 2,
            verified_by: VerifiedBy::Human,
            verification_note: "synthetic anchor, exact by construction".into(),
        }],
        dialogue_segments: vec![],
        dialogue_pauses: vec![],
        reversal_points: vec![],
    };
    let segment_tags = vec![
        SegmentTag {
            tag_id: "tag_001".into(),
            asset_id: "ast_expr_F".into(),
            src_range: frames(40, 100),
            tier: TagTier::Min,
            role: AssetRole::Singer1,
            sub_role: None,
            usability: Usability::Usable,
            unusable_reason: None,
            category: "expression".into(),
            value: "calm".into(),
            evidence_time: frames_t(60),
            confidence_ppm: 1_000_000,
            human_verified: true,
        },
        SegmentTag {
            tag_id: "tag_002".into(),
            asset_id: "ast_bad_take".into(),
            src_range: frames(0, 120),
            tier: TagTier::Min,
            role: AssetRole::Dance,
            sub_role: None,
            usability: Usability::Unusable,
            unusable_reason: Some(QuarantineReason::Blur),
            category: "unusable".into(),
            value: "blur".into(),
            evidence_time: frames_t(30),
            confidence_ppm: 900_000,
            human_verified: true,
        },
    ];
    let active = match rev {
        0 => None,
        1 => Some("br_r1_A".to_string()),
        _ => Some("br_r2_L".to_string()),
    };
    Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_mv_fixture_30fps".into(),
        current_rev: rev,
        audit_seq: rev,
        active_branch_id: active,
        assets,
        segment_tags,
        timeline: TimelineState {
            overlap_mode: false,
            sequence: Sequence {
                sequence_id: "seq_mv_900f".into(),
                name: "Synthetic MV 900f".into(),
                kind: SequenceKind::Mv,
                width: spec.width,
                height: spec.height,
                aspect_ratio: "7:4".into(),
                fps: Fps { num: FPS, den: 1 },
                audio_sample_rate: SAMPLE_RATE,
                color_space: "BT.709_SDR".into(),
                target_duration: frames_t(900),
                origin_binding: None,
                template_version: None,
                output_policy: OutputPolicy {
                    allowed_audio_roles: vec![AssetRole::MasterAudio],
                    embedded_audio_allowed: false,
                },
            },
            tracks,
            clips,
            subtitles: vec![],
            markers,
        },
        lock_table: locks,
        cumulative_protected_set: cps,
        marker_layer: MarkerLayer::default(),
    }
}

// ---------------------------------------------------------------- shorts builder

pub fn build_shorts(spec: &SpecimenSpec) -> Project {
    let assets: Vec<MediaAsset> = spec.sources.iter().map(|s| media_asset(spec, s)).collect();
    let vt = "trk_v1";
    let mk = |id: &str, tr: &str, asset: &str, src: TimeRange, tl: TimeRange, role: AssetRole| {
        clip(ClipSpec {
            id,
            track: tr,
            asset,
            src,
            tl,
            role: Some(role),
            created_by: CreatedBy::Human,
            rev: 0,
            split_from: None,
        })
    };
    let clips = vec![
        mk(
            "clp_speaker",
            vt,
            "ast_speaker",
            frames(0, 180),
            frames(0, 180),
            AssetRole::Speaker,
        ),
        mk(
            "clp_reversal",
            vt,
            "ast_reversal",
            frames(0, 30),
            frames(180, 210),
            AssetRole::Drama,
        ),
        mk(
            "clp_reaction",
            vt,
            "ast_reaction",
            frames(0, 60),
            frames(210, 270),
            AssetRole::Reaction,
        ),
        mk(
            "clp_ending",
            vt,
            "ast_ending",
            frames(0, 180),
            frames(270, 450),
            AssetRole::Drama,
        ),
        mk(
            "clp_dialogue",
            "trk_a_dialogue",
            "ast_dialogue",
            samples(0, 240_000),
            frames(0, 150),
            AssetRole::Dialogue,
        ),
        mk(
            "clp_sfx_hit",
            "trk_a_sfx",
            "ast_sfx_hit",
            samples(0, 19_200),
            frames(180, 192),
            AssetRole::Sfx,
        ),
        mk(
            "clp_bgm",
            "trk_a_bgm",
            "ast_bgm",
            samples(0, 720_000),
            frames(0, 450),
            AssetRole::Bgm,
        ),
        mk(
            "clp_vocal_guide",
            "trk_a_guide",
            "ast_vocal_guide",
            samples(0, 720_000),
            frames(0, 450),
            AssetRole::VocalGuide,
        ),
    ];
    let mut locks = vec![
        lock(
            "lck_speaker",
            LockCode::L05,
            LockType::RelativeTiming,
            LockStrength::AiGuard,
            vt,
            "clp_speaker",
            frames(0, 180),
            &[],
            "화자 숏 보호",
        ),
        lock(
            "lck_dialogue_end",
            LockCode::L05,
            LockType::RelativeTiming,
            LockStrength::AiGuard,
            "trk_a_dialogue",
            "clp_dialogue",
            frames(0, 150),
            &[150],
            "대사 끝 150 보호",
        ),
        lock(
            "lck_pause",
            LockCode::L05,
            LockType::RelativeTiming,
            LockStrength::AiGuard,
            vt,
            "clp_speaker",
            frames(150, 180),
            &[],
            "쉼 [150,180) 최소 30f 보호",
        ),
        lock(
            "lck_reversal",
            LockCode::L05,
            LockType::RelativeTiming,
            LockStrength::AiGuard,
            vt,
            "clp_reversal",
            frames(180, 210),
            &[180],
            "반전 첫 프레임 180 보호",
        ),
    ];
    let anchors = [
        (RelativeAnchorKind::Speaker, "spk_main", 0),
        (RelativeAnchorKind::DialogueEnd, "seg_dialogue_1", 0),
        (RelativeAnchorKind::Pause, "pause_1", 30),
        (RelativeAnchorKind::Reversal, "rev_1", 0),
    ];
    for (l, (kind, ref_id, gap)) in locks.iter_mut().zip(anchors) {
        l.constraints.relative_anchor = Some(RelativeAnchor {
            kind,
            ref_id: ref_id.into(),
            min_gap_frames: gap,
        });
        l.created_by = "system_default".into();
    }
    let cps = protected(&locks, &clips, &|_| (0, "SHORTS-LOCK-05"));
    Project {
        schema_version: SCHEMA_VERSION.into(),
        project_id: "proj_shorts_fixture_30fps".into(),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        assets,
        segment_tags: vec![],
        timeline: TimelineState {
            overlap_mode: false,
            sequence: Sequence {
                sequence_id: "seq_shorts_450f".into(),
                name: "Synthetic Shorts 450f".into(),
                kind: SequenceKind::Shorts,
                width: spec.width,
                height: spec.height,
                aspect_ratio: "9:16".into(),
                fps: Fps { num: FPS, den: 1 },
                audio_sample_rate: SAMPLE_RATE,
                color_space: "BT.709_SDR".into(),
                target_duration: frames_t(450),
                origin_binding: None,
                template_version: Some("shorts-template/0".into()),
                output_policy: OutputPolicy {
                    allowed_audio_roles: vec![AssetRole::Dialogue, AssetRole::Sfx, AssetRole::Bgm],
                    embedded_audio_allowed: false,
                },
            },
            tracks: vec![
                track(vt, TrackKind::VideoPrimary, 0, true),
                track("trk_a_dialogue", TrackKind::AudioDialogue, 1, true),
                track("trk_a_sfx", TrackKind::AudioSfx, 2, true),
                track("trk_a_bgm", TrackKind::AudioBgm, 3, true),
                track("trk_a_guide", TrackKind::AudioVocalGuide, 4, false),
                track("trk_sub", TrackKind::Subtitle, 5, true),
            ],
            clips,
            subtitles: vec![
                Subtitle {
                    subtitle_id: "sub_01".into(),
                    track_id: "trk_sub".into(),
                    tl_range: frames(0, 150),
                    text: "그 순간, 모든 게 바뀌었다".into(),
                    language: "ko".into(),
                    font_sha256: None,
                    style: None,
                },
                Subtitle {
                    subtitle_id: "sub_02".into(),
                    track_id: "trk_sub".into(),
                    tl_range: frames(270, 360),
                    text: "다음 날 아침,\n아무도 몰랐다".into(),
                    language: "ko".into(),
                    font_sha256: None,
                    style: None,
                },
            ],
            markers: Markers {
                beat_grid_status: BeatGridStatus::Missing,
                beats: vec![],
                song_sections: vec![],
                vocal_sync_anchors: vec![],
                dialogue_segments: vec![DialogueSegment {
                    segment_id: "seg_dialogue_1".into(),
                    speaker_id: "spk_main".into(),
                    tl_range: frames(0, 150),
                }],
                dialogue_pauses: vec![DialoguePause {
                    pause_id: "pause_1".into(),
                    tl_range: frames(150, 180),
                    min_frames: 30,
                }],
                reversal_points: vec![ReversalPoint {
                    point_id: "rev_1".into(),
                    first_frame_time: frames_t(180),
                }],
            },
        },
        lock_table: locks,
        cumulative_protected_set: cps,
        marker_layer: MarkerLayer::default(),
    }
}

// ---------------------------------------------------------------- exchange documents

pub fn build_mv_history(spec: &SpecimenSpec) -> EditHistory {
    let v0 = build_mv(spec, 0);
    let v1 = build_mv(spec, 1);
    let split = EditOp {
        op_id: "op_01".into(),
        op_type: OpType::SplitClip,
        target_clip_id: "clp_dance_D".into(),
        split_time: Some(frames_t(360)),
        resulting_clip_ids: vec!["clp_dance_D_L".into(), "clp_dance_D_R".into()],
        new_clip_id: None,
        new_asset_id: None,
        new_src_range: None,
        new_speed: None,
        new_audio_muted: None,
        reason: "부분 채택 분할점 360".into(),
    };
    let replace_front = EditOp {
        op_id: "op_02".into(),
        op_type: OpType::ReplaceClip,
        target_clip_id: "clp_dance_D_L".into(),
        split_time: None,
        resulting_clip_ids: vec![],
        new_clip_id: Some("clp_dance_A_front".into()),
        new_asset_id: Some("ast_dance_A".into()),
        new_src_range: Some(frames(20, 80)),
        new_speed: Some(Speed::ONE),
        new_audio_muted: Some(true),
        reason: "t=300 표정 끝(F[99]) 직후 동작 연결".into(),
    };
    let replace_back = EditOp {
        op_id: "op_03".into(),
        op_type: OpType::ReplaceClip,
        target_clip_id: "clp_dance_D_R".into(),
        split_time: None,
        resulting_clip_ids: vec![],
        new_clip_id: Some("clp_dance_A_back".into()),
        new_asset_id: Some("ast_dance_A".into()),
        new_src_range: Some(frames(80, 140)),
        new_speed: Some(Speed::ONE),
        new_audio_muted: Some(true),
        reason: "후반 교체안(거절됨)".into(),
    };
    let bundle = |id: &str,
                  tl: TimeRange,
                  ops: Vec<EditOp>,
                  split_at: Vec<RationalTime>,
                  locks: Vec<AutoLock>,
                  decision: Decision| ReviewBundle {
        bundle_id: id.into(),
        tl_range: tl,
        requires_split_at: split_at,
        cross_boundary_dependencies: vec![],
        new_short_fragments_le_3f: vec![],
        ops,
        auto_locks_on_accept: locks,
        dependencies: vec![],
        decision,
    };
    let branch = CandidateBranch {
        branch_id: "br_r1_A".into(),
        intent_id: "int_mv_r1_fixture".into(),
        parent_rev: 0,
        hypothesis_label: "A: 동작 연결 우선".into(),
        status: BranchStatus::PartiallyApplied,
        available_for_redo: false,
        bundles: vec![
            bundle(
                "bnd_r1_front",
                frames(300, 360),
                vec![split, replace_front],
                vec![frames_t(360)],
                vec![AutoLock {
                    lock_id: "lck_dance_A_front".into(),
                    lock_code: LockCode::L03,
                    lock_type: LockType::VisualSelection,
                    strength: LockStrength::AiGuard,
                    tl_range: frames(300, 360),
                    guard_adjacent_transition: true,
                    guard_audio_overlap: true,
                    guard_speed_ramp: true,
                }],
                Decision::Accept,
            ),
            bundle(
                "bnd_r1_back",
                frames(360, 420),
                vec![replace_back],
                vec![],
                vec![],
                Decision::Reject,
            ),
        ],
        rejection_log: vec![RejectionEntry {
            bundle_id: "bnd_r1_back".into(),
            rejected_at_rev: 1,
            reason: "앞 절반만 독립 채택, 후반은 기존 D[160,220) 유지".into(),
        }],
    };
    let intent = EditIntent {
        intent_id: "int_mv_r1_fixture".into(),
        case_id: "MV-R1".into(),
        base_rev: 0,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![frames(300, 420)],
        allowed_properties: vec![
            "asset_selection".into(),
            "src_range".into(),
            "internal_cuts".into(),
            "auto_lock_on_accept".into(),
        ],
        respected_locks: vec![
            "lck_master_audio".into(),
            "lck_vocal_S".into(),
            "lck_expr_F".into(),
            "lck_expr_edges".into(),
        ],
        prompt_summary:
            "[300,420)에서 표정 끝에 동작이 이어지도록 A[20,140) 후보 제안 후 앞 절반 부분 채택"
                .into(),
        ruleset_version: "mv-chorus-rule/0.2".into(),
        requested_by: "human".into(),
    };
    let selected = vec!["bnd_r1_front".to_string()];
    let payload = canon::payload_hash(&branch, &selected, &[]).unwrap();
    let state_hash = canon::state_hash(&v1).unwrap();
    let fm_hash = frame_map_hash(&v1).unwrap();
    let _ = &v0;
    EditHistory {
        edit_intent: intent,
        apply_request: ApplyRequest {
            request_id: "req_0001".into(),
            idempotency_key: "idem_proj_mv_r1_01".into(),
            project_id: v1.project_id.clone(),
            intent_id: "int_mv_r1_fixture".into(),
            base_rev: 0,
            branch_id: "br_r1_A".into(),
            selected_bundle_ids: selected.clone(),
            explicit_flash_confirm_ranges: vec![],
            payload_hash: payload,
            approval_source: ApprovalSource::GuiHuman,
        },
        revision_record: RevisionRecord {
            audit_seq: 1,
            rev: 1,
            parent_rev: 0,
            restored_target_rev: None,
            action_kind: ActionKind::ApplyBundles,
            source_branch_id: Some("br_r1_A".into()),
            applied_bundle_ids: selected,
            directly_edited_lock_ids: vec![],
            undo_payload: UndoPayload {
                prev_timeline_delta: vec![
                    UndoOp {
                        target: UndoTarget::Timeline,
                        op: UndoOpKind::Remove,
                        target_id: "clp_dance_A_front".into(),
                        prior_hash: None,
                    },
                    UndoOp {
                        target: UndoTarget::Timeline,
                        op: UndoOpKind::Remove,
                        target_id: "clp_dance_D_R".into(),
                        prior_hash: None,
                    },
                    UndoOp {
                        target: UndoTarget::Timeline,
                        op: UndoOpKind::Restore,
                        target_id: "clp_dance_D".into(),
                        prior_hash: Some(
                            hash_value(
                                &to_value(
                                    &v0.timeline
                                        .clips
                                        .iter()
                                        .find(|c| c.clip_id == "clp_dance_D")
                                        .unwrap(),
                                )
                                .unwrap(),
                            )
                            .unwrap(),
                        ),
                    },
                ],
                prev_lock_table_delta: vec![UndoOp {
                    target: UndoTarget::LockTable,
                    op: UndoOpKind::Remove,
                    target_id: "lck_dance_A_front".into(),
                    prior_hash: None,
                }],
                prev_cumulative_protected_delta: vec![UndoOp {
                    target: UndoTarget::CumulativeProtected,
                    op: UndoOpKind::Remove,
                    target_id: "lck_dance_A_front".into(),
                    prior_hash: None,
                }],
            },
            prev_active_branch_id: None,
            state_hash: state_hash.clone(),
            frame_map_hash: fm_hash.clone(),
            attempt_id: Some("att_fixture_r1_01".into()),
        },
        snapshot_meta: SnapshotMeta {
            snapshot_audit_seq: 1,
            snapshot_rev: 1,
            active_branch_id: Some("br_r1_A".into()),
            state_hash,
            frame_map_hash: fm_hash,
        },
        attempt_record: AttemptRecord {
            attempt_id: "att_fixture_r1_01".into(),
            song_id: "synthetic_mv_900f".into(),
            split_role: SplitRole::Tuning,
            method_id: MethodId::CProposedSim,
            run_order: 3,
            case_id: "MV-R1".into(),
            variant_id: "default".into(),
            is_injected_fault_test: false,
            base_rev: 0,
            resulting_rev: Some(1),
            pre_snapshot_ref: Some("snap_mv_v0.json".into()),
            post_snapshot_ref: Some("snap_mv_v1.json".into()),
            expected_summary: "A[20,80) 채택, [360,420) 무변경".into(),
            actual_summary: "고정 입력 기대본(명령 미실행)".into(),
            first_mismatch: None,
            outcome: Outcome::NotRun,
            stop_line_triggers: StopLineTriggers {
                master_audio_corrupted: 0,
                lock_breach: 0,
                unintended_change: 0,
                undo_failure: 0,
            },
            blocked_success_count: 0,
            ux_recovery_check: UxRecoveryCheck {
                approval_count: 1,
                focus_restored_to_timeline: true,
                selection_and_playhead_restored: true,
                post_close_b_trim_undo_ok: true,
                ime_composing_keys_isolated: true,
            },
            verdicts: Verdicts {
                astra_verdict: None,
                neon_independent_verdict: None,
            },
            time_record: Some(TimeRecord {
                time_record_ref: "TIMELOG-SYNTH#01".into(),
                stages: vec![StageTime {
                    stage_id: "4_revision_1".into(),
                    human_active_ms: None,
                    elapsed_total_ms: None,
                    existing_ai_ms: None,
                }],
                saving_calculations: vec![SavingEntry {
                    column: "stage4_5".into(),
                    baseline_method_id: None,
                    saving_permille: None,
                    status: SavingStatus::Hold,
                }],
            }),
            blind_review_ref: None,
        },
        diff_report: DiffReport {
            from_rev: 0,
            to_rev: 1,
            allowed_ranges: vec![frames(300, 420)],
            first_mismatch: None,
            diff_ops: vec![DiffOp {
                op_kind: DiffOpKind::ReplaceSegment,
                track_id: "trk_v1".into(),
                tl_range: frames(300, 360),
                before_clip_ids: vec!["clp_dance_D".into()],
                after_clip_ids: vec!["clp_dance_A_front".into(), "clp_dance_D_R".into()],
                boundaries_removed: vec![],
                boundaries_added: vec![frames_t(360)],
                frame_equivalence_preserved: false,
                within_allowed_ranges: true,
            }],
            invariants_check: InvariantsCheck {
                outside_allowed_range_frame_diffs: 0,
                cumulative_lock_violations: 0,
                locked_clip_id_changes: 0,
                gap_frames_introduced: 0,
                overlap_frames_introduced: 0,
                freeze_pad_frames_introduced: 0,
                reverse_ripple_events: 0,
                duration_delta_frames: 0,
                unapproved_speed_changes: 0,
                unconfirmed_new_flash_frames_detected: 0,
                unusable_take_selected: 0,
                embedded_video_audio_unmuted: 0,
                guide_audio_export_leaks: 0,
                master_audio_integrity_equal: true,
                all_tracks_outside_allowed_hash_equal: true,
            },
            quality_gate_check: QualityGateCheck {
                vocal_anchors_within_2f_count: None,
                designated_beats_within_1f_permille: None,
            },
        },
        candidate_branch: branch,
    }
}

/// One diagnostic per IR §5.3 code, plus the fixed vocal-sync example as the first item.
pub fn sample_diagnostics() -> Vec<DiagnosticEnvelope> {
    let empty = || DiagnosticDetail {
        at_time: None,
        boundary_time: None,
        violated_lock_ids: vec![],
        affected_ranges: vec![],
        asset_id: None,
        anchor_id: None,
        sync_policy: None,
        shortage_frames: None,
        shift_frames: None,
        first_displaced_lock_boundary: None,
        suggested_resolutions: vec![],
    };
    let mut out = vec![DiagnosticEnvelope {
        diagnostic: ConflictDiagnostic {
            primary_code: ConflictCode::LockViolation,
            secondary_codes: vec![ConflictCode::SyncDrift],
            signed_drift_frames: Some(-1),
        },
        detail: DiagnosticDetail {
            at_time: Some(frames_t(660)),
            anchor_id: Some("vsync_S60_660".into()),
            sync_policy: Some(SyncPolicy::PinnedFixed0f),
            violated_lock_ids: vec!["lck_vocal_S".into()],
            ..empty()
        },
    }];
    for &code in ConflictCode::ALL {
        let mut d = empty();
        d.at_time = Some(frames_t(300));
        match code {
            ConflictCode::SourceShortage => d.shortage_frames = Some(2),
            ConflictCode::RippleBlocked => {
                d.shift_frames = Some(6);
                d.first_displaced_lock_boundary = Some(frames_t(600));
                d.violated_lock_ids = vec!["lck_vocal_S".into()];
            }
            ConflictCode::SyncDrift => {
                d.anchor_id = Some("vsync_S60_660".into());
                d.sync_policy = Some(SyncPolicy::SyncTestOrNewPick);
            }
            ConflictCode::UnusableOrIsolated => d.asset_id = Some("ast_bad_take".into()),
            ConflictCode::BoundaryIntrusion => d.boundary_time = Some(frames_t(300)),
            _ => {}
        }
        let drift = (code == ConflictCode::SyncDrift).then_some(-3);
        out.push(DiagnosticEnvelope {
            diagnostic: ConflictDiagnostic {
                primary_code: code,
                secondary_codes: vec![],
                signed_drift_frames: drift,
            },
            detail: d,
        });
    }
    out
}

pub fn build_recipe(p: &Project) -> RenderRecipe {
    let fps = p.timeline.sequence.fps;
    let rate = p.timeline.sequence.audio_sample_rate;
    let used: std::collections::BTreeSet<&str> = p
        .timeline
        .clips
        .iter()
        .map(|c| c.asset_id.as_str())
        .collect();
    let boundaries = p
        .timeline
        .clips
        .iter()
        .map(|c| {
            let asset = p.assets.iter().find(|a| a.asset_id == c.asset_id).unwrap();
            RecipeBoundary {
                track_id: c.track_id.clone(),
                clip_id: c.clip_id.clone(),
                tl_start_frame: c.tl_range.start.frame_index(fps.num, fps.den).unwrap(),
                tl_end_frame: c.tl_range.end.frame_index(fps.num, fps.den).unwrap(),
                src_start_unit: c
                    .src_range
                    .start
                    .seconds()
                    .unwrap()
                    .mul(
                        crate::time::Ratio::new(
                            asset.duration.timebase as i128,
                            asset.duration.rate_den as i128,
                        )
                        .unwrap(),
                    )
                    .unwrap()
                    .to_i64()
                    .unwrap(),
                tl_start_sample: c.tl_range.start.samples_exact(rate).unwrap(),
                tl_end_sample: c.tl_range.end.samples_exact(rate).unwrap(),
            }
        })
        .collect();
    let mut r = RenderRecipe {
        project_id: p.project_id.clone(),
        confirmed_rev: p.current_rev,
        assets: p
            .assets
            .iter()
            .filter(|a| used.contains(a.asset_id.as_str()))
            .map(|a| RecipeAsset {
                asset_id: a.asset_id.clone(),
                content_sha256: a.content_sha256.clone(),
            })
            .collect(),
        fonts: vec![],
        boundaries,
        effect_order: vec![
            "transform".into(),
            "opacity".into(),
            "transition".into(),
            "mix".into(),
            "encode".into(),
        ],
        color_transform: "bt709_sdr_identity".into(),
        mix_graph: p
            .timeline
            .tracks
            .iter()
            .filter(|t| crate::framemap::is_audio_kind(t.kind))
            .map(|t| MixNode {
                node_id: format!("mix_{}", t.track_id),
                track_id: t.track_id.clone(),
                gain_milli_db: 0,
                export_enabled: t.export_enabled,
            })
            .collect(),
        tool_versions: vec![ToolVersion {
            tool: "montacut-ir".into(),
            version: env!("CARGO_PKG_VERSION").into(),
        }],
        blind_normalization: Some(BlindNormalization {
            target_width: p.timeline.sequence.width,
            target_height: p.timeline.sequence.height,
            fit_mode: FitMode::Undecided,
        }),
        recipe_hash: String::new(),
    };
    r.recipe_hash = canon::recipe_hash(&r).unwrap();
    r
}

pub fn build_ruleset() -> MontageRuleset {
    MontageRuleset {
        ruleset_id: "mv-chorus-rule".into(),
        version: "0.2".into(),
        section_role_rules: vec![
            SectionRoleRule {
                rule_id: "rule_chorus_dance_lead".into(),
                section_role: "chorus".into(),
                clip_role: AssetRole::Dance,
                relative_length: Fraction { num: 1, den: 4 },
                alignment: "on_downbeat".into(),
                protection_policy_template: "ai_guard_on_accept".into(),
                style: "restrained_turn".into(),
            },
            SectionRoleRule {
                rule_id: "rule_chorus_expr_hold".into(),
                section_role: "chorus".into(),
                clip_role: AssetRole::Singer1,
                relative_length: Fraction { num: 1, den: 8 },
                alignment: "after_lyric_end".into(),
                protection_policy_template: "hard_on_explicit_lock".into(),
                style: "calm".into(),
            },
        ],
        hypothesis_presets: vec![HypothesisPreset {
            preset_id: "preset_motion_link".into(),
            label: "동작 연결 우선".into(),
            rule_ids: vec!["rule_chorus_dance_lead".into()],
        }],
        forbidden_conditions: vec!["unusable_take".into(), "reference_isolated_asset".into()],
        fallback_order: vec!["same_role_other_take".into(), "NEEDS_HUMAN_PICK".into()],
    }
}

pub fn origin_binding_hold_that_pose() -> OriginBinding {
    OriginBinding::derive(
        RationalTime::new(905, 24, 1),
        SAMPLE_RATE,
        Fps { num: 24, den: 1 },
        Some("37.71"),
    )
    .unwrap()
}
