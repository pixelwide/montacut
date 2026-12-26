//! DEV-U12b Level 2 실소재 완주 하니스 (`U12-R01` HTP 전곡, `U12-R02` 낙원 쇼츠, `U12-R03` 교차 이식).
//!
//! 원칙:
//! - 승인 사본(`u12_mv_copy`, `u12_shorts_copy`)은 100% 읽기 전용으로만 열며 실행 전/후 SHA-256 diff=0을 검증한다.
//! - `quarantine_ref` / `pool_status == reference_isolated` 자산은 타임라인/풀에서 완전 배제하고 격리 음성 케이스로만 검증한다.
//! - 낙원 쇼츠(`U12-R02`)는 원천 파이프라인에 BGM 스템이 없으므로 `ALLOW_EMPTY_BGM_FOR_DIALOGUE_SHORTS` 결정대로
//!   BGM 0트랙/0클립을 허용하고 보고서 메트릭에 정직 기록한다(합성/날조 금지).
//! - 맥 2호기 디스크 여유 6.2 GiB / ENOSPC 가드 6 GiB 제약에 맞춰 전곡 출력은 640px 이하 프록시/저해상도 구간 검증으로
//!   제한하고, 중간 대용량 산출물(Run B, Replay, HW MP4, 임시 프록시)은 해시·픽셀·PCM 검증 직후 정리한다.

use crate::project_host::ProjectHost;
use crate::render_host::sha256_of_file;
use crate::review_host::{
    ApplyReviewRequest, PreviewDiffRequest, PreviewProjectCache, ReviewSidecarFile,
    SolveReviewRequest, execute_apply_review, execute_preview_diff, execute_solve_review,
    unlocked_video_ranges_for_project,
};
use crate::u08_harness::{ReopenUndoRedoResult, verify_reopen_store_sequence};
use crate::u12_harness::{
    U12RealGateStatusEntry, count_abs_path_leaks_in_json,
    evaluate_ruleset_transfer_with_human_pick, resolve_repo_path,
};
use montacut_core::command::{CommandOutcome, ManualCommand, SessionViewIntent};
use montacut_core::session::Session;
use montacut_core::store::ProjectStore;
use montacut_ir::lint::lint_ruleset;
use montacut_ir::model::{
    AssetRole, AssetStatus, AudioLink, Beat, BeatGridStatus, BeatKind, Clip, ClipOrigin,
    ConflictCode, CreatedBy, CumulativeProtectedSet, HypothesisPreset, LockCode, LockConstraints,
    LockEntry, LockScope, LockStrength, LockType, MarkerSource, Markers, MediaAsset, MediaKind,
    MontageRuleset, OutputPolicy, PoolStatus, Project, QuarantineReason, RelativeAnchor,
    RelativeAnchorKind, SCHEMA_VERSION, SectionRoleRule, Sequence, SequenceKind, Subtitle,
    SyncParent, TimelineState, Track, TrackKind, Transform,
};
use montacut_ir::time::{Fps, Fraction, RationalTime, Speed, TimeRange};
use montacut_ir::validate::validate_project;
use montacut_media::probe::{
    IngestManifest, IngestManifestEntry, hash_file_streaming, ingest_manifest, probe_media_file,
    probe_to_media_asset,
};
use montacut_media::proxy::generate_proxy;
use montacut_media::recipe::{CompareMode, build_render_recipe, check_pre_render_gate};
use montacut_media::render::{
    EncodePreset, RenderOptions, render_project_local, replay_recipe_local,
};
use montacut_media::verify::{
    VerifyRenderConfig, extract_wav_pcm_bytes, measure_wav_rms_and_peak, verify_render_pair,
};
use montacut_solver::{SolverOutcomeKind, Stage1Overrides};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

pub const ALLOW_EMPTY_BGM_FOR_DIALOGUE_SHORTS: bool = true;

