//! DEV-U08 HTP Chorus (30s / 46 cuts / 720f @ 24fps) E2E harness, negative counterexamples,
//! separate-process reopen check (`MV-X4-PROD`), dual-mode output + 0f preview check, and M-01..M-05 template.

use crate::decoder::{CompositorContext, ProxyDecoderPool};
use crate::render_host::{
    LocalRenderRequest, LocalRenderResponse, check_project_pre_render_diagnostics,
    execute_local_render, resolve_master_audio_wav, sha256_of_file,
};
use montacut_core::FourStateHashes;
use montacut_core::command::{CommandOutcome, ManualCommand};
use montacut_core::session::Session;
use montacut_core::store::ProjectStore;
use montacut_ir::model::{
    AssetRole, AudioLink, Beat, BeatGridStatus, BeatKind, Clip, ClipOrigin, ConflictCode,
    CreatedBy, CumulativeProtectedSet, LockCode, LockConstraints, LockEntry, LockScope,
    LockStrength, LockType, Markers, MarkerSource, MediaAsset, MediaKind, OutputPolicy,
    PoolStatus, Project, SCHEMA_VERSION, Sequence, SequenceKind, SyncParent, TimelineState, Track,
    TrackKind, Transform, VerifiedBy, VocalSyncAnchor,
};
use montacut_ir::time::{Fps, OriginBinding, RationalTime, Speed, TimeRange};
use montacut_ir::validate::validate_project;
use montacut_media::probe::{IngestManifest, ingest_manifest};
use montacut_media::proxy::{generate_proxy, generate_waveform};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;
use std::process::Command;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U08HumanCheckItemDto {
    pub id: String,
    pub title: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NegativeCaseResult {
    pub case_id: String,
    pub ok: bool,
    pub expected_code: String,
    pub observed_codes: Vec<String>,
    pub state_unchanged: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReopenUndoRedoResult {
    pub ok: bool,
    pub subprocess_used: bool,
    pub v2_open: FourStateHashes,
    pub v1_after_undo: FourStateHashes,
    pub v0_after_undo: FourStateHashes,
    pub v1_after_redo: FourStateHashes,
    pub v2_after_redo: FourStateHashes,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U08EditAndNegativeReport {
    pub ok: bool,
    pub init_valid: bool,
    pub asset_count: usize,
    pub active_video_count: usize,
    pub audio_count: usize,
    pub quarantined_or_isolated_count: usize,
    pub magnetic_mode: bool,
    pub origin_audio_sample: Option<i64>,
    pub v0_hashes: FourStateHashes,
    pub v1_hashes: FourStateHashes,
    pub v2_hashes: FourStateHashes,
    pub undo_redo_roundtrip_ok: bool,
    pub reopen_check: ReopenUndoRedoResult,
    pub negative_cases: Vec<NegativeCaseResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U08ChorusE2eReport {
    pub ok: bool,
    pub copy_root: String,
    pub cache_dir: String,
    pub out_dir: String,
    pub a01_file_count: usize,
    pub a01_diff_count: usize,
    pub a02_proxy_count: usize,
    pub a02_sample_proxy_dims: Option<(u32, u32)>,
    pub a03_master_wav: Option<String>,
    pub a03_rejected_muted_master: bool,
    pub edit_and_negatives: U08EditAndNegativeReport,
    pub sw_render: LocalRenderResponse,
    pub hw_render: LocalRenderResponse,
    pub human_checks: Vec<U08HumanCheckItemDto>,
}

pub fn default_u08_human_checks() -> Vec<U08HumanCheckItemDto> {
    vec![
        U08HumanCheckItemDto {
            id: "M-01".into(),
            title: "46컷 풀 인제스트·640px 이하 프록시·서브롤/블라인드 격리·무단 리타임 없음".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U08HumanCheckItemDto {
            id: "M-02".into(),
            title: "비트/보컬 앵커 립싱크·가창 체감(후렴 30초, A01~A10)".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U08HumanCheckItemDto {
            id: "M-03".into(),
            title: "2회 수정(V0→V1→V2)·재열기 Undo/Redo 조작감 및 컷 전환 자연스러움".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U08HumanCheckItemDto {
            id: "M-04".into(),
            title: "ExportModal 실출력물(SwBitExact/HwDecodeExact) 시청·마스터 오디오 청취".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U08HumanCheckItemDto {
            id: "M-05".into(),
            title: "전곡 별지(docs/U08-FULL-SONG-LOG.md) Level 2 이관 및 원점/스토리지 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
    ]
}

/// Builds the persisted human-check package JSON while enforcing `PENDING_HUMAN_CHECK`
/// so automated harness runs never fabricate `PASS`.
pub fn build_u08_human_check_template(
    machine_tag: &str,
    items: &[U08HumanCheckItemDto],
    notes: Option<&str>,
) -> serde_json::Value {
    let ts_unix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let sanitized: Vec<U08HumanCheckItemDto> = if items.is_empty() {
        default_u08_human_checks()
    } else {
        items
            .iter()
            .map(|it| U08HumanCheckItemDto {
                id: it.id.clone(),
                title: it.title.clone(),
                status: "PENDING_HUMAN_CHECK".into(),
            })
            .collect()
    };
    serde_json::json!({
        "schema": "montacut.u08.human_check_package.v1",
        "overall_status": "PENDING_HUMAN_CHECK",
        "auto_pass_prohibited": true,
        "machine_tag": machine_tag,
        "exported_unix_secs": ts_unix,
        "reviewer_signoff": {
            "reviewer": "",
            "signed_at": "",
            "decision": "PENDING_HUMAN_CHECK"
        },
        "notes": notes.unwrap_or(""),
        "items": sanitized,
    })
}

fn fps24() -> Fps {
    Fps { num: 24, den: 1 }
}

fn f24(n: i64) -> RationalTime {
    RationalTime::new(n, 24, 1)
}

fn fr24(a: i64, b: i64) -> TimeRange {
    TimeRange {
        start: f24(a),
        end: f24(b),
    }
}

fn sr48(a: i64, b: i64) -> TimeRange {
    TimeRange {
        start: RationalTime::new(a, 48_000, 1),
        end: RationalTime::new(b, 48_000, 1),
    }
}

fn make_u08_clip(
    clip_id: &str,
    track_id: &str,
    asset_id: &str,
    src_range: TimeRange,
    tl_range: TimeRange,
    role: AssetRole,
    audio_muted: bool,
) -> Clip {
    Clip {
        clip_id: clip_id.into(),
        track_id: track_id.into(),
        asset_id: asset_id.into(),
        role_hint: Some(role),
        sub_role_hint: None,
        src_range,
        tl_range,
        speed: Speed::ONE,
        speed_approved: true,
        freeze_pad_frames: 0,
        freeze_pad_approved: false,
        enabled: true,
        transform: Transform::identity(),
        audio_link: AudioLink {
            linked_audio_clip_id: None,
            gain_milli_db: 0,
            muted: audio_muted,
            l_cut_offset: f24(0),
            audio_tail_range: None,
        },
        sync_parent: SyncParent {
            parent_clip_id: None,
            offset: f24(0),
        },
        transition_in: None,
        transition_out: None,
        speed_ramp: None,
        origin: ClipOrigin {
            created_by: CreatedBy::Human,
            created_at_rev: 1,
            split_from_clip_id: None,
        },
        effects: Vec::new(),
    }
}

/// Applies the Neon U08 Chorus V0 structure (`magnetic_mode: false`, `OriginBinding` `905/24`,
/// 9 initial video cuts `[0,720)`, `LOCK-01`, `B01`~`B12`, `A01`~`A10`) to an ingested asset pool.
pub fn assemble_htp_chorus_v0_project(assets: Vec<MediaAsset>, project_id: &str) -> Project {
    let origin = OriginBinding::derive(f24(905), 48_000, fps24(), None)
        .expect("905/24 @ 48kHz exact integer sample");

    let seq = Sequence {
        sequence_id: "seq_htp_chorus_30s".into(),
        name: "Hold That Pose Chorus 30s 24fps (905/24)".into(),
        kind: SequenceKind::Mv,
        width: 1344,
        height: 768,
        aspect_ratio: "7:4".into(),
        fps: fps24(),
        audio_sample_rate: 48_000,
        color_space: "bt709".into(),
        target_duration: f24(720),
        origin_binding: Some(origin),
        template_version: Some("u08_htp_chorus_v0".into()),
        output_policy: OutputPolicy {
            allowed_audio_roles: vec![AssetRole::MasterAudio],
            embedded_audio_allowed: false,
        },
    };

    let clips = vec![
        make_u08_clip(
            "clp_htp_master",
            "trk_a_master",
            "htp_master_audio",
            sr48(0, 1_440_000),
            fr24(0, 720),
            AssetRole::MasterAudio,
            false,
        ),
        make_u08_clip(
            "clp_htp_vocal",
            "trk_a_vocal_guide",
            "htp_vocal_guide",
            sr48(0, 1_440_000),
            fr24(0, 720),
            AssetRole::VocalGuide,
            false,
        ),
        make_u08_clip(
            "clp_htp_mr",
            "trk_a_mr_guide",
            "htp_mr_guide",
            sr48(0, 1_440_000),
            fr24(0, 720),
            AssetRole::MrGuide,
            false,
        ),
        // 9 contiguous video cuts covering [0, 720)f per Neon §3.3
        make_u08_clip(
            "clp_v0_01",
            "trk_v1",
            "htp_s1_c10",
            fr24(0, 64),
            fr24(0, 64),
            AssetRole::Singer1,
            true,
        ),
        make_u08_clip(
            "clp_v0_02",
            "trk_v1",
            "htp_s1_c11",
            fr24(0, 89),
            fr24(64, 153),
            AssetRole::Singer1,
            true,
        ),
        make_u08_clip(
            "clp_v0_03",
            "trk_v1",
            "htp_d1_c11",
            fr24(0, 20),
            fr24(153, 173),
            AssetRole::Dance,
            true,
        ),
        make_u08_clip(
            "clp_v0_04",
            "trk_v1",
            "htp_dr1_c12",
            fr24(0, 126),
            fr24(173, 299),
            AssetRole::Drama,
            true,
        ),
        make_u08_clip(
            "clp_v0_05",
            "trk_v1",
            "htp_s2_c13",
            fr24(0, 133),
            fr24(299, 432),
            AssetRole::Singer2,
            true,
        ),
        make_u08_clip(
            "clp_v0_06",
            "trk_v1",
            "htp_s1_c14",
            fr24(0, 98),
            fr24(432, 530),
            AssetRole::Singer1,
            true,
        ),
        make_u08_clip(
            "clp_v0_07",
            "trk_v1",
            "htp_d3_c15",
            fr24(0, 120),
            fr24(530, 650),
            AssetRole::Dance,
            true,
        ),
        make_u08_clip(
            "clp_v0_08",
            "trk_v1",
            "htp_d1_c16",
            fr24(0, 35),
            fr24(650, 685),
            AssetRole::Dance,
            true,
        ),
        make_u08_clip(
            "clp_v0_09",
            "trk_v1",
            "htp_d2_c16",
            fr24(0, 35),
            fr24(685, 720),
            AssetRole::Dance,
            true,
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
            track_id: "trk_a_master".into(),
            kind: TrackKind::AudioMaster,
            order: 1,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        },
        Track {
            track_id: "trk_a_vocal_guide".into(),
            kind: TrackKind::AudioVocalGuide,
            order: 2,
            magnetic_mode: false,
            muted: true,
            solo: false,
            export_enabled: false,
        },
        Track {
            track_id: "trk_a_mr_guide".into(),
            kind: TrackKind::AudioMrGuide,
            order: 3,
            magnetic_mode: false,
            muted: true,
            solo: false,
            export_enabled: false,
        },
    ];

    // 12 documented choreo/part cues B01..B12 (`human_verified: false` initially).
    let beat_frames = [
        ("B01", 0, BeatKind::PartBoundary, Some(true)),
        ("B02", 64, BeatKind::DownbeatGrid, Some(true)),
        ("B03", 120, BeatKind::ChoreoCue, Some(false)),
        ("B04", 173, BeatKind::PartBoundary, Some(true)),
        ("B05", 240, BeatKind::ChoreoCue, Some(false)),
        ("B06", 299, BeatKind::PartBoundary, Some(true)),
        ("B07", 360, BeatKind::ChoreoCue, Some(false)),
        ("B08", 432, BeatKind::PartBoundary, Some(true)),
        ("B09", 480, BeatKind::DownbeatGrid, Some(true)),
        ("B10", 530, BeatKind::PartBoundary, Some(true)),
        ("B11", 600, BeatKind::ChoreoCue, Some(false)),
        ("B12", 650, BeatKind::PartBoundary, Some(true)),
    ];
    let beats: Vec<Beat> = beat_frames
        .into_iter()
        .enumerate()
        .map(|(idx, (id, f, kind, is_db))| Beat {
            beat_id: id.into(),
            kind,
            time: f24(f),
            bar_index: Some((idx / 2) as i64 + 1),
            beat_in_bar: Some((idx % 2) as i64 + 1),
            is_downbeat: is_db,
            cut_intent: true,
            source: MarkerSource::DocumentCue,
            human_verified: false,
        })
        .collect();

    // 10 vocal sync anchors A01..A10 (`verified_by: auto` initially).
    let anchor_specs = [
        ("A01", "htp_s1_c10", 24, 24, "Hold"),
        ("A02", "htp_s1_c11", 12, 76, "That"),
        ("A03", "htp_s1_c11", 40, 104, "Pose"),
        ("A04", "htp_s2_c13", 18, 317, "Turn"),
        ("A05", "htp_s2_c13", 60, 359, "Up"),
        ("A06", "htp_s2_c13", 102, 401, "Now"),
        ("A07", "htp_s1_c14", 16, 448, "Keep"),
        ("A08", "htp_s1_c14", 48, 480, "On"),
        ("A09", "htp_s1_c14", 74, 506, "Shining"),
        ("A10", "htp_s1_c16", 12, 662, "Pose!"),
    ];
    let vocal_sync_anchors: Vec<VocalSyncAnchor> = anchor_specs
        .into_iter()
        .map(|(id, asset_id, src_f, song_f, lyric)| VocalSyncAnchor {
            anchor_id: id.into(),
            asset_id: asset_id.into(),
            src_time: f24(src_f),
            song_time: f24(song_f),
            phoneme_or_lyric: lyric.into(),
            quality_tolerance_frames: 2,
            verified_by: VerifiedBy::Auto,
            verification_note: "u08_init_unverified".into(),
        })
        .collect();

    let lock_table = vec![LockEntry {
        lock_id: "lock_u08_opening_hard".into(),
        lock_code: LockCode::L01,
        lock_type: LockType::TimeContentAbsolute,
        strength: LockStrength::HardLock,
        scope: LockScope {
            track_ids: vec!["trk_v1".into()],
            clip_ids: vec!["clp_v0_01".into(), "clp_v0_02".into()],
            tl_range: fr24(0, 153),
            edge_times: vec![f24(0), f24(64), f24(153)],
        },
        constraints: LockConstraints {
            sync_policy: None,
            anchor_ids: vec!["A01".into(), "A02".into(), "A03".into()],
            tolerance_frames: 0,
            allow_speed_change: false,
            allow_ripple_shift: false,
            guard_adjacent_transition: false,
            guard_audio_overlap: false,
            guard_speed_ramp: false,
            preserve_clip_id: true,
            relative_anchor: None,
        },
        created_at_rev: 1,
        created_by: "u08_init".into(),
        reason: "LOCK-01 chorus opening hard lock [0, 153)f".into(),
    }];

    Project {
        marker_layer: Default::default(),
        schema_version: SCHEMA_VERSION.into(),
        project_id: project_id.into(),
        current_rev: 1,
        audit_seq: 1,
        active_branch_id: None,
        assets,
        segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false,
            sequence: seq,
            tracks,
            clips,
            subtitles: Vec::new(),
            markers: Markers {
                beat_grid_status: BeatGridStatus::PartialCuesOnly,
                beats,
                song_sections: Vec::new(),
                vocal_sync_anchors,
                dialogue_segments: Vec::new(),
                dialogue_pauses: Vec::new(),
                reversal_points: Vec::new(),
            },
        },
        lock_table,
        cumulative_protected_set: CumulativeProtectedSet {
            as_of_rev: 1,
            protected_lock_id_set: Vec::new(),
            entries: Vec::new(),
        },
    }
}

/// Opens an existing `ProjectStore`, verifies `Undo -> Undo -> Redo -> Redo` across V2 -> V1 -> V0 -> V1 -> V2,
/// and returns all 5 snapshots' 4-state/6-state hashes. Used both in-process and from `--verify-reopen-store`.
pub fn verify_reopen_store_sequence(
    store_dir: &Path,
    subprocess_used: bool,
) -> Result<ReopenUndoRedoResult, String> {
    let (mut store, mut session, _rep) =
        ProjectStore::open_store(store_dir).map_err(|e| format!("reopen open_store: {e}"))?;
    let v2_open = session.four_state_hashes().map_err(|e| e.to_string())?;
    let u1 = store
        .commit_undo(&mut session, false)
        .map_err(|e| format!("reopen undo 1: {e}"))?
        .ok_or_else(|| "expected undo 1 on reopen".to_string())?;
    let v1_after_undo = session.four_state_hashes().map_err(|e| e.to_string())?;

    let u2 = store
        .commit_undo(&mut session, false)
        .map_err(|e| format!("reopen undo 2: {e}"))?
        .ok_or_else(|| "expected undo 2 on reopen".to_string())?;
    let v0_after_undo = session.four_state_hashes().map_err(|e| e.to_string())?;

    let r1 = store
        .commit_redo(&mut session, false)
        .map_err(|e| format!("reopen redo 1: {e}"))?
        .ok_or_else(|| "expected redo 1 on reopen".to_string())?;
    let v1_after_redo = session.four_state_hashes().map_err(|e| e.to_string())?;

    let r2 = store
        .commit_redo(&mut session, false)
        .map_err(|e| format!("reopen redo 2: {e}"))?
        .ok_or_else(|| "expected redo 2 on reopen".to_string())?;
    let v2_after_redo = session.four_state_hashes().map_err(|e| e.to_string())?;

    let outcome_hashes_match = u1.state_hash == v1_after_undo.state_hash
        && u1.frame_map_hash == v1_after_undo.frame_map_hash
        && u2.state_hash == v0_after_undo.state_hash
        && u2.frame_map_hash == v0_after_undo.frame_map_hash
        && r1.state_hash == v1_after_redo.state_hash
        && r1.frame_map_hash == v1_after_redo.frame_map_hash
        && r2.state_hash == v2_after_redo.state_hash
        && r2.frame_map_hash == v2_after_redo.frame_map_hash;
    let ok = outcome_hashes_match && v1_after_undo == v1_after_redo && v2_open == v2_after_redo;
    Ok(ReopenUndoRedoResult {
        ok,
        subprocess_used,
        v2_open,
        v1_after_undo,
        v0_after_undo,
        v1_after_redo,
        v2_after_redo,
    })
}

fn check_rejected_negative(
    case_id: &str,
    base_project: &Project,
    expected_code: ConflictCode,
    cmd: ManualCommand,
    detail: &str,
) -> Result<NegativeCaseResult, String> {
    let mut sess = Session::new(base_project.clone());
    let before = sess.four_state_hashes().map_err(|e| e.to_string())?;
    let outcome = sess.execute_manual(cmd).map_err(|e| e.to_string())?;
    let after = sess.four_state_hashes().map_err(|e| e.to_string())?;
    let unchanged = before == after;

    let (rejected, observed_codes): (bool, Vec<String>) = match outcome {
        CommandOutcome::Rejected { diagnostics, .. } => (
            true,
            diagnostics
                .iter()
                .map(|d| d.diagnostic.primary_code.as_str().to_string())
                .collect(),
        ),
        CommandOutcome::ReviewPending { diagnostics, .. } => (
            false,
            diagnostics
                .iter()
                .map(|d| format!("Pending:{}", d.diagnostic.primary_code.as_str()))
                .collect(),
        ),
        CommandOutcome::Committed { .. } => (false, vec!["COMMITTED_UNEXPECTEDLY".into()]),
    };

    let code_ok = observed_codes
        .iter()
        .any(|c| c == expected_code.as_str());
    Ok(NegativeCaseResult {
        case_id: case_id.into(),
        ok: rejected && code_ok && unchanged,
        expected_code: expected_code.as_str().into(),
        observed_codes,
        state_unchanged: unchanged,
        detail: detail.into(),
    })
}

/// Executes V0 -> V1 -> Undo -> Redo -> V2 -> Undo -> Redo -> Save -> Reopen -> Undo -> Redo
/// plus all 6 negative counterexamples (`A-05`, `A-06`).
pub fn run_chorus_edit_and_negatives(
    v0_project: &Project,
    media_root: &Path,
    store_dir: &Path,
    desktop_bin: Option<&Path>,
) -> Result<(U08EditAndNegativeReport, Project), String> {
    if store_dir.exists() {
        let _ = std::fs::remove_dir_all(store_dir);
    }
    std::fs::create_dir_all(store_dir).map_err(|e| e.to_string())?;

    let v0_violations = validate_project(v0_project);
    if !v0_violations.is_empty() {
        return Err(format!("V0 validation failed: {v0_violations:?}"));
    }

    let mut session = Session::new(v0_project.clone());
    let (mut store, _init_meta) =
        ProjectStore::init_handle(store_dir, &session).map_err(|e| format!("init_handle: {e}"))?;
    let v0_hashes = session.four_state_hashes().map_err(|e| e.to_string())?;

    // Step V1: ReplaceSameLength on [173, 299) (`clp_v0_04`: htp_dr1_c12 -> htp_d2_c12).
    let cmd_v1 = ManualCommand::ReplaceSameLength {
        target_clip_id: "clp_v0_04".into(),
        new_clip_id: "clp_v1_04".into(),
        new_asset_id: "htp_d2_c12".into(),
        new_src_range: fr24(0, 126),
        new_speed: None,
        speed_approved: true,
        new_audio_muted: Some(true),
    };
    let out_v1 = store
        .commit_manual(&mut session, cmd_v1, false)
        .map_err(|e| format!("V1 commit_manual: {e}"))?;
    match out_v1 {
        CommandOutcome::Committed { .. } => {}
        other => return Err(format!("V1 unexpected outcome: {other:?}")),
    }
    let v1_hashes = session.four_state_hashes().map_err(|e| e.to_string())?;

    let v1_undo = store
        .commit_undo(&mut session, false)
        .map_err(|e| format!("V1 undo: {e}"))?
        .ok_or_else(|| "missing V1 undo".to_string())?;
    let v1_undo_hashes = session.four_state_hashes().map_err(|e| e.to_string())?;
    let v1_redo = store
        .commit_redo(&mut session, false)
        .map_err(|e| format!("V1 redo: {e}"))?
        .ok_or_else(|| "missing V1 redo".to_string())?;
    let v1_redo_hashes = session.four_state_hashes().map_err(|e| e.to_string())?;
    let v1_roundtrip = v1_undo_hashes == v0_hashes
        && v1_undo.state_hash == v0_hashes.state_hash
        && v1_undo.frame_map_hash == v0_hashes.frame_map_hash
        && v1_redo_hashes == v1_hashes
        && v1_redo.state_hash == v1_hashes.state_hash
        && v1_redo.frame_map_hash == v1_hashes.frame_map_hash;

    // Step V2: OverwriteClip [650, 720) (merges 2 tail cuts into htp_d3_c16 src [0, 70)).
    let cmd_v2 = ManualCommand::OverwriteClip {
        track_id: "trk_v1".into(),
        tl_range: fr24(650, 720),
        asset_id: "htp_d3_c16".into(),
        src_range: fr24(0, 70),
        new_clip_id: "clp_v2_08".into(),
        role_hint: Some(AssetRole::Dance),
    };
    let out_v2 = store
        .commit_manual(&mut session, cmd_v2, false)
        .map_err(|e| format!("V2 commit_manual: {e}"))?;
    match out_v2 {
        CommandOutcome::Committed { .. } => {}
        other => return Err(format!("V2 unexpected outcome: {other:?}")),
    }
    let v2_hashes = session.four_state_hashes().map_err(|e| e.to_string())?;

    let v2_undo = store
        .commit_undo(&mut session, false)
        .map_err(|e| format!("V2 undo: {e}"))?
        .ok_or_else(|| "missing V2 undo".to_string())?;
    let v2_undo_hashes = session.four_state_hashes().map_err(|e| e.to_string())?;
    let v2_redo = store
        .commit_redo(&mut session, false)
        .map_err(|e| format!("V2 redo: {e}"))?
        .ok_or_else(|| "missing V2 redo".to_string())?;
    let v2_redo_hashes = session.four_state_hashes().map_err(|e| e.to_string())?;
    let v2_roundtrip = v2_undo_hashes == v1_hashes
        && v2_undo.state_hash == v1_hashes.state_hash
        && v2_undo.frame_map_hash == v1_hashes.frame_map_hash
        && v2_redo_hashes == v2_hashes
        && v2_redo.state_hash == v2_hashes.state_hash
        && v2_redo.frame_map_hash == v2_hashes.frame_map_hash;

    store
        .save_generation(&session)
        .map_err(|e| format!("save_generation: {e}"))?;
    let v2_project = session.project().clone();
    drop(store);

    // Separate-process reopen verification (`MV-X4-PROD`) when desktop binary is supplied.
    let reopen_check = if let Some(bin) = desktop_bin.filter(|p| p.is_file()) {
        let rep_path = store_dir.join("reopen_subprocess_report.json");
        let status = Command::new(bin)
            .args([
                "--verify-reopen-store",
                &store_dir.to_string_lossy(),
                &rep_path.to_string_lossy(),
            ])
            .status()
            .map_err(|e| format!("spawn reopen process: {e}"))?;
        if !status.success() {
            return Err(format!("reopen subprocess exited with {status}"));
        }
        let raw = std::fs::read(&rep_path).map_err(|e| e.to_string())?;
        serde_json::from_slice::<ReopenUndoRedoResult>(&raw).map_err(|e| e.to_string())?
    } else {
        verify_reopen_store_sequence(store_dir, false)?
    };

    let reopen_hashes_match = reopen_check.ok
        && reopen_check.v2_open == v2_hashes
        && reopen_check.v1_after_undo == v1_hashes
        && reopen_check.v0_after_undo == v0_hashes
        && reopen_check.v1_after_redo == v1_hashes
        && reopen_check.v2_after_redo == v2_hashes;

    // 6 negative counterexamples against V2 (`A-06`).
    let mut negs = Vec::with_capacity(6);
    negs.push(check_rejected_negative(
        "NEG-1-QUARANTINED",
        &v2_project,
        ConflictCode::UnusableOrIsolated,
        ManualCommand::ReplaceSameLength {
            target_clip_id: "clp_v1_04".into(),
            new_clip_id: "clp_bad_q".into(),
            new_asset_id: "htp_unusable_raw".into(),
            new_src_range: fr24(0, 126),
            new_speed: None,
            speed_approved: true,
            new_audio_muted: Some(true),
        },
        "UnusableQuarantined raw asset rejected with 6-state preserved",
    )?);
    negs.push(check_rejected_negative(
        "NEG-2-BLIND-ISOLATED",
        &v2_project,
        ConflictCode::UnusableOrIsolated,
        ManualCommand::ReplaceSameLength {
            target_clip_id: "clp_v1_04".into(),
            new_clip_id: "clp_bad_ref".into(),
            new_asset_id: "htp_blind_ref".into(),
            new_src_range: fr24(0, 126),
            new_speed: None,
            speed_approved: true,
            new_audio_muted: Some(true),
        },
        "ReferenceIsolated blind video rejected with 6-state preserved",
    )?);
    negs.push(check_rejected_negative(
        "NEG-3-SOURCE-SHORTAGE",
        &v2_project,
        ConflictCode::SourceShortage,
        ManualCommand::ReplaceSameLength {
            target_clip_id: "clp_v0_05".into(),
            new_clip_id: "clp_bad_short".into(),
            new_asset_id: "htp_d2_c16".into(),
            new_src_range: fr24(0, 133),
            new_speed: None,
            speed_approved: true,
            new_audio_muted: Some(true),
        },
        "Source shorter than slot duration rejected with CONFLICT_SOURCE_SHORTAGE",
    )?);
    negs.push(check_rejected_negative(
        "NEG-4-LOCK-VIOLATION",
        &v2_project,
        ConflictCode::LockViolation,
        ManualCommand::DeleteClip {
            clip_id: "clp_v0_01".into(),
            ripple: false,
        },
        "LOCK-01 HardLock clip deletion rejected with CONFLICT_LOCK_VIOLATION",
    )?);
    negs.push(check_rejected_negative(
        "NEG-5-UNAPPROVED-SPEED",
        &v2_project,
        ConflictCode::UnapprovedSpeed,
        ManualCommand::ReplaceSameLength {
            target_clip_id: "clp_v1_04".into(),
            new_clip_id: "clp_bad_speed".into(),
            new_asset_id: "htp_dr1_c12".into(),
            new_src_range: fr24(0, 63),
            new_speed: Some(Speed { num: 1, den: 2 }),
            speed_approved: false,
            new_audio_muted: Some(true),
        },
        "Unapproved speed change rejected with CONFLICT_UNAPPROVED_SPEED",
    )?);

    // Negative 6: Pre-render gate blocks a disallowed non-guide audio role with
    // 409 & zero output bytes (guide track export flags themselves are auto-excluded).
    let neg_out_dir = store_dir.join("neg_blocked_render");
    let _ = std::fs::remove_dir_all(&neg_out_dir);
    let mut bad_guide_proj = v2_project.clone();
    if let Some(asset) = bad_guide_proj
        .assets
        .iter_mut()
        .find(|a| a.role == AssetRole::MasterAudio)
    {
        asset.role = AssetRole::Bgm;
    }
    let diags_before = check_project_pre_render_diagnostics(&bad_guide_proj, media_root);
    let compositor = CompositorContext::empty(false);
    let (status_code, resp) = execute_local_render(
        &bad_guide_proj,
        media_root,
        &compositor,
        &neg_out_dir,
        &[store_dir.to_path_buf()],
        &LocalRenderRequest {
            compare_mode: Some("sw-bitexact".into()),
            preset: Some("medium".into()),
            out_dir: None,
            dual_verify: Some(false),
            verify_replay: Some(false),
            compare_preview: Some(false),
        export_settings: None,
        effect_recipes: None,
        range_start_frame: None,
        range_end_frame: None,
},
    );
    let zero_files = !neg_out_dir.join("montacut-export.mp4").exists()
        && !neg_out_dir.join("montacut-export.wav").exists();
    let observed_codes: Vec<String> = resp.diagnostics.iter().map(|d| d.code.clone()).collect();
    let guide_blocked = status_code == 409
        && resp.blocked
        && zero_files
        && (!diags_before.is_empty() || !observed_codes.is_empty());
    negs.push(NegativeCaseResult {
        case_id: "NEG-6-PRERENDER-GUIDE-AUDIO".into(),
        ok: guide_blocked,
        expected_code: ConflictCode::GuideAudioLeak.as_str().into(),
        observed_codes,
        state_unchanged: zero_files,
        detail: format!("status={status_code}, blocked={}, zero_files={zero_files}", resp.blocked),
    });

    let active_video_count = v0_project
        .assets
        .iter()
        .filter(|a| a.media_kind == MediaKind::Video && a.pool_status == PoolStatus::ActiveValid)
        .count();
    let audio_count = v0_project
        .assets
        .iter()
        .filter(|a| a.media_kind == MediaKind::Audio)
        .count();
    let quarantined_or_isolated_count = v0_project
        .assets
        .iter()
        .filter(|a| {
            matches!(
                a.pool_status,
                PoolStatus::UnusableQuarantined | PoolStatus::ReferenceIsolated
            )
        })
        .count();
    let magnetic_mode = v0_project
        .timeline
        .tracks
        .iter()
        .find(|t| t.track_id == "trk_v1")
        .map(|t| t.magnetic_mode)
        .unwrap_or(true);
    let origin_audio_sample = v0_project
        .timeline
        .sequence
        .origin_binding
        .as_ref()
        .map(|o| o.source_audio_origin_sample);

    let all_negs_ok = negs.iter().all(|n| n.ok);
    let undo_redo_roundtrip_ok = v1_roundtrip && v2_roundtrip;
    let ok = undo_redo_roundtrip_ok
        && reopen_hashes_match
        && all_negs_ok
        && !magnetic_mode
        && origin_audio_sample == Some(1_810_000)
        && active_video_count == 46
        && audio_count == 3
        && quarantined_or_isolated_count == 2;

    Ok((
        U08EditAndNegativeReport {
            ok,
            init_valid: true,
            asset_count: v0_project.assets.len(),
            active_video_count,
            audio_count,
            quarantined_or_isolated_count,
            magnetic_mode,
            origin_audio_sample,
            v0_hashes,
            v1_hashes,
            v2_hashes,
            undo_redo_roundtrip_ok,
            reopen_check,
            negative_cases: negs,
        },
        v2_project,
    ))
}

fn load_or_build_htp_chorus_v0(copy_root: &Path, cache_dir: &Path) -> Result<Project, String> {
    let init_path = copy_root.join("htp_chorus_init.project.json");
    if init_path.is_file() {
        let raw = std::fs::read(&init_path)
            .map_err(|e| format!("read {}: {e}", init_path.display()))?;
        let proj: Project =
            serde_json::from_slice(&raw).map_err(|e| format!("parse htp_chorus_init: {e}"))?;
        // Ensure proxies exist for every active video cut so preview compositor matches output cleanly.
        for asset in &proj.assets {
            if asset.media_kind == MediaKind::Video && asset.pool_status == PoolStatus::ActiveValid
            {
                let abs = copy_root.join(&asset.rel_path);
                if abs.is_file() {
                    let _ = generate_proxy(&abs, asset, fps24(), cache_dir);
                    let _ = generate_waveform(&abs, asset, cache_dir);
                }
            } else if asset.media_kind == MediaKind::Audio
                && asset.pool_status == PoolStatus::ActiveValid
            {
                let abs = copy_root.join(&asset.rel_path);
                if abs.is_file() {
                    let _ = generate_waveform(&abs, asset, cache_dir);
                }
            }
        }
        return Ok(proj);
    }

    let manifest_path = copy_root.join("htp_ingest_manifest.json");
    if manifest_path.is_file() {
        let raw = std::fs::read(&manifest_path).map_err(|e| e.to_string())?;
        let manifest: IngestManifest = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
        let ingest = ingest_manifest(&manifest).map_err(|e| format!("ingest_manifest: {e}"))?;
        for asset in &ingest.assets {
            if asset.pool_status == PoolStatus::ActiveValid {
                let abs = copy_root.join(&asset.rel_path);
                if asset.media_kind == MediaKind::Video {
                    let _ = generate_proxy(&abs, asset, fps24(), cache_dir);
                }
                let _ = generate_waveform(&abs, asset, cache_dir);
            }
        }
        let proj = assemble_htp_chorus_v0_project(ingest.assets, "htp-chorus-u08");
        if let Ok(bytes) = serde_json::to_vec_pretty(&proj) {
            let _ = std::fs::write(&init_path, bytes);
        }
        return Ok(proj);
    }

    // Fallback: upgrade U05 `htp_project.json` if staged in `copy_root`.
    let u05_path = copy_root.join("htp_project.json");
    if u05_path.is_file() {
        let raw = std::fs::read(&u05_path).map_err(|e| e.to_string())?;
        let u05_proj: Project = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
        let proj = assemble_htp_chorus_v0_project(u05_proj.assets, "htp-chorus-u08");
        if let Ok(bytes) = serde_json::to_vec_pretty(&proj) {
            let _ = std::fs::write(&init_path, bytes);
        }
        return Ok(proj);
    }

    Err(format!(
        "neither htp_chorus_init.project.json, htp_ingest_manifest.json, nor htp_project.json found in '{}'",
        copy_root.display()
    ))
}

fn snapshot_asset_hashes(copy_root: &Path, project: &Project) -> Result<BTreeMap<String, String>, String> {
    let mut map = BTreeMap::new();
    for asset in &project.assets {
        let p = copy_root.join(&asset.rel_path);
        let sha = sha256_of_file(&p)?;
        map.insert(asset.asset_id.clone(), sha);
    }
    Ok(map)
}

/// Full live U08 HTP Chorus E2E runner on an isolated read-only copy directory (`copy_root`).
pub fn run_u08_chorus_e2e(
    copy_root: &Path,
    cache_dir: &Path,
    out_dir: &Path,
    desktop_bin: Option<&Path>,
) -> Result<U08ChorusE2eReport, String> {
    std::fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let v0_project = load_or_build_htp_chorus_v0(copy_root, cache_dir)?;
    let before_hashes = snapshot_asset_hashes(copy_root, &v0_project)?;

    // A-02: Verify proxy registration resolves real proxy dims (`<= 640px`), not hardcoded sequence dims.
    let pool = Arc::new(ProxyDecoderPool::empty(false));
    pool.register_project_assets_with_roots(
        &v0_project,
        Some(copy_root),
        &[cache_dir.to_path_buf(), copy_root.to_path_buf()],
    );
    let mut proxy_count = 0usize;
    let mut sample_dims = None;
    for asset in &v0_project.assets {
        if asset.media_kind == MediaKind::Video
            && asset.pool_status == PoolStatus::ActiveValid
            && let Some(spec) = pool.spec_for(&asset.asset_id)
        {
            proxy_count += 1;
            if sample_dims.is_none() {
                sample_dims = Some((spec.width, spec.height));
            }
        }
    }

    // A-03: Verify explicit master audio resolution rejects muted/guide WAVs.
    let master_wav = resolve_master_audio_wav(&v0_project, Some(copy_root));
    let mut muted_proj = v0_project.clone();
    if let Some(t) = muted_proj
        .timeline
        .tracks
        .iter_mut()
        .find(|t| t.track_id == "trk_a_master")
    {
        t.muted = true;
    }
    let rejected_muted = resolve_master_audio_wav(&muted_proj, Some(copy_root)).is_none();

    // A-04, A-05, A-06: Init invariants + V0->V1->V2 Undo/Redo + Reopen + 6 Negatives.
    let store_dir = out_dir.join("chorus_store");
    let (edit_and_negatives, v2_project) =
        run_chorus_edit_and_negatives(&v0_project, copy_root, &store_dir, desktop_bin)?;

    // Register any new proxies & build compositor with no overlays for 0f comparison.
    pool.register_project_assets_with_roots(
        &v2_project,
        Some(copy_root),
        &[cache_dir.to_path_buf(), copy_root.to_path_buf()],
    );
    let compositor = CompositorContext::from_decoders(Arc::clone(&pool));
    let allowed_roots = [cache_dir.to_path_buf(), out_dir.to_path_buf()];

    // A-07a: SwBitExact dual render + replay + 0f preview comparison.
    let sw_out = out_dir.join("sw_bitexact");
    let (sw_code, sw_render) = execute_local_render(
        &v2_project,
        copy_root,
        &compositor,
        &sw_out,
        &allowed_roots,
        &LocalRenderRequest {
            compare_mode: Some("sw-bitexact".into()),
            preset: Some("medium".into()),
            out_dir: None,
            dual_verify: Some(true),
            verify_replay: Some(true),
            compare_preview: Some(true),
        export_settings: None,
        effect_recipes: None,
        range_start_frame: None,
        range_end_frame: None,
},
    );

    // A-07b: HwDecodeExact dual render + 0f preview comparison.
    let hw_out = out_dir.join("hw_decode_exact");
    let (hw_code, hw_render) = execute_local_render(
        &v2_project,
        copy_root,
        &compositor,
        &hw_out,
        &allowed_roots,
        &LocalRenderRequest {
            compare_mode: Some("hw-decode-exact".into()),
            preset: Some("medium".into()),
            out_dir: None,
            dual_verify: Some(true),
            verify_replay: Some(false),
            compare_preview: Some(true),
        export_settings: None,
        effect_recipes: None,
        range_start_frame: None,
        range_end_frame: None,
},
    );

    let after_hashes = snapshot_asset_hashes(copy_root, &v0_project)?;
    let diff_count = before_hashes
        .iter()
        .filter(|(k, v)| after_hashes.get(*k) != Some(*v))
        .count();

    let a02_ok = proxy_count == 46
        && sample_dims.is_some_and(|(w, h)| w.max(h) <= 640);
    let a03_ok = master_wav
        .as_ref()
        .is_some_and(|p| p.ends_with("original_30s.wav"))
        && rejected_muted;
    let sw_ok = sw_code == 200
        && sw_render.ok
        && sw_render.mp4_bytes_equal == Some(true)
        && sw_render.wav_bytes_equal == Some(true)
        && sw_render.master_pcm_max_abs_diff == Some(0)
        && sw_render.nb_frames == Some(720)
        && sw_render.wav_sample_count == Some(1_440_000)
        && sw_render.replay_matches_run_a == Some(true)
        && sw_render
            .preview_vs_output
            .as_ref()
            .is_some_and(|p| p.all_zero_frame_aligned);
    let hw_ok = hw_code == 200
        && hw_render.ok
        && hw_render.decoded_video_framemd5_equal == Some(true)
        && hw_render.decoded_audio_pcm_equal == Some(true)
        && hw_render.master_pcm_max_abs_diff == Some(0)
        && hw_render.nb_frames == Some(720)
        && hw_render.wav_sample_count == Some(1_440_000)
        && hw_render
            .preview_vs_output
            .as_ref()
            .is_some_and(|p| p.all_zero_frame_aligned);

    let ok = diff_count == 0
        && before_hashes.len() == 51
        && a02_ok
        && a03_ok
        && edit_and_negatives.ok
        && sw_ok
        && hw_ok;

    let report = U08ChorusE2eReport {
        ok,
        copy_root: copy_root.to_string_lossy().into_owned(),
        cache_dir: cache_dir.to_string_lossy().into_owned(),
        out_dir: out_dir.to_string_lossy().into_owned(),
        a01_file_count: before_hashes.len(),
        a01_diff_count: diff_count,
        a02_proxy_count: proxy_count,
        a02_sample_proxy_dims: sample_dims,
        a03_master_wav: master_wav.map(|p| p.to_string_lossy().into_owned()),
        a03_rejected_muted_master: rejected_muted,
        edit_and_negatives,
        sw_render,
        hw_render,
        human_checks: default_u08_human_checks(),
    };

    let rep_json = serde_json::to_vec_pretty(&report).map_err(|e| e.to_string())?;
    std::fs::write(out_dir.join("u08_chorus_e2e_report.json"), rep_json)
        .map_err(|e| e.to_string())?;

    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use montacut_ir::model::{AssetStatus, QuarantineReason};

    fn synthetic_u08_htp_pool() -> Vec<MediaAsset> {
        let mut assets = Vec::with_capacity(51);
        let mk_video = |id: &str, role: AssetRole, frames: i64, status: PoolStatus, q: Option<QuarantineReason>| MediaAsset {
            asset_id: id.into(),
            rel_path: format!("videos/{id}.mp4"),
            content_sha256: "a".repeat(64),
            media_kind: MediaKind::Video,
            role,
            sub_role: None,
            source_part_id: None,
            pool_status: status,
            quarantine_reason: q,
            stream_timebase: 24,
            source_start: f24(0),
            duration: f24(frames),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "synthetic_u08_test".into(),
        };

        let s1_lens = [74, 89, 100, 100, 99, 100, 113];
        for (i, len) in s1_lens.into_iter().enumerate() {
            assets.push(mk_video(
                &format!("htp_s1_c{:02}", 10 + i),
                AssetRole::Singer1,
                len,
                PoolStatus::ActiveValid,
                None,
            ));
        }
        for c in 10..=16 {
            assets.push(mk_video(
                &format!("htp_s2_c{c:02}"),
                AssetRole::Singer2,
                133,
                PoolStatus::ActiveValid,
                None,
            ));
        }
        for c in 9..=16 {
            assets.push(mk_video(
                &format!("htp_d1_c{c:02}"),
                AssetRole::Dance,
                112,
                PoolStatus::ActiveValid,
                None,
            ));
            assets.push(mk_video(
                &format!("htp_d2_c{c:02}"),
                AssetRole::Dance,
                126,
                PoolStatus::ActiveValid,
                None,
            ));
            assets.push(mk_video(
                &format!("htp_dr1_c{c:02}"),
                AssetRole::Drama,
                126,
                PoolStatus::ActiveValid,
                None,
            ));
            assets.push(mk_video(
                &format!("htp_d3_c{c:02}"),
                AssetRole::Dance,
                120,
                PoolStatus::ActiveValid,
                None,
            ));
        }
        assert_eq!(assets.len(), 46);

        let mk_audio = |id: &str, rel: &str, role: AssetRole| MediaAsset {
            asset_id: id.into(),
            rel_path: rel.into(),
            content_sha256: "b".repeat(64),
            media_kind: MediaKind::Audio,
            role,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 48_000,
            source_start: RationalTime::new(0, 48_000, 1),
            duration: RationalTime::new(1_440_000, 48_000, 1),
            embedded_audio_present: false,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "synthetic_u08_test".into(),
        };
        assets.push(mk_audio("htp_master_audio", "audio/original_30s.wav", AssetRole::MasterAudio));
        assets.push(mk_audio("htp_vocal_guide", "audio/vocal_30s.wav", AssetRole::VocalGuide));
        assets.push(mk_audio("htp_mr_guide", "audio/mr_30s.wav", AssetRole::MrGuide));

        assets.push(mk_video(
            "htp_unusable_raw",
            AssetRole::Singer1,
            74,
            PoolStatus::UnusableQuarantined,
            Some(QuarantineReason::UnalignedRaw),
        ));
        assets.push(mk_video(
            "htp_blind_ref",
            AssetRole::Other,
            720,
            PoolStatus::ReferenceIsolated,
            None,
        ));
        assert_eq!(assets.len(), 51);
        assets
    }

    #[test]
    fn u08_chorus_edit_undo_redo_reopen_and_6_negatives_pass_offline() {
        static NEXT_U08_DIR_ID: AtomicU64 = AtomicU64::new(0);
        let seq = NEXT_U08_DIR_ID.fetch_add(1, Ordering::Relaxed);
        let base = std::env::temp_dir().join(format!(
            "montacut_u08_offline_test_{}_{}",
            std::process::id(),
            seq
        ));
        let _ = std::fs::remove_dir_all(&base);
        let media = base.join("media");
        let store = base.join("store");
        std::fs::create_dir_all(&media).unwrap();

        let v0 = assemble_htp_chorus_v0_project(synthetic_u08_htp_pool(), "htp-u08-offline");
        let (rep, v2) = run_chorus_edit_and_negatives(&v0, &media, &store, None)
            .expect("u08 edit & negatives");

        assert!(rep.ok, "unexpected u08 report failure: {rep:?}");
        assert_eq!(rep.asset_count, 51);
        assert_eq!(rep.active_video_count, 46);
        assert_eq!(rep.audio_count, 3);
        assert_eq!(rep.quarantined_or_isolated_count, 2);
        assert!(!rep.magnetic_mode);
        assert_eq!(rep.origin_audio_sample, Some(1_810_000));
        assert!(rep.undo_redo_roundtrip_ok);
        assert!(rep.reopen_check.ok);
        assert_eq!(rep.negative_cases.len(), 6);
        for neg in &rep.negative_cases {
            assert!(neg.ok, "negative case failed: {neg:?}");
        }
        assert!(v2.timeline.clips.iter().any(|c| c.clip_id == "clp_v2_08"));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn u08_human_checks_stay_pending_human_check() {
        let checks = default_u08_human_checks();
        assert_eq!(checks.len(), 5);
        assert!(checks.iter().all(|c| c.status == "PENDING_HUMAN_CHECK"));

        let spoofed: Vec<_> = checks
            .into_iter()
            .map(|mut c| {
                c.status = "PASS".into();
                c
            })
            .collect();
        let pkg = build_u08_human_check_template("mac2-test", &spoofed, Some("note"));
        assert_eq!(pkg["overall_status"], "PENDING_HUMAN_CHECK");
        assert_eq!(pkg["auto_pass_prohibited"], true);
        let items = pkg["items"].as_array().unwrap();
        assert!(items.iter().all(|i| i["status"] == "PENDING_HUMAN_CHECK"));
    }
}
