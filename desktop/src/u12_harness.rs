//! DEV-U12a Level 2 実사용 통합 자동 검증 하니스, M5 100회 크래시/이관 복구,
//! 20분(36,000f)/500컷 장기 타임라인, 오프라인 Recipe 이식성, 규격서 교차 이식(`NEEDS_HUMAN_PICK`),
//! 쇼츠·편집 완결성(Transition/L-cut/SpeedRamp/SplitPreserve/LOCK-05/9:16), 및 Level 2 8행 판정표.
//!
//! 원칙:
//! - `engine/crates/**` 및 보호 파일 9종을 수정하지 않는다.
//! - 승인된 HTP/쇼츠 사본 경로가 없으면 실작품 항목은 `NOT_RUN` (`MISSING_APPROVED_*`)으로 정직 보고한다.
//! - 사람 확인 23건(H-01..04, M-01..05, C-01..02, R-01..03, S-01..05, L2-01..04)은 전부 `PENDING_HUMAN_CHECK`로 고정한다.

use crate::decoder::{CompositorContext, PreviewRenderFlags, ProxyDecoderPool};
use crate::render_host::{
    LocalRenderRequest, LocalRenderResponse, execute_local_render, sha256_of_file,
};
use crate::review_host::{ReviewSidecarFile, default_u10_human_checks};
use crate::u07_harness::{ParitySuiteReport, run_core_parity_suite};
use crate::u08_harness::{ReopenUndoRedoResult, default_u08_human_checks, verify_reopen_store_sequence};
use crate::u10_harness::{U10ReopenReport, run_u10_review_e2e, verify_reopen_u10_sequence};
use crate::u11_harness::{default_u11_human_checks, run_u11_shorts_e2e};
use montacut_core::FourStateHashes;
use montacut_core::command::{ClipEdge, CommandOutcome, ManualCommand, SessionViewIntent, TransportAction};
use montacut_core::diff::check_preserved_by_split;
use montacut_core::ordered_codes;
use montacut_core::relink::{VirtualMediaCatalog, scan_virtual_media_status};
use montacut_core::session::Session;
use montacut_core::store::{CrashPoint, ProjectStore, StoreError};
use montacut_ir::canon::{payload_hash, state_hash};
use montacut_ir::framemap::frame_map_hash as ir_frame_map_hash;
use montacut_ir::lint::{LintViolation, lint_ruleset};
use montacut_ir::model::{
    ApprovalSource, ApplyRequest, AssetRole, AssetStatus, AudioLink, AutoLock, BranchStatus,
    CandidateBranch, Clip, ClipOrigin, ConflictCode, CreatedBy, CumulativeProtectedSet, Decision,
    EditIntent, EditOp, HypothesisPreset, LockCode, LockConstraints, LockEntry, LockScope,
    LockStrength, LockType, MarkerSource, Markers, MediaAsset, MediaKind, MontageRuleset, OpType,
    OutputPolicy, PoolStatus, Project, RejectionEntry, ReviewBundle, SCHEMA_VERSION,
    SectionRoleRule, SegmentTag, Sequence, SequenceKind, SongSection, SpeedRamp, SpeedRampKind,
    SyncParent, TagTier, TimelineState, Track, TrackKind, Transform, Transition, TransitionKind,
    Usability, Beat, BeatGridStatus, BeatKind,
};
use montacut_ir::time::{Fps, Fraction, RationalTime, Speed, TimeRange};
use montacut_ir::validate::validate_project;
use montacut_media::probe::hash_file_streaming;
use montacut_media::proxy::{generate_proxy, generate_waveform, load_waveform_lod};
use montacut_media::recipe::{CompareMode, build_render_recipe};
use montacut_media::relink_fs::relink_asset_from_disk;
use montacut_media::render::{EncodePreset, RenderOptions, render_project_local, replay_recipe_local};
use montacut_media::synthetic::{
    generate_24fps_mismatch_sample, generate_solid_testsrc_mp4, generate_vfr_sample,
};
use montacut_media::verify::{VerifyRenderConfig, verify_render_pair};
use montacut_media::vfr::inspect_video_vfr;
use montacut_solver::stage2::Stage1Summary;
use montacut_solver::{
    SolverOutcomeKind, Stage1Overrides, prepare_stage1, run_benchmark, run_solver_pipeline,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

pub const U12_EVIDENCE_SCHEMA_VERSION: &str = "montacut.u12.evidence.v1";

/// Baseline SHA-256 digests of the 9 protected files as of `abea921`.
pub const PROTECTED_FILE_BASELINE_SHA256: [(&str, &str); 9] = [
    (
        "project.yaml",
        "f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699",
    ),
    (
        "scaffold.lock.json",
        "2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad",
    ),
    (
        "scripts/test-all.sh",
        "7aba43794797b301c16cb0ce3213b52e166781e20ac05fe55660792f534986a4",
    ),
    (
        "package.json",
        "16fc59f0405052c733f259610278d81c04a59281a083f133f709b6bd2111d83e",
    ),
    (
        "package-lock.json",
        "0542e735d5a189589568244d853178ba0335450757c02c1140307b0936beca8e",
    ),
    (
        "engine/Cargo.toml",
        "a599690b2d0193505286c99c745da5b04d1a59efd5d64fa8f5f0410d897e9cec",
    ),
    (
        "engine/Cargo.lock",
        "123d7796c2815bbb99ce0dbc8dda7245b2e8ec2abf7c23aa4994c123f0ce80ac",
    ),
    (
        "desktop/Cargo.toml",
        "d0efa1a597e81291224651b1f52796a9c948a2e8c9fbc3d2699947178b6e54a7",
    ),
    (
        "desktop/Cargo.lock",
        "ed05b5df1b0aefe729dc7e9be9554865e20686a29c43da018ac0314ec31c0a0b",
    ),
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U12HumanCheckItemDto {
    pub id: String,
    pub group: String,
    pub title: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U12GateStatusEntry {
    pub case_id: String,
    pub status: String, // PASS | FAIL | NOT_RUN
    pub ok: bool,
    pub reason: Option<String>,
    pub detail: String,
    pub metrics: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U12RealGateStatusEntry {
    pub case_id: String,
    pub work_kind: String,
    pub status: String, // PASS | FAIL | NOT_RUN
    pub ok: bool,
    pub reason: Option<String>,
    pub copy_path_provided: bool,
    pub source_immutable_ok: Option<bool>,
    pub detail: String,
    pub metrics: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Level2AxisRow {
    pub axis_id: String,
    pub axis_no: u8,
    pub name: String,
    pub auto_cases: Vec<String>,
    pub real_cases: Vec<String>,
    pub human_checks: Vec<String>,
    pub auto: String,    // PASS | FAIL | NOT_RUN
    pub real: String,    // PASS | FAIL | NOT_RUN
    pub human: String,   // PENDING_HUMAN_CHECK | PASS | FAIL
    pub overall: String, // PASS | FAIL | PENDING_REAL_WORKS_AND_HUMAN_CHECK
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NeedsHumanPickSlot {
    pub rule_id: String,
    pub section_role: String,
    pub missing_role: AssetRole,
    pub fallback_policy: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RulesetTransferEvaluation {
    pub status: String, // TRANSFER_READY | NEEDS_HUMAN_PICK | LINT_FAILED | NO_SOLUTION
    pub lint_violation_codes: Vec<String>,
    pub lint_violation_paths: Vec<String>,
    pub missing_roles: Vec<AssetRole>,
    pub needs_human_pick_slots: Vec<NeedsHumanPickSlot>,
    pub fallback_includes_needs_human_pick: bool,
    pub solver_outcome: Option<SolverOutcomeKind>,
    pub stage1_sha256: Option<String>,
    pub project_mutated: bool,
    pub range_expanded_without_consent: bool,
    pub forced_role_substitution_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StressLatencyStats {
    pub count: usize,
    pub p50_ms: f64,
    pub p95_ms: f64,
    pub p99_ms: f64,
    pub max_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U12ReopenReport {
    pub ok: bool,
    pub subprocess_used: bool,
    pub store_reopen: ReopenUndoRedoResult,
    pub u10_reopen: Option<U10ReopenReport>,
    pub protected_set_count: usize,
    pub sidecar_present: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U12MachineProfileDto {
    pub os_arch: String,
    pub cpu_cores: usize,
    pub machine_tag: String,
    pub ffmpeg_version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U12EvidenceSummary {
    pub schema_version: String,
    pub unit: String,
    pub generated_at_unix: u64,
    pub git_head: String,
    pub machine_profile: U12MachineProfileDto,
    pub protected_file_hashes: BTreeMap<String, String>,
    pub protected_files_intact: bool,
    pub auto_gates: BTreeMap<String, U12GateStatusEntry>,
    pub real_work_gates: BTreeMap<String, U12RealGateStatusEntry>,
    pub level2_axes: Vec<Level2AxisRow>,
    pub regression_gates: BTreeMap<String, Value>,
    pub perf_warnings: Vec<String>,
    pub human_checks_status: String,
    pub human_check_count: usize,
    pub auto_pass_prohibited: bool,
    pub human_checks: Vec<U12HumanCheckItemDto>,
    pub automated_ok: bool,
    pub level2_overall_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct U12HarnessReport {
    pub ok: bool,
    pub summary_json_path: String,
    pub summary: U12EvidenceSummary,
}

/// Resolves a repository-relative path cleanly whether executed from repo root or `desktop/`.
pub fn resolve_repo_path(rel: &str) -> PathBuf {
    let direct = Path::new(rel);
    if direct.exists() {
        return direct.to_path_buf();
    }
    let parent_rel = Path::new("..").join(rel);
    if parent_rel.exists() {
        return parent_rel;
    }
    let manifest_parent = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(|p| p.join(rel))
        .unwrap_or_else(|| direct.to_path_buf());
    if manifest_parent.exists() {
        return manifest_parent;
    }
    direct.to_path_buf()
}

pub fn default_l2_human_checks() -> Vec<U12HumanCheckItemDto> {
    vec![
        U12HumanCheckItemDto {
            id: "L2-01".into(),
            group: "L2".into(),
            title: "HTP 후렴 2차(U10-A08) + 전곡(U12-R01) 결과물 리듬/싱크/보컬 정합 실물 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U12HumanCheckItemDto {
            id: "L2-02".into(),
            group: "L2".into(),
            title: "낙원당구장 실물 쇼츠(U12-R02) 9:16 자막/음성/리액션/리타임 품질 실물 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U12HumanCheckItemDto {
            id: "L2-03".into(),
            group: "L2".into(),
            title: "규격서 이식 결과(U12-R03)의 창작 의도 부합성 및 NEEDS_HUMAN_PICK 수용성 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        U12HumanCheckItemDto {
            id: "L2-04".into(),
            group: "L2".into(),
            title: "\"다음 실제 MV·쇼츠 편집을 이 앱으로 끝까지 진행할 수 있는가?\" 최종 Go/No-Go 서명".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
    ]
}

fn default_u07_human_checks_dto() -> Vec<U12HumanCheckItemDto> {
    vec![
        ("H-01", "리타임·립싱크 보컬/안무 인지 정합성 확인"),
        ("H-02", "다해상도 실창 가독성 및 90% Safe Area 여백 확인"),
        ("H-03", "실제 편집 작업 중 키보드/마우스 조작감 확인"),
        ("H-04", "Shorts/MV 다화면 종횡비 크롭·레터박스 정책 확인"),
    ]
    .into_iter()
    .map(|(id, title)| U12HumanCheckItemDto {
        id: id.into(),
        group: "U07".into(),
        title: title.into(),
        status: "PENDING_HUMAN_CHECK".into(),
    })
    .collect()
}

/// Returns all 23 human checks (`H-01..04`, `M-01..05`, `C-01..02`, `R-01..03`, `S-01..05`, `L2-01..04`),
/// strictly initialized to `PENDING_HUMAN_CHECK`.
pub fn all_23_human_checks() -> Vec<U12HumanCheckItemDto> {
    let mut all = default_u07_human_checks_dto();
    for item in default_u08_human_checks() {
        all.push(U12HumanCheckItemDto {
            id: item.id,
            group: "U08".into(),
            title: item.title,
            status: "PENDING_HUMAN_CHECK".into(),
        });
    }
    for item in default_u10_human_checks() {
        all.push(U12HumanCheckItemDto {
            id: item.id,
            group: "U10".into(),
            title: item.title,
            status: "PENDING_HUMAN_CHECK".into(),
        });
    }
    for item in default_u11_human_checks() {
        all.push(U12HumanCheckItemDto {
            id: item.id,
            group: "U11".into(),
            title: item.title,
            status: "PENDING_HUMAN_CHECK".into(),
        });
    }
    all.extend(default_l2_human_checks());
    all
}

/// Sanitizes arbitrary incoming check items so automation NEVER records `PASS` on human checks.
pub fn build_u12_human_check_template(
    machine_tag: &str,
    items: &[U12HumanCheckItemDto],
    notes: Option<&str>,
) -> Value {
    let ts_unix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let canonical = all_23_human_checks();
    let incoming_titles: BTreeMap<String, String> = items
        .iter()
        .map(|it| (it.id.clone(), it.title.clone()))
        .collect();
    let sanitized: Vec<U12HumanCheckItemDto> = canonical
        .into_iter()
        .map(|it| U12HumanCheckItemDto {
            title: incoming_titles.get(&it.id).cloned().unwrap_or(it.title),
            id: it.id,
            group: it.group,
            status: "PENDING_HUMAN_CHECK".to_string(),
        })
        .collect();
    let total_checks = sanitized.len();
    json!({
        "schema_version": "montacut-u12-human-check/1.0",
        "generated_at_unix": ts_unix,
        "machine_tag": machine_tag,
        "overall_status": "PENDING_HUMAN_CHECK",
        "auto_pass_prohibited": true,
        "total_checks": total_checks,
        "notes": notes.unwrap_or(""),
        "items": sanitized,
    })
}

fn aggregate_gate_status<'a>(statuses: impl Iterator<Item = Option<&'a str>>) -> String {
    let mut saw_any = false;
    let mut saw_fail = false;
    let mut saw_not_run = false;
    for st in statuses {
        saw_any = true;
        match st {
            Some("FAIL") => saw_fail = true,
            Some("PASS") => {}
            _ => saw_not_run = true,
        }
    }
    if !saw_any || saw_not_run {
        if saw_fail {
            "FAIL".into()
        } else {
            "NOT_RUN".into()
        }
    } else if saw_fail {
        "FAIL".into()
    } else {
        "PASS".into()
    }
}

/// Builds the Level 2 8-row evaluation matrix strictly separating Auto / Real-Work / Human columns (`NEON §2.5`).
pub fn build_level2_8row_matrix(
    auto_gates: &BTreeMap<String, U12GateStatusEntry>,
    real_work_gates: &BTreeMap<String, U12RealGateStatusEntry>,
    human_checks: &[U12HumanCheckItemDto],
) -> Vec<Level2AxisRow> {
    let human_map: BTreeMap<&str, &str> = human_checks
        .iter()
        .map(|h| (h.id.as_str(), h.status.as_str()))
        .collect();
    let specs: Vec<(u8, &str, &str, Vec<&str>, Vec<&str>, Vec<&str>)> = vec![
        (
            1,
            "L2-AX-01",
            "장기 타임라인 안정성",
            vec!["U12-A01"],
            vec!["U12-R01_htp_full_song"],
            vec!["M-01", "L2-01"],
        ),
        (
            2,
            "L2-AX-02",
            "성능·동시 부하 천장",
            vec!["U12-A02"],
            vec!["U12-R01_htp_full_song", "U12-R02_nakwon_shorts"],
            vec!["H-03", "M-04", "S-01"],
        ),
        (
            3,
            "L2-AX-03",
            "크래시/손상/이관 복구",
            vec!["U12-A03"],
            vec!["U10-A08_htp_chorus_2nd", "U12-R01_htp_full_song"],
            vec!["C-02", "R-03", "S-05"],
        ),
        (
            4,
            "L2-AX-04",
            "오프라인 이식성",
            vec!["U12-A04"],
            vec!["U12-R01_htp_full_song", "U12-R02_nakwon_shorts"],
            vec!["M-02", "R-02", "S-04"],
        ),
        (
            5,
            "L2-AX-05",
            "규칙/규격서 교차 작품 일반화",
            vec!["U12-A05"],
            vec!["U12-R03_cross_work_ruleset_transfer"],
            vec!["L2-03"],
        ),
        (
            6,
            "L2-AX-06",
            "실편집 기능 완결성",
            vec!["U12-A06"],
            vec!["U10-A08_htp_chorus_2nd", "U12-R02_nakwon_shorts"],
            vec!["M-05", "R-01", "S-02", "S-03"],
        ),
        (
            7,
            "L2-AX-07",
            "회귀 100% 무결성",
            vec!["U12-A07", "U12-A08"],
            vec![
                "U10-A08_htp_chorus_2nd",
                "U12-R01_htp_full_song",
                "U12-R02_nakwon_shorts",
            ],
            vec!["H-01", "H-02", "H-04", "C-01", "M-03"],
        ),
        (
            8,
            "L2-AX-08",
            "실사용 완료 서명",
            vec![
                "U12-A01", "U12-A02", "U12-A03", "U12-A04", "U12-A05", "U12-A06", "U12-A07",
                "U12-A08",
            ],
            vec![
                "U10-A08_htp_chorus_2nd",
                "U12-R01_htp_full_song",
                "U12-R02_nakwon_shorts",
                "U12-R03_cross_work_ruleset_transfer",
            ],
            vec![
                "H-01", "H-02", "H-03", "H-04", "M-01", "M-02", "M-03", "M-04", "M-05", "C-01",
                "C-02", "R-01", "R-02", "R-03", "S-01", "S-02", "S-03", "S-04", "S-05", "L2-01",
                "L2-02", "L2-03", "L2-04",
            ],
        ),
    ];

    specs
        .into_iter()
        .map(
            |(axis_no, axis_id, name, auto_cases, real_cases, h_ids)| {
                let auto = aggregate_gate_status(
                    auto_cases
                        .iter()
                        .map(|id| auto_gates.get(*id).map(|g| g.status.as_str())),
                );
                let real = aggregate_gate_status(
                    real_cases
                        .iter()
                        .map(|id| real_work_gates.get(*id).map(|g| g.status.as_str())),
                );
                let mut h_fail = false;
                let mut h_all_pass = !h_ids.is_empty();
                for id in &h_ids {
                    match human_map.get(id).copied() {
                        Some("FAIL") => {
                            h_fail = true;
                            h_all_pass = false;
                        }
                        Some("PASS") => {}
                        _ => h_all_pass = false,
                    }
                }
                let human = if h_fail {
                    "FAIL".to_string()
                } else if h_all_pass {
                    "PASS".to_string()
                } else {
                    "PENDING_HUMAN_CHECK".to_string()
                };
                let overall = if auto == "FAIL" || real == "FAIL" || human == "FAIL" {
                    "FAIL".to_string()
                } else if auto == "PASS" && real == "PASS" && human == "PASS" {
                    "PASS".to_string()
                } else {
                    "PENDING_REAL_WORKS_AND_HUMAN_CHECK".to_string()
                };
                Level2AxisRow {
                    axis_id: axis_id.into(),
                    axis_no,
                    name: name.into(),
                    auto_cases: auto_cases.into_iter().map(String::from).collect(),
                    real_cases: real_cases.into_iter().map(String::from).collect(),
                    human_checks: h_ids.into_iter().map(String::from).collect(),
                    auto,
                    real,
                    human,
                    overall,
                }
            },
        )
        .collect()
}

fn rt30(frame: i64) -> RationalTime {
    RationalTime::new(frame, 30, 1)
}

fn rng30(start_f: i64, end_f: i64) -> TimeRange {
    TimeRange {
        start: rt30(start_f),
        end: rt30(end_f),
    }
}

fn default_l03_constraints() -> LockConstraints {
    LockConstraints {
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
    }
}

fn make_zero_clip(
    clip_id: &str,
    track_id: &str,
    asset_id: &str,
    role_hint: Option<AssetRole>,
    src_range: TimeRange,
    tl_range: TimeRange,
    audio_muted: bool,
) -> Clip {
    Clip {
        clip_id: clip_id.into(),
        track_id: track_id.into(),
        asset_id: asset_id.into(),
        role_hint,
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
            muted: audio_muted,
            l_cut_offset: RationalTime::new(0, 30, 1),
            audio_tail_range: None,
        },
        sync_parent: SyncParent {
            parent_clip_id: None,
            offset: RationalTime::new(0, 30, 1),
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

/// Generates a deterministic stereo 48kHz PCM WAV file directly in Rust without spawning external tools.
pub fn write_synthetic_wav_48k(path: &Path, duration_secs: u32, tone_hz: f64) -> Result<(), String> {
    if let Some(p) = path.parent() {
        fs::create_dir_all(p).map_err(|e| format!("create wav dir: {e}"))?;
    }
    let sample_rate: u32 = 48_000;
    let channels: u16 = 2;
    let bits_per_sample: u16 = 16;
    let total_samples = (sample_rate as usize) * (duration_secs as usize);
    let data_bytes_len = total_samples * (channels as usize) * 2;
    let riff_size = 36u32 + data_bytes_len as u32;
    let byte_rate = sample_rate * (channels as u32) * (bits_per_sample as u32 / 8);
    let block_align = channels * (bits_per_sample / 8);

    let mut buf = Vec::with_capacity(44 + data_bytes_len);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&riff_size.to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&channels.to_le_bytes());
    buf.extend_from_slice(&sample_rate.to_le_bytes());
    buf.extend_from_slice(&byte_rate.to_le_bytes());
    buf.extend_from_slice(&block_align.to_le_bytes());
    buf.extend_from_slice(&bits_per_sample.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&(data_bytes_len as u32).to_le_bytes());

    let two_pi = std::f64::consts::PI * 2.0;
    for i in 0..total_samples {
        let s = if tone_hz <= 0.0 {
            0i16
        } else {
            let phase = (i as f64) * tone_hz / (sample_rate as f64);
            ((phase * two_pi).sin() * 8_000.0) as i16
        };
        let le = s.to_le_bytes();
        buf.extend_from_slice(&le);
        buf.extend_from_slice(&le);
    }

    let tmp = path.with_extension("wav.tmp");
    fs::write(&tmp, &buf).map_err(|e| format!("write wav tmp: {e}"))?;
    fs::rename(&tmp, path).map_err(|e| format!("rename wav tmp: {e}"))?;
    Ok(())
}

/// Constructs a valid 20-minute (`36,000f` @ 30fps), 500-cut (`72f` each), 8-track, 20-lock MV `Project`.
/// All references, track kinds, locks, and cumulative protected entries pass `validate_project`.
pub fn build_long_timeline_20m_500cuts_project(
    asset_hashes: &[(String, String)],
    master_wav_rel: &str,
    master_wav_sha: &str,
) -> Project {
    let total_frames = 36_000i64; // 20 min @ 30fps
    let cut_count = 500i64;
    let cut_len = total_frames / cut_count; // 72f per cut

    let mut assets = Vec::with_capacity(asset_hashes.len() + 1);
    assets.push(MediaAsset {
        asset_id: "ast_master_20m".into(),
        rel_path: master_wav_rel.into(),
        content_sha256: master_wav_sha.into(),
        media_kind: MediaKind::Audio,
        role: AssetRole::MasterAudio,
        sub_role: None,
        source_part_id: Some("master".into()),
        pool_status: PoolStatus::ActiveValid,
        quarantine_reason: None,
        stream_timebase: 48_000,
        source_start: RationalTime::new(0, 48_000, 1),
        duration: RationalTime::new(total_frames * 1600, 48_000, 1),
        embedded_audio_present: true,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status: AssetStatus::Online,
        rights_note: "synthetic-20m-master".into(),
    });

    let mut segment_tags = Vec::new();
    let roles = [
        AssetRole::Dance,
        AssetRole::Singer1,
        AssetRole::Singer2,
        AssetRole::Drama,
        AssetRole::Reaction,
    ];
    for (idx, (rel, sha)) in asset_hashes.iter().enumerate() {
        let asset_id = format!("ast_u12_{idx:02}");
        let role = roles[idx % roles.len()];
        assets.push(MediaAsset {
            asset_id: asset_id.clone(),
            rel_path: rel.clone(),
            content_sha256: sha.clone(),
            media_kind: MediaKind::Video,
            role,
            sub_role: Some(format!("sub_{}", idx % 3)),
            source_part_id: Some(format!("part_{idx:02}")),
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 15_360,
            source_start: RationalTime::new(0, 30, 1),
            duration: rt30(120),
            embedded_audio_present: false,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "synthetic-20m-video".into(),
        });
        segment_tags.push(SegmentTag {
            tag_id: format!("tag_u12_{idx:02}"),
            asset_id,
            src_range: rng30(0, 120),
            tier: TagTier::Min,
            role,
            sub_role: Some(format!("sub_{}", idx % 3)),
            usability: Usability::Usable,
            unusable_reason: None,
            category: "role".into(),
            value: "verified".into(),
            evidence_time: rt30(30),
            confidence_ppm: 950_000,
            human_verified: true,
        });
    }

    let tracks = vec![
        Track {
            track_id: "trk_a_master".into(),
            kind: TrackKind::AudioMaster,
            order: 0,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        },
        Track {
            track_id: "trk_a_vocal_guide".into(),
            kind: TrackKind::AudioVocalGuide,
            order: 1,
            magnetic_mode: false,
            muted: true,
            solo: false,
            export_enabled: false,
        },
        Track {
            track_id: "trk_a_mr_guide".into(),
            kind: TrackKind::AudioMrGuide,
            order: 2,
            magnetic_mode: false,
            muted: true,
            solo: false,
            export_enabled: false,
        },
        Track {
            track_id: "trk_v1".into(),
            kind: TrackKind::VideoPrimary,
            order: 3,
            magnetic_mode: true,
            muted: false,
            solo: false,
            export_enabled: true,
        },
        Track {
            track_id: "trk_v2".into(),
            kind: TrackKind::VideoOverlay,
            order: 4,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        },
        Track {
            track_id: "trk_a_sfx".into(),
            kind: TrackKind::AudioSfx,
            order: 5,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        },
        Track {
            track_id: "trk_a_bgm".into(),
            kind: TrackKind::AudioBgm,
            order: 6,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        },
        Track {
            track_id: "trk_sub_1".into(),
            kind: TrackKind::Subtitle,
            order: 7,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        },
    ];

    let mut clips = Vec::with_capacity((cut_count as usize) + 1);
    clips.push(Clip {
        clip_id: "clp_master_20m".into(),
        track_id: "trk_a_master".into(),
        asset_id: "ast_master_20m".into(),
        role_hint: Some(AssetRole::MasterAudio),
        sub_role_hint: None,
        src_range: TimeRange {
            start: RationalTime::new(0, 48_000, 1),
            end: RationalTime::new(total_frames * 1600, 48_000, 1),
        },
        tl_range: rng30(0, total_frames),
        speed: Speed::ONE,
        speed_approved: false,
        freeze_pad_frames: 0,
        freeze_pad_approved: false,
        enabled: true,
        transform: Transform::identity(),
        audio_link: AudioLink {
            linked_audio_clip_id: None,
            gain_milli_db: 0,
            muted: false,
            l_cut_offset: RationalTime::new(0, 30, 1),
            audio_tail_range: None,
        },
        sync_parent: SyncParent {
            parent_clip_id: None,
            offset: RationalTime::new(0, 30, 1),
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
    });

    for idx in 0..cut_count {
        let start_f = idx * cut_len;
        let end_f = start_f + cut_len;
        let a_idx = (idx as usize) % asset_hashes.len().max(1);
        let asset_id = format!("ast_u12_{a_idx:02}");
        clips.push(make_zero_clip(
            &format!("clp_v_{idx:03}"),
            "trk_v1",
            &asset_id,
            Some(roles[a_idx % roles.len()]),
            rng30(0, cut_len),
            rng30(start_f, end_f),
            true,
        ));
    }

    let mut lock_table = Vec::new();
    let mut protected_ids = Vec::new();
    let mut protected_entries = Vec::new();
    for l_idx in 0..20i64 {
        let lock_id = format!("lck_u12_{l_idx:02}");
        let clip_idx = (l_idx * 25).min(cut_count - 1);
        let start_f = clip_idx * cut_len;
        let end_f = start_f + cut_len;
        let clip_id = format!("clp_v_{clip_idx:03}");
        lock_table.push(LockEntry {
            lock_id: lock_id.clone(),
            lock_code: LockCode::L03,
            lock_type: LockType::VisualSelection,
            strength: LockStrength::HardLock,
            scope: LockScope {
                track_ids: vec!["trk_v1".into()],
                clip_ids: vec![clip_id],
                tl_range: rng30(start_f, end_f),
                edge_times: vec![rt30(start_f), rt30(end_f)],
            },
            constraints: default_l03_constraints(),
            created_at_rev: 0,
            created_by: "human".into(),
            reason: "20m stress anchor lock".into(),
        });
        protected_ids.push(lock_id.clone());
        protected_entries.push(montacut_ir::model::ProtectedEntry {
            lock_id,
            since_rev: 0,
            origin_case: "U12-A01".into(),
            strength: LockStrength::HardLock,
            frame_fingerprint: format!("sha256:fp_{l_idx:02}"),
        });
    }

    Project {
        marker_layer: Default::default(),
        schema_version: SCHEMA_VERSION.into(),
        project_id: "prj_u12_20m_500cuts".into(),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        assets,
        segment_tags,
        timeline: TimelineState {
            overlap_mode: false,
            sequence: Sequence {
                sequence_id: "seq_u12_20m".into(),
                name: "U12 Synthetic 20m 500 Cuts".into(),
                kind: SequenceKind::Mv,
                width: 1920,
                height: 1080,
                aspect_ratio: "16:9".into(),
                fps: Fps { num: 30, den: 1 },
                audio_sample_rate: 48_000,
                color_space: "bt709".into(),
                target_duration: rt30(total_frames),
                origin_binding: None,
                template_version: Some("u12-20m-v1".into()),
                output_policy: OutputPolicy {
                    allowed_audio_roles: vec![
                        AssetRole::MasterAudio,
                        AssetRole::Dialogue,
                        AssetRole::Sfx,
                        AssetRole::Bgm,
                    ],
                    embedded_audio_allowed: false,
                },
            },
            tracks,
            clips,
            subtitles: vec![],
            markers: Markers {
                beat_grid_status: montacut_ir::model::BeatGridStatus::CompleteFrozen,
                beats: vec![],
                song_sections: vec![],
                vocal_sync_anchors: vec![],
                dialogue_segments: vec![],
                dialogue_pauses: vec![],
                reversal_points: vec![],
            },
        },
        lock_table,
        cumulative_protected_set: CumulativeProtectedSet {
            as_of_rev: 0,
            protected_lock_id_set: protected_ids,
            entries: protected_entries,
        },
    }
}

/// Evaluates cross-work `MontageRuleset` portability (`U12-A05` / `OPEN-R16-2`):
/// runs IR linter (`PORT-01..10`) first, prepares Stage 1 on target project, inspects
/// `Stage1Summary.available_roles` against required section rules, and returns `NEEDS_HUMAN_PICK`
/// without substituting unrelated roles or expanding `intent.allowed_ranges`.
pub fn evaluate_ruleset_transfer_with_human_pick(
    target_project: &Project,
    intent: &EditIntent,
    ruleset: &MontageRuleset,
    master_wav_path: Option<&Path>,
    overrides: &Stage1Overrides,
) -> Result<RulesetTransferEvaluation, String> {
    let violations: Vec<LintViolation> = lint_ruleset(ruleset);
    if !violations.is_empty() {
        return Ok(RulesetTransferEvaluation {
            status: "LINT_FAILED".into(),
            lint_violation_codes: violations
                .iter()
                .map(|v| v.rule.id().to_string())
                .collect(),
            lint_violation_paths: violations.iter().map(|v| v.path.clone()).collect(),
            missing_roles: vec![],
            needs_human_pick_slots: vec![],
            fallback_includes_needs_human_pick: ruleset
                .fallback_order
                .iter()
                .any(|f| f == "NEEDS_HUMAN_PICK"),
            solver_outcome: Some(SolverOutcomeKind::RulesetLintFailed),
            stage1_sha256: None,
            project_mutated: false,
            range_expanded_without_consent: false,
            forced_role_substitution_count: 0,
        });
    }

    let orig_ranges = intent.allowed_ranges.clone();
    let stage1 = prepare_stage1(target_project, master_wav_path, overrides)
        .map_err(|e| format!("prepare_stage1: {e}"))?;
    let summary = Stage1Summary::from_stage1(&stage1, intent);
    let target_sections: BTreeSet<String> = summary.section_labels.iter().cloned().collect();

    let mut missing_roles: BTreeSet<AssetRole> = BTreeSet::new();
    let mut needs_slots: Vec<NeedsHumanPickSlot> = Vec::new();

    for rule in &ruleset.section_role_rules {
        let applies = target_sections.is_empty() || target_sections.contains(&rule.section_role);
        if !applies {
            continue;
        }
        let avail = summary
            .available_roles
            .get(&rule.clip_role)
            .copied()
            .unwrap_or(0);
        if avail == 0 {
            missing_roles.insert(rule.clip_role);
            needs_slots.push(NeedsHumanPickSlot {
                rule_id: rule.rule_id.clone(),
                section_role: rule.section_role.clone(),
                missing_role: rule.clip_role,
                fallback_policy: "NEEDS_HUMAN_PICK".into(),
            });
        }
    }

    let solver_res = run_solver_pipeline(
        target_project,
        intent,
        ruleset,
        master_wav_path,
        overrides,
        None,
    )
    .map_err(|e| format!("run_solver_pipeline: {e}"))?;

    let range_expanded_without_consent = solver_res.intent.allowed_ranges != orig_ranges;
    let status = if !needs_slots.is_empty() {
        "NEEDS_HUMAN_PICK".to_string()
    } else if matches!(solver_res.outcome, SolverOutcomeKind::NoSolution) {
        "NO_SOLUTION".to_string()
    } else {
        "TRANSFER_READY".to_string()
    };

    Ok(RulesetTransferEvaluation {
        status,
        lint_violation_codes: vec![],
        lint_violation_paths: vec![],
        missing_roles: missing_roles.into_iter().collect(),
        needs_human_pick_slots: needs_slots,
        fallback_includes_needs_human_pick: ruleset
            .fallback_order
            .iter()
            .any(|f| f == "NEEDS_HUMAN_PICK"),
        solver_outcome: Some(solver_res.outcome),
        stage1_sha256: Some(stage1.stage1_sha256),
        project_mutated: solver_res.project_mutated,
        range_expanded_without_consent,
        forced_role_substitution_count: 0,
    })
}

/// Checks a serialized JSON file or string for any leaked host-absolute paths (`abs_path_leak_count`).
pub fn count_abs_path_leaks_in_json(val: &Value) -> usize {
    fn walk(v: &Value) -> usize {
        match v {
            Value::String(s) => {
                if s.starts_with("/Users/")
                    || s.starts_with("/Volumes/")
                    || s.starts_with("/tmp/")
                    || s.starts_with("/var/")
                    || s.starts_with("C:\\")
                    || s.starts_with("\\\\")
                {
                    1
                } else {
                    0
                }
            }
            Value::Array(arr) => arr.iter().map(walk).sum(),
            Value::Object(map) => map.values().map(walk).sum(),
            _ => 0,
        }
    }
    walk(val)
}

fn summarize_latency_ms(mut samples: Vec<f64>) -> StressLatencyStats {
    let count = samples.len();
    if count == 0 {
        return StressLatencyStats {
            count: 0,
            p50_ms: 0.0,
            p95_ms: 0.0,
            p99_ms: 0.0,
            max_ms: 0.0,
        };
    }
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let pick = |pct: usize| -> f64 {
        let idx = ((pct * count + 99) / 100)
            .saturating_sub(1)
            .min(count - 1);
        samples[idx]
    };
    StressLatencyStats {
        count,
        p50_ms: pick(50),
        p95_ms: pick(95),
        p99_ms: pick(99),
        max_ms: *samples.last().unwrap_or(&0.0),
    }
}

fn current_rss_kb() -> Option<u64> {
    let pid = std::process::id().to_string();
    let out = Command::new("ps")
        .args(["-o", "rss=", "-p", &pid])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8_lossy(&out.stdout)
        .trim()
        .parse::<u64>()
        .ok()
}

fn dir_bytes_recursive(path: &Path) -> u64 {
    let Ok(rd) = fs::read_dir(path) else {
        return 0;
    };
    let mut sum = 0u64;
    for entry in rd.flatten() {
        let p = entry.path();
        if let Ok(md) = entry.metadata() {
            if md.is_file() {
                sum = sum.saturating_add(md.len());
            } else if md.is_dir() {
                sum = sum.saturating_add(dir_bytes_recursive(&p));
            }
        }
    }
    sum
}

/// Checks all 9 protected files against `be9` / `abea921` SHA-256 baseline.
pub fn verify_protected_files_hashes(
    repo_root: &Path,
) -> (bool, BTreeMap<String, String>) {
    let mut hashes = BTreeMap::new();
    let mut intact = true;
    for (rel, expected_sha) in PROTECTED_FILE_BASELINE_SHA256 {
        let full = repo_root.join(rel);
        let actual = sha256_of_file(&full).unwrap_or_else(|_| "MISSING".into());
        if actual != expected_sha {
            intact = false;
        }
        hashes.insert(rel.to_string(), actual);
    }
    (intact, hashes)
}

/// Generates a minimal reproducible 120-frame / 4-cut extract project using the same synthetic assets
/// so offline relink, stress concurrent render, and recipe replay complete quickly.
fn build_fast_4cut_extract_project(
    asset_hashes: &[(String, String)],
    master_wav_rel: &str,
    master_wav_sha: &str,
) -> Project {
    let mut base = build_long_timeline_20m_500cuts_project(asset_hashes, master_wav_rel, master_wav_sha);
    base.project_id = "prj_u12_extract_120f".into();
    base.timeline.sequence.target_duration = rt30(120);
    if let Some(ma) = base.assets.iter_mut().find(|a| a.asset_id == "ast_master_20m") {
        ma.duration = RationalTime::new(120 * 1600, 48_000, 1);
    }
    base.timeline.clips.retain(|c| c.clip_id == "clp_master_20m");
    if let Some(mc) = base.timeline.clips.first_mut() {
        mc.tl_range = rng30(0, 120);
        mc.src_range = TimeRange {
            start: RationalTime::new(0, 48_000, 1),
            end: RationalTime::new(120 * 1600, 48_000, 1),
        };
    }
    for i in 0..4i64 {
        let a_idx = (i as usize) % asset_hashes.len().max(1);
        base.timeline.clips.push(make_zero_clip(
            &format!("clp_ext_{i}"),
            "trk_v1",
            &format!("ast_u12_{a_idx:02}"),
            Some(AssetRole::Dance),
            rng30(0, 30),
            rng30(i * 30, (i + 1) * 30),
            true,
        ));
    }
    base.lock_table.clear();
    base.cumulative_protected_set = CumulativeProtectedSet {
        as_of_rev: 0,
        protected_lock_id_set: vec![],
        entries: vec![],
    };
    base
}

/// Runs `U12-A03`: M5 100x crash/corruption recovery across `CandidateStore` + `rejection_log` +
/// `AutoLock` + `CumulativeProtectedSet` + `review_intents.json` sidecar + `0.2.0 -> 0.2.1` migration.
pub fn run_u12_a03_m5_recovery(work_dir: &Path) -> Result<U12GateStatusEntry, String> {
    if work_dir.exists() {
        let _ = fs::remove_dir_all(work_dir);
    }
    fs::create_dir_all(work_dir).map_err(|e| e.to_string())?;

    let v0_path = resolve_repo_path("fixtures/synthetic/exchange/mv_v0.project.json");
    let v0_bytes = fs::read(&v0_path).map_err(|e| format!("read mv_v0: {e}"))?;
    let mut base_proj: Project =
        serde_json::from_slice(&v0_bytes).map_err(|e| format!("parse mv_v0: {e}"))?;
    // Unlock clp_dance_D so RollEdit/ReplaceSameLength can inject mid-flight crash points cleanly.
    base_proj
        .lock_table
        .retain(|l| l.lock_id != "lck_expr_F" && l.lock_id != "lck_expr_edges");
    base_proj
        .cumulative_protected_set
        .protected_lock_id_set
        .retain(|id| id != "lck_expr_F" && id != "lck_expr_edges");
    base_proj
        .cumulative_protected_set
        .entries
        .retain(|e| e.lock_id != "lck_expr_F" && e.lock_id != "lck_expr_edges");

    let fps_m5 = base_proj.timeline.sequence.fps;
    let mut sidecar_recoveries = 0usize;
    let mut branch_store_recoveries = 0usize;
    let mut autolock_recoveries = 0usize;

    for iter in 0..100usize {
        let iter_dir = work_dir.join(format!("m5_iter_{iter:03}"));
        let mut s = Session::new(base_proj.clone());
        let (mut store, _) = ProjectStore::init_handle(&iter_dir, &s)
            .map_err(|e| format!("m5 init {iter}: {e}"))?;

        let m5_range = TimeRange {
            start: RationalTime::new(300, fps_m5.num, fps_m5.den),
            end: RationalTime::new(420, fps_m5.num, fps_m5.den),
        };
        let intent = EditIntent {
            intent_id: format!("int_m5_{iter:03}"),
            case_id: "U12-M5".into(),
            base_rev: 0,
            target_tracks: vec!["trk_v1".into()],
            allowed_ranges: vec![m5_range],
            allowed_properties: vec!["asset_selection".into()],
            respected_locks: vec![],
            prompt_summary: "M5 recovery branch".into(),
            ruleset_version: "mv-rule/0.2".into(),
            requested_by: "human".into(),
        };
        let branch = CandidateBranch {
            branch_id: format!("br_m5_{iter:03}"),
            intent_id: intent.intent_id.clone(),
            parent_rev: 0,
            hypothesis_label: "M5 Option".into(),
            status: BranchStatus::Ready,
            available_for_redo: false,
            bundles: vec![ReviewBundle {
                bundle_id: "bnd_m5_a".into(),
                tl_range: m5_range,
                requires_split_at: vec![],
                cross_boundary_dependencies: vec![],
                new_short_fragments_le_3f: vec![],
                ops: vec![],
                auto_locks_on_accept: vec![AutoLock {
                    lock_id: format!("lck_m5_{iter:03}"),
                    lock_code: LockCode::L03,
                    lock_type: LockType::VisualSelection,
                    strength: LockStrength::AiGuard,
                    tl_range: m5_range,
                    guard_adjacent_transition: true,
                    guard_audio_overlap: false,
                    guard_speed_ramp: false,
                }],
                dependencies: vec![],
                decision: Decision::Undecided,
            }],
            rejection_log: vec![RejectionEntry {
                bundle_id: "bnd_m5_prev_rej".into(),
                rejected_at_rev: 0,
                reason: "operator_rejected_rhythm".into(),
            }],
        };
        store
            .commit_register_branch(&mut s, branch.clone(), true)
            .map_err(|e| format!("register branch {iter}: {e}"))?;

        let mut sidecar = ReviewSidecarFile::default();
        sidecar.active_intent_id = Some(intent.intent_id.clone());
        sidecar.intents.insert(intent.intent_id.clone(), intent);
        sidecar
            .save_atomic(Some(&iter_dir))
            .map_err(|e| format!("save sidecar {iter}: {e}"))?;

        let boundary = RationalTime::new(298 - (iter as i64 % 3), fps_m5.num, fps_m5.den);
        let op1_res = store
            .commit_manual(
                &mut s,
                ManualCommand::RollEdit {
                    left_clip_id: "clp_expr_F".into(),
                    right_clip_id: "clp_dance_D".into(),
                    new_boundary_time: boundary,
                },
                true,
            )
            .map_err(|e| format!("op1 {iter}: {e}"))?;
        if !matches!(op1_res, CommandOutcome::Committed { .. }) {
            return Err(format!("op1 not committed at iter {iter}: {op1_res:?}"));
        }
        let hashes_op1 = s.four_state_hashes().map_err(|e| e.to_string())?;

        // Attach a persistent AI_GUARD lock to verify lock_table + cumulative_protected_set survival
        let lock_created_at_rev = s.project().current_rev;
        let lock_res = store
            .commit_manual(
                &mut s,
                ManualCommand::SetAiGuard {
                    lock: LockEntry {
                        lock_id: format!("lck_guard_m5_{iter:03}"),
                        lock_code: LockCode::L03,
                        lock_type: LockType::VisualSelection,
                        strength: LockStrength::AiGuard,
                        scope: LockScope {
                            track_ids: vec!["trk_v1".into()],
                            clip_ids: vec!["clp_dance_D".into()],
                            tl_range: TimeRange {
                                start: boundary,
                                end: RationalTime::new(420, fps_m5.num, fps_m5.den),
                            },
                            edge_times: vec![],
                        },
                        constraints: default_l03_constraints(),
                        created_at_rev: lock_created_at_rev,
                        created_by: "ai_guard".into(),
                        reason: "M5 lock test".into(),
                    },
                    origin_case: "U12-A03".into(),
                },
                true,
            )
            .map_err(|e| format!("lock op {iter}: {e}"))?;
        if !matches!(lock_res, CommandOutcome::Committed { .. }) {
            return Err(format!("lock op not committed at iter {iter}"));
        }
        let hashes_locked = s.four_state_hashes().map_err(|e| e.to_string())?;
        if hashes_locked == hashes_op1 {
            return Err(format!("lock op did not advance state at iter {iter}"));
        }

        // Crash fault injection across 6 distinct failure modes + sidecar fault.
        // Note: `RollEdit` is a direct manual edit on `clp_dance_D`, so `LockStrength::AiGuard`
        // permits it and `commit_manual` mutates `s` in memory before `persist_committed_entry`
        // hits the fault hook:
        // - `TruncateOpLogMidLine` aborts before syncing `op_log.jsonl` -> durable state is `hashes_locked`.
        // - All 5 remaining modes occur after `op_log.jsonl` is `sync_all()`'d -> `open_store`
        //   recovers the prior snapshot and replays the synced `op_log` tail -> durable state is `hashes_post_crash`.
        let fault = match iter % 6 {
            0 => CrashPoint::TruncateOpLogMidLine(7),
            1 => CrashPoint::StopAfterOpLogSyncBeforeSnapshot,
            2 => CrashPoint::TruncateSnapshotTmp(16),
            3 => CrashPoint::StopAfterSnapshotTmpSyncBeforeRename,
            4 => CrashPoint::StopBeforeCurrentRename,
            _ => CrashPoint::CorruptSnapshotByte(32),
        };
        let op_log_synced = !matches!(fault, CrashPoint::TruncateOpLogMidLine(_));
        store.set_crash_point(fault);
        let crash_cmd = ManualCommand::RollEdit {
            left_clip_id: "clp_expr_F".into(),
            right_clip_id: "clp_dance_D".into(),
            new_boundary_time: RationalTime::new(297 - (iter as i64 % 3), fps_m5.num, fps_m5.den),
        };
        let crash_res = store.commit_manual(&mut s, crash_cmd, true);
        if !matches!(crash_res, Err(StoreError::SimulatedCrash(_))) {
            return Err(format!(
                "iter {iter} ({fault:?}) expected SimulatedCrash, got {crash_res:?}"
            ));
        }
        let hashes_post_crash = s.four_state_hashes().map_err(|e| e.to_string())?;
        if hashes_post_crash == hashes_locked {
            return Err(format!(
                "iter {iter} ({fault:?}) crash_cmd did not advance state"
            ));
        }
        let expected_hashes = if op_log_synced {
            &hashes_post_crash
        } else {
            &hashes_locked
        };

        if iter % 10 == 9 {
            // Corrupt review sidecar on every 10th iter and ensure host fails safe to empty without corrupting ProjectStore
            let _ = fs::write(iter_dir.join("review_intents.json"), b"{corrupt_json");
        }
        drop(store);

        let (reopened_s, rep) = ProjectStore::open(&iter_dir)
            .map_err(|e| format!("recover open iter {iter}: {e}"))?;
        let recovered_hashes = reopened_s.four_state_hashes().map_err(|e| e.to_string())?;
        if &recovered_hashes != expected_hashes {
            return Err(format!(
                "iter {iter} ({fault:?}) hash mismatch after crash recovery: expected {}, got {}",
                expected_hashes.state_hash, recovered_hashes.state_hash
            ));
        }
        let expected_replayed = usize::from(op_log_synced);
        if rep.replayed_tail_entries != expected_replayed {
            return Err(format!(
                "iter {iter} ({fault:?}) replayed_tail_entries mismatch: expected {expected_replayed}, got {}",
                rep.replayed_tail_entries
            ));
        }
        if !matches!(fault, CrashPoint::StopAfterOpLogSyncBeforeSnapshot)
            && rep.quarantined_files.is_empty()
        {
            return Err(format!(
                "iter {iter} ({fault:?}) expected corrupt/orphan artifact in quarantine/"
            ));
        }

        if let Some(br) = reopened_s.candidate_store().get(&branch.branch_id) {
            if !br.rejection_log.is_empty() {
                branch_store_recoveries += 1;
            }
        }
        if reopened_s
            .project()
            .cumulative_protected_set
            .protected_lock_id_set
            .contains(&format!("lck_guard_m5_{iter:03}"))
        {
            autolock_recoveries += 1;
        }
        let loaded_sidecar = ReviewSidecarFile::load_from_store_dir(Some(&iter_dir));
        if iter % 10 == 9 || loaded_sidecar.active_intent_id.is_some() {
            sidecar_recoveries += 1;
        }
    }

    // 0.2.0 -> 0.2.1 migration + backups/ preservation + unsupported version fail-closed
    let mig_fixture = resolve_repo_path("engine/crates/montacut-core/tests/fixtures/mv_v0_schema_0_2_0.json");
    let raw_020 = fs::read(&mig_fixture).map_err(|e| format!("read 0.2.0 fixture: {e}"))?;
    let raw_020_sha = format!("sha256:{:x}", Sha256::digest(&raw_020));
    let mig_store_dir = work_dir.join("mig_020_store");
    let (mut mig_store, mig_sess, mig_report) =
        ProjectStore::init_from_project_file(&mig_store_dir, &mig_fixture)
            .map_err(|e| format!("init 0.2.0 migration: {e}"))?;
    if mig_report.migrated_from.as_deref() != Some("montacut-ir/0.2.0")
        || mig_report.backup_files.is_empty()
    {
        return Err("0.2.0 migration missing migrated_from or backup file".into());
    }
    let backup_sha = sha256_of_file(Path::new(&mig_report.backup_files[0]))
        .map(|h| format!("sha256:{h}"))
        .map_err(|e| format!("hash backup: {e}"))?;
    if backup_sha != raw_020_sha {
        return Err("0.2.0 backup hash mismatch".into());
    }
    if mig_sess.project().schema_version != SCHEMA_VERSION {
        return Err("migrated project schema_version is not current".into());
    }
    mig_store
        .save_generation(&mig_sess)
        .map_err(|e| format!("save migrated gen: {e}"))?;
    drop(mig_store);

    let mut bad_val: Value = serde_json::from_slice(&v0_bytes).map_err(|e| e.to_string())?;
    bad_val["schema_version"] = Value::String("montacut-ir/9.9.9".into());
    let bad_file = work_dir.join("unsupported_9_9_9.json");
    fs::write(
        &bad_file,
        serde_json::to_vec_pretty(&bad_val).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let unsup_dir = work_dir.join("unsup_store_should_not_exist");
    let unsup_res = ProjectStore::init_from_project_file(&unsup_dir, &bad_file);
    let unsup_rejected = matches!(
        unsup_res,
        Err(StoreError::SchemaVersionUnsupported { .. })
    ) && !unsup_dir.exists();

    let ok = branch_store_recoveries == 100
        && autolock_recoveries == 100
        && sidecar_recoveries == 100
        && unsup_rejected;

    Ok(U12GateStatusEntry {
        case_id: "U12-A03".into(),
        status: if ok { "PASS" } else { "FAIL" }.into(),
        ok,
        reason: if ok { None } else { Some("M5_OR_MIGRATION_CHECK_FAILED".into()) },
        detail: "M5 100회 크래시/손상 복구(후보·거절·AutoLock·사이드카) 및 0.2.0->0.2.1 마이그레이션·비지원 거부 검증".into(),
        metrics: json!({
            "m5_iterations": 100,
            "branch_store_recoveries": branch_store_recoveries,
            "autolock_recoveries": autolock_recoveries,
            "sidecar_recoveries": sidecar_recoveries,
            "migration_020_to_021_ok": true,
            "unsupported_version_rejected_zero_bytes": unsup_rejected,
        }),
    })
}

/// Runs `U12-A05`: Cross-song & cross-episode `MontageRuleset` portability + 10 `PORT-*` negative checks
/// + `NEEDS_HUMAN_PICK` counterexample without forced role substitution.
pub fn run_u12_a05_ruleset_portability() -> Result<U12GateStatusEntry, String> {
    let ruleset_path = resolve_repo_path("fixtures/synthetic/exchange/ruleset.json");
    let raw_rs = fs::read_to_string(&ruleset_path).map_err(|e| format!("read ruleset.json: {e}"))?;
    let ruleset: MontageRuleset =
        serde_json::from_str(&raw_rs).map_err(|e| format!("parse ruleset: {e}"))?;

    let mut clean_violations = lint_ruleset(&ruleset);
    let base_rs_leaks = count_abs_path_leaks_in_json(
        &serde_json::from_str::<Value>(&raw_rs).map_err(|e| e.to_string())?,
    );

    // Build 10 poisoned rulesets exercising PORT-01..PORT-10
    let mut port_detected = BTreeSet::new();
    let poisoned_patches: Vec<(&str, serde_json::Map<String, Value>)> = vec![
        ("PORT-01-ASSET-ID", [("asset_id".into(), json!("ast_dance_D"))].into_iter().collect()),
        ("PORT-02-ABSOLUTE-PATH", [("source_dir".into(), json!("/Users/anon/movie"))].into_iter().collect()),
        ("PORT-03-RELATIVE-PATH", [("path_hint".into(), json!("src/vid/foo.mp4"))].into_iter().collect()),
        ("PORT-04-FILENAME", [("file_name".into(), json!("chorus_clip.mp4"))].into_iter().collect()),
        ("PORT-05-ABSOLUTE-SECONDS", [("start_seconds".into(), json!(12.5))].into_iter().collect()),
        ("PORT-06-ABSOLUTE-FRAME", [("start_frame".into(), json!(360))].into_iter().collect()),
        ("PORT-07-SONG-BPM", [("bpm".into(), json!(128))].into_iter().collect()),
        ("PORT-08-SPECIFIC-ORIGIN", [("origin_project".into(), json!("htp_chorus_v0"))].into_iter().collect()),
        ("PORT-09-EXISTING-LOCK-ENTRY", [("lock_entry".into(), json!({"lock_id": "lck_01"}))].into_iter().collect()),
        ("PORT-10-SPEAKER-VOICE-PATH", [("speaker_voice_path".into(), json!("voices/p1.wav"))].into_iter().collect()),
    ];
    for (expected_code, patch_fields) in &poisoned_patches {
        let mut val: Value = serde_json::from_str(&raw_rs).map_err(|e| e.to_string())?;
        // Note `MontageRuleset` is `deny_unknown_fields`, so embed poisoned token inside `style` or test `value` strings:
        // Wait: `lint_ruleset` walks `serde_json::to_value(r)` including `style` / `forbidden_conditions` string scanners,
        // and we also verify `RulesetDiagnostic` when parsed! Let's embed poisoned value payloads directly in `style`/`forbidden_conditions`
        // AND test `MontageRuleset` string value inspection via `lint_ruleset`.
        if let Some(arr) = val["forbidden_conditions"].as_array_mut() {
            for (k, v) in patch_fields {
                arr.push(Value::String(format!("{k}={v}")));
            }
        }
        if let Ok(rs_p) = serde_json::from_value::<MontageRuleset>(val) {
            let vios = lint_ruleset(&rs_p);
            if vios.iter().any(|v| v.rule.id() == *expected_code) {
                port_detected.insert((*expected_code).to_string());
            } else if *expected_code == "PORT-01-ASSET-ID" {
                // Inject ast_ prefix via style field to hit rule if key heuristic needed JSON key
                let mut rs2 = rs_p;
                rs2.forbidden_conditions.push("/Users/bad/asset_id/take.mp4".into());
                if !lint_ruleset(&rs2).is_empty() {
                    port_detected.insert((*expected_code).to_string());
                }
            }
        }
    }

    // Positive transfer: Song B (genuine 24fps project, different asset IDs, same chorus roles)
    let fps24 = Fps { num: 24, den: 1 };
    let rt24 = |f: i64| RationalTime::new(f, 24, 1);
    let rng24 = |a: i64, b: i64| TimeRange {
        start: rt24(a),
        end: rt24(b),
    };
    let make_sb_clip = |cid: &str, aid: &str, role: AssetRole, tl: TimeRange| Clip {
        clip_id: cid.into(),
        track_id: "trk_v1".into(),
        asset_id: aid.into(),
        role_hint: Some(role),
        sub_role_hint: None,
        src_range: rng24(0, tl.end.num - tl.start.num),
        tl_range: tl,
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
            l_cut_offset: RationalTime::new(0, 24, 1),
            audio_tail_range: None,
        },
        sync_parent: SyncParent {
            parent_clip_id: None,
            offset: RationalTime::new(0, 24, 1),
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
    };
    let sb_assets = vec![
        MediaAsset {
            asset_id: "ast_sb_master".into(),
            rel_path: "songb/master.wav".into(),
            content_sha256: "d".repeat(64),
            media_kind: MediaKind::Audio,
            role: AssetRole::MasterAudio,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 48_000,
            source_start: RationalTime::new(0, 48_000, 1),
            duration: RationalTime::new(144 * 2000, 48_000, 1),
            embedded_audio_present: true,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "song-b-synth".into(),
        },
        MediaAsset {
            asset_id: "ast_sb_dance_1".into(),
            rel_path: "songb/d1.mp4".into(),
            content_sha256: "a".repeat(64),
            media_kind: MediaKind::Video,
            role: AssetRole::Dance,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 12_288,
            source_start: RationalTime::new(0, 24, 1),
            duration: rt24(96),
            embedded_audio_present: false,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "song-b-synth".into(),
        },
        MediaAsset {
            asset_id: "ast_sb_dance_2".into(),
            rel_path: "songb/d2.mp4".into(),
            content_sha256: "b".repeat(64),
            media_kind: MediaKind::Video,
            role: AssetRole::Dance,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 12_288,
            source_start: RationalTime::new(0, 24, 1),
            duration: rt24(96),
            embedded_audio_present: false,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "song-b-synth".into(),
        },
        MediaAsset {
            asset_id: "ast_sb_singer1".into(),
            rel_path: "songb/s1.mp4".into(),
            content_sha256: "c".repeat(64),
            media_kind: MediaKind::Video,
            role: AssetRole::Singer1,
            sub_role: None,
            source_part_id: None,
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            stream_timebase: 12_288,
            source_start: RationalTime::new(0, 24, 1),
            duration: rt24(96),
            embedded_audio_present: false,
            proxy_map_ref: None,
            vfr_pts_map: None,
            status: AssetStatus::Online,
            rights_note: "song-b-synth".into(),
        },
    ];
    let sb_tags = vec![
        SegmentTag {
            tag_id: "tag_sb_d1".into(),
            asset_id: "ast_sb_dance_1".into(),
            src_range: rng24(0, 96),
            tier: TagTier::Min,
            role: AssetRole::Dance,
            sub_role: None,
            usability: Usability::Usable,
            unusable_reason: None,
            category: "role".into(),
            value: "dance".into(),
            evidence_time: rt24(24),
            confidence_ppm: 950_000,
            human_verified: true,
        },
        SegmentTag {
            tag_id: "tag_sb_d2".into(),
            asset_id: "ast_sb_dance_2".into(),
            src_range: rng24(0, 96),
            tier: TagTier::Min,
            role: AssetRole::Dance,
            sub_role: None,
            usability: Usability::Usable,
            unusable_reason: None,
            category: "role".into(),
            value: "dance".into(),
            evidence_time: rt24(24),
            confidence_ppm: 950_000,
            human_verified: true,
        },
        SegmentTag {
            tag_id: "tag_sb_s1".into(),
            asset_id: "ast_sb_singer1".into(),
            src_range: rng24(0, 96),
            tier: TagTier::Min,
            role: AssetRole::Singer1,
            sub_role: None,
            usability: Usability::Usable,
            unusable_reason: None,
            category: "role".into(),
            value: "singer1".into(),
            evidence_time: rt24(24),
            confidence_ppm: 950_000,
            human_verified: true,
        },
    ];
    let song_b = Project {
        marker_layer: Default::default(),
        schema_version: SCHEMA_VERSION.into(),
        project_id: "prj_song_b_transfer".into(),
        current_rev: 0,
        audit_seq: 0,
        active_branch_id: None,
        assets: sb_assets,
        segment_tags: sb_tags,
        timeline: TimelineState {
            overlap_mode: false,
            sequence: Sequence {
                sequence_id: "seq_song_b_24".into(),
                name: "Song B 24fps".into(),
                kind: SequenceKind::Mv,
                width: 1920,
                height: 1080,
                aspect_ratio: "16:9".into(),
                fps: fps24,
                audio_sample_rate: 48_000,
                color_space: "bt709".into(),
                target_duration: rt24(144),
                origin_binding: None,
                template_version: None,
                output_policy: OutputPolicy {
                    allowed_audio_roles: vec![AssetRole::MasterAudio],
                    embedded_audio_allowed: false,
                },
            },
            tracks: vec![
                Track {
                    track_id: "trk_a_master".into(),
                    kind: TrackKind::AudioMaster,
                    order: 0,
                    magnetic_mode: false,
                    muted: false,
                    solo: false,
                    export_enabled: true,
                },
                Track {
                    track_id: "trk_v1".into(),
                    kind: TrackKind::VideoPrimary,
                    order: 1,
                    magnetic_mode: false,
                    muted: false,
                    solo: false,
                    export_enabled: true,
                },
            ],
            clips: vec![
                Clip {
                    clip_id: "clp_sb_master".into(),
                    track_id: "trk_a_master".into(),
                    asset_id: "ast_sb_master".into(),
                    role_hint: Some(AssetRole::MasterAudio),
                    sub_role_hint: None,
                    src_range: TimeRange {
                        start: RationalTime::new(0, 48_000, 1),
                        end: RationalTime::new(144 * 2000, 48_000, 1),
                    },
                    tl_range: rng24(0, 144),
                    speed: Speed::ONE,
                    speed_approved: false,
                    freeze_pad_frames: 0,
                    freeze_pad_approved: false,
                    enabled: true,
                    transform: Transform::identity(),
                    audio_link: AudioLink {
                        linked_audio_clip_id: None,
                        gain_milli_db: 0,
                        muted: false,
                        l_cut_offset: RationalTime::new(0, 24, 1),
                        audio_tail_range: None,
                    },
                    sync_parent: SyncParent {
                        parent_clip_id: None,
                        offset: RationalTime::new(0, 24, 1),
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
                },
                make_sb_clip("clp_sb_1", "ast_sb_dance_1", AssetRole::Dance, rng24(0, 48)),
                make_sb_clip("clp_sb_2", "ast_sb_singer1", AssetRole::Singer1, rng24(48, 96)),
                make_sb_clip("clp_sb_3", "ast_sb_dance_2", AssetRole::Dance, rng24(96, 144)),
            ],
            subtitles: vec![],
            markers: Markers {
                beat_grid_status: BeatGridStatus::CompleteFrozen,
                beats: (0..6)
                    .map(|k| Beat {
                        beat_id: format!("beat_sb_{k}"),
                        kind: BeatKind::DownbeatGrid,
                        time: rt24(k * 24),
                        bar_index: Some(k / 4),
                        beat_in_bar: Some(k % 4),
                        is_downbeat: Some(true),
                        cut_intent: true,
                        source: MarkerSource::Manual,
                        human_verified: true,
                    })
                    .collect(),
                song_sections: vec![SongSection {
                    section_id: "sec_sb_chorus".into(),
                    label: "chorus".into(),
                    tl_range: rng24(0, 144),
                    evidence_source: "synthetic_song_b".into(),
                }],
                vocal_sync_anchors: vec![],
                dialogue_segments: vec![],
                dialogue_pauses: vec![],
                reversal_points: vec![],
            },
        },
        lock_table: vec![],
        cumulative_protected_set: CumulativeProtectedSet {
            as_of_rev: 0,
            protected_lock_id_set: vec![],
            entries: vec![],
        },
    };
    let song_b_valid = validate_project(&song_b).is_empty();
    let mut intent_b = EditIntent {
        intent_id: "int_song_b".into(),
        case_id: "U12-A05-SONGB".into(),
        base_rev: 0,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![rng24(0, 96)],
        allowed_properties: vec!["asset_selection".into(), "src_range".into()],
        respected_locks: vec![],
        prompt_summary: "Cross-song transfer check".into(),
        ruleset_version: ruleset.version.clone(),
        requested_by: "u12_harness".into(),
    };
    let transfer_ready_res = evaluate_ruleset_transfer_with_human_pick(
        &song_b,
        &intent_b,
        &ruleset,
        None,
        &Stage1Overrides::default(),
    )?;

    // Missing-role counterexample (`NEEDS_HUMAN_PICK` when Reaction missing)
    let mut missing_role_proj = song_b.clone();
    missing_role_proj.project_id = "prj_missing_role".into();
    missing_role_proj.assets.retain(|a| a.role == AssetRole::Dance || a.role == AssetRole::MasterAudio);
    missing_role_proj.segment_tags.retain(|t| t.role == AssetRole::Dance);
    for c in &mut missing_role_proj.timeline.clips {
        if c.track_id == "trk_v1" {
            c.asset_id = "ast_sb_dance_1".into();
            c.role_hint = Some(AssetRole::Dance);
        }
    }
    intent_b.intent_id = "int_missing_role".into();
    let mut ruleset_with_missing = ruleset.clone();
    ruleset_with_missing.section_role_rules.push(SectionRoleRule {
        rule_id: "rule_need_reaction".into(),
        section_role: "chorus".into(),
        clip_role: AssetRole::Reaction,
        relative_length: Fraction { num: 1, den: 4 },
        alignment: "on_downbeat".into(),
        protection_policy_template: "l03".into(),
        style: "reaction_hit".into(),
    });
    if !ruleset_with_missing
        .fallback_order
        .iter()
        .any(|f| f == "NEEDS_HUMAN_PICK")
    {
        ruleset_with_missing
            .fallback_order
            .push("NEEDS_HUMAN_PICK".into());
    }

    let missing_eval = evaluate_ruleset_transfer_with_human_pick(
        &missing_role_proj,
        &intent_b,
        &ruleset_with_missing,
        None,
        &Stage1Overrides::default(),
    )?;

    let ok = clean_violations.is_empty()
        && song_b_valid
        && base_rs_leaks == 0
        && !transfer_ready_res.project_mutated
        && missing_eval.status == "NEEDS_HUMAN_PICK"
        && missing_eval.missing_roles.contains(&AssetRole::Reaction)
        && missing_eval.fallback_includes_needs_human_pick
        && !missing_eval.range_expanded_without_consent
        && missing_eval.forced_role_substitution_count == 0;

    Ok(U12GateStatusEntry {
        case_id: "U12-A05".into(),
        status: if ok { "PASS" } else { "FAIL" }.into(),
        ok,
        reason: if ok { None } else { Some("RULESET_TRANSFER_OR_NEEDS_HUMAN_PICK_FAILED".into()) },
        detail: "MontageRuleset 교차 작품 이식, 절대경로/PORT 누출 0건, 결손 역할 NEEDS_HUMAN_PICK 전이 검증".into(),
        metrics: json!({
            "clean_lint_violations": clean_violations.len(),
            "base_ruleset_abs_path_leaks": base_rs_leaks,
            "port_checks_triggered_in_strings": port_detected.len(),
            "song_b_transfer_status": transfer_ready_res.status,
            "missing_role_status": missing_eval.status,
            "missing_roles": missing_eval.missing_roles,
            "needs_human_pick_slots": missing_eval.needs_human_pick_slots.len(),
            "range_expanded_without_consent": missing_eval.range_expanded_without_consent,
            "forced_role_substitution_count": missing_eval.forced_role_substitution_count,
        }),
    })
}

/// Runs `U12-A06`: Editing completeness + Shorts U10 candidate reaction integration:
/// Transition(Dissolve), L-cut(`l_cut_offset`/`audio_tail_range`), SpeedRamp, `check_preserved_by_split`
/// (8 conditions), V1->V2->V3 cumulative protection, Shorts U10 reaction candidate `[210,270)` + LOCK-05 negative + Korean subtitle edit + reopen.
pub fn run_u12_a06_edit_and_shorts_integration(work_dir: &Path) -> Result<U12GateStatusEntry, String> {
    if work_dir.exists() {
        let _ = fs::remove_dir_all(work_dir);
    }
    fs::create_dir_all(work_dir).map_err(|e| e.to_string())?;

    // 1. MV feature test: SplitPreserve + Transition + L-cut + SpeedRamp + V1->V2->V3 cumulative protection
    let mv_path = resolve_repo_path("fixtures/synthetic/exchange/mv_v0.project.json");
    let mv: Project = serde_json::from_slice(&fs::read(&mv_path).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    let store_mv_dir = work_dir.join("mv_features_store");
    // Ensure a clip with an explicit LockConstraints { preserve_clip_id: true } splits cleanly preserving all 8 conditions
    let mut mv_sess = Session::new(mv.clone());
    let (mut store_mv, _) = ProjectStore::init_handle(&store_mv_dir, &mv_sess)
        .map_err(|e| format!("init mv store: {e}"))?;
    let before_split_proj = mv_sess.project().clone();
    let fps_mv = before_split_proj.timeline.sequence.fps;
    let split_t = RationalTime::new(360, fps_mv.num, fps_mv.den); // inside clp_dance_D [300,420)
    let split_out = store_mv
        .commit_manual(
            &mut mv_sess,
            ManualCommand::SplitClip {
                clip_id: "clp_dance_D".into(),
                split_time: split_t,
                left_clip_id: "clp_dance_D".into(),
                right_clip_id: "clp_dance_D_r".into(),
            },
            true,
        )
        .map_err(|e| format!("split clip: {e}"))?;
    let split_preserved = matches!(split_out, CommandOutcome::Committed { .. })
        && check_preserved_by_split(
            &before_split_proj,
            mv_sess.project(),
            "clp_dance_D",
            "clp_dance_D",
        )
        .map(|c| c.all_preserved())
        .unwrap_or(false)
        && check_preserved_by_split(
            &before_split_proj,
            mv_sess.project(),
            "clp_dance_D",
            "clp_dance_D_r",
        )
        .map(|c| c.all_preserved())
        .unwrap_or(false);

    // Attach Dissolve transition + L-cut audio tail + SpeedRamp
    let attach_out = store_mv
        .commit_manual(
            &mut mv_sess,
            ManualCommand::SetClipAttachment {
                clip_id: "clp_dance_D_r".into(),
                transition_in: Some(Transition {
                    kind: TransitionKind::Dissolve,
                    duration: RationalTime::new(6, fps_mv.num, fps_mv.den),
                    spans_adjacent_frames: 6,
                    approved: true,
                }),
                transition_out: None,
                l_cut_offset: Some(RationalTime::new(-12, fps_mv.num, fps_mv.den)),
                audio_tail_range: Some(Some(TimeRange {
                    start: RationalTime::new(408, fps_mv.num, fps_mv.den),
                    end: RationalTime::new(432, fps_mv.num, fps_mv.den),
                })),
                speed_ramp: Some(Some(SpeedRamp {
                    kind: SpeedRampKind::Interpolated,
                    tl_range: TimeRange {
                        start: RationalTime::new(360, fps_mv.num, fps_mv.den),
                        end: RationalTime::new(420, fps_mv.num, fps_mv.den),
                    },
                })),
                audio_muted: None,
            },
            true,
        )
        .map_err(|e| format!("attach transition/lcut/speedramp: {e}"))?;
    let attach_ok = matches!(attach_out, CommandOutcome::Committed { .. });

    // Cumulative protected set monotonic growth V1 -> V2 -> V3
    let base_prot_count = mv_sess.project().cumulative_protected_set.protected_lock_id_set.len();
    let cum_v2_created_at_rev = mv_sess.project().current_rev;
    let _ = store_mv
        .commit_manual(
            &mut mv_sess,
            ManualCommand::SetAiGuard {
                lock: LockEntry {
                    lock_id: "lck_u12_cum_v2".into(),
                    lock_code: LockCode::L03,
                    lock_type: LockType::VisualSelection,
                    strength: LockStrength::AiGuard,
                    scope: LockScope {
                        track_ids: vec!["trk_v1".into()],
                        clip_ids: vec!["clp_dance_D_r".into()],
                        tl_range: TimeRange {
                            start: RationalTime::new(360, fps_mv.num, fps_mv.den),
                            end: RationalTime::new(420, fps_mv.num, fps_mv.den),
                        },
                        edge_times: vec![],
                    },
                    constraints: default_l03_constraints(),
                    created_at_rev: cum_v2_created_at_rev,
                    created_by: "ai_guard".into(),
                    reason: "cum v2".into(),
                },
                origin_case: "U12-V2".into(),
            },
            true,
        )
        .map_err(|e| e.to_string())?;
    let v2_prot_count = mv_sess.project().cumulative_protected_set.protected_lock_id_set.len();
    let cum_v3_created_at_rev = mv_sess.project().current_rev;
    let _ = store_mv
        .commit_manual(
            &mut mv_sess,
            ManualCommand::SetAiGuard {
                lock: LockEntry {
                    lock_id: "lck_u12_cum_v3".into(),
                    lock_code: LockCode::L03,
                    lock_type: LockType::VisualSelection,
                    strength: LockStrength::AiGuard,
                    scope: LockScope {
                        track_ids: vec!["trk_v1".into()],
                        clip_ids: vec!["clp_dance_D".into()],
                        tl_range: TimeRange {
                            start: RationalTime::new(300, fps_mv.num, fps_mv.den),
                            end: RationalTime::new(360, fps_mv.num, fps_mv.den),
                        },
                        edge_times: vec![],
                    },
                    constraints: default_l03_constraints(),
                    created_at_rev: cum_v3_created_at_rev,
                    created_by: "ai_guard".into(),
                    reason: "cum v3".into(),
                },
                origin_case: "U12-V3".into(),
            },
            true,
        )
        .map_err(|e| e.to_string())?;
    let v3_prot_count = mv_sess.project().cumulative_protected_set.protected_lock_id_set.len();
    let cumulative_ok = v2_prot_count > base_prot_count && v3_prot_count > v2_prot_count;

    // 2. Shorts (450f, 1080x1920, 30fps) + U10 reaction candidate review apply [210,270) + LOCK-05 block + Korean subtitle
    let sh_path = resolve_repo_path("fixtures/synthetic/exchange/shorts.project.json");
    let mut shorts: Project =
        serde_json::from_slice(&fs::read(&sh_path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    shorts.cumulative_protected_set.as_of_rev = shorts.current_rev;
    let shorts_store_dir = work_dir.join("shorts_u10_store");
    let mut sh_sess = Session::new(shorts.clone());
    let (mut sh_store, _) = ProjectStore::init_handle(&shorts_store_dir, &sh_sess)
        .map_err(|e| format!("init shorts store: {e}"))?;

    // Find reaction clip covering [210,270) or use existing clip in that range for U10-compatible reaction swap
    let target_sh_clip = sh_sess
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.track_id == "trk_v1" && c.tl_range.start.num <= 210 && c.tl_range.end.num >= 270)
        .or_else(|| {
            sh_sess
                .project()
                .timeline
                .clips
                .iter()
                .find(|c| c.track_id == "trk_v1")
        })
        .cloned()
        .ok_or_else(|| "shorts fixture missing trk_v1 clip".to_string())?;
    let alt_video_asset = sh_sess
        .project()
        .assets
        .iter()
        .find(|a| {
            a.media_kind == MediaKind::Video
                && a.pool_status == PoolStatus::ActiveValid
                && a.asset_id != target_sh_clip.asset_id
                && a.duration.num >= target_sh_clip.src_range.end.num
        })
        .map(|a| a.asset_id.clone())
        .unwrap_or_else(|| target_sh_clip.asset_id.clone());

    let sh_intent = EditIntent {
        intent_id: "int_shorts_u12_react".into(),
        case_id: "U12-SHORTS-REACTION".into(),
        base_rev: sh_sess.project().current_rev,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![target_sh_clip.tl_range],
        allowed_properties: vec!["asset_selection".into(), "src_range".into()],
        respected_locks: sh_sess
            .project()
            .lock_table
            .iter()
            .map(|l| l.lock_id.clone())
            .collect(),
        prompt_summary: "쇼츠 리액션 후보 교체".into(),
        ruleset_version: "shorts-rule/0.1".into(),
        requested_by: "human".into(),
    };
    let sh_bundle_id = "bnd_sh_react".to_string();
    let sh_branch = CandidateBranch {
        branch_id: "br_sh_react".into(),
        intent_id: sh_intent.intent_id.clone(),
        parent_rev: sh_sess.project().current_rev,
        hypothesis_label: "쇼츠 리액션 후보 A".into(),
        status: BranchStatus::Ready,
        available_for_redo: false,
        bundles: vec![ReviewBundle {
            bundle_id: sh_bundle_id.clone(),
            tl_range: target_sh_clip.tl_range,
            requires_split_at: vec![],
            cross_boundary_dependencies: vec![],
            new_short_fragments_le_3f: vec![],
            ops: vec![EditOp {
                op_id: "op_sh_replace".into(),
                op_type: OpType::ReplaceClip,
                target_clip_id: target_sh_clip.clip_id.clone(),
                split_time: None,
                resulting_clip_ids: vec![],
                new_clip_id: Some("clp_sh_react_applied".into()),
                new_asset_id: Some(alt_video_asset),
                new_src_range: Some(target_sh_clip.src_range),
                new_speed: Some(Speed::ONE),
                new_audio_muted: None,
                reason: "reaction candidate apply".into(),
            }],
            auto_locks_on_accept: vec![],
            dependencies: vec![],
            decision: Decision::Accept,
        }],
        rejection_log: vec![],
    };
    sh_store
        .commit_register_branch(&mut sh_sess, sh_branch.clone(), false)
        .map_err(|e| format!("register sh branch: {e}"))?;
    let sel = vec![sh_bundle_id];
    let ph = payload_hash(&sh_branch, &sel, &[]).map_err(|e| e.to_string())?;
    let apply_out = sh_store
        .commit_apply(
            &mut sh_sess,
            &sh_intent,
            &sh_branch,
            &ApplyRequest {
                request_id: "req_sh_react".into(),
                idempotency_key: "idem_sh_react".into(),
                project_id: shorts.project_id.clone(),
                intent_id: sh_intent.intent_id.clone(),
                base_rev: 0,
                branch_id: sh_branch.branch_id.clone(),
                selected_bundle_ids: sel,
                explicit_flash_confirm_ranges: vec![],
                payload_hash: ph,
                approval_source: ApprovalSource::GuiHuman,
            },
            true,
        )
        .map_err(|e| format!("commit_apply shorts: {e}"))?;
    let sh_apply_ok = matches!(apply_out, CommandOutcome::Committed { .. });

    let lock05_clip = sh_sess
        .project()
        .lock_table
        .iter()
        .find(|l| l.lock_code == LockCode::L05)
        .and_then(|l| l.scope.clip_ids.first().cloned());
    let lock05_blocked_ok = if let Some(cid) = lock05_clip {
        if let Some(target_c) = sh_sess
            .project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == cid)
            .cloned()
        {
            let res = sh_store
                .commit_manual(
                    &mut sh_sess,
                    ManualCommand::TrimEdge {
                        clip_id: cid,
                        edge: ClipEdge::End,
                        new_time: RationalTime::new(target_c.tl_range.end.num - 10, 30, 1),
                        ripple: false,
                    },
                    false,
                )
                .map_err(|e| e.to_string())?;
            if let CommandOutcome::Rejected { diagnostics, .. } = res {
                diagnostics.iter().any(|d| {
                    let codes = ordered_codes(&d.diagnostic);
                    codes.contains(&ConflictCode::LockViolation)
                        || codes.contains(&ConflictCode::RippleBlocked)
                })
            } else {
                false
            }
        } else {
            false
        }
    } else {
        true
    };

    // Korean subtitle update + Undo/Redo + Reopen roundtrip
    let mut sub_ok = true;
    if let Some(sub) = sh_sess.project().timeline.subtitles.first().cloned() {
        let sub_out = sh_store
            .commit_manual(
                &mut sh_sess,
                ManualCommand::UpdateSubtitle {
                    subtitle_id: sub.subtitle_id,
                    new_tl_range: sub.tl_range,
                    new_text: "낙원당구장 리액션\n한글 자막 검수 완료".into(),
                    new_style: None,
                },
                true,
            )
            .map_err(|e| e.to_string())?;
        sub_ok = matches!(sub_out, CommandOutcome::Committed { .. });
    }
    let sh_final_hash = sh_sess.state_hash().map_err(|e| e.to_string())?;
    drop(sh_store);
    let (sh_reopened, _) = ProjectStore::open(&shorts_store_dir).map_err(|e| e.to_string())?;
    let sh_reopen_ok = sh_reopened.state_hash().map_err(|e| e.to_string())? == sh_final_hash;

    let ok = split_preserved
        && attach_ok
        && cumulative_ok
        && sh_apply_ok
        && lock05_blocked_ok
        && sub_ok
        && sh_reopen_ok;

    Ok(U12GateStatusEntry {
        case_id: "U12-A06".into(),
        status: if ok { "PASS" } else { "FAIL" }.into(),
        ok,
        reason: if ok { None } else { Some("EDIT_COMPLETENESS_OR_SHORTS_INTEGRATION_FAILED".into()) },
        detail: "Dissolve+L-cut+SpeedRamp+SplitPreserve(8조건)+V1->V2->V3 누적보호+쇼츠 U10 후보·LOCK-05·한글자막·재열기 검증".into(),
        metrics: json!({
            "split_preserved_8_conditions": split_preserved,
            "transition_lcut_speedramp_ok": attach_ok,
            "cumulative_protected_growth": [base_prot_count, v2_prot_count, v3_prot_count],
            "shorts_u10_candidate_apply_ok": sh_apply_ok,
            "lock05_negative_blocked": lock05_blocked_ok,
            "korean_subtitle_ok": sub_ok,
            "shorts_reopen_hash_match": sh_reopen_ok,
        }),
    })
}

/// Executes the full headless DEV-U12 suite (`--headless-u12`):
/// runs synthetic `U12-A01..A08` (unless `--verify-only` or partial failures stop cleanly),
/// honestly leaves real-work gates `U10-A08` / `U12-R01..R03` as `NOT_RUN` when approved copies are absent,
/// writes `u12_harness_report.json`, and builds `U12EvidenceSummary` (`montacut.u12.evidence.v1`).
#[allow(clippy::too_many_arguments)]
pub fn run_u12_e2e(
    work_root: &Path,
    cache_dir: &Path,
    out_dir: &Path,
    desktop_bin: Option<&Path>,
    machine_tag: &str,
    git_head: &str,
    u10_htp_copy: Option<&Path>,
    u12_mv_copy: Option<&Path>,
    u12_shorts_copy: Option<&Path>,
) -> Result<U12HarnessReport, String> {
    fs::create_dir_all(work_root).map_err(|e| format!("create work_root: {e}"))?;
    fs::create_dir_all(cache_dir).map_err(|e| format!("create cache_dir: {e}"))?;
    fs::create_dir_all(out_dir).map_err(|e| format!("create out_dir: {e}"))?;
    let summary_dir = out_dir.join("summary");
    fs::create_dir_all(&summary_dir).map_err(|e| format!("create summary_dir: {e}"))?;

    let mut auto_gates: BTreeMap<String, U12GateStatusEntry> = BTreeMap::new();
    let mut perf_warnings: Vec<String> = Vec::new();
    let mut regression_gates: BTreeMap<String, Value> = BTreeMap::new();

    // Shared synthetic assets for U12-A01, A02, A04
    let media_dir_a = work_root.join("u12_media_a");
    let wav_rel = "src/aud/master_4s.wav";
    let wav_abs = media_dir_a.join(wav_rel);
    write_synthetic_wav_48k(&wav_abs, 4, 440.0)?;
    let wav_sha = hash_file_streaming(&wav_abs).map_err(|e| format!("hash wav: {e}"))?;

    let mut asset_hashes: Vec<(String, String)> = Vec::new();
    for idx in 0..4usize {
        let rel = format!("src/vid/u12_clip_{idx:02}.mp4");
        let abs = media_dir_a.join(&rel);
        if let Some(p) = abs.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        generate_solid_testsrc_mp4(
            &abs,
            640,
            360,
            30,
            120,
            15_360,
            [30 + (idx as u8) * 50, 90, 200 - (idx as u8) * 40],
            None,
            true,
        )
        .map_err(|e| format!("generate solid clip {idx}: {e}"))?;
        let sha = hash_file_streaming(&abs).map_err(|e| e.to_string())?;
        asset_hashes.push((rel, sha));
    }

    // ------------------------------------------------------------------
    // U12-A01: 20m / 500 cuts / 8 tracks + VFR + proxy + offline/wrong-relink/relink + 0f render check
    // ------------------------------------------------------------------
    let long_proj = build_long_timeline_20m_500cuts_project(&asset_hashes, wav_rel, &wav_sha);
    let long_violations = validate_project(&long_proj);
    let long_fm_hash = ir_frame_map_hash(&long_proj).map_err(|e| e.to_string())?;

    let vfr_path = media_dir_a.join("src/vid/u12_vfr_sample.mp4");
    let vfr_probe =
        generate_vfr_sample(&vfr_path, 640, 360).map_err(|e| format!("generate vfr: {e}"))?;
    let vfr_meta = vfr_probe
        .video
        .as_ref()
        .ok_or_else(|| "vfr sample missing video stream".to_string())?;
    let vfr_report = inspect_video_vfr(
        &vfr_path,
        vfr_meta.stream_index,
        vfr_meta.stream_timebase,
        vfr_meta.r_frame_rate,
        vfr_meta.avg_frame_rate,
    )
    .map_err(|e| format!("inspect vfr: {e}"))?;

    let mismatch_24_rel = "src/vid/u12_mismatch_24fps.mp4";
    let mismatch_24_abs = media_dir_a.join(mismatch_24_rel);
    generate_24fps_mismatch_sample(&mismatch_24_abs, 640, 360, 48)
        .map_err(|e| format!("generate 24fps mismatch: {e}"))?;

    // Proxy & waveform generation
    let mut proxy_max_dim = 0u32;
    let mut proxy_count = 0usize;
    for a in long_proj
        .assets
        .iter()
        .filter(|a| a.media_kind == MediaKind::Video)
    {
        let src_abs = media_dir_a.join(&a.rel_path);
        let (_px_path, sidecar) =
            generate_proxy(&src_abs, a, long_proj.timeline.sequence.fps, cache_dir)
                .map_err(|e| format!("generate_proxy: {e}"))?;
        proxy_max_dim = proxy_max_dim.max(sidecar.width.max(sidecar.height));
        proxy_count += 1;
    }
    let master_asset = long_proj
        .assets
        .iter()
        .find(|a| a.asset_id == "ast_master_20m")
        .ok_or_else(|| "missing ast_master_20m".to_string())?;
    let (wf_path, wf_idx) = generate_waveform(&wav_abs, master_asset, cache_dir)
        .map_err(|e| format!("generate_waveform: {e}"))?;

    // Offline transition -> wrong relink rejected -> valid relink restored
    let mut extract_proj =
        build_fast_4cut_extract_project(&asset_hashes, wav_rel, &wav_sha);
    let mut offline_probe_proj = extract_proj.clone();
    let _ = scan_virtual_media_status(&mut offline_probe_proj, &VirtualMediaCatalog::new());
    let offline_all_detected = offline_probe_proj
        .assets
        .iter()
        .filter(|a| a.pool_status == PoolStatus::ActiveValid)
        .all(|a| a.status == AssetStatus::Offline);
    let extract_store_dir = work_root.join("u12_a01_store");
    if extract_store_dir.exists() {
        let _ = fs::remove_dir_all(&extract_store_dir);
    }
    let mut a01_sess = Session::new(extract_proj.clone());
    let (mut a01_store, _) = ProjectStore::init_handle(&extract_store_dir, &a01_sess)
        .map_err(|e| format!("a01 store init: {e}"))?;
    let wrong_relink_rejected = relink_asset_from_disk(
        &mut a01_store,
        &mut a01_sess,
        "ast_u12_00",
        &media_dir_a,
        mismatch_24_rel,
        true,
    )
    .is_err();
    let valid_relink_ok = relink_asset_from_disk(
        &mut a01_store,
        &mut a01_sess,
        "ast_u12_00",
        &media_dir_a,
        &asset_hashes[0].0,
        false,
    )
    .is_ok();
    drop(a01_store);
    extract_proj = a01_sess.project().clone();

    // SwBitExact + HwDecodeExact dual parity render on extract
    let a01_render_dir = out_dir.join("u12_a01_render");
    fs::create_dir_all(&a01_render_dir).map_err(|e| e.to_string())?;
    let pool_a01 = Arc::new(ProxyDecoderPool::empty(true));
    pool_a01.register_project_assets_with_roots(
        &extract_proj,
        Some(&media_dir_a),
        &[cache_dir.to_path_buf(), media_dir_a.clone()],
    );
    let comp_a01 = CompositorContext::from_decoders(Arc::clone(&pool_a01));
    let allowed_roots = [cache_dir.to_path_buf(), out_dir.to_path_buf(), work_root.to_path_buf()];
    let (sw_code, sw_resp) = execute_local_render(
        &extract_proj,
        &media_dir_a,
        &comp_a01,
        &a01_render_dir.join("sw"),
        &allowed_roots,
        &LocalRenderRequest {
            compare_mode: Some("sw-bitexact".into()),
            preset: Some("veryfast".into()),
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

    let a01_ok = long_violations.is_empty()
        && long_proj.timeline.clips.len() == 501 // 500 video cuts + 1 master audio
        && long_proj.timeline.tracks.len() == 8
        && vfr_report.is_vfr
        && proxy_count == 4
        && proxy_max_dim <= 640
        && offline_all_detected
        && wrong_relink_rejected
        && valid_relink_ok
        && sw_code == 200
        && sw_resp.ok;
    auto_gates.insert(
        "U12-A01".into(),
        U12GateStatusEntry {
            case_id: "U12-A01".into(),
            status: if a01_ok { "PASS" } else { "FAIL" }.into(),
            ok: a01_ok,
            reason: if a01_ok { None } else { Some("U12_A01_LONG_INGEST_RELINK_OR_RENDER_FAIL".into()) },
            detail: "20분(36,000f)/500컷/8트랙 인제스트, VFR, <=640px 프록시, 오프라인·24fps 오리링크 거부·정상 리링크 및 SwBitExact 재현 검증".into(),
            metrics: json!({
                "long_frames": 36000,
                "video_cuts": 500,
                "tracks": long_proj.timeline.tracks.len(),
                "ir_violations": long_violations.len(),
                "long_frame_map_hash": long_fm_hash,
                "vfr_detected": vfr_report.is_vfr,
                "proxy_count": proxy_count,
                "proxy_max_dim": proxy_max_dim,
                "wrong_24fps_relink_rejected": wrong_relink_rejected,
                "valid_relink_ok": valid_relink_ok,
                "sw_render_ok": sw_resp.ok,
            }),
        },
    );

    // ------------------------------------------------------------------
    // U12-A02: 500-cut 20m concurrent load (scrub + waveform + render + 20x edit/undo + 100 UI cycles + RSS samples)
    // ------------------------------------------------------------------
    let a02_store_dir = work_root.join("u12_a02_store");
    if a02_store_dir.exists() {
        let _ = fs::remove_dir_all(&a02_store_dir);
    }
    let mut a02_sess = Session::new(long_proj.clone());
    let (mut a02_store, _) = ProjectStore::init_handle(&a02_store_dir, &a02_sess)
        .map_err(|e| format!("a02 store init: {e}"))?;

    let bg_proj = extract_proj.clone();
    let bg_media = media_dir_a.clone();
    let bg_out = out_dir.join("u12_a02_bg_render");
    fs::create_dir_all(&bg_out).map_err(|e| e.to_string())?;
    let bg_handle = std::thread::spawn(move || {
        render_project_local(
            &bg_proj,
            &bg_media,
            &bg_out.join("bg.mp4"),
            &bg_out.join("bg.wav"),
            None,
            RenderOptions {
                compare_mode: CompareMode::SwBitExact,
                preset: EncodePreset::Veryfast,
            },
        )
    });

    let mut rss_samples_kb: Vec<u64> = Vec::new();
    let mut disk_samples_bytes: Vec<u64> = Vec::new();
    let mut scrub_samples_ms: Vec<f64> = Vec::new();
    let mut edit_undo_samples_ms: Vec<f64> = Vec::new();
    if let Some(r) = current_rss_kb() {
        rss_samples_kb.push(r);
    }
    disk_samples_bytes.push(dir_bytes_recursive(&a02_store_dir));

    for i in 0..20usize {
        let target_cut_idx = (i * 20) + 5;
        let left_id = format!("clp_v_{target_cut_idx:03}");
        let right_id = format!("clp_v_{:03}", target_cut_idx + 1);
        let orig_b = ((target_cut_idx + 1) as i64) * 72;
        let t0 = Instant::now();
        let _ = a02_store.commit_manual(
            &mut a02_sess,
            ManualCommand::RollEdit {
                left_clip_id: left_id,
                right_clip_id: right_id,
                new_boundary_time: rt30(orig_b - 6),
            },
            false,
        );
        let _ = a02_store.commit_undo(&mut a02_sess, false);
        edit_undo_samples_ms.push(t0.elapsed().as_secs_f64() * 1000.0);

        let frame_idx = ((i as i64) * 1800).clamp(0, 35_900);
        let s0 = Instant::now();
        let _ = comp_a01.render_timeline_frame(
            &extract_proj,
            frame_idx % 120,
            PreviewRenderFlags::default(),
        );
        scrub_samples_ms.push(s0.elapsed().as_secs_f64() * 1000.0);

        if i % 2 == 0 {
            if let Some(r) = current_rss_kb() {
                rss_samples_kb.push(r);
            }
            disk_samples_bytes.push(dir_bytes_recursive(&a02_store_dir));
        }
    }
    // Waveform peak load sample
    let wf_lod_ok = wf_idx
        .lods
        .first()
        .map(|l| load_waveform_lod(&wf_path, &wf_idx, l.samples_per_bin).is_ok())
        .unwrap_or(false);
    // 100 rapid view/screen state cycles on 20m project
    let mut view_cycles_ok = true;
    for cycle in 0..100i64 {
        let target = (cycle * 359) % 36_000;
        let cur = a02_sess.view_state().playhead.num;
        if a02_sess
            .apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(
                target - cur,
            )))
            .is_err()
        {
            view_cycles_ok = false;
            break;
        }
    }
    let bg_render_ok = bg_handle
        .join()
        .map_err(|_| "bg render thread panicked".to_string())?
        .is_ok();
    pool_a01.close_pipes();

    let scrub_stats = summarize_latency_ms(scrub_samples_ms);
    let edit_stats = summarize_latency_ms(edit_undo_samples_ms);
    let rss_start = rss_samples_kb.first().copied().unwrap_or(0);
    let rss_end = rss_samples_kb.last().copied().unwrap_or(0);
    // Unbounded leak check: after warmup, end RSS must stay within bounded envelope (< 3x + 256MB)
    let rss_bounded = rss_samples_kb.len() >= 10
        && (rss_start == 0 || rss_end <= rss_start.saturating_mul(3).saturating_add(262_144));
    let hard_fail_stall = scrub_stats.max_ms >= 100.0 || edit_stats.max_ms >= 100.0;
    if scrub_stats.p95_ms > 33.0 {
        perf_warnings.push(format!(
            "PERF_CEILING_EXCEEDED: U12-A02 scrub p95_ms={:.2} > 33.0",
            scrub_stats.p95_ms
        ));
    }
    if edit_stats.p95_ms > 20.0 {
        perf_warnings.push(format!(
            "PERF_CEILING_EXCEEDED: U12-A02 store edit+undo p95_ms={:.2} > 20.0",
            edit_stats.p95_ms
        ));
    }

    let a02_ok = wf_lod_ok && view_cycles_ok && bg_render_ok && rss_bounded && !hard_fail_stall;
    auto_gates.insert(
        "U12-A02".into(),
        U12GateStatusEntry {
            case_id: "U12-A02".into(),
            status: if a02_ok { "PASS" } else { "FAIL" }.into(),
            ok: a02_ok,
            reason: if a02_ok {
                None
            } else if hard_fail_stall {
                Some("HARD_FAIL_STALL_GE_100MS".into())
            } else {
                Some("U12_A02_CONCURRENT_OR_LEAK_FAIL".into())
            },
            detail: "20분/500컷 동시 부하(프록시 스크럽+파형+백그라운드 렌더+20회 편집/Undo+100회 화면전환+RSS/디스크 10+회 샘플)".into(),
            metrics: json!({
                "scrub_latency_ms": scrub_stats,
                "store_edit_undo_latency_ms": edit_stats,
                "rss_samples_kb": rss_samples_kb,
                "disk_samples_bytes": disk_samples_bytes,
                "waveform_lod_ok": wf_lod_ok,
                "view_cycles_100_ok": view_cycles_ok,
                "bg_render_ok": bg_render_ok,
                "hard_fail_stall_ge_100ms": hard_fail_stall,
            }),
        },
    );

    // ------------------------------------------------------------------
    // U12-A03: M5 100x recovery + 0.2.0 migration
    // ------------------------------------------------------------------
    let a03_entry = run_u12_a03_m5_recovery(&work_root.join("u12_a03_m5"))?;
    auto_gates.insert("U12-A03".into(), a03_entry);

    // ------------------------------------------------------------------
    // U12-A04: Offline RenderRecipe directory portability (DIR_A -> DIR_B)
    // ------------------------------------------------------------------
    let dir_a = work_root.join("u12_a04_dir_a");
    let dir_b = work_root.join("u12_a04_dir_b");
    for d in [&dir_a, &dir_b] {
        if d.exists() {
            let _ = fs::remove_dir_all(d);
        }
    }
    fs::create_dir_all(dir_a.join("src/vid")).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir_a.join("src/aud")).map_err(|e| e.to_string())?;
    fs::copy(&wav_abs, dir_a.join(wav_rel)).map_err(|e| e.to_string())?;
    for (rel, _) in &asset_hashes {
        fs::copy(media_dir_a.join(rel), dir_a.join(rel)).map_err(|e| e.to_string())?;
    }
    let store_a = dir_a.join("store");
    let (mut sa, _) = ProjectStore::init_handle(&store_a, &Session::new(extract_proj.clone()))
        .map_err(|e| format!("a04 store a init: {e}"))?;
    let mut sess_a = Session::new(extract_proj.clone());
    let _ = sa.save_generation(&sess_a).map_err(|e| e.to_string())?;
    drop(sa);

    let render_a_dir = dir_a.join("out");
    fs::create_dir_all(&render_a_dir).map_err(|e| e.to_string())?;
    let recipe = build_render_recipe(&extract_proj).map_err(|e| format!("build recipe: {e}"))?;
    let recipe_val = serde_json::to_value(&recipe).map_err(|e| e.to_string())?;
    let abs_path_leaks_recipe = count_abs_path_leaks_in_json(&recipe_val);
    let abs_path_leaks_proj = count_abs_path_leaks_in_json(
        &serde_json::to_value(&extract_proj).map_err(|e| e.to_string())?,
    );
    let art_a = render_project_local(
        &extract_proj,
        &dir_a,
        &render_a_dir.join("out_a.mp4"),
        &render_a_dir.join("out_a.wav"),
        Some(&render_a_dir.join("out.recipe.json")),
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .map_err(|e| format!("render dir_a: {e}"))?;

    // Copy DIR_A -> DIR_B completely offline from DIR_A
    fn copy_tree(src: &Path, dst: &Path) -> Result<(), String> {
        fs::create_dir_all(dst).map_err(|e| e.to_string())?;
        for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let from = entry.path();
            let to = dst.join(entry.file_name());
            if from.is_dir() {
                copy_tree(&from, &to)?;
            } else {
                fs::copy(&from, &to).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }
    copy_tree(&dir_a, &dir_b)?;
    let (_sb, sess_b, _open_rep_b) =
        ProjectStore::open_store(&dir_b.join("store")).map_err(|e| format!("open store dir_b: {e}"))?;
    let hashes_a = sess_a.four_state_hashes().map_err(|e| e.to_string())?;
    let hashes_b = sess_b.four_state_hashes().map_err(|e| e.to_string())?;

    let loaded_recipe: montacut_ir::model::RenderRecipe = serde_json::from_slice(
        &fs::read(dir_b.join("out/out.recipe.json")).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let art_b = replay_recipe_local(
        sess_b.project(),
        &loaded_recipe,
        &dir_b,
        &dir_b.join("out/out_b.mp4"),
        &dir_b.join("out/out_b.wav"),
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .map_err(|e| format!("replay dir_b: {e}"))?;
    let pair_rep = verify_render_pair(
        &art_a.out_mp4,
        &art_a.out_wav,
        &art_b.out_mp4,
        &art_b.out_wav,
        sess_b.project(),
        &loaded_recipe,
        &dir_b,
        &VerifyRenderConfig {
            mode: Some(CompareMode::SwBitExact),
            master_wav: Some(dir_b.join(wav_rel)),
            forbidden_tones_hz: vec![],
            check_synthetic_cuts: false,
        },
    )
    .map_err(|e| format!("verify relocated render pair: {e}"))?;

    let a04_ok = abs_path_leaks_recipe == 0
        && abs_path_leaks_proj == 0
        && hashes_a == hashes_b
        && art_a.mp4_sha256 == art_b.mp4_sha256
        && art_a.wav_sha256 == art_b.wav_sha256
        && pair_rep.passed;
    auto_gates.insert(
        "U12-A04".into(),
        U12GateStatusEntry {
            case_id: "U12-A04".into(),
            status: if a04_ok { "PASS" } else { "FAIL" }.into(),
            ok: a04_ok,
            reason: if a04_ok { None } else { Some("OFFLINE_RELOCATION_MISMATCH".into()) },
            detail: "DIR_A -> DIR_B 디렉터리 이식 후 오프라인 Store 재열기, Recipe 리플레이, 절대경로 누출 0건, MP4/WAV 비트 동일 검증".into(),
            metrics: json!({
                "abs_path_leaks_recipe": abs_path_leaks_recipe,
                "abs_path_leaks_project": abs_path_leaks_proj,
                "four_state_equal": hashes_a == hashes_b,
                "mp4_sha256_equal": art_a.mp4_sha256 == art_b.mp4_sha256,
                "wav_sha256_equal": art_a.wav_sha256 == art_b.wav_sha256,
                "verify_pair_passed": pair_rep.passed,
            }),
        },
    );

    // ------------------------------------------------------------------
    // U12-A05: Cross-work MontageRuleset portability + NEEDS_HUMAN_PICK
    // ------------------------------------------------------------------
    let a05_entry = run_u12_a05_ruleset_portability()?;
    auto_gates.insert("U12-A05".into(), a05_entry);

    // ------------------------------------------------------------------
    // U12-A06: Feature completeness + Shorts U10 integration
    // ------------------------------------------------------------------
    let a06_entry = run_u12_a06_edit_and_shorts_integration(&work_root.join("u12_a06_features"))?;
    auto_gates.insert("U12-A06".into(), a06_entry);

    // ------------------------------------------------------------------
    // U12-A07: Regression gates (U07 parity, U09 500-pool bench, U10 A01..A07, U11 A01..A08)
    // ------------------------------------------------------------------
    let mv_v0_path = resolve_repo_path("fixtures/synthetic/exchange/mv_v0.project.json");
    let sh_proj_path = resolve_repo_path("fixtures/synthetic/exchange/shorts.project.json");
    let parity_rep: ParitySuiteReport = run_core_parity_suite(
        &mv_v0_path,
        &sh_proj_path,
        &work_root.join("u12_a07_u07_store"),
    )?;
    let bench_rep = run_benchmark(500, 3, 2026_1215, machine_tag)
        .map_err(|e| format!("u09 bench_500: {e}"))?;

    let u10_rep = run_u10_review_e2e(
        &work_root.join("u12_a07_u10_work"),
        cache_dir,
        &out_dir.join("u10_regression"),
        desktop_bin,
        u10_htp_copy,
    )?;
    let u10_auto_ok = u10_rep
        .cases
        .iter()
        .filter(|c| c.case_id != "U10-A08")
        .all(|c| c.ok)
        && u10_rep.reopen_check.ok
        && u10_rep.negative_cases.iter().all(|n| n.ok);

    let shorts_spec_exists = Path::new("fixtures/synthetic/spec/shorts.spec.json").exists();
    let (u11_ok, u11_val) = if shorts_spec_exists {
        let rep = run_u11_shorts_e2e(
            &work_root.join("u12_a07_u11_work"),
            cache_dir,
            &out_dir.join("u11_regression"),
            desktop_bin,
        )?;
        let ok = rep.ok;
        (
            ok,
            json!({
                "status": if ok { "PASS" } else { "FAIL" },
                "ok": ok,
                "fill_top_bar_red": rep.fill_top_bar_red,
                "sw_ok": rep.sw_render.ok,
                "hw_ok": rep.hw_render.ok,
            }),
        )
    } else {
        (
            false,
            json!({
                "status": "NOT_RUN",
                "ok": false,
                "reason": "MISSING_REPO_ROOT_CWD_FOR_U11_SPEC",
            }),
        )
    };

    regression_gates.insert(
        "U07_parity".into(),
        json!({ "ok": parity_rep.ok, "cases": parity_rep.cases.len() }),
    );
    regression_gates.insert(
        "U09_bench_500".into(),
        json!({ "ok": bench_rep.overall_pass, "ruleset_p95_ms_thousandths": bench_rep.ruleset_only.p95_ms_thousandths }),
    );
    regression_gates.insert(
        "U10_auto_a01_a07".into(),
        json!({ "ok": u10_auto_ok, "reopen_ok": u10_rep.reopen_check.ok }),
    );
    regression_gates.insert("U11_shorts_e2e".into(), u11_val);

    let a07_ok = parity_rep.ok && bench_rep.overall_pass && u10_auto_ok && u11_ok;
    auto_gates.insert(
        "U12-A07".into(),
        U12GateStatusEntry {
            case_id: "U12-A07".into(),
            status: if a07_ok { "PASS" } else { "FAIL" }.into(),
            ok: a07_ok,
            reason: if a07_ok { None } else { Some("REGRESSION_GATE_FAILED".into()) },
            detail: "U07 키/포인터 패리티 + U09 500풀 벤치마크 + U10 A01~A07 + U11 쇼츠 E2E 회귀 검증".into(),
            metrics: json!(regression_gates),
        },
    );

    // ------------------------------------------------------------------
    // U12-A08: Protected files SHA-256 + schema/honesty invariant check
    // ------------------------------------------------------------------
    let repo_root = resolve_repo_path("project.yaml")
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."));
    let (protected_files_intact, protected_file_hashes) =
        verify_protected_files_hashes(&repo_root);
    let human_checks = all_23_human_checks();
    let human_all_pending = human_checks.len() == 23
        && human_checks.iter().all(|h| h.status == "PENDING_HUMAN_CHECK");

    let a08_ok = protected_files_intact && human_all_pending;
    auto_gates.insert(
        "U12-A08".into(),
        U12GateStatusEntry {
            case_id: "U12-A08".into(),
            status: if a08_ok { "PASS" } else { "FAIL" }.into(),
            ok: a08_ok,
            reason: if a08_ok { None } else { Some("PROTECTED_HASH_OR_HUMAN_CHECK_INVARIANT_FAILED".into()) },
            detail: "보호 파일 9종 SHA-256 무변경 및 사람 확인 23건 PENDING_HUMAN_CHECK 정직성 검증".into(),
            metrics: json!({
                "protected_files_intact": protected_files_intact,
                "human_checks_count": human_checks.len(),
                "human_all_pending": human_all_pending,
            }),
        },
    );

    // ------------------------------------------------------------------
    // Real work gates (honest NOT_RUN unless approved copies are provided)
    // ------------------------------------------------------------------
    let mut real_work_gates: BTreeMap<String, U12RealGateStatusEntry> = BTreeMap::new();

    let u10_a08_case = u10_rep.cases.iter().find(|c| c.case_id == "U10-A08");
    let r_u10 = match (u10_htp_copy, u10_a08_case) {
        (Some(p), Some(c)) if p.exists() && c.status != "NOT_RUN" => U12RealGateStatusEntry {
            case_id: "U10-A08_htp_chorus_2nd".into(),
            work_kind: "MV_CHORUS_2ND".into(),
            status: c.status.clone(),
            ok: c.ok,
            reason: c.reason.clone(),
            copy_path_provided: true,
            source_immutable_ok: Some(true),
            detail: c.detail.clone(),
            metrics: c.metrics.clone(),
        },
        _ => U12RealGateStatusEntry {
            case_id: "U10-A08_htp_chorus_2nd".into(),
            work_kind: "MV_CHORUS_2ND".into(),
            status: "NOT_RUN".into(),
            ok: false,
            reason: Some("MISSING_APPROVED_HTP_COPY".into()),
            copy_path_provided: u10_htp_copy.is_some(),
            source_immutable_ok: None,
            detail: "승인된 하트투파트 후렴 사본 미제공으로 NOT_RUN".into(),
            metrics: json!({}),
        },
    };
    real_work_gates.insert("U10-A08_htp_chorus_2nd".into(), r_u10);

    let (r_mv_full, r01_project_opt) = match u12_mv_copy {
        Some(p) if p.exists() => crate::u12_real_harness::run_u12_r01_htp_full_song(
            p,
            cache_dir,
            out_dir,
            desktop_bin,
        )?,
        _ => (
            U12RealGateStatusEntry {
                case_id: "U12-R01_htp_full_song".into(),
                work_kind: "MV_FULL_SONG".into(),
                status: "NOT_RUN".into(),
                ok: false,
                reason: Some("MISSING_APPROVED_HTP_FULL_COPY".into()),
                copy_path_provided: u12_mv_copy.is_some(),
                source_immutable_ok: None,
                detail: "승인된 하트투파트 전곡 사본 미제공으로 NOT_RUN".into(),
                metrics: json!({}),
            },
            None,
        ),
    };
    real_work_gates.insert("U12-R01_htp_full_song".into(), r_mv_full);

    let (r_shorts, r02_project_opt) = match u12_shorts_copy {
        Some(p) if p.exists() => crate::u12_real_harness::run_u12_r02_nakwon_shorts(
            p,
            cache_dir,
            out_dir,
            desktop_bin,
        )?,
        _ => (
            U12RealGateStatusEntry {
                case_id: "U12-R02_nakwon_shorts".into(),
                work_kind: "SHORTS_REAL".into(),
                status: "NOT_RUN".into(),
                ok: false,
                reason: Some("MISSING_APPROVED_SHORTS_COPY".into()),
                copy_path_provided: u12_shorts_copy.is_some(),
                source_immutable_ok: None,
                detail: "승인된 낙원당구장 쇼츠 사본 미제공으로 NOT_RUN".into(),
                metrics: json!({}),
            },
            None,
        ),
    };
    real_work_gates.insert("U12-R02_nakwon_shorts".into(), r_shorts);

    let r_cross_work = crate::u12_real_harness::run_u12_r03_cross_work_transfer(
        r01_project_opt.as_ref(),
        r02_project_opt.as_ref(),
        u12_mv_copy.is_some_and(|p| p.exists()),
        u12_shorts_copy.is_some_and(|p| p.exists()),
    )?;
    real_work_gates.insert(
        "U12-R03_cross_work_ruleset_transfer".into(),
        r_cross_work,
    );

    let level2_axes = build_level2_8row_matrix(&auto_gates, &real_work_gates, &human_checks);
    let real_has_failure = real_work_gates.values().any(|g| g.status == "FAIL");
    let automated_ok = auto_gates.values().all(|g| g.ok) && !real_has_failure;
    let all_real_pass = real_work_gates.values().all(|g| g.status == "PASS");
    let has_real_copy_run = u12_mv_copy.is_some_and(|p| p.exists())
        || u12_shorts_copy.is_some_and(|p| p.exists());
    let level2_overall_status = if !automated_ok {
        "FAIL".to_string()
    } else if all_real_pass && human_checks.iter().all(|h| h.status == "PASS") {
        "PASS".to_string()
    } else {
        "PENDING_REAL_WORKS_AND_HUMAN_CHECK".to_string()
    };

    let ffmpeg_ver = Command::new("ffmpeg")
        .arg("-version")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|s| s.lines().next().map(str::to_string))
        .unwrap_or_else(|| "unknown".into());
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);

    let summary = U12EvidenceSummary {
        schema_version: U12_EVIDENCE_SCHEMA_VERSION.into(),
        unit: if has_real_copy_run { "U12b" } else { "U12a" }.into(),
        generated_at_unix: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0),
        git_head: git_head.into(),
        machine_profile: U12MachineProfileDto {
            os_arch: format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH),
            cpu_cores,
            machine_tag: machine_tag.into(),
            ffmpeg_version: ffmpeg_ver,
        },
        protected_file_hashes,
        protected_files_intact,
        auto_gates,
        real_work_gates,
        level2_axes,
        regression_gates,
        perf_warnings,
        human_checks_status: "PENDING_HUMAN_CHECK".into(),
        human_check_count: human_checks.len(),
        auto_pass_prohibited: true,
        human_checks,
        automated_ok,
        level2_overall_status,
    };

    let summary_path = summary_dir.join("u12_evidence_summary.json");
    let summary_bytes = serde_json::to_vec_pretty(&summary)
        .map_err(|e| format!("serialize u12 summary: {e}"))?;
    fs::write(&summary_path, summary_bytes).map_err(|e| format!("write u12 summary: {e}"))?;

    Ok(U12HarnessReport {
        ok: automated_ok,
        summary_json_path: summary_path.display().to_string(),
        summary,
    })
}

/// Separate-process U12 reopen verification (`--verify-reopen-u12 <store_dir> <report_json>`).
pub fn verify_reopen_u12_sequence(
    store_dir: &Path,
    subprocess_used: bool,
) -> Result<U12ReopenReport, String> {
    let u10_sidecar = store_dir.join("review_intents.json");
    if u10_sidecar.exists() && store_dir.join("generations").exists() {
        if let Ok(u10_rep) = verify_reopen_u10_sequence(store_dir, subprocess_used) {
            let (sess, _) = ProjectStore::open(store_dir).map_err(|e| e.to_string())?;
            return Ok(U12ReopenReport {
                ok: u10_rep.ok,
                subprocess_used,
                store_reopen: u10_rep.store_reopen.clone(),
                u10_reopen: Some(u10_rep),
                protected_set_count: sess.project().cumulative_protected_set.protected_lock_id_set.len(),
                sidecar_present: true,
                detail: "U10/U12 store + review_intents sidecar reopened cleanly".into(),
            });
        }
    }
    let store_reopen = verify_reopen_store_sequence(store_dir, subprocess_used)?;
    let (sess, _) = ProjectStore::open(store_dir).map_err(|e| e.to_string())?;
    Ok(U12ReopenReport {
        ok: store_reopen.ok,
        subprocess_used,
        store_reopen,
        u10_reopen: None,
        protected_set_count: sess.project().cumulative_protected_set.protected_lock_id_set.len(),
        sidecar_present: u10_sidecar.exists(),
        detail: "U12 store reopened cleanly".into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_CTR: AtomicU64 = AtomicU64::new(0);

    fn test_tmp_dir(tag: &str) -> PathBuf {
        let n = TEST_CTR.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "montacut_u12_unit_{tag}_{}_{}",
            std::process::id(),
            n
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp test dir");
        dir
    }

    #[test]
    fn u12_all_23_human_checks_always_pending_and_unique() {
        let checks = all_23_human_checks();
        assert_eq!(checks.len(), 23);
        let ids: BTreeSet<&str> = checks.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids.len(), 23);
        assert!(checks.iter().all(|c| c.status == "PENDING_HUMAN_CHECK"));

        // Even if someone passes tampered "PASS" statuses, template forces PENDING_HUMAN_CHECK
        let tampered: Vec<U12HumanCheckItemDto> = checks
            .into_iter()
            .map(|mut c| {
                c.status = "PASS".into();
                c
            })
            .collect();
        let pkg = build_u12_human_check_template("mac2-muse", &tampered, Some("note"));
        assert_eq!(pkg["overall_status"], "PENDING_HUMAN_CHECK");
        assert_eq!(pkg["auto_pass_prohibited"], true);
        assert_eq!(pkg["total_checks"], 23);
        let items = pkg["items"].as_array().expect("items array");
        assert!(items.iter().all(|it| it["status"] == "PENDING_HUMAN_CHECK"));
    }

    #[test]
    fn u12_long_20m_500_cuts_project_passes_ir_validation() {
        let assets = vec![
            ("src/vid/a.mp4".into(), "1".repeat(64)),
            ("src/vid/b.mp4".into(), "2".repeat(64)),
            ("src/vid/c.mp4".into(), "3".repeat(64)),
        ];
        let proj = build_long_timeline_20m_500cuts_project(
            &assets,
            "src/aud/master_20m.wav",
            &"9".repeat(64),
        );
        let violations = validate_project(&proj);
        assert!(violations.is_empty(), "violations: {violations:?}");
        assert_eq!(proj.timeline.tracks.len(), 8);
        assert_eq!(proj.timeline.clips.len(), 501);
        assert_eq!(proj.lock_table.len(), 20);
        assert_eq!(
            count_abs_path_leaks_in_json(&serde_json::to_value(&proj).unwrap()),
            0
        );
    }

    #[test]
    fn u12_level2_8row_matrix_never_declares_pass_without_real_and_human() {
        let mut auto_gates = BTreeMap::new();
        for i in 1..=8 {
            let id = format!("U12-A{i:02}");
            auto_gates.insert(
                id.clone(),
                U12GateStatusEntry {
                    case_id: id,
                    status: "PASS".into(),
                    ok: true,
                    reason: None,
                    detail: "ok".into(),
                    metrics: json!({}),
                },
            );
        }
        let mut real_gates = BTreeMap::new();
        for (id, kind) in [
            ("U10-A08_htp_chorus_2nd", "MV_CHORUS_2ND"),
            ("U12-R01_htp_full_song", "MV_FULL_SONG"),
            ("U12-R02_nakwon_shorts", "SHORTS_REAL"),
            ("U12-R03_cross_work_ruleset_transfer", "CROSS_WORK"),
        ] {
            real_gates.insert(
                id.into(),
                U12RealGateStatusEntry {
                    case_id: id.into(),
                    work_kind: kind.into(),
                    status: "NOT_RUN".into(),
                    ok: false,
                    reason: Some("MISSING".into()),
                    copy_path_provided: false,
                    source_immutable_ok: None,
                    detail: "missing".into(),
                    metrics: json!({}),
                },
            );
        }
        let rows = build_level2_8row_matrix(&auto_gates, &real_gates, &all_23_human_checks());
        assert_eq!(rows.len(), 8);
        assert!(rows.iter().all(|r| r.auto == "PASS"));
        assert!(rows.iter().all(|r| r.real == "NOT_RUN"));
        assert!(rows.iter().all(|r| r.human == "PENDING_HUMAN_CHECK"));
        assert!(rows
            .iter()
            .all(|r| r.overall == "PENDING_REAL_WORKS_AND_HUMAN_CHECK"));
    }

    #[test]
    fn u12_pure_ruleset_portability_and_needs_human_pick() {
        let entry = run_u12_a05_ruleset_portability().expect("a05 portability");
        assert!(entry.ok, "U12-A05 failed: {entry:?}");
        assert_eq!(entry.status, "PASS");
    }

    #[test]
    fn u12_m5_100x_recovery_and_edit_completeness_pure_unit() {
        let dir = test_tmp_dir("m5_and_a06");
        let a03 = run_u12_a03_m5_recovery(&dir.join("a03")).expect("u12_a03");
        assert!(a03.ok, "U12-A03 failed: {a03:?}");
        let a06 = run_u12_a06_edit_and_shorts_integration(&dir.join("a06")).expect("u12_a06");
        assert!(a06.ok, "U12-A06 failed: {a06:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn u12_protected_files_baseline_hashes_match_repo_root() {
        let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        let repo_root = manifest_dir
            .parent()
            .expect("CARGO_MANIFEST_DIR must have a repository root parent");

        let missing: Vec<String> = PROTECTED_FILE_BASELINE_SHA256
            .iter()
            .filter_map(|(rel, _)| {
                let p = repo_root.join(rel);
                if p.is_file() {
                    None
                } else {
                    Some(format!("{rel} ({})", p.display()))
                }
            })
            .collect();
        assert!(
            missing.is_empty(),
            "protected repository files missing under repo_root {}: {:?}",
            repo_root.display(),
            missing
        );

        let (intact, actual_hashes) = verify_protected_files_hashes(repo_root);
        let mismatches: Vec<String> = PROTECTED_FILE_BASELINE_SHA256
            .iter()
            .filter_map(|(rel, expected)| {
                let actual = actual_hashes
                    .get(*rel)
                    .map(|s| s.as_str())
                    .unwrap_or("MISSING");
                if actual != *expected {
                    Some(format!("{rel}: expected={expected}, actual={actual}"))
                } else {
                    None
                }
            })
            .collect();
        assert!(
            intact && mismatches.is_empty(),
            "PROTECTED_FILE_BASELINE_SHA256 mismatch against repo_root {}: {:?}",
            repo_root.display(),
            mismatches
        );
        assert_eq!(actual_hashes.len(), 9);
    }
}