#[derive(Debug, Clone, Deserialize)]
struct ApprovedCopyManifestJson {
    #[allow(dead_code)]
    #[serde(default)]
    work_kind: Option<String>,
    #[serde(default)]
    blocked_stems: Vec<BlockedStemEntry>,
    #[serde(default)]
    files: Vec<ApprovedFileJson>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct BlockedStemEntry {
    stem_role: String,
    status: String,
    #[allow(dead_code)]
    #[serde(default)]
    reason: String,
}

#[derive(Debug, Clone, Deserialize)]
struct ApprovedFileJson {
    asset_id: String,
    rel_path: String,
    role: String,
    #[serde(default)]
    sub_role: Option<String>,
    #[serde(default)]
    part_id: Option<Value>,
    #[serde(default)]
    start_seconds: Option<f64>,
    #[serde(default)]
    end_seconds: Option<f64>,
    media_kind: String,
    pool_status: String,
    #[serde(default)]
    approved: bool,
    #[serde(default)]
    copy_sha256: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShortsMetadataJson {
    #[serde(default)]
    total_duration: f64,
    #[serde(default)]
    cuts: Vec<ShortsCutMeta>,
    #[serde(default)]
    sfx: Vec<ShortsSfxCue>,
    #[serde(default)]
    subtitles: Vec<ShortsSubtitleMeta>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShortsCutMeta {
    id: String,
    duration_sec: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShortsSfxCue {
    name: String,
    #[serde(default)]
    start_at: f64,
    #[serde(default)]
    gain: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShortsSubtitleMeta {
    #[serde(default)]
    text: String,
    #[serde(default)]
    start: f64,
    #[serde(default)]
    end: f64,
}

fn parse_asset_role(raw: &str) -> AssetRole {
    match raw {
        "master_audio" => AssetRole::MasterAudio,
        "vocal_guide" => AssetRole::VocalGuide,
        "mr_guide" => AssetRole::MrGuide,
        "singer1" => AssetRole::Singer1,
        "singer2" => AssetRole::Singer2,
        "dance" => AssetRole::Dance,
        "drama" => AssetRole::Drama,
        "dialogue" => AssetRole::Dialogue,
        "sfx" => AssetRole::Sfx,
        "bgm" => AssetRole::Bgm,
        "reaction" => AssetRole::Reaction,
        "speaker" => AssetRole::Speaker,
        _ => AssetRole::Other,
    }
}

fn parse_pool_status(raw: &str, approved: bool) -> PoolStatus {
    match raw {
        "active_valid" if approved => PoolStatus::ActiveValid,
        "active_valid" => PoolStatus::ReserveUnselected,
        "reserve_unselected" => PoolStatus::ReserveUnselected,
        "unusable_quarantined" => PoolStatus::UnusableQuarantined,
        "reference_isolated" => PoolStatus::ReferenceIsolated,
        _ => PoolStatus::UnusableQuarantined,
    }
}

fn parse_part_id(v: &Option<Value>) -> Option<String> {
    match v {
        Some(Value::String(s)) => Some(s.clone()),
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    }
}

fn snapshot_copy_hashes(
    copy_root: &Path,
    extra_rels: &[&str],
    files: &[ApprovedFileJson],
) -> Result<(BTreeMap<String, String>, usize), String> {
    let mut map = BTreeMap::new();
    let mut declared_mismatch = 0usize;

    for rel in std::iter::once(&"approved_copy_manifest.json").chain(extra_rels.iter()) {
        let p = copy_root.join(rel);
        if p.is_file() {
            map.insert(format!("meta:{rel}"), sha256_of_file(&p)?);
        }
    }
    for entry in files {
        let p = copy_root.join(&entry.rel_path);
        if p.is_file() {
            let actual = sha256_of_file(&p)?;
            if let Some(expected) = &entry.copy_sha256 {
                if &actual != expected {
                    declared_mismatch += 1;
                }
            }
            map.insert(format!("file:{}", entry.rel_path), actual);
        } else {
            declared_mismatch += 1;
        }
    }
    Ok((map, declared_mismatch))
}

fn count_hash_diffs(before: &BTreeMap<String, String>, after: &BTreeMap<String, String>) -> usize {
    let changed_or_missing = before
        .iter()
        .filter(|(k, v)| after.get(k.as_str()) != Some(*v))
        .count();
    let added = after
        .iter()
        .filter(|(k, _)| !before.contains_key(k.as_str()))
        .count();
    changed_or_missing + added
}

fn run_reopen_verify(
    store_dir: &Path,
    desktop_bin: Option<&Path>,
) -> Result<ReopenUndoRedoResult, String> {
    if let Some(bin) = desktop_bin.filter(|p| p.is_file()) {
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
        let raw = fs::read(&rep_path).map_err(|e| e.to_string())?;
        serde_json::from_slice::<ReopenUndoRedoResult>(&raw).map_err(|e| e.to_string())
    } else {
        verify_reopen_store_sequence(store_dir, false)
    }
}

fn make_clip(
    clip_id: impl Into<String>,
    track_id: impl Into<String>,
    asset_id: impl Into<String>,
    role_hint: Option<AssetRole>,
    src_range: TimeRange,
    tl_range: TimeRange,
    fps: Fps,
    muted: bool,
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
            muted,
            l_cut_offset: RationalTime::new(0, fps.num, fps.den),
            audio_tail_range: None,
        },
        sync_parent: SyncParent {
            parent_clip_id: None,
            offset: RationalTime::new(0, fps.num, fps.den),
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

fn check_blind_ref_isolation(
    base_project: &Project,
    target_clip_id: &str,
    isolated_asset_id: &str,
    src_range: TimeRange,
) -> Result<(bool, bool), String> {
    let mut sess = Session::new(base_project.clone());
    let before = sess.four_state_hashes().map_err(|e| e.to_string())?;
    let out = sess
        .execute_manual(ManualCommand::ReplaceSameLength {
            target_clip_id: target_clip_id.to_string(),
            new_clip_id: "clp_bad_isolated_ref".to_string(),
            new_asset_id: isolated_asset_id.to_string(),
            new_src_range: src_range,
            new_speed: None,
            speed_approved: false,
            new_audio_muted: Some(true),
        })
        .map_err(|e| e.to_string())?;
    let after = sess.four_state_hashes().map_err(|e| e.to_string())?;
    let rejected_code_ok = matches!(
        out,
        CommandOutcome::Rejected { ref diagnostics, .. }
            if diagnostics
                .iter()
                .any(|d| d.diagnostic.primary_code == ConflictCode::UnusableOrIsolated)
    );
    Ok((rejected_code_ok, before == after))
}

pub fn write_pcm16_wav(path: &Path, sample_rate: u32, channels: u16, pcm: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create wav dir: {e}"))?;
    }
    let data_len = u32::try_from(pcm.len()).map_err(|_| "pcm buffer > 4GB".to_string())?;
    let riff_len = 36u32
        .checked_add(data_len)
        .ok_or_else(|| "wav size overflow".to_string())?;
    let byte_rate = sample_rate * (channels as u32) * 2;
    let block_align = channels * 2;
    let mut header = Vec::with_capacity(44);
    header.extend_from_slice(b"RIFF");
    header.extend_from_slice(&riff_len.to_le_bytes());
    header.extend_from_slice(b"WAVE");
    header.extend_from_slice(b"fmt ");
    header.extend_from_slice(&16u32.to_le_bytes());
    header.extend_from_slice(&1u16.to_le_bytes()); // PCM
    header.extend_from_slice(&channels.to_le_bytes());
    header.extend_from_slice(&sample_rate.to_le_bytes());
    header.extend_from_slice(&byte_rate.to_le_bytes());
    header.extend_from_slice(&block_align.to_le_bytes());
    header.extend_from_slice(&16u16.to_le_bytes());
    header.extend_from_slice(b"data");
    header.extend_from_slice(&data_len.to_le_bytes());

    let mut f = File::create(path).map_err(|e| format!("create {}: {e}", path.display()))?;
    f.write_all(&header).map_err(|e| e.to_string())?;
    f.write_all(pcm).map_err(|e| e.to_string())?;
    f.sync_all().map_err(|e| e.to_string())?;
    Ok(())
}

fn format_srt_ts(seconds: f64) -> String {
    let total_ms = (seconds.max(0.0) * 1000.0).round() as u64;
    let ms = total_ms % 1000;
    let total_secs = total_ms / 1000;
    let s = total_secs % 60;
    let m = (total_secs / 60) % 60;
    let h = total_secs / 3600;
    format!("{h:02}:{m:02}:{s:02},{ms:03}")
}

fn write_standalone_srt(path: &Path, subs: &[ShortsSubtitleMeta]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create srt dir: {e}"))?;
    }
    let mut out = String::new();
    for (idx, sub) in subs.iter().enumerate() {
        let start = format_srt_ts(sub.start);
        let end = format_srt_ts(sub.end.max(sub.start + 0.04));
        out.push_str(&format!("{}\n{start} --> {end}\n{}\n\n", idx + 1, sub.text));
    }
    fs::write(path, out).map_err(|e| format!("write {}: {e}", path.display()))
}

fn remove_paths_best_effort(paths: &[PathBuf]) {
    for p in paths {
        if p.is_dir() {
            let _ = fs::remove_dir_all(p);
        } else if p.is_file() {
            let _ = fs::remove_file(p);
        }
    }
}

/// Returns `(start_frame, usable_frame_len)` on the `fps` grid strictly inside `[source_start, source_start + duration)`.
fn asset_usable_frame_window(asset: &MediaAsset, fps: Fps) -> (i64, i64) {
    let Ok(fps_ratio) = montacut_ir::time::Ratio::new(fps.num as i128, fps.den as i128) else {
        return (0, 0);
    };
    let start_f = asset
        .source_start
        .seconds()
        .ok()
        .and_then(|s| s.mul(fps_ratio).ok())
        .map(|r| ((r.n + r.d - 1) / r.d) as i64)
        .unwrap_or(0)
        .max(0);
    let end_f = asset
        .source_start
        .add(&asset.duration)
        .ok()
        .and_then(|t| t.seconds().ok())
        .and_then(|s| s.mul(fps_ratio).ok())
        .map(|r| (r.n / r.d) as i64)
        .unwrap_or(0);
    (start_f, (end_f - start_f).max(0))
}

fn asset_frames_on_grid(asset: &MediaAsset, fps: Fps) -> i64 {
    asset_usable_frame_window(asset, fps).1
}

/// Executes `U12-R01` against an approved read-only `htp-full-song` copy:
/// - 252 active video cuts + 3 WAV stems ingested, `quarantine_ref` isolated & tested negative
/// - Full-song `188s` 42-slot MV project validated + pre-render gate verified
/// - A/B partial review solve/diff/apply (0 outside diffs, master audio equal)
/// - >= 2 manual edits (`V0 -> V1 -> V2`) + separate-process reopen hash verification
/// - Proxy/low-res (`<=640px`) bounded SW & HW dual-verify + master PCM slice diff=0
/// - Immediate heavy temp artifact cleanup for Mac 2's 6 GiB ENOSPC guard & copy SHA diff=0
pub fn run_u12_r01_htp_full_song(
    htp_full_copy: &Path,
    _cache_dir: &Path,
    out_dir: &Path,
    desktop_bin: Option<&Path>,
) -> Result<(U12RealGateStatusEntry, Option<Project>), String> {
    let manifest_path = htp_full_copy.join("approved_copy_manifest.json");
    if !manifest_path.is_file() {
        return Ok((
            U12RealGateStatusEntry {
                case_id: "U12-R01_htp_full_song".into(),
                work_kind: "MV_FULL_SONG".into(),
                status: "FAIL".into(),
                ok: false,
                reason: Some("HTP_FULL_MANIFEST_MISSING".into()),
                copy_path_provided: true,
                source_immutable_ok: None,
                detail: format!("approved_copy_manifest.json 없음: {}", manifest_path.display()),
                metrics: json!({}),
            },
            None,
        ));
    }

    let raw_manifest = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("read {}: {e}", manifest_path.display()))?;
    let parsed_manifest: ApprovedCopyManifestJson =
        serde_json::from_str(&raw_manifest).map_err(|e| format!("parse htp manifest: {e}"))?;

    let (before_hashes, declared_mismatch) = snapshot_copy_hashes(
        htp_full_copy,
        &["htp_full_ingest_manifest.json", "htp_full_copy_before.sha256"],
        &parsed_manifest.files,
    )?;
    if declared_mismatch > 0 {
        return Ok((
            U12RealGateStatusEntry {
                case_id: "U12-R01_htp_full_song".into(),
                work_kind: "MV_FULL_SONG".into(),
                status: "FAIL".into(),
                ok: false,
                reason: Some("HTP_FULL_COPY_INTEGRITY_MISMATCH".into()),
                copy_path_provided: true,
                source_immutable_ok: Some(false),
                detail: format!("실행 전 사본 해시/파일 무결성 불일치 {declared_mismatch}건"),
                metrics: json!({ "declared_mismatch": declared_mismatch }),
            },
            None,
        ));
    }

    let fps24 = Fps { num: 24, den: 1 };
    let f24 = |f: i64| RationalTime::new(f, 24, 1);
    let fr24 = |a: i64, b: i64| TimeRange {
        start: f24(a),
        end: f24(b),
    };
    let sr48 = |a: i64, b: i64| TimeRange {
        start: RationalTime::new(a, 48_000, 1),
        end: RationalTime::new(b, 48_000, 1),
    };

    let entries: Vec<IngestManifestEntry> = parsed_manifest
        .files
        .iter()
        .filter(|e| matches!(e.media_kind.as_str(), "video" | "audio"))
        .map(|e| {
            let pool = parse_pool_status(&e.pool_status, e.approved);
            IngestManifestEntry {
                asset_id: e.asset_id.clone(),
                rel_path: e.rel_path.clone(),
                media_kind: if e.media_kind == "audio" {
                    MediaKind::Audio
                } else {
                    MediaKind::Video
                },
                role: parse_asset_role(&e.role),
                sub_role: e.sub_role.clone(),
                source_part_id: parse_part_id(&e.part_id),
                pool_status: pool,
                quarantine_reason: if matches!(
                    pool,
                    PoolStatus::ReferenceIsolated | PoolStatus::UnusableQuarantined
                ) {
                    Some(QuarantineReason::Other)
                } else {
                    None
                },
                rights_note: "htp_full_approved_readonly".into(),
            }
        })
        .collect();

    let placeholder_seq = Sequence {
        sequence_id: "seq_htp_full_song".into(),
        name: "HTP Full Song 24fps".into(),
        kind: SequenceKind::Mv,
        width: 1344,
        height: 768,
        aspect_ratio: "7:4".into(),
        fps: fps24,
        audio_sample_rate: 48_000,
        color_space: "bt709".into(),
        target_duration: f24(4529),
        origin_binding: None,
        template_version: None,
        output_policy: OutputPolicy {
            allowed_audio_roles: vec![AssetRole::MasterAudio],
            embedded_audio_allowed: false,
        },
    };

    let ingest = ingest_manifest(&IngestManifest {
        project_id: "htp-full-song-u12b".into(),
        media_root: htp_full_copy.to_path_buf(),
        sequence: placeholder_seq.clone(),
        entries,
    })
    .map_err(|e| format!("U12-R01 ingest_manifest: {e}"))?;

    let active_video_count = ingest
        .assets
        .iter()
        .filter(|a| a.media_kind == MediaKind::Video && a.pool_status == PoolStatus::ActiveValid)
        .count();
    let audio_count = ingest
        .assets
        .iter()
        .filter(|a| a.media_kind == MediaKind::Audio)
        .count();
    let isolated_asset = ingest
        .assets
        .iter()
        .find(|a| a.pool_status == PoolStatus::ReferenceIsolated)
        .cloned();

    let master_asset = ingest
        .assets
        .iter()
        .find(|a| a.role == AssetRole::MasterAudio)
        .ok_or_else(|| "U12-R01 missing htp_master_audio".to_string())?;
    let master_frames_max = asset_frames_on_grid(master_asset, fps24);

    // Order primary slots using manifest `part_id` (preferring part "80", else first part present).
    let asset_map: BTreeMap<String, MediaAsset> = ingest
        .assets
        .iter()
        .map(|a| (a.asset_id.clone(), a.clone()))
        .collect();
    let mut part_groups: BTreeMap<String, Vec<&ApprovedFileJson>> = BTreeMap::new();
    for f in &parsed_manifest.files {
        if f.media_kind == "video" && f.approved && f.pool_status == "active_valid" {
            let pid = parse_part_id(&f.part_id).unwrap_or_else(|| "default".into());
            part_groups.entry(pid).or_default().push(f);
        }
    }
    let primary_part_id = if part_groups.contains_key("80") {
        "80".to_string()
    } else {
        part_groups
            .keys()
            .next()
            .cloned()
            .ok_or_else(|| "U12-R01 no active video parts found".to_string())?
    };
    let mut primary_cuts = part_groups
        .get(&primary_part_id)
        .cloned()
        .unwrap_or_default();
    primary_cuts.sort_by(|a, b| {
        a.start_seconds
            .unwrap_or(0.0)
            .total_cmp(&b.start_seconds.unwrap_or(0.0))
            .then_with(|| a.asset_id.cmp(&b.asset_id))
    });

    let mut clips: Vec<Clip> = Vec::new();
    let mut beats: Vec<Beat> = Vec::new();
    let mut tl_cursor = 0i64;
    let mut slot_infos: Vec<(String, String, i64, i64)> = Vec::new(); // (clip_id, asset_id, s, e)

    for (idx, meta) in primary_cuts.iter().enumerate() {
        let Some(asset) = asset_map.get(&meta.asset_id) else {
            continue;
        };
        let (src_start_f, avail) = asset_usable_frame_window(asset, fps24);
        let remaining_master = master_frames_max.saturating_sub(tl_cursor);
        let target_len = match (meta.start_seconds, meta.end_seconds) {
            (Some(s), Some(e)) if e > s => ((e - s) * 24.0).round() as i64,
            _ => avail,
        };
        let cut_len = target_len.max(1).min(avail).min(remaining_master);
        if cut_len <= 0 {
            break;
        }
        let cid = format!("clp_full_{idx:03}");
        let s_f = tl_cursor;
        let e_f = tl_cursor + cut_len;
        clips.push(make_clip(
            cid.clone(),
            "trk_v1",
            asset.asset_id.clone(),
            Some(asset.role),
            fr24(src_start_f, src_start_f + cut_len),
            fr24(s_f, e_f),
            fps24,
            true,
        ));
        beats.push(Beat {
            beat_id: format!("beat_full_{idx:03}"),
            kind: if idx % 4 == 0 {
                BeatKind::DownbeatGrid
            } else {
                BeatKind::ChoreoCue
            },
            time: f24(s_f),
            bar_index: Some((idx / 4) as i64 + 1),
            beat_in_bar: Some((idx % 4) as i64 + 1),
            is_downbeat: Some(idx % 4 == 0),
            cut_intent: true,
            source: MarkerSource::DocumentCue,
            human_verified: true,
        });
        slot_infos.push((cid, asset.asset_id.clone(), s_f, e_f));
        tl_cursor = e_f;
    }

    if tl_cursor <= 0 || slot_infos.len() < 3 {
        return Ok((
            U12RealGateStatusEntry {
                case_id: "U12-R01_htp_full_song".into(),
                work_kind: "MV_FULL_SONG".into(),
                status: "FAIL".into(),
                ok: false,
                reason: Some("HTP_FULL_TOO_FEW_CUTS".into()),
                copy_path_provided: true,
                source_immutable_ok: None,
                detail: format!("전곡 슬롯 부족: {} cuts, {} frames", slot_infos.len(), tl_cursor),
                metrics: json!({ "slots": slot_infos.len(), "total_frames": tl_cursor }),
            },
            None,
        ));
    }

    let total_samples = tl_cursor * 2000;
    let vocal_asset = ingest
        .assets
        .iter()
        .find(|a| a.role == AssetRole::VocalGuide);
    let mr_asset = ingest.assets.iter().find(|a| a.role == AssetRole::MrGuide);

    let mut tracks = vec![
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
    ];
    clips.push(make_clip(
        "clp_htp_full_master",
        "trk_a_master",
        master_asset.asset_id.clone(),
        Some(AssetRole::MasterAudio),
        sr48(0, total_samples),
        fr24(0, tl_cursor),
        fps24,
        false,
    ));
    if let Some(v) = vocal_asset {
        tracks.push(Track {
            track_id: "trk_a_vocal_guide".into(),
            kind: TrackKind::AudioVocalGuide,
            order: 2,
            magnetic_mode: false,
            muted: true,
            solo: false,
            export_enabled: false,
        });
        clips.push(make_clip(
            "clp_htp_full_vocal",
            "trk_a_vocal_guide",
            v.asset_id.clone(),
            Some(AssetRole::VocalGuide),
            sr48(0, total_samples),
            fr24(0, tl_cursor),
            fps24,
            true,
        ));
    }
    if let Some(m) = mr_asset {
        tracks.push(Track {
            track_id: "trk_a_mr_guide".into(),
            kind: TrackKind::AudioMrGuide,
            order: 3,
            magnetic_mode: false,
            muted: true,
            solo: false,
            export_enabled: false,
        });
        clips.push(make_clip(
            "clp_htp_full_mr",
            "trk_a_mr_guide",
            m.asset_id.clone(),
            Some(AssetRole::MrGuide),
            sr48(0, total_samples),
            fr24(0, tl_cursor),
            fps24,
            true,
        ));
    }

    // Lock only slot 0 (`LOCK-01`) so slots 1..N are free for review + >=2 manual edits.
    let opening_end = slot_infos[0].3;
    let lock_table = vec![LockEntry {
        lock_id: "lock_r01_opening_hard".into(),
        lock_code: LockCode::L01,
        lock_type: LockType::TimeContentAbsolute,
        strength: LockStrength::HardLock,
        scope: LockScope {
            track_ids: vec!["trk_v1".into()],
            clip_ids: vec![slot_infos[0].0.clone()],
            tl_range: fr24(0, opening_end),
            edge_times: vec![f24(0), f24(opening_end)],
        },
        constraints: LockConstraints {
            sync_policy: None,
            anchor_ids: Vec::new(),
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
        created_by: "u12_r01_init".into(),
        reason: "LOCK-01 full song opening slot protection".into(),
    }];

    let mut full_seq = placeholder_seq;
    full_seq.target_duration = f24(tl_cursor);
    if let Some(v_sample) = ingest
        .probes
        .iter()
        .find_map(|p| p.video.as_ref())
    {
        full_seq.width = v_sample.width;
        full_seq.height = v_sample.height;
    }

    let v0_full = Project {
        marker_layer: Default::default(),
        schema_version: SCHEMA_VERSION.into(),
        project_id: "prj_u12_r01_htp_full".into(),
        current_rev: 1,
        audit_seq: 1,
        active_branch_id: None,
        assets: ingest.assets.clone(),
        segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false,
            sequence: full_seq,
            tracks,
            clips,
            subtitles: Vec::new(),
            markers: Markers {
                beat_grid_status: BeatGridStatus::PartialCuesOnly,
                beats,
                song_sections: Vec::new(),
                vocal_sync_anchors: Vec::new(),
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
    };

    let full_valid = validate_project(&v0_full).is_empty();
    let full_recipe = build_render_recipe(&v0_full).map_err(|e| format!("R01 full recipe: {e}"))?;
    let full_gate = check_pre_render_gate(&v0_full, &full_recipe, htp_full_copy);
    let full_pre_gate_ok = full_gate.is_ok();

    let (isolated_rejected_ok, isolated_state_unchanged) = if let Some(iso) = &isolated_asset {
        let target_len = slot_infos[1].3 - slot_infos[1].2;
        let (iso_start, _) = asset_usable_frame_window(iso, fps24);
        check_blind_ref_isolation(
            &v0_full,
            &slot_infos[1].0,
            &iso.asset_id,
            fr24(iso_start, iso_start + target_len),
        )?
    } else {
        (true, true)
    };

    // ------------------------------------------------------------------
    // A/B partial selection + apply on slot 1 (preserving outside allowed range)
    // ------------------------------------------------------------------
    let r01_work = out_dir.join("r01_htp_full");
    let review_store_dir = r01_work.join("review_store");
    let _ = fs::remove_dir_all(&review_store_dir);
    fs::create_dir_all(&r01_work).map_err(|e| format!("create r01_work: {e}"))?;

    let ruleset_path = resolve_repo_path("fixtures/synthetic/exchange/ruleset.json");
    let ruleset_raw =
        fs::read_to_string(&ruleset_path).map_err(|e| format!("read ruleset.json: {e}"))?;
    let ruleset: MontageRuleset =
        serde_json::from_str(&ruleset_raw).map_err(|e| format!("parse ruleset.json: {e}"))?;

    let (_, unlocked_ranges) = unlocked_video_ranges_for_project(&v0_full);
    let first_unlocked = unlocked_ranges
        .first()
        .copied()
        .ok_or_else(|| "U12-R01 no unlocked video range".to_string())?;
    let ab_start_f = first_unlocked.start.frame_index(24, 1).unwrap_or(opening_end);
    let ab_end_cap_f = slot_infos
        .get(2)
        .map(|s| s.3)
        .unwrap_or_else(|| first_unlocked.end.frame_index(24, 1).unwrap_or(tl_cursor));
    let first_unlocked_end_f = first_unlocked.end.frame_index(24, 1).unwrap_or(tl_cursor);
    let ab_range = fr24(ab_start_f, ab_end_cap_f.min(first_unlocked_end_f).max(ab_start_f + 1));

    let (ab_store, _) = ProjectStore::init_handle(&review_store_dir, &Session::new(v0_full.clone()))
        .map_err(|e| format!("R01 init review store: {e}"))?;
    let r01_session = Session::new(v0_full.clone());
    let r01_saved_view = r01_session.view_state().clone();
    let mut host = ProjectHost {
        session: r01_session,
        store: Some(ab_store),
        store_dir: Some(review_store_dir.clone()),
        media_root: Some(htp_full_copy.to_path_buf()),
        project_root: None,
        open_report: None,
        last_saved_rev: v0_full.current_rev,
        last_saved_view: r01_saved_view,
        review_sidecar: ReviewSidecarFile::default(),
        workflow_sidecar: crate::workflow_host::WorkflowState::default(),
        wedding_sidecar: crate::wedding_host::WeddingState::default(),
        title_plate: crate::title_plate_host::TitlePlateState::default(),
        preview_cache: PreviewProjectCache::default(),
    };
    let pre_ab_hashes = host.session.four_state_hashes().map_err(|e| e.to_string())?;

    let solve_sum = execute_solve_review(
        &mut host.store,
        &mut host.session,
        &mut host.review_sidecar,
        host.store_dir.as_deref(),
        &mut host.preview_cache,
        SolveReviewRequest {
            intent: None,
            allowed_ranges: Some(vec![ab_range]),
            prompt_summary: Some("HTP 전곡 A/B 부분 채택".into()),
            ruleset_path: None,
            ruleset_json: Some(ruleset),
            master_wav_path: None,
            overrides: None,
            node_budget: None,
            beat_sync: false,
            energy_strength: None,
            beat_asset_id: None,
        },
    )?;

    let mut ab_apply_ok = false;
    let mut ab_outside_zero = false;
    let mut ab_master_audio_ok = false;
    let mut ab_bundle_count = 0usize;

    if matches!(
        solve_sum.outcome,
        SolverOutcomeKind::Feasible | SolverOutcomeKind::SingleSolution
    ) && !solve_sum.branch_ids.is_empty()
    {
        let branch_id = solve_sum.branch_ids[0].clone();
        let _ = host.apply_view_intent(SessionViewIntent::SelectPreviewBranch(Some(branch_id.clone())));
        let _ = host.resolved_preview(None, None);
        let _ = host.apply_view_intent(SessionViewIntent::SelectPreviewBranch(None));
        let preview_zero_mut =
            host.session.four_state_hashes().map_err(|e| e.to_string())? == pre_ab_hashes;

        if let Some(branch) = host.session.candidate_store().get(&branch_id).cloned() {
            ab_bundle_count = branch.bundles.len();
            if let Some(first_b) = branch.bundles.first() {
                let selected = vec![first_b.bundle_id.clone()];
                let _ = execute_preview_diff(
                    &host.session,
                    &mut host.review_sidecar,
                    host.store_dir.as_deref(),
                    PreviewDiffRequest {
                        branch_id: branch_id.clone(),
                        selected_bundle_ids: selected.clone(),
                        explicit_flash_confirm_ranges: Vec::new(),
                    },
                )?;
                let (mut apply_out, _) = execute_apply_review(
                    &mut host.store,
                    &mut host.session,
                    &mut host.review_sidecar,
                    host.store_dir.as_deref(),
                    &mut host.preview_cache,
                    ApplyReviewRequest {
                        branch_id: branch_id.clone(),
                        selected_bundle_ids: selected.clone(),
                        explicit_flash_confirm_ranges: Vec::new(),
                        payload_hash: None,
                        idempotency_key: Some("u12_r01_ab_01".into()),
                        request_id: Some("u12_r01_req_01".into()),
                        mark_unselected_rejected: true,
                    },
                )?;
                if let CommandOutcome::ReviewPending {
                    pending_flash_ranges,
                    ..
                } = apply_out
                {
                    let (retried, _) = execute_apply_review(
                        &mut host.store,
                        &mut host.session,
                        &mut host.review_sidecar,
                        host.store_dir.as_deref(),
                        &mut host.preview_cache,
                        ApplyReviewRequest {
                            branch_id,
                            selected_bundle_ids: selected,
                            explicit_flash_confirm_ranges: pending_flash_ranges,
                            payload_hash: None,
                            idempotency_key: Some("u12_r01_ab_02".into()),
                            request_id: Some("u12_r01_req_02".into()),
                            mark_unselected_rejected: true,
                        },
                    )?;
                    apply_out = retried;
                }
                if let CommandOutcome::Committed { diff_report, .. } = &apply_out {
                    ab_apply_ok = preview_zero_mut;
                    ab_outside_zero = diff_report.invariants_check.outside_allowed_range_frame_diffs == 0
                        && diff_report.invariants_check.all_tracks_outside_allowed_hash_equal;
                    ab_master_audio_ok = diff_report.invariants_check.master_audio_integrity_equal;
                }
            }
        }
    }

    let post_review_proj = host.session.project().clone();
    drop(host);

    // ------------------------------------------------------------------
    // >= 2 manual edits (V0 -> V1 -> V2) + separate-process reopen check
    // ------------------------------------------------------------------
    let manual_store_dir = r01_work.join("manual_store");
    let _ = fs::remove_dir_all(&manual_store_dir);
    let mut sess = Session::new(post_review_proj.clone());
    let (mut store, _) = ProjectStore::init_handle(&manual_store_dir, &sess)
        .map_err(|e| format!("R01 init manual store: {e}"))?;
    let m0_hashes = sess.four_state_hashes().map_err(|e| e.to_string())?;

    // Find unlocked clips on trk_v1 that do not overlap locked slots.
    let unlocked_v_clips = |proj: &Project| -> Vec<Clip> {
        let locked_clip_ids: BTreeSet<&str> = proj
            .lock_table
            .iter()
            .flat_map(|l| l.scope.clip_ids.iter().map(String::as_str))
            .collect();
        let mut clips: Vec<Clip> = proj
            .timeline
            .clips
            .iter()
            .filter(|c| c.track_id == "trk_v1" && !locked_clip_ids.contains(c.clip_id.as_str()))
            .cloned()
            .collect();
        clips.sort_by_key(|c| c.tl_range.start.frame_index(24, 1).unwrap_or(0));
        clips
    };
    let clip_frame_len = |clip: &Clip| -> Result<i64, String> {
        Ok(clip
            .tl_range
            .end
            .frame_index(24, 1)
            .map_err(|e| e.to_string())?
            - clip
                .tl_range
                .start
                .frame_index(24, 1)
                .map_err(|e| e.to_string())?)
    };
    let pick_alt_asset = |exclude_asset_id: &str, min_frames: i64, exclude_part_80: bool| {
        ingest
            .assets
            .iter()
            .find(|a| {
                let (u_s, u_e) = asset_usable_frame_window(a, fps24);
                a.media_kind == MediaKind::Video
                    && a.pool_status == PoolStatus::ActiveValid
                    && a.asset_id.as_str() != exclude_asset_id
                    && (!exclude_part_80 || a.source_part_id != Some("80".into()))
                    && u_e.saturating_sub(u_s) >= min_frames
            })
            .map(|a| (a.asset_id.clone(), asset_usable_frame_window(a, fps24).0))
    };

    let editable_v_clips = unlocked_v_clips(&post_review_proj);
    let slot1_clip = editable_v_clips
        .first()
        .ok_or_else(|| "U12-R01 missing editable slot 1".to_string())?;
    let slot1_len = clip_frame_len(slot1_clip)?;

    let alt_asset_1 = pick_alt_asset(&slot1_clip.asset_id, slot1_len, false);
    let v1_clip_id = if alt_asset_1.is_some() {
        "clp_full_edit_v1".to_string()
    } else {
        slot1_clip.clip_id.clone()
    };

    let cmd_v1 = if let Some((alt_id, alt_s)) = alt_asset_1 {
        ManualCommand::ReplaceSameLength {
            target_clip_id: slot1_clip.clip_id.clone(),
            new_clip_id: "clp_full_edit_v1".into(),
            new_asset_id: alt_id,
            new_src_range: fr24(alt_s, alt_s + slot1_len),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: Some(true),
        }
    } else {
        ManualCommand::SetClipTransform {
            clip_id: slot1_clip.clip_id.clone(),
            transform: Transform {
                scale_x_micro: 1_050_000,
                scale_y_micro: 1_050_000,
                ..Transform::identity()
            },
        }
    };
    let out_v1 = store
        .commit_manual(&mut sess, cmd_v1, false)
        .map_err(|e| format!("R01 commit V1: {e}"))?;
    if !matches!(out_v1, CommandOutcome::Committed { .. }) {
        return Err(format!("R01 V1 not committed: {out_v1:?}"));
    }
    let m1_hashes = sess.four_state_hashes().map_err(|e| e.to_string())?;

    // Re-query live unlocked clips after V1 so single-slot projects (e.g. 3-cut mock)
    // edit the updated V1 clip instead of the pre-V1 clip_id removed by ReplaceSameLength.
    let post_v1_editable = unlocked_v_clips(sess.project());
    let slot2_clip = post_v1_editable
        .iter()
        .find(|c| c.clip_id != v1_clip_id)
        .or_else(|| post_v1_editable.first())
        .ok_or_else(|| "U12-R01 missing editable slot 2 after V1".to_string())?;
    let slot2_len = clip_frame_len(slot2_clip)?;
    let alt_asset_2 = pick_alt_asset(&slot2_clip.asset_id, slot2_len, true)
        .or_else(|| pick_alt_asset(&slot2_clip.asset_id, slot2_len, false));

    let cmd_v2 = if let Some((alt_id, alt_s)) = alt_asset_2 {
        ManualCommand::ReplaceSameLength {
            target_clip_id: slot2_clip.clip_id.clone(),
            new_clip_id: "clp_full_edit_v2".into(),
            new_asset_id: alt_id,
            new_src_range: fr24(alt_s, alt_s + slot2_len),
            new_speed: None,
            speed_approved: false,
            new_audio_muted: Some(true),
        }
    } else {
        ManualCommand::SetClipTransform {
            clip_id: slot2_clip.clip_id.clone(),
            transform: Transform {
                scale_x_micro: 1_080_000,
                scale_y_micro: 1_080_000,
                ..Transform::identity()
            },
        }
    };
    let out_v2 = store
        .commit_manual(&mut sess, cmd_v2, false)
        .map_err(|e| format!("R01 commit V2: {e}"))?;
    if !matches!(out_v2, CommandOutcome::Committed { .. }) {
        return Err(format!("R01 V2 not committed: {out_v2:?}"));
    }
    let m2_hashes = sess.four_state_hashes().map_err(|e| e.to_string())?;
    store
        .save_generation(&sess)
        .map_err(|e| format!("R01 save_generation: {e}"))?;
    let edited_full_project = sess.project().clone();
    drop(store);

    let reopen = run_reopen_verify(&manual_store_dir, desktop_bin)?;
    let reopen_match = reopen.ok
        && reopen.v2_open == m2_hashes
        && reopen.v1_after_undo == m1_hashes
        && reopen.v0_after_undo == m0_hashes
        && reopen.v1_after_redo == m1_hashes
        && reopen.v2_after_redo == m2_hashes;

    // ------------------------------------------------------------------
    // Low-res proxy bounded SW & HW render verification (6 GiB ENOSPC safe)
    // ------------------------------------------------------------------
    let ver_media_root = r01_work.join("ver_proxy_media");
    let _ = fs::remove_dir_all(&ver_media_root);
    fs::create_dir_all(&ver_media_root).map_err(|e| e.to_string())?;

    let mut edited_v_clips: Vec<Clip> = edited_full_project
        .timeline
        .clips
        .iter()
        .filter(|c| c.track_id == "trk_v1")
        .cloned()
        .collect();
    edited_v_clips.sort_by_key(|c| c.tl_range.start.frame_index(24, 1).unwrap_or(0));

    // Select first up to 5 contiguous cuts starting from frame 0, capped at 360 frames (15s),
    // keeping file descriptors and output size small (~2-15MB transient).
    let mut ver_clips: Vec<Clip> = Vec::new();
    let mut ver_assets: Vec<MediaAsset> = Vec::new();
    let mut proxy_asset_cache: BTreeMap<String, MediaAsset> = BTreeMap::new();
    let mut ver_cursor = 0i64;
    let mut proxy_width = 640u32;
    let mut proxy_height = 360u32;

    for (idx, c) in edited_v_clips.iter().take(5).enumerate() {
        let s_f = c.tl_range.start.frame_index(24, 1).unwrap_or(0);
        let e_f = c.tl_range.end.frame_index(24, 1).unwrap_or(0);
        let want_len = (e_f - s_f).min(360 - ver_cursor);
        if want_len <= 0 {
            break;
        }
        let proxy_asset = if let Some(cached) = proxy_asset_cache.get(&c.asset_id) {
            cached.clone()
        } else {
            let orig = asset_map
                .get(&c.asset_id)
                .ok_or_else(|| format!("R01 missing asset {}", c.asset_id))?;
            let src_abs = htp_full_copy.join(&orig.rel_path);
            let (proxy_path, sidecar) =
                generate_proxy(&src_abs, orig, fps24, &ver_media_root)
                    .map_err(|e| format!("R01 generate_proxy {}: {e}", orig.asset_id))?;
            if idx == 0 {
                proxy_width = sidecar.width;
                proxy_height = sidecar.height;
            }
            let p_probe = probe_media_file(&proxy_path)
                .map_err(|e| format!("R01 probe proxy: {e}"))?;
            let p_entry = IngestManifestEntry {
                asset_id: orig.asset_id.clone(),
                rel_path: sidecar.proxy_rel_path.clone(),
                media_kind: MediaKind::Video,
                role: orig.role,
                sub_role: orig.sub_role.clone(),
                source_part_id: orig.source_part_id.clone(),
                pool_status: PoolStatus::ActiveValid,
                quarantine_reason: None,
                rights_note: "u12_r01_proxy_ver".into(),
            };
            let converted = probe_to_media_asset(&p_entry, &p_probe, fps24, 48_000)
                .map_err(|e| format!("R01 proxy probe_to_asset: {e}"))?;
            proxy_asset_cache.insert(orig.asset_id.clone(), converted.clone());
            ver_assets.push(converted.clone());
            converted
        };
        let p_avail = asset_frames_on_grid(&proxy_asset, fps24);
        let seg_len = want_len.min(p_avail);
        if seg_len <= 0 {
            break;
        }
        ver_clips.push(make_clip(
            format!("clp_ver_{idx:02}"),
            "trk_v1",
            c.asset_id.clone(),
            c.role_hint,
            fr24(0, seg_len),
            fr24(ver_cursor, ver_cursor + seg_len),
            fps24,
            true,
        ));
        ver_cursor += seg_len;
        if ver_cursor >= 360 {
            break;
        }
    }

    let ver_samples = ver_cursor * 2000;
    let ver_pcm_byte_len = (ver_samples as usize) * 4;
    let master_abs = htp_full_copy.join(&master_asset.rel_path);
    let (_, _, master_pcm) =
        extract_wav_pcm_bytes(&master_abs).map_err(|e| format!("R01 read master wav: {e}"))?;
    if master_pcm.len() < ver_pcm_byte_len {
        return Err(format!(
            "R01 master wav shorter than verification slice: {} < {}",
            master_pcm.len(),
            ver_pcm_byte_len
        ));
    }
    let ver_master_rel = "audio/ver_master_slice.wav";
    let ver_master_abs = ver_media_root.join(ver_master_rel);
    write_pcm16_wav(&ver_master_abs, 48_000, 2, &master_pcm[..ver_pcm_byte_len])?;
    let ver_master_sha =
        hash_file_streaming(&ver_master_abs).map_err(|e| format!("hash ver master: {e}"))?;
    ver_assets.push(MediaAsset {
        asset_id: "ver_master_audio".into(),
        rel_path: ver_master_rel.into(),
        content_sha256: ver_master_sha,
        media_kind: MediaKind::Audio,
        role: AssetRole::MasterAudio,
        sub_role: None,
        source_part_id: None,
        pool_status: PoolStatus::ActiveValid,
        quarantine_reason: None,
        stream_timebase: 48_000,
        source_start: RationalTime::new(0, 48_000, 1),
        duration: RationalTime::new(ver_samples, 48_000, 1),
        embedded_audio_present: false,
        proxy_map_ref: None,
        vfr_pts_map: None,
        status: AssetStatus::Online,
        rights_note: "u12_r01_master_slice".into(),
    });
    ver_clips.push(make_clip(
        "clp_ver_master",
        "trk_a_master",
        "ver_master_audio",
        Some(AssetRole::MasterAudio),
        sr48(0, ver_samples),
        fr24(0, ver_cursor),
        fps24,
        false,
    ));

    let ver_proj = Project {
        marker_layer: Default::default(),
        schema_version: SCHEMA_VERSION.into(),
        project_id: "prj_u12_r01_proxy_ver".into(),
        current_rev: 1,
        audit_seq: 1,
        active_branch_id: None,
        assets: ver_assets,
        segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false,
            sequence: Sequence {
                sequence_id: "seq_u12_r01_proxy".into(),
                name: "HTP Full Proxy Verify".into(),
                kind: SequenceKind::Mv,
                width: proxy_width,
                height: proxy_height,
                aspect_ratio: "16:9".into(),
                fps: fps24,
                audio_sample_rate: 48_000,
                color_space: "bt709".into(),
                target_duration: f24(ver_cursor),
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
            clips: ver_clips,
            subtitles: Vec::new(),
            markers: Markers {
                beat_grid_status: BeatGridStatus::PartialCuesOnly,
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
            as_of_rev: 1,
            protected_lock_id_set: Vec::new(),
            entries: Vec::new(),
        },
    };
    let ver_recipe = build_render_recipe(&ver_proj).map_err(|e| format!("R01 ver recipe: {e}"))?;

    let sw_a_mp4 = r01_work.join("sw_a.mp4");
    let sw_a_wav = r01_work.join("sw_a.wav");
    let sw_b_mp4 = r01_work.join("sw_b.mp4");
    let sw_b_wav = r01_work.join("sw_b.wav");
    let sw_rep_mp4 = r01_work.join("sw_replay.mp4");
    let sw_rep_wav = r01_work.join("sw_replay.wav");

    let sw_a = render_project_local(
        &ver_proj,
        &ver_media_root,
        &sw_a_mp4,
        &sw_a_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .map_err(|e| format!("R01 SW Run A: {e}"))?;
    let _sw_b = render_project_local(
        &ver_proj,
        &ver_media_root,
        &sw_b_mp4,
        &sw_b_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .map_err(|e| format!("R01 SW Run B: {e}"))?;
    let sw_rep_art = replay_recipe_local(
        &ver_proj,
        &ver_recipe,
        &ver_media_root,
        &sw_rep_mp4,
        &sw_rep_wav,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .map_err(|e| format!("R01 SW Replay: {e}"))?;
    let sw_verify = verify_render_pair(
        &sw_a_mp4,
        &sw_a_wav,
        &sw_b_mp4,
        &sw_b_wav,
        &ver_proj,
        &ver_recipe,
        &ver_media_root,
        &VerifyRenderConfig {
            mode: Some(CompareMode::SwBitExact),
            master_wav: Some(ver_master_abs.clone()),
            forbidden_tones_hz: Vec::new(),
            check_synthetic_cuts: false,
        },
    )
    .map_err(|e| format!("R01 SW verify_render_pair: {e}"))?;
    let sw_replay_ok = sw_rep_art.mp4_sha256 == sw_a.mp4_sha256
        && sw_rep_art.wav_sha256 == sw_a.wav_sha256;

    // Clean SW heavy duplicates before running HW so peak disk remains bounded.
    remove_paths_best_effort(&[sw_b_mp4, sw_b_wav, sw_rep_mp4, sw_rep_wav, sw_a_mp4, sw_a_wav]);

    let hw_a_mp4 = r01_work.join("hw_a.mp4");
    let hw_a_wav = r01_work.join("hw_a.wav");
    let hw_b_mp4 = r01_work.join("hw_b.mp4");
    let hw_b_wav = r01_work.join("hw_b.wav");
    let hw_a = render_project_local(
        &ver_proj,
        &ver_media_root,
        &hw_a_mp4,
        &hw_a_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::HwDecodeExact,
            preset: EncodePreset::Medium,
        },
    )
    .map_err(|e| format!("R01 HW Run A: {e}"))?;
    let _hw_b = render_project_local(
        &ver_proj,
        &ver_media_root,
        &hw_b_mp4,
        &hw_b_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::HwDecodeExact,
            preset: EncodePreset::Medium,
        },
    )
    .map_err(|e| format!("R01 HW Run B: {e}"))?;
    let hw_verify = verify_render_pair(
        &hw_a_mp4,
        &hw_a_wav,
        &hw_b_mp4,
        &hw_b_wav,
        &ver_proj,
        &ver_recipe,
        &ver_media_root,
        &VerifyRenderConfig {
            mode: Some(CompareMode::HwDecodeExact),
            master_wav: Some(ver_master_abs),
            forbidden_tones_hz: Vec::new(),
            check_synthetic_cuts: false,
        },
    )
    .map_err(|e| format!("R01 HW verify_render_pair: {e}"))?;

    // Immediately clean temporary HW outputs & proxy cache blobs to keep net disk near zero.
    remove_paths_best_effort(&[
        hw_a_mp4,
        hw_a_wav,
        hw_b_mp4,
        hw_b_wav,
        ver_media_root,
        review_store_dir,
    ]);

    let (after_hashes, _) = snapshot_copy_hashes(
        htp_full_copy,
        &["htp_full_ingest_manifest.json", "htp_full_copy_before.sha256"],
        &parsed_manifest.files,
    )?;
    let copy_sha_diff_count = count_hash_diffs(&before_hashes, &after_hashes);

    let ok = full_valid
        && full_pre_gate_ok
        && isolated_rejected_ok
        && isolated_state_unchanged
        && ab_apply_ok
        && ab_outside_zero
        && ab_master_audio_ok
        && reopen_match
        && sw_verify.passed
        && sw_replay_ok
        && hw_verify.passed
        && copy_sha_diff_count == 0;

    let entry = U12RealGateStatusEntry {
        case_id: "U12-R01_htp_full_song".into(),
        work_kind: "MV_FULL_SONG".into(),
        status: if ok { "PASS" } else { "FAIL" }.into(),
        ok,
        reason: if ok {
            None
        } else {
            Some("U12_R01_VERIFICATION_FAILED".into())
        },
        copy_path_provided: true,
        source_immutable_ok: Some(copy_sha_diff_count == 0),
        detail: format!(
            "active_cuts={}, timeline_slots={}, total_frames={}, ab_apply={}, outside_0={}, edits=2, reopen={}, sw_pass={}, hw_pass={}, copy_diff={}",
            active_video_count,
            slot_infos.len(),
            tl_cursor,
            ab_apply_ok,
            ab_outside_zero,
            reopen_match,
            sw_verify.passed,
            hw_verify.passed,
            copy_sha_diff_count
        ),
        metrics: json!({
            "active_video_pool_cuts": active_video_count,
            "audio_stem_count": audio_count,
            "quarantine_isolated_count": usize::from(isolated_asset.is_some()),
            "isolated_rejected_ok": isolated_rejected_ok,
            "isolated_state_unchanged": isolated_state_unchanged,
            "timeline_slot_count": slot_infos.len(),
            "full_song_total_frames": tl_cursor,
            "full_song_duration_sec": (tl_cursor as f64) / 24.0,
            "full_valid": full_valid,
            "full_pre_render_gate_ok": full_pre_gate_ok,
            "ab_bundle_count": ab_bundle_count,
            "ab_apply_ok": ab_apply_ok,
            "ab_outside_zero_diff": ab_outside_zero,
            "ab_master_audio_equal": ab_master_audio_ok,
            "manual_edit_count": 2,
            "reopen_hashes_match": reopen_match,
            "reopen_v2_state_hash": m2_hashes.state_hash,
            "proxy_verify_dims": format!("{proxy_width}x{proxy_height}"),
            "proxy_verify_frames": ver_cursor,
            "sw_passed": sw_verify.passed,
            "sw_replay_ok": sw_replay_ok,
            "sw_mp4_sha256": sw_a.mp4_sha256,
            "sw_wav_sha256": sw_a.wav_sha256,
            "sw_master_pcm_max_abs_diff": sw_verify.master_pcm_max_abs_diff,
            "hw_passed": hw_verify.passed,
            "hw_mp4_sha256": hw_a.mp4_sha256,
            "hw_wav_sha256": hw_a.wav_sha256,
            "hw_master_pcm_max_abs_diff": hw_verify.master_pcm_max_abs_diff,
            "copy_sha_diff_count": copy_sha_diff_count,
        }),
    };

    Ok((entry, Some(edited_full_project)))
}

/// Executes `U12-R02` against an approved read-only `nakwon-shorts-ep1` copy:
/// - Records `ALLOW_EMPTY_BGM_FOR_DIALOGUE_SHORTS` cleanly with 0 fabricated BGM tracks
/// - Splits single continuous `raw_capture_540x960.webm` across metadata cut boundaries into 9:16 1080x1920
/// - Ingests 13 TTS dialogue WAVs, 7 SFX WAVs, generates standalone `.srt` into `out_dir`
/// - Protects speaker opening with `LOCK-05`, tests `quarantine_ref` negative isolation
/// - Performs reaction-shot candidate swap (`V1`) + Korean subtitle edit (`V2`) & reopen hash verification
/// - Runs 9:16 SW (`SwBitExact`) & HW (`HwDecodeExact`) renders & audio RMS verification + copy diff=0
pub fn run_u12_r02_nakwon_shorts(
    shorts_copy: &Path,
    _cache_dir: &Path,
    out_dir: &Path,
    desktop_bin: Option<&Path>,
) -> Result<(U12RealGateStatusEntry, Option<Project>), String> {
    let manifest_path = shorts_copy.join("approved_copy_manifest.json");
    let metadata_path = shorts_copy.join("meta/metadata.json");
    if !manifest_path.is_file() || !metadata_path.is_file() {
        return Ok((
            U12RealGateStatusEntry {
                case_id: "U12-R02_nakwon_shorts".into(),
                work_kind: "SHORTS_REAL".into(),
                status: "FAIL".into(),
                ok: false,
                reason: Some("SHORTS_COPY_MANIFEST_OR_METADATA_MISSING".into()),
                copy_path_provided: true,
                source_immutable_ok: None,
                detail: format!(
                    "필수 파일 누락: manifest={}, metadata={}",
                    manifest_path.is_file(),
                    metadata_path.is_file()
                ),
                metrics: json!({}),
            },
            None,
        ));
    }

    let raw_manifest = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("read {}: {e}", manifest_path.display()))?;
    let parsed_manifest: ApprovedCopyManifestJson =
        serde_json::from_str(&raw_manifest).map_err(|e| format!("parse shorts manifest: {e}"))?;
    let raw_meta = fs::read_to_string(&metadata_path)
        .map_err(|e| format!("read {}: {e}", metadata_path.display()))?;
    let meta: ShortsMetadataJson =
        serde_json::from_str(&raw_meta).map_err(|e| format!("parse metadata.json: {e}"))?;

    let (before_hashes, declared_mismatch) = snapshot_copy_hashes(
        shorts_copy,
        &["shorts_manifest.json", "meta/metadata.json"],
        &parsed_manifest.files,
    )?;
    if declared_mismatch > 0 {
        return Ok((
            U12RealGateStatusEntry {
                case_id: "U12-R02_nakwon_shorts".into(),
                work_kind: "SHORTS_REAL".into(),
                status: "FAIL".into(),
                ok: false,
                reason: Some("SHORTS_COPY_INTEGRITY_MISMATCH".into()),
                copy_path_provided: true,
                source_immutable_ok: Some(false),
                detail: format!("실행 전 쇼츠 사본 무결성 불일치 {declared_mismatch}건"),
                metrics: json!({ "declared_mismatch": declared_mismatch }),
            },
            None,
        ));
    }

    let bgm_blocked_in_manifest = parsed_manifest
        .blocked_stems
        .iter()
        .any(|b| b.stem_role == "bgm" && b.status == "BLOCKED");
    if !ALLOW_EMPTY_BGM_FOR_DIALOGUE_SHORTS {
        return Err("ALLOW_EMPTY_BGM_FOR_DIALOGUE_SHORTS disabled".into());
    }

    let fps25 = Fps { num: 25, den: 1 };
    let f25 = |f: i64| RationalTime::new(f, 25, 1);
    let fr25 = |a: i64, b: i64| TimeRange {
        start: f25(a),
        end: f25(b),
    };
    let sr48_f = |a_f: i64, b_f: i64| TimeRange {
        start: RationalTime::new(a_f * 1920, 48_000, 1),
        end: RationalTime::new(b_f * 1920, 48_000, 1),
    };

    let entries: Vec<IngestManifestEntry> = parsed_manifest
        .files
        .iter()
        .filter(|e| matches!(e.media_kind.as_str(), "video" | "audio"))
        .map(|e| {
            let pool = parse_pool_status(&e.pool_status, e.approved);
            IngestManifestEntry {
                asset_id: e.asset_id.clone(),
                rel_path: e.rel_path.clone(),
                media_kind: if e.media_kind == "audio" {
                    MediaKind::Audio
                } else {
                    MediaKind::Video
                },
                role: parse_asset_role(&e.role),
                sub_role: e.sub_role.clone(),
                source_part_id: parse_part_id(&e.part_id),
                pool_status: pool,
                quarantine_reason: if matches!(
                    pool,
                    PoolStatus::ReferenceIsolated | PoolStatus::UnusableQuarantined
                ) {
                    Some(QuarantineReason::Other)
                } else {
                    None
                },
                rights_note: "nakwon_shorts_approved_readonly".into(),
            }
        })
        .collect();

    let base_seq = Sequence {
        sequence_id: "seq_nakwon_shorts_ep1".into(),
        name: "Nakwon Shorts EP1 9:16 25fps".into(),
        kind: SequenceKind::Shorts,
        width: 1080,
        height: 1920,
        aspect_ratio: "9:16".into(),
        fps: fps25,
        audio_sample_rate: 48_000,
        color_space: "bt709".into(),
        target_duration: f25(575),
        origin_binding: None,
        template_version: None,
        output_policy: OutputPolicy {
            allowed_audio_roles: vec![AssetRole::Dialogue, AssetRole::Sfx],
            embedded_audio_allowed: false,
        },
    };

    let ingest = ingest_manifest(&IngestManifest {
        project_id: "nakwon-shorts-ep1-u12b".into(),
        media_root: shorts_copy.to_path_buf(),
        sequence: base_seq.clone(),
        entries,
    })
    .map_err(|e| format!("U12-R02 ingest_manifest: {e}"))?;

    let raw_video = ingest
        .assets
        .iter()
        .find(|a| a.media_kind == MediaKind::Video && a.pool_status == PoolStatus::ActiveValid)
        .ok_or_else(|| "U12-R02 missing active raw capture video".to_string())?;
    let (raw_src_start_f, raw_frames) = asset_usable_frame_window(raw_video, fps25);
    let total_frames = raw_frames.min(((meta.total_duration.max(1.0) * 25.0).floor() as i64).max(8));

    let isolated_ref = ingest
        .assets
        .iter()
        .find(|a| a.pool_status == PoolStatus::ReferenceIsolated)
        .cloned();

    let mut dlg_assets: Vec<&MediaAsset> = ingest
        .assets
        .iter()
        .filter(|a| a.role == AssetRole::Dialogue && a.pool_status == PoolStatus::ActiveValid)
        .collect();
    dlg_assets.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));

    let sfx_assets: BTreeMap<String, &MediaAsset> = ingest
        .assets
        .iter()
        .filter(|a| a.role == AssetRole::Sfx && a.pool_status == PoolStatus::ActiveValid)
        .filter_map(|a| {
            let stem = Path::new(&a.rel_path)
                .file_stem()
                .and_then(|s| s.to_str())?
                .to_string();
            Some((stem, a))
        })
        .collect();

    // Split raw continuous capture into logical cuts from metadata.json `cuts[]`.
    let mut clips: Vec<Clip> = Vec::new();
    let mut cut_ranges: Vec<(String, i64, i64)> = Vec::new();
    let cut_sum_sec: f64 = meta.cuts.iter().map(|c| c.duration_sec.max(0.1)).sum();
    let mut cum_sec = 0.0f64;
    let mut cur_f = 0i64;
    let mut beats: Vec<Beat> = Vec::new();

    for (idx, cut) in meta.cuts.iter().enumerate() {
        cum_sec += cut.duration_sec.max(0.1);
        let is_last = idx + 1 == meta.cuts.len();
        let next_f = if is_last {
            total_frames
        } else {
            let frac = if cut_sum_sec > 0.0 {
                cum_sec / cut_sum_sec
            } else {
                ((idx + 1) as f64) / (meta.cuts.len().max(1) as f64)
            };
            let min_rem = (meta.cuts.len() - 1 - idx) as i64;
            ((frac * (total_frames as f64)).round() as i64)
                .clamp(cur_f + 1, total_frames - min_rem)
        };
        let cid = format!("clp_sh_cut_{idx}_{}", cut.id.replace('-', "_"));
        clips.push(make_clip(
            cid.clone(),
            "trk_v1",
            raw_video.asset_id.clone(),
            Some(AssetRole::Speaker),
            fr25(raw_src_start_f + cur_f, raw_src_start_f + next_f),
            fr25(cur_f, next_f),
            fps25,
            true,
        ));
        beats.push(Beat {
            beat_id: format!("beat_sh_{idx}"),
            kind: BeatKind::DownbeatGrid,
            time: f25(cur_f),
            bar_index: Some(idx as i64 + 1),
            beat_in_bar: Some(1),
            is_downbeat: Some(true),
            cut_intent: true,
            source: MarkerSource::DocumentCue,
            human_verified: true,
        });
        cut_ranges.push((cid, cur_f, next_f));
        cur_f = next_f;
    }

    // Place all dialogue WAVs on `trk_a_dialogue`, clamping tail frames cleanly to avoid overlaps.
    let mut dlg_plan: Vec<(&MediaAsset, i64, i64)> = Vec::new();
    for (idx, dlg_asset) in dlg_assets.iter().enumerate() {
        let sub_meta = meta.subtitles.get(idx);
        let desired_start = sub_meta
            .map(|s| (s.start * 25.0).round() as i64)
            .unwrap_or((idx as i64) * 30)
            .clamp(0, total_frames - 2);
        let max_avail = asset_frames_on_grid(dlg_asset, fps25).max(1);
        dlg_plan.push((*dlg_asset, desired_start, max_avail));
    }
    let mut dlg_cursor = 0i64;
    let mut dlg_placed_count = 0usize;
    for idx in 0..dlg_plan.len() {
        let (asset, want_s, max_avail) = dlg_plan[idx];
        let s_f = want_s.max(dlg_cursor).min(total_frames - 1);
        let next_want_s = dlg_plan
            .get(idx + 1)
            .map(|n| n.1.max(s_f + 1))
            .unwrap_or(total_frames);
        let end_bound = next_want_s.min(total_frames);
        let len = max_avail.min(end_bound - s_f);
        if len <= 0 {
            continue;
        }
        let e_f = s_f + len;
        clips.push(make_clip(
            format!("clp_sh_dlg_{idx:02}"),
            "trk_a_dialogue",
            asset.asset_id.clone(),
            Some(AssetRole::Dialogue),
            sr48_f(0, len),
            fr25(s_f, e_f),
            fps25,
            false,
        ));
        dlg_cursor = e_f;
        dlg_placed_count += 1;
    }

    // Schedule SFX cues dynamically onto non-overlapping `AudioSfx` lanes so zero cues/WAVs drop.
    let mut sfx_cues_sorted: Vec<&ShortsSfxCue> = meta.sfx.iter().collect();
    sfx_cues_sorted.sort_by(|a, b| a.start_at.total_cmp(&b.start_at));
    let mut sfx_lane_cursors: Vec<i64> = vec![0];
    let mut sfx_used_assets: BTreeSet<String> = BTreeSet::new();
    let mut sfx_placed_count = 0usize;

    for (idx, cue) in sfx_cues_sorted.iter().enumerate() {
        let Some(sfx_asset) = sfx_assets.get(&cue.name) else {
            continue;
        };
        let avail_f = asset_frames_on_grid(sfx_asset, fps25).max(1);
        let want_s = ((cue.start_at * 25.0).round() as i64).max(0);
        if want_s >= total_frames - 1 {
            continue;
        }
        let len = avail_f.min(total_frames - want_s).min(24);
        if len <= 0 {
            continue;
        }
        let lane_idx = match sfx_lane_cursors.iter().position(|&c| want_s >= c) {
            Some(i) => i,
            None => {
                sfx_lane_cursors.push(0);
                sfx_lane_cursors.len() - 1
            }
        };
        let track_id = if lane_idx == 0 {
            "trk_a_sfx".to_string()
        } else {
            format!("trk_a_sfx_{}", lane_idx + 1)
        };
        let e_f = want_s + len;
        sfx_lane_cursors[lane_idx] = e_f;
        let mut sfx_clip = make_clip(
            format!("clp_sh_sfx_{idx:02}_{}", cue.name),
            track_id,
            sfx_asset.asset_id.clone(),
            Some(AssetRole::Sfx),
            sr48_f(0, len),
            fr25(want_s, e_f),
            fps25,
            false,
        );
        sfx_clip.audio_link.gain_milli_db =
            ((cue.gain * 1000.0).round() as i64).clamp(-18_000, 12_000);
        clips.push(sfx_clip);
        sfx_used_assets.insert(sfx_asset.asset_id.clone());
        sfx_placed_count += 1;
    }

    // Build all subtitles on `trk_sub`.
    let subtitles: Vec<Subtitle> = meta
        .subtitles
        .iter()
        .enumerate()
        .filter_map(|(idx, s)| {
            let sf = ((s.start * 25.0).round() as i64).clamp(0, total_frames - 2);
            let ef = ((s.end * 25.0).round() as i64).clamp(sf + 1, total_frames);
            Some(Subtitle {
                subtitle_id: format!("sub_sh_{idx:02}"),
                track_id: "trk_sub".into(),
                tl_range: fr25(sf, ef),
                text: s.text.clone(),
                language: "ko".into(),
                font_sha256: None,
                style: None,
            })
        })
        .collect();

    let mut tracks = vec![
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
            track_id: "trk_a_dialogue".into(),
            kind: TrackKind::AudioDialogue,
            order: 1,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        },
    ];
    for lane_idx in 0..sfx_lane_cursors.len() {
        tracks.push(Track {
            track_id: if lane_idx == 0 {
                "trk_a_sfx".to_string()
            } else {
                format!("trk_a_sfx_{}", lane_idx + 1)
            },
            kind: TrackKind::AudioSfx,
            order: 2 + (lane_idx as u32),
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        });
    }
    tracks.push(Track {
        track_id: "trk_sub".into(),
        kind: TrackKind::Subtitle,
        order: 2 + (sfx_lane_cursors.len() as u32),
        magnetic_mode: false,
        muted: false,
        solo: false,
        export_enabled: true,
    });

    // Lock cut 0 (`LOCK-05`) while leaving reaction shot (`cut 3`) & subtitles editable.
    let (cut0_id, cut0_s, cut0_e) = cut_ranges[0].clone();
    let lock_table = vec![LockEntry {
        lock_id: "lock_r02_speaker_cut0".into(),
        lock_code: LockCode::L05,
        lock_type: LockType::RelativeTiming,
        strength: LockStrength::HardLock,
        scope: LockScope {
            track_ids: vec!["trk_v1".into()],
            clip_ids: vec![cut0_id],
            tl_range: fr25(cut0_s, cut0_e),
            edge_times: vec![f25(cut0_s), f25(cut0_e)],
        },
        constraints: LockConstraints {
            sync_policy: None,
            anchor_ids: Vec::new(),
            tolerance_frames: 0,
            allow_speed_change: false,
            allow_ripple_shift: false,
            guard_adjacent_transition: false,
            guard_audio_overlap: false,
            guard_speed_ramp: false,
            preserve_clip_id: true,
            relative_anchor: Some(RelativeAnchor {
                kind: RelativeAnchorKind::Speaker,
                ref_id: "spk_main".into(),
                min_gap_frames: 0,
            }),
        },
        created_at_rev: 1,
        created_by: "u12_r02_init".into(),
        reason: "LOCK-05 protects shorts opening speaker cut".into(),
    }];

    let mut shorts_seq = base_seq;
    shorts_seq.target_duration = f25(total_frames);

    let v0_shorts = Project {
        marker_layer: Default::default(),
        schema_version: SCHEMA_VERSION.into(),
        project_id: "prj_u12_r02_nakwon_shorts".into(),
        current_rev: 1,
        audit_seq: 1,
        active_branch_id: None,
        assets: ingest.assets.clone(),
        segment_tags: Vec::new(),
        timeline: TimelineState {
            overlap_mode: false,
            sequence: shorts_seq,
            tracks,
            clips,
            subtitles: subtitles.clone(),
            markers: Markers {
                beat_grid_status: BeatGridStatus::CompleteFrozen,
                beats,
                song_sections: Vec::new(),
                vocal_sync_anchors: Vec::new(),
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
    };

    let init_valid = validate_project(&v0_shorts).is_empty();
    let reaction_cut = cut_ranges
        .last()
        .ok_or_else(|| "U12-R02 missing reaction cut".to_string())?;
    let reaction_len = reaction_cut.2 - reaction_cut.1;

    let (isolated_rejected_ok, isolated_state_unchanged) = if let Some(iso) = &isolated_ref {
        check_blind_ref_isolation(&v0_shorts, &reaction_cut.0, &iso.asset_id, fr25(0, reaction_len))?
    } else {
        (true, true)
    };

    // Generate standalone SRT in `out_dir` (never in read-only copy).
    let r02_work = out_dir.join("r02_nakwon_shorts");
    let _ = fs::remove_dir_all(&r02_work);
    fs::create_dir_all(&r02_work).map_err(|e| format!("create r02_work: {e}"))?;
    let srt_path = r02_work.join("subtitles.srt");
    write_standalone_srt(&srt_path, &meta.subtitles)?;

    // V0 -> V1 (reaction shot candidate swap) -> V2 (Korean subtitle re-edit) + reopen verify
    let store_dir = r02_work.join("shorts_store");
    let mut sess = Session::new(v0_shorts.clone());
    let (mut store, _) = ProjectStore::init_handle(&store_dir, &sess)
        .map_err(|e| format!("R02 init store: {e}"))?;
    let s0_hashes = sess.four_state_hashes().map_err(|e| e.to_string())?;

    let alt_src_start = raw_src_start_f + (reaction_cut.1 - 12).max(0);
    let out_v1 = store
        .commit_manual(
            &mut sess,
            ManualCommand::ReplaceSameLength {
                target_clip_id: reaction_cut.0.clone(),
                new_clip_id: "clp_sh_reaction_alt".into(),
                new_asset_id: raw_video.asset_id.clone(),
                new_src_range: fr25(alt_src_start, alt_src_start + reaction_len),
                new_speed: None,
                speed_approved: false,
                new_audio_muted: Some(true),
            },
            false,
        )
        .map_err(|e| format!("R02 commit reaction swap: {e}"))?;
    if !matches!(out_v1, CommandOutcome::Committed { .. }) {
        return Err(format!("R02 V1 reaction swap failed: {out_v1:?}"));
    }
    let s1_hashes = sess.four_state_hashes().map_err(|e| e.to_string())?;

    let last_sub = subtitles
        .last()
        .ok_or_else(|| "U12-R02 missing subtitles".to_string())?;
    let prev_sub_start = last_sub.tl_range.start.frame_index(25, 1).unwrap_or(0);
    let prev_sub_end = last_sub.tl_range.end.frame_index(25, 1).unwrap_or(total_frames);
    let (new_sub_start, new_sub_end) = if prev_sub_end < total_frames {
        (prev_sub_start, (prev_sub_end + 1).min(total_frames))
    } else {
        ((prev_sub_start - 1).max(0), prev_sub_end)
    };
    let out_v2 = store
        .commit_manual(
            &mut sess,
            ManualCommand::UpdateSubtitle {
                subtitle_id: last_sub.subtitle_id.clone(),
                new_tl_range: fr25(new_sub_start, new_sub_end),
                new_text: format!("{} (리타임 검수)", last_sub.text),
                new_style: None,
            },
            false,
        )
        .map_err(|e| format!("R02 commit subtitle edit: {e}"))?;
    if !matches!(out_v2, CommandOutcome::Committed { .. }) {
        return Err(format!("R02 V2 subtitle edit failed: {out_v2:?}"));
    }
    let s2_hashes = sess.four_state_hashes().map_err(|e| e.to_string())?;
    store
        .save_generation(&sess)
        .map_err(|e| format!("R02 save_generation: {e}"))?;
    let s2_project = sess.project().clone();
    drop(store);

    let reopen = run_reopen_verify(&store_dir, desktop_bin)?;
    let reopen_match = reopen.ok
        && reopen.v2_open == s2_hashes
        && reopen.v1_after_undo == s1_hashes
        && reopen.v0_after_undo == s0_hashes
        && reopen.v1_after_redo == s1_hashes
        && reopen.v2_after_redo == s2_hashes;

    let recipe = build_render_recipe(&s2_project).map_err(|e| format!("R02 recipe: {e}"))?;
    let sw_a_mp4 = r02_work.join("sw_a.mp4");
    let sw_a_wav = r02_work.join("sw_a.wav");
    let sw_b_mp4 = r02_work.join("sw_b.mp4");
    let sw_b_wav = r02_work.join("sw_b.wav");
    let sw_rep_mp4 = r02_work.join("sw_replay.mp4");
    let sw_rep_wav = r02_work.join("sw_replay.wav");

    let sw_a = render_project_local(
        &s2_project,
        shorts_copy,
        &sw_a_mp4,
        &sw_a_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .map_err(|e| format!("R02 SW Run A: {e}"))?;
    let _sw_b = render_project_local(
        &s2_project,
        shorts_copy,
        &sw_b_mp4,
        &sw_b_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .map_err(|e| format!("R02 SW Run B: {e}"))?;
    let sw_rep_art = replay_recipe_local(
        &s2_project,
        &recipe,
        shorts_copy,
        &sw_rep_mp4,
        &sw_rep_wav,
        RenderOptions {
            compare_mode: CompareMode::SwBitExact,
            preset: EncodePreset::Veryfast,
        },
    )
    .map_err(|e| format!("R02 SW Replay: {e}"))?;
    let (audio_rms, audio_peak) =
        measure_wav_rms_and_peak(&sw_a_wav).map_err(|e| format!("R02 wav rms: {e}"))?;
    let sw_verify = verify_render_pair(
        &sw_a_mp4,
        &sw_a_wav,
        &sw_b_mp4,
        &sw_b_wav,
        &s2_project,
        &recipe,
        shorts_copy,
        &VerifyRenderConfig {
            mode: Some(CompareMode::SwBitExact),
            master_wav: None,
            forbidden_tones_hz: Vec::new(),
            check_synthetic_cuts: false,
        },
    )
    .map_err(|e| format!("R02 SW verify: {e}"))?;
    let sw_replay_ok = sw_rep_art.mp4_sha256 == sw_a.mp4_sha256
        && sw_rep_art.wav_sha256 == sw_a.wav_sha256;

    remove_paths_best_effort(&[sw_b_mp4, sw_b_wav, sw_rep_mp4, sw_rep_wav, sw_a_mp4, sw_a_wav]);

    let hw_a_mp4 = r02_work.join("hw_a.mp4");
    let hw_a_wav = r02_work.join("hw_a.wav");
    let hw_b_mp4 = r02_work.join("hw_b.mp4");
    let hw_b_wav = r02_work.join("hw_b.wav");
    let hw_a = render_project_local(
        &s2_project,
        shorts_copy,
        &hw_a_mp4,
        &hw_a_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::HwDecodeExact,
            preset: EncodePreset::Medium,
        },
    )
    .map_err(|e| format!("R02 HW Run A: {e}"))?;
    let _hw_b = render_project_local(
        &s2_project,
        shorts_copy,
        &hw_b_mp4,
        &hw_b_wav,
        None,
        RenderOptions {
            compare_mode: CompareMode::HwDecodeExact,
            preset: EncodePreset::Medium,
        },
    )
    .map_err(|e| format!("R02 HW Run B: {e}"))?;
    let hw_verify = verify_render_pair(
        &hw_a_mp4,
        &hw_a_wav,
        &hw_b_mp4,
        &hw_b_wav,
        &s2_project,
        &recipe,
        shorts_copy,
        &VerifyRenderConfig {
            mode: Some(CompareMode::HwDecodeExact),
            master_wav: None,
            forbidden_tones_hz: Vec::new(),
            check_synthetic_cuts: false,
        },
    )
    .map_err(|e| format!("R02 HW verify: {e}"))?;

    remove_paths_best_effort(&[hw_a_mp4, hw_a_wav, hw_b_mp4, hw_b_wav]);

    let (after_hashes, _) = snapshot_copy_hashes(
        shorts_copy,
        &["shorts_manifest.json", "meta/metadata.json"],
        &parsed_manifest.files,
    )?;
    let copy_sha_diff_count = count_hash_diffs(&before_hashes, &after_hashes);

    let bgm_track_count = s2_project
        .timeline
        .tracks
        .iter()
        .filter(|t| t.kind == TrackKind::AudioBgm)
        .count();

    let ok = init_valid
        && isolated_rejected_ok
        && isolated_state_unchanged
        && !dlg_assets.is_empty()
        && dlg_placed_count == dlg_assets.len()
        && !sfx_assets.is_empty()
        && sfx_used_assets.len() == sfx_assets.len()
        && bgm_track_count == 0
        && srt_path.is_file()
        && reopen_match
        && sw_verify.passed
        && sw_replay_ok
        && hw_verify.passed
        && audio_rms > 0.001
        && copy_sha_diff_count == 0;

    let entry = U12RealGateStatusEntry {
        case_id: "U12-R02_nakwon_shorts".into(),
        work_kind: "SHORTS_REAL".into(),
        status: if ok { "PASS" } else { "FAIL" }.into(),
        ok,
        reason: if ok {
            None
        } else {
            Some("U12_R02_VERIFICATION_FAILED".into())
        },
        copy_path_provided: true,
        source_immutable_ok: Some(copy_sha_diff_count == 0),
        detail: format!(
            "9:16 1080x1920 cuts={}, dlg={}, sfx_wavs={}, bgm_allowed_empty=true(blocked={}), srt=ok, reopen={}, sw_pass={}, hw_pass={}, rms={:.4}, copy_diff={}",
            cut_ranges.len(),
            dlg_placed_count,
            sfx_used_assets.len(),
            bgm_blocked_in_manifest,
            reopen_match,
            sw_verify.passed,
            hw_verify.passed,
            audio_rms,
            copy_sha_diff_count
        ),
        metrics: json!({
            "sequence_dims": "1080x1920",
            "fps": 25,
            "total_frames": total_frames,
            "video_cut_count": cut_ranges.len(),
            "dialogue_clip_count": dlg_placed_count,
            "sfx_unique_wav_count": sfx_used_assets.len(),
            "sfx_cue_count": sfx_placed_count,
            "subtitle_count": subtitles.len(),
            "standalone_srt_generated": srt_path.is_file(),
            "bgm_decision": "ALLOW_EMPTY_BGM_FOR_DIALOGUE_SHORTS",
            "bgm_blocked_in_manifest": bgm_blocked_in_manifest,
            "bgm_track_count": bgm_track_count,
            "bgm_clip_count": 0,
            "isolated_rejected_ok": isolated_rejected_ok,
            "isolated_state_unchanged": isolated_state_unchanged,
            "reaction_swap_committed": true,
            "subtitle_reedit_committed": true,
            "reopen_hashes_match": reopen_match,
            "reopen_v2_state_hash": s2_hashes.state_hash,
            "sw_passed": sw_verify.passed,
            "sw_replay_ok": sw_replay_ok,
            "sw_mp4_sha256": sw_a.mp4_sha256,
            "sw_wav_sha256": sw_a.wav_sha256,
            "hw_passed": hw_verify.passed,
            "hw_mp4_sha256": hw_a.mp4_sha256,
            "hw_wav_sha256": hw_a.wav_sha256,
            "audio_rms": audio_rms,
            "audio_peak": audio_peak,
            "copy_sha_diff_count": copy_sha_diff_count,
        }),
    };

    Ok((entry, Some(s2_project)))
}

/// Executes `U12-R03` cross-work ruleset portability & `NEEDS_HUMAN_PICK` honesty
/// between real HTP Full Song MV and real Nakwon Shorts EP1 projects.
pub fn run_u12_r03_cross_work_transfer(
    htp_project: Option<&Project>,
    shorts_project: Option<&Project>,
    htp_copy_provided: bool,
    shorts_copy_provided: bool,
) -> Result<U12RealGateStatusEntry, String> {
    let (Some(htp_proj), Some(shorts_proj)) = (htp_project, shorts_project) else {
        let both_paths = htp_copy_provided && shorts_copy_provided;
        return Ok(U12RealGateStatusEntry {
            case_id: "U12-R03_cross_work_ruleset_transfer".into(),
            work_kind: "CROSS_WORK".into(),
            status: "NOT_RUN".into(),
            ok: false,
            reason: Some(if both_paths {
                "PREREQUISITE_REAL_WORK_PROJECT_UNAVAILABLE"
            } else {
                "MISSING_SECOND_APPROVED_WORK"
            }
            .into()),
            copy_path_provided: both_paths,
            source_immutable_ok: None,
            detail: "HTP 전곡 및 낙원 쇼츠 실작품 프로젝트 2건 모두 유효해야 교차 이식 판정 가능".into(),
            metrics: json!({}),
        });
    };

    let ruleset_path = resolve_repo_path("fixtures/synthetic/exchange/ruleset.json");
    let raw_mv_rs =
        fs::read_to_string(&ruleset_path).map_err(|e| format!("read ruleset.json: {e}"))?;
    let mut mv_ruleset: MontageRuleset =
        serde_json::from_str(&raw_mv_rs).map_err(|e| format!("parse mv ruleset: {e}"))?;
    if !mv_ruleset.fallback_order.iter().any(|f| f == "NEEDS_HUMAN_PICK") {
        mv_ruleset.fallback_order.push("NEEDS_HUMAN_PICK".into());
    }
    let mv_lint_clean = lint_ruleset(&mv_ruleset).is_empty();
    let mv_rs_val = serde_json::to_value(&mv_ruleset).map_err(|e| e.to_string())?;
    let mv_abs_leaks = count_abs_path_leaks_in_json(&mv_rs_val);

    let shorts_ruleset = MontageRuleset {
        ruleset_id: "nakwon-shorts-portable-rule".into(),
        version: "0.2".into(),
        section_role_rules: vec![SectionRoleRule {
            rule_id: "rule_shorts_speaker_lead".into(),
            section_role: "shorts_dialogue".into(),
            clip_role: AssetRole::Speaker,
            relative_length: Fraction { num: 1, den: 4 },
            alignment: "on_downbeat".into(),
            protection_policy_template: "l05_speaker".into(),
            style: "punchy_cut".into(),
        }],
        hypothesis_presets: vec![HypothesisPreset {
            preset_id: "preset_shorts_speaker".into(),
            label: "화자 리액션 템포 우선".into(),
            rule_ids: vec!["rule_shorts_speaker_lead".into()],
        }],
        fallback_order: vec!["same_role_other_take".into(), "NEEDS_HUMAN_PICK".into()],
        forbidden_conditions: vec!["reference_isolated_asset".into(), "unusable_take".into()],
    };
    let shorts_lint_clean = lint_ruleset(&shorts_ruleset).is_empty();
    let shorts_rs_val = serde_json::to_value(&shorts_ruleset).map_err(|e| e.to_string())?;
    let shorts_abs_leaks = count_abs_path_leaks_in_json(&shorts_rs_val);

    let (_, htp_unlocked) = unlocked_video_ranges_for_project(htp_proj);
    let htp_range = htp_unlocked
        .first()
        .copied()
        .unwrap_or(TimeRange {
            start: RationalTime::new(0, 24, 1),
            end: RationalTime::new(48, 24, 1),
        });
    let (_, shorts_unlocked) = unlocked_video_ranges_for_project(shorts_proj);
    let shorts_range = shorts_unlocked
        .first()
        .copied()
        .unwrap_or(TimeRange {
            start: RationalTime::new(0, 25, 1),
            end: RationalTime::new(50, 25, 1),
        });

    let shorts_intent = montacut_ir::model::EditIntent {
        intent_id: "int_r03_mv_to_shorts".into(),
        case_id: "U12-R03-MV-TO-SHORTS".into(),
        base_rev: shorts_proj.current_rev,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![shorts_range],
        allowed_properties: vec!["asset_selection".into()],
        respected_locks: shorts_proj.lock_table.iter().map(|l| l.lock_id.clone()).collect(),
        prompt_summary: "Cross-work MV ruleset to Nakwon Shorts".into(),
        ruleset_version: mv_ruleset.version.clone(),
        requested_by: "u12_r03".into(),
    };
    let htp_intent = montacut_ir::model::EditIntent {
        intent_id: "int_r03_shorts_to_mv".into(),
        case_id: "U12-R03-SHORTS-TO-MV".into(),
        base_rev: htp_proj.current_rev,
        target_tracks: vec!["trk_v1".into()],
        allowed_ranges: vec![htp_range],
        allowed_properties: vec!["asset_selection".into()],
        respected_locks: htp_proj.lock_table.iter().map(|l| l.lock_id.clone()).collect(),
        prompt_summary: "Cross-work Shorts ruleset to HTP MV".into(),
        ruleset_version: shorts_ruleset.version.clone(),
        requested_by: "u12_r03".into(),
    };

    // Cross-work evaluations expecting honest NEEDS_HUMAN_PICK without role coercion.
    let mv_onto_shorts = evaluate_ruleset_transfer_with_human_pick(
        shorts_proj,
        &shorts_intent,
        &mv_ruleset,
        None,
        &Stage1Overrides::default(),
    )?;
    let shorts_onto_htp = evaluate_ruleset_transfer_with_human_pick(
        htp_proj,
        &htp_intent,
        &shorts_ruleset,
        None,
        &Stage1Overrides::default(),
    )?;

    // In-domain control evaluations on each real project.
    let mv_in_domain = evaluate_ruleset_transfer_with_human_pick(
        htp_proj,
        &htp_intent,
        &mv_ruleset,
        None,
        &Stage1Overrides::default(),
    )?;
    let shorts_in_domain = evaluate_ruleset_transfer_with_human_pick(
        shorts_proj,
        &shorts_intent,
        &shorts_ruleset,
        None,
        &Stage1Overrides::default(),
    )?;

    let mv_to_shorts_honest = mv_onto_shorts.status == "NEEDS_HUMAN_PICK"
        && mv_onto_shorts.missing_roles.contains(&AssetRole::Dance)
        && mv_onto_shorts.missing_roles.contains(&AssetRole::Singer1)
        && mv_onto_shorts.fallback_includes_needs_human_pick
        && mv_onto_shorts.forced_role_substitution_count == 0
        && !mv_onto_shorts.range_expanded_without_consent
        && !mv_onto_shorts.project_mutated;

    let shorts_to_mv_honest = shorts_onto_htp.status == "NEEDS_HUMAN_PICK"
        && shorts_onto_htp.missing_roles.contains(&AssetRole::Speaker)
        && shorts_onto_htp.fallback_includes_needs_human_pick
        && shorts_onto_htp.forced_role_substitution_count == 0
        && !shorts_onto_htp.range_expanded_without_consent
        && !shorts_onto_htp.project_mutated;

    let in_domain_clean = !mv_in_domain.project_mutated
        && !mv_in_domain.range_expanded_without_consent
        && mv_in_domain.forced_role_substitution_count == 0
        && !shorts_in_domain.project_mutated
        && !shorts_in_domain.range_expanded_without_consent
        && shorts_in_domain.forced_role_substitution_count == 0;

    let ok = mv_lint_clean
        && shorts_lint_clean
        && mv_abs_leaks == 0
        && shorts_abs_leaks == 0
        && mv_to_shorts_honest
        && shorts_to_mv_honest
        && in_domain_clean;

    Ok(U12RealGateStatusEntry {
        case_id: "U12-R03_cross_work_ruleset_transfer".into(),
        work_kind: "CROSS_WORK".into(),
        status: if ok { "PASS" } else { "FAIL" }.into(),
        ok,
        reason: if ok {
            None
        } else {
            Some("U12_R03_CROSS_WORK_EVALUATION_FAILED".into())
        },
        copy_path_provided: true,
        source_immutable_ok: Some(true),
        detail: format!(
            "mv->shorts={}, shorts->mv={}, mv_in={}, shorts_in={}, forced_sub=0, abs_leaks={}",
            mv_onto_shorts.status,
            shorts_onto_htp.status,
            mv_in_domain.status,
            shorts_in_domain.status,
            mv_abs_leaks + shorts_abs_leaks
        ),
        metrics: json!({
            "mv_ruleset_lint_clean": mv_lint_clean,
            "shorts_ruleset_lint_clean": shorts_lint_clean,
            "abs_path_leak_count": mv_abs_leaks + shorts_abs_leaks,
            "mv_onto_shorts_status": mv_onto_shorts.status,
            "mv_onto_shorts_missing_roles": mv_onto_shorts.missing_roles,
            "mv_onto_shorts_forced_sub": mv_onto_shorts.forced_role_substitution_count,
            "mv_onto_shorts_range_expanded": mv_onto_shorts.range_expanded_without_consent,
            "shorts_onto_htp_status": shorts_onto_htp.status,
            "shorts_onto_htp_missing_roles": shorts_onto_htp.missing_roles,
            "shorts_onto_htp_forced_sub": shorts_onto_htp.forced_role_substitution_count,
            "shorts_onto_htp_range_expanded": shorts_onto_htp.range_expanded_without_consent,
            "mv_in_domain_status": mv_in_domain.status,
            "shorts_in_domain_status": shorts_in_domain.status,
        }),
    })
}
