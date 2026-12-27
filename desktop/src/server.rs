use crate::audio_out::AudioPlayer;
use crate::workflow_host::{
    WorkflowError, apply_action as apply_workflow_action,
    build_handoff_manifest, build_timeline_slots, sync_workflow_cuts,
    workflow_counts, workflow_from_cuts,
};
use crate::wedding_host::{
    WeddingError, apply_action as apply_wedding_action,
    build_output_precheck as build_wedding_output_precheck,
    build_workflow_cuts as build_wedding_workflow_cuts, wedding_summary_with_workflow,
};
use crate::wedding_output::{measure_and_normalize_loudness, stage_w4_output};
use crate::title_plate_host::TitlePlateError;
use crate::autoedit_host::{
    AutoEditError, AutoEditRecipeReq, AutoEditTextClipReq, NormalizedAutoEditRecipe,
    normalize_auto_edit_recipe, normalize_text_clip_reqs,
};
use crate::decoder::{CompositorContext, PreviewRenderFlags, load_wav_pcm_f32_stereo};
use crate::overlay::RgbaImage;
use crate::platform_drag_drop::ExternalDropPayload;
use crate::preview_surface::{PreviewSurface, last_rgba_source_label};
use crate::project_host::{
    ImportedMediaReject, PreRenderStatusDto, PreviewBranchSlot, ProjectHost, ReopenReportDto,
    asset_has_audio_for_waveform, compute_pre_render_status, ensure_asset_waveform,
    resolve_asset_abs_path,
};
use crate::range_host::{
    RangeClipboardClip, RangeEditReq, RangeEditResult, RangeEffectAssignment, RangeExportInfo,
    execute_range_edit,
};
use crate::selection_host::{SelectionEditReq, execute_selection_edit};
use crate::track_host::{TrackControlReq, execute_track_control};
use crate::audio_detach_host::{AudioDetachReq, execute_audio_detach};
use crate::beat_host::{
    BeatAnalysis, BeatCutPlan, BeatEditOperation, BeatEditRequest, execute_beat_edit_with_analysis,
};
use crate::multi_mouse::{
    MultiMousePlan, actions_from_applied, actions_from_manual_command, build_plan,
};
use crate::visualizer_host::{
    VisualizerRenderRequest, analyze_for_project, ensure_visualizer_track, frames_t,
    overlay_role_hint, render_clip, write_analysis_sidecar,
};
use crate::render_host::{
    LocalRenderRequest, LocalRenderResponse, RenderJobPhase, RenderJobState, RenderJobStatusDto,
    VerifyPairRequest, execute_local_render, execute_verify_pair, resolve_preview_audio_pcm,
    resolve_preview_audio_wav,
};
use crate::review_host::{
    ApplyReviewRequest, BundleDecisionRequest, LoadPackRequest, PreviewDiffRequest,
    RecompareRequest, RejectBranchRequest, ReviewDiffResponse, ReviewStateDto, SolveReviewRequest,
    SolveReviewResponse, U10HumanCheckItemDto, build_review_state_dto, default_u10_human_checks,
    execute_apply_review, execute_bundle_decision, execute_load_pack, execute_preview_diff,
    execute_recompare, execute_reject_branch, execute_solve_review, first_conflict_code_str,
};
use crate::subtitle_raster::check_subtitle_metrics;
use crate::u07_harness::{
    ParitySuiteReport, build_human_check_template, run_core_parity_suite,
};
use crate::u08_harness::{
    U08ChorusE2eReport, U08HumanCheckItemDto, build_u08_human_check_template,
    default_u08_human_checks, run_u08_chorus_e2e,
};
use crate::u10_harness::{
    U10ReviewE2eReport, build_u10_human_check_template, run_u10_review_e2e,
};
use crate::u11_harness::{
    U11HumanCheckItemDto, U11ShortsE2eReport, build_u11_human_check_template,
    default_u11_human_checks, run_u11_shorts_e2e,
};
use crate::u12_harness::{
    Level2AxisRow, U12GateStatusEntry, U12HumanCheckItemDto, U12RealGateStatusEntry,
    all_23_human_checks, build_level2_8row_matrix, build_u12_human_check_template,
};
use montacut_media::subtitle_png::SubtitleCheckMetrics;
use montacut_media::verify::VerifyRenderReport;
use crate::{CanvasSpec, PlaybackManifest, TelemetryRecord, fps_to_f64, project_canvas};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use montacut_core::command::{
    ClipMoveSpec, CommandOutcome, KeyboardIntent, ManualCommand, PointerIntent, PreviewSplitMode, PreviewSplitState,
    SessionViewIntent, SessionViewState, TransportAction,
};
use montacut_core::history::FourStateHashes;
use montacut_core::impact::ImpactPlan;
use montacut_core::overlap::{OverlapTransition, collect_overlap_transitions};
use montacut_core::relink::{MediaScanEntry, RelinkHashPolicy};
use montacut_core::store::StoreOpenReport;
use crate::sound_align::{
    AlignClipInput, AlignPlan, EnvelopeSlice, SOUND_ALIGN_LOD, envelope_for_clip,
    plan_sound_align,
};
use montacut_ir::model::{
    AssetRole, Clip, EffectApplyMode, EffectKind, EffectLayer, LockStrength, MediaAsset, MediaKind, PoolStatus, Project,
    SequenceKind, Subtitle, TextClipPosition, TextClipStyle, Track, TrackKind, Transform,
};
use montacut_ir::time::{RationalTime, TimeRange};
use montacut_media::path_escape::resolve_tool_bin;
use montacut_media::relink_fs::scan_project_media_on_disk;
use montacut_media::resolve_safe_media_path;
use montacut_media::proxy::{PROXY_PRESETS, ProxyMapSidecar, WaveformBin, WaveformIndex, generate_proxy, generate_proxy_with_options_and_progress, load_waveform_lod};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::fs::{self, File, OpenOptions};
use std::hash::{Hash, Hasher};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::time::{Duration, Instant};
use tao::event_loop::EventLoopProxy;
use tokio::sync::{broadcast, oneshot};

#[derive(Debug, Clone)]
pub struct HostRuntimeConfig {
    pub surface_mode: String, // detached | embedded
    pub autorun: String,      // none | all
    pub enable_scrub_cache: bool,
    pub cache_dir: PathBuf,
    pub dist_dir: PathBuf,
    pub project_path: Option<PathBuf>,
    pub store_dir: Option<PathBuf>,
    pub media_root: Option<PathBuf>,
    pub manifest_dir: Option<PathBuf>,
    pub keymap_file: Option<PathBuf>,
    pub out_dir: Option<PathBuf>,
    pub machine_tag: String,
    pub cold_runs: u32,
    pub warm_runs: u32,
    pub measure_uncached_scrub: bool,
    pub u08_htp_copy: Option<PathBuf>,
    pub u10_htp_copy: Option<PathBuf>,
    pub u12_mv_copy: Option<PathBuf>,
    pub u12_shorts_copy: Option<PathBuf>,
}

/// Normalizes a preview surface mode. Unknown or legacy values fall back to the
/// app-integrated preview (the product default).
pub fn normalize_surface_mode(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "detached" => "detached",
        "integrated" | "embedded" | "" => "embedded",
        _ => "embedded",
    }
}

pub fn preview_prefs_path(cache_dir: &Path) -> PathBuf {
    cache_dir.join("preview_prefs.json")
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct PreviewPrefsFile {
    #[serde(default)]
    surface_mode: Option<String>,
}

/// Loads the saved preview surface mode. Missing/corrupt files are treated as
/// "no preference" so the product default (embedded) stays in effect.
pub fn load_saved_surface_mode(cache_dir: &Path) -> Option<String> {
    let bytes = fs::read(preview_prefs_path(cache_dir)).ok()?;
    let parsed: PreviewPrefsFile = serde_json::from_slice(&bytes).ok()?;
    let raw = parsed.surface_mode?;
    let normalized = normalize_surface_mode(&raw);
    if raw.trim().eq_ignore_ascii_case("detached")
        || raw.trim().eq_ignore_ascii_case("embedded")
        || raw.trim().eq_ignore_ascii_case("integrated")
    {
        Some(normalized.to_string())
    } else {
        None
    }
}

/// Persists the user's preview surface choice atomically.
pub fn save_surface_mode(cache_dir: &Path, mode: &str) -> Result<(), String> {
    let normalized = normalize_surface_mode(mode);
    fs::create_dir_all(cache_dir).map_err(|e| e.to_string())?;
    let path = preview_prefs_path(cache_dir);
    let tmp = path.with_extension("json.tmp");
    let body = serde_json::to_vec_pretty(&serde_json::json!({
        "schema": "montacut.preview_prefs.v1",
        "surface_mode": normalized,
    }))
    .map_err(|e| e.to_string())?;
    fs::write(&tmp, body).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Serialize)]
pub struct WindowActionReport {
    pub ok: bool,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub fullscreen: bool,
    pub surface_mode: String,
    pub detached_visible: bool,
    pub focus_ok: bool,
    pub reopen_ms: Option<f64>,
    pub detail: String,
}

pub enum HostEvent {
    WindowAction {
        action: String,
        width: Option<u32>,
        height: Option<u32>,
        reply: oneshot::Sender<Result<WindowActionReport, String>>,
    },
    DetachedVisibilityChanged(bool),
    DetachedKeyInput {
        code: String,
        shift: bool,
        ctrl: bool,
        meta: bool,
        alt: bool,
    },
    ExternalFilesDropped(ExternalDropPayload),
    Shutdown,
}

#[derive(Debug, Clone, Serialize)]
pub struct DetachedPlayheadTick {
    pub kind: String,
    pub playhead_frame: i64,
    pub audio_clock_ms: f64,
    pub av_drift_ms: f64,
    pub surface_present_ms: f64,
    pub decode_ms: f64,
    pub render_ms: f64,
    pub cache_hit: bool,
    pub dropped_frame: bool,
    pub warmup_dropped: bool,
    pub cut_boundary: bool,
    pub audio_underrun: bool,
    pub playback_rate: f64,
    pub seq: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct PendingHumanCheckItem {
    pub id: String,
    pub title: String,
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct PlaybackFrameKey {
    timeline_frame: i64,
    project_rev: i64,
    show_safe_area: bool,
    show_timecode: bool,
    show_subtitles: bool,
    include_title_plate: bool,
    branch_badge: Option<String>,
    media_generation: u64,
}

struct CachedPlaybackFrame {
    key: PlaybackFrameKey,
    image: Arc<RgbaImage>,
    preview_png: Option<(u32, u32, Arc<Vec<u8>>)>,
}

fn invalidate_playback_media_cache(
    cache: &Mutex<VecDeque<CachedPlaybackFrame>>,
    media_generation: &AtomicU64,
) -> u64 {
    let next = media_generation.fetch_add(1, Ordering::AcqRel) + 1;
    if let Ok(mut cache) = cache.lock() {
        cache.clear();
    }
    next
}

const PLAYBACK_FRAME_CACHE_CAPACITY: usize = 2;
const EMBEDDED_PREVIEW_MAX_WIDTH: u32 = 960;
const EMBEDDED_PREVIEW_MAX_HEIGHT: u32 = 540;

pub const PROXY_SETTINGS_SCHEMA: &str = "montacut.proxy_settings.v1";
pub const PROXY_TIMINGS: [&str; 3] = ["immediate", "idle", "manual"];

fn default_proxy_resolution() -> String { "540p".to_string() }
fn default_proxy_timing() -> String { "immediate".to_string() }
fn default_proxy_cache_limit_mb() -> u64 { 4096 }

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProxySettings {
    #[serde(default = "default_true")]
    pub auto_generate: bool,
    #[serde(default = "default_proxy_resolution")]
    pub resolution: String,
    #[serde(default = "default_proxy_timing")]
    pub generate_timing: String,
    #[serde(default)]
    pub cache_dir: String,
    #[serde(default = "default_proxy_cache_limit_mb")]
    pub cache_limit_mb: u64,
}

impl Default for ProxySettings {
    fn default() -> Self {
        Self {
            auto_generate: true,
            resolution: default_proxy_resolution(),
            generate_timing: default_proxy_timing(),
            cache_dir: String::new(),
            cache_limit_mb: default_proxy_cache_limit_mb(),
        }
    }
}

pub fn normalize_proxy_settings(mut settings: ProxySettings) -> ProxySettings {
    let res = settings.resolution.trim();
    if !PROXY_PRESETS.contains(&res) {
        settings.resolution = default_proxy_resolution();
    } else {
        settings.resolution = res.to_string();
    }
    let timing = settings.generate_timing.trim().to_ascii_lowercase();
    if !PROXY_TIMINGS.contains(&timing.as_str()) {
        settings.generate_timing = default_proxy_timing();
    } else {
        settings.generate_timing = timing;
    }
    settings.cache_dir = settings.cache_dir.trim().to_string();
    if settings.cache_limit_mb < 64 {
        settings.cache_limit_mb = 64;
    } else if settings.cache_limit_mb > 1_048_576 {
        settings.cache_limit_mb = 1_048_576;
    }
    settings
}

pub fn proxy_settings_path(cache_dir: &Path) -> PathBuf {
    cache_dir.join("proxy_settings.json")
}

pub fn load_proxy_settings(cache_dir: &Path) -> ProxySettings {
    let path = proxy_settings_path(cache_dir);
    let Ok(bytes) = fs::read(&path) else {
        return ProxySettings::default();
    };
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return ProxySettings::default();
    };
    // Saved files use an envelope `{schema, settings}`; also accept a bare object.
    let settings_value = value
        .get("settings")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or(value);
    serde_json::from_value::<ProxySettings>(settings_value)
        .map(normalize_proxy_settings)
        .unwrap_or_default()
}

pub fn save_proxy_settings(cache_dir: &Path, settings: &ProxySettings) -> Result<(), String> {
    let normalized = normalize_proxy_settings(settings.clone());
    fs::create_dir_all(cache_dir).map_err(|e| e.to_string())?;
    let path = proxy_settings_path(cache_dir);
    let tmp = path.with_extension("json.tmp");
    let body = serde_json::to_vec_pretty(&serde_json::json!({
        "schema": PROXY_SETTINGS_SCHEMA,
        "settings": normalized,
    }))
    .map_err(|e| e.to_string())?;
    fs::write(&tmp, body).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

pub fn resolve_proxy_cache_root(default_cache_dir: &Path, settings: &ProxySettings) -> PathBuf {
    let custom = settings.cache_dir.trim();
    if custom.is_empty() {
        default_cache_dir.to_path_buf()
    } else {
        PathBuf::from(custom)
    }
}

fn proxy_preset_tag(preset: &str) -> String {
    format!("_{}", preset.replace('/', "_"))
}

fn proxy_stem(asset: &MediaAsset, preset: &str) -> String {
    let normalized = montacut_ir::normalize_content_hash(&asset.content_sha256);
    let prefix: String = normalized.chars().take(16).collect();
    format!("{}_{}{}", asset.asset_id, prefix, proxy_preset_tag(preset))
}

pub fn expected_proxy_sidecar_path(cache_root: &Path, asset: &MediaAsset, preset: &str) -> PathBuf {
    cache_root
        .join("proxies")
        .join(format!("{}.proxy_map.json", proxy_stem(asset, preset)))
}

fn proxy_is_ready(cache_root: &Path, asset: &MediaAsset, preset: &str) -> bool {
    let sidecar_path = expected_proxy_sidecar_path(cache_root, asset, preset);
    let Ok(bytes) = fs::read(&sidecar_path) else {
        return false;
    };
    let Ok(sidecar) = serde_json::from_slice::<ProxyMapSidecar>(&bytes) else {
        return false;
    };
    if sidecar.asset_id != asset.asset_id
        || montacut_ir::normalize_content_hash(&sidecar.source_sha256)
            != montacut_ir::normalize_content_hash(&asset.content_sha256)
        || sidecar.preset.as_deref() != Some(preset)
    {
        return false;
    }
    let proxy_path = cache_root.join(&sidecar.proxy_rel_path);
    proxy_path.is_file()
}

fn scan_proxy_cache(cache_root: &Path) -> (u64, usize) {
    let dir = cache_root.join("proxies");
    let Ok(entries) = fs::read_dir(&dir) else {
        return (0, 0);
    };
    let mut bytes = 0u64;
    let mut files = 0usize;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.ends_with(".mp4") || name.ends_with(".proxy_map.json") {
            if let Ok(meta) = fs::metadata(&path) {
                bytes = bytes.saturating_add(meta.len());
                files += 1;
            }
        }
    }
    (bytes, files)
}

/// Evicts the oldest proxy file pairs until the cache is under `limit_bytes`.
fn enforce_proxy_cache_limit(cache_root: &Path, limit_bytes: u64) -> usize {
    let dir = cache_root.join("proxies");
    let Ok(entries) = fs::read_dir(&dir) else {
        return 0;
    };
    let mut items: Vec<(std::time::SystemTime, PathBuf, u64)> = Vec::new();
    let mut total = 0u64;
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.ends_with(".mp4") {
            continue;
        }
        let Ok(meta) = fs::metadata(&path) else {
            continue;
        };
        let sidecar_path = path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| dir.join(format!("{}.proxy_map.json", n.trim_end_matches(".mp4"))));
        let sidecar_len = sidecar_path
            .as_ref()
            .and_then(|p| fs::metadata(p).ok())
            .map(|m| m.len())
            .unwrap_or(0);
        let pair_len = meta.len().saturating_add(sidecar_len);
        total = total.saturating_add(pair_len);
        items.push((
            meta.modified().unwrap_or(std::time::UNIX_EPOCH),
            path,
            pair_len,
        ));
    }
    if total <= limit_bytes {
        return 0;
    }
    items.sort_by_key(|(t, p, _)| (*t, p.clone()));
    let mut removed = 0usize;
    for (_, path, len) in items {
        if total <= limit_bytes {
            break;
        }
        let sidecar = path.with_extension("proxy_map.json");
        // Remove sibling sidecar with the same stem (filename ends with .mp4).
        let sidecar_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| format!("{}.proxy_map.json", n.trim_end_matches(".mp4")));
        let sidecar_path = sidecar_name.map(|n| dir.join(n)).unwrap_or(sidecar);
        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(&sidecar_path);
        total = total.saturating_sub(len);
        removed += 1;
    }
    removed
}

fn remove_other_asset_proxies(cache_root: &Path, asset_id: &str, keep_sidecar: &Path) {
    let dir = cache_root.join("proxies");
    let Ok(entries) = fs::read_dir(&dir) else {
        return;
    };
    let prefix = format!("{asset_id}_");
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.starts_with(&prefix) {
            continue;
        }
        if name.ends_with(".proxy_map.json") {
            if path == keep_sidecar {
                continue;
            }
            if let Ok(bytes) = fs::read(&path)
                && let Ok(sidecar) = serde_json::from_slice::<ProxyMapSidecar>(&bytes)
                && sidecar.asset_id == asset_id
            {
                let _ = fs::remove_file(cache_root.join(&sidecar.proxy_rel_path));
                let _ = fs::remove_file(&path);
            }
        }
    }
}

fn cleanup_all_proxies(cache_root: &Path) -> usize {
    let dir = cache_root.join("proxies");
    let Ok(entries) = fs::read_dir(&dir) else {
        return 0;
    };
    let mut removed = 0usize;
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.ends_with(".mp4") || name.ends_with(".proxy_map.json") {
            if fs::remove_file(&path).is_ok() {
                removed += 1;
            }
        }
    }
    removed
}

#[derive(Debug, Clone, Serialize)]
pub struct ProxyAssetStatusDto {
    pub asset_id: String,
    pub status: String,
    pub progress: f64,
    pub error: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub proxy_rel_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProxySummaryDto {
    pub total: usize,
    pub ready: usize,
    pub pending: usize,
    pub generating: usize,
    pub failed: usize,
    pub cache_bytes: u64,
    pub cache_files: usize,
    pub cache_limit_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProxyStatusResp {
    pub ok: bool,
    pub settings: ProxySettings,
    pub resolved_cache_root: String,
    pub playing: bool,
    pub throttled: bool,
    pub assets: Vec<ProxyAssetStatusDto>,
    pub queue: Vec<String>,
    pub summary: ProxySummaryDto,
}

#[derive(Debug, Clone)]
struct ProxyAssetState {
    status: String,
    progress: f64,
    error: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    proxy_rel_path: Option<String>,
}

impl Default for ProxyAssetState {
    fn default() -> Self {
        Self {
            status: "pending".to_string(),
            progress: 0.0,
            error: None,
            width: None,
            height: None,
            proxy_rel_path: None,
        }
    }
}

pub struct ProxyManager {
    pub settings: Mutex<ProxySettings>,
    statuses: Mutex<HashMap<String, ProxyAssetState>>,
    requested: Mutex<HashSet<String>>,
    imported_urgent: Mutex<VecDeque<String>>,
    wake_lock: Mutex<()>,
    wake_cv: Condvar,
    needs_decoder_refresh: AtomicBool,
}

fn proxy_eligible_asset(asset: &MediaAsset) -> bool {
    asset.media_kind == MediaKind::Video
        && !asset.rel_path.to_ascii_lowercase().ends_with(".webm")
}

fn proxy_generate_asset_ids(project: &Project, requested: Option<&[String]>) -> Vec<String> {
    let wanted: Option<HashSet<&str>> = requested
        .map(|ids| ids.iter().map(String::as_str).collect());
    project
        .assets
        .iter()
        .filter(|asset| proxy_eligible_asset(asset))
        .filter(|asset| {
            wanted
                .as_ref()
                .is_none_or(|set| set.contains(asset.asset_id.as_str()))
        })
        .map(|asset| asset.asset_id.clone())
        .collect()
}

impl ProxyManager {
    pub fn new(initial: ProxySettings) -> Self {
        Self {
            settings: Mutex::new(normalize_proxy_settings(initial)),
            statuses: Mutex::new(HashMap::new()),
            requested: Mutex::new(HashSet::new()),
            imported_urgent: Mutex::new(VecDeque::new()),
            wake_lock: Mutex::new(()),
            wake_cv: Condvar::new(),
            needs_decoder_refresh: AtomicBool::new(false),
        }
    }

    pub fn wake(&self) {
        if let Ok(_g) = self.wake_lock.lock() {
            self.wake_cv.notify_all();
        }
    }

    pub fn notify_imported(&self, assets: &[MediaAsset]) {
        if let Ok(mut urgent) = self.imported_urgent.lock() {
            for asset in assets {
                if proxy_eligible_asset(asset) {
                    urgent.retain(|id| id != &asset.asset_id);
                    urgent.push_back(asset.asset_id.clone());
                }
            }
        }
        self.wake();
    }

    pub fn request_generation(&self, asset_ids: Option<Vec<String>>) {
        let ids: Vec<String> = match asset_ids {
            Some(v) => v,
            None => {
                let mut out = Vec::new();
                if let Ok(map) = self.statuses.lock() {
                    out.extend(map.keys().cloned());
                }
                out
            }
        };
        if let Ok(mut req) = self.requested.lock() {
            for id in &ids {
                req.insert(id.clone());
            }
        }
        if let Ok(mut st) = self.statuses.lock() {
            for id in &ids {
                let e = st.entry(id.clone()).or_default();
                if e.status == "failed" || e.status == "done" {
                    e.status = "pending".to_string();
                    e.progress = 0.0;
                    e.error = None;
                }
            }
        }
        self.wake();
    }

    pub fn on_settings_changed(&self) {
        if let Ok(mut st) = self.statuses.lock() {
            st.retain(|_, entry| entry.status == "generating");
        }
        self.wake();
    }

    pub fn take_needs_decoder_refresh(&self) -> bool {
        self.needs_decoder_refresh.swap(false, Ordering::AcqRel)
    }

    pub fn mark_needs_decoder_refresh(&self) {
        self.needs_decoder_refresh.store(true, Ordering::Release);
    }

    pub fn status_snapshot(&self, state: &ServerState) -> ProxyStatusResp {
        let settings = self
            .settings
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();
        let cache_root = resolve_proxy_cache_root(&state.config.cache_dir, &settings);
        let (cache_bytes, cache_files) = scan_proxy_cache(&cache_root);
        let limit_bytes = settings.cache_limit_mb.saturating_mul(1024 * 1024);
        let Ok(host) = state.host.lock() else {
            return ProxyStatusResp {
                ok: true,
                settings,
                resolved_cache_root: cache_root.display().to_string(),
                playing: state.playback_running.load(Ordering::Acquire),
                throttled: state.playback_running.load(Ordering::Acquire),
                assets: Vec::new(),
                queue: Vec::new(),
                summary: ProxySummaryDto {
                    total: 0,
                    ready: 0,
                    pending: 0,
                    generating: 0,
                    failed: 0,
                    cache_bytes,
                    cache_files,
                    cache_limit_bytes: limit_bytes,
                },
            };
        };
        let project = host.session.project().clone();
        let playhead = host.session.view_state().playhead.num;
        drop(host);
        let statuses = self
            .statuses
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();
        let mut assets = Vec::new();
        let mut ready = 0usize;
        let mut pending = 0usize;
        let mut generating = 0usize;
        let mut failed = 0usize;
        let mut pending_items: Vec<(u8, i64, i64, String)> = Vec::new();
        for asset in project.assets.iter().filter(|a| proxy_eligible_asset(a)) {
            let entry = statuses.get(&asset.asset_id).cloned().unwrap_or_else(|| {
                if proxy_is_ready(&cache_root, asset, &settings.resolution) {
                    ProxyAssetState {
                        status: "done".to_string(),
                        progress: 1.0,
                        error: None,
                        width: None,
                        height: None,
                        proxy_rel_path: None,
                    }
                } else {
                    ProxyAssetState::default()
                }
            });
            match entry.status.as_str() {
                "done" => ready += 1,
                "generating" => generating += 1,
                "failed" => failed += 1,
                _ => {
                    pending += 1;
                    let (tier, dist, overlap) =
                        proxy_asset_priority(asset, &project, playhead);
                    pending_items.push((tier, dist, -overlap, asset.asset_id.clone()));
                }
            }
            assets.push(ProxyAssetStatusDto {
                asset_id: asset.asset_id.clone(),
                status: entry.status,
                progress: entry.progress,
                error: entry.error,
                width: entry.width,
                height: entry.height,
                proxy_rel_path: entry.proxy_rel_path,
            });
        }
        pending_items.sort();
        let queue: Vec<String> = pending_items.into_iter().map(|(_, _, _, id)| id).collect();
        let playing = state.playback_running.load(Ordering::Acquire);
        ProxyStatusResp {
            ok: true,
            settings,
            resolved_cache_root: cache_root.display().to_string(),
            playing,
            throttled: playing,
            assets,
            queue,
            summary: ProxySummaryDto {
                total: ready + pending + generating + failed,
                ready,
                pending,
                generating,
                failed,
                cache_bytes,
                cache_files,
                cache_limit_bytes: limit_bytes,
            },
        }
    }
}

fn video_track_ids(project: &Project) -> HashSet<&str> {
    let any_solo = project.timeline.any_solo();
    project
        .timeline
        .tracks
        .iter()
        .filter(|t| {
            matches!(t.kind, TrackKind::VideoPrimary | TrackKind::VideoOverlay)
                && t.is_output_active(any_solo)
        })
        .map(|t| t.track_id.as_str())
        .collect()
}

fn overlap_count_at(project: &Project, track_ids: &HashSet<&str>, frame: i64) -> i64 {
    project
        .timeline
        .clips
        .iter()
        .filter(|c| {
            track_ids.contains(c.track_id.as_str())
                && frame >= c.tl_range.start.num
                && frame < c.tl_range.end.num.max(c.tl_range.start.num)
        })
        .count() as i64
}

/// Lower tuple sorts first: active-at-playhead, near-playhead, then overlap-heavy.
fn proxy_asset_priority(asset: &MediaAsset, project: &Project, playhead: i64) -> (u8, i64, i64) {
    let track_ids = video_track_ids(project);
    let mut best = (2u8, i64::MAX, 0i64);
    for clip in project.timeline.clips.iter().filter(|c| {
        c.asset_id == asset.asset_id && track_ids.contains(c.track_id.as_str())
    }) {
        let start = clip.tl_range.start.num;
        let end = clip.tl_range.end.num.max(start);
        let active = playhead >= start && playhead < end;
        let dist = if active {
            0
        } else if playhead < start {
            start - playhead
        } else {
            playhead - end
        };
        let tier = if active {
            0
        } else if dist <= 450 {
            1
        } else {
            2
        };
        let overlap = overlap_count_at(project, &track_ids, if active { playhead } else { start });
        let cand = (tier, dist, -overlap);
        if cand < best {
            best = cand;
        }
    }
    best
}

fn refresh_decoders_for_proxy(state: &Arc<ServerState>) {
    state.compositor.decoders.close_pipes();
    let (project, media_root, extra) = {
        let Ok(host) = state.host.lock() else {
            return;
        };
        (
            host.session.project().clone(),
            host.media_root.clone(),
            state.extra_proxy_roots(host.media_root.as_deref(), host.project_root.as_deref()),
        )
    };
    state.register_project_decoders(&project, media_root.as_deref(), &extra);
}

fn run_proxy_job(
    state: Arc<ServerState>,
    asset: MediaAsset,
    abs: PathBuf,
    settings: ProxySettings,
    cache_root: PathBuf,
) {
    let set_progress = |progress: f64| {
        if let Ok(mut st) = state.proxy_manager.statuses.lock()
            && let Some(entry) = st.get_mut(&asset.asset_id)
        {
            entry.progress = entry.progress.max(progress.clamp(0.0, 1.0));
        }
    };
    let fps = {
        let Ok(host) = state.host.lock() else {
            return;
        };
        host.session.project().timeline.sequence.fps
    };
    let mut on_progress = |p: f64| set_progress(p);
    let result = generate_proxy_with_options_and_progress(
        &abs,
        &asset,
        fps,
        &cache_root,
        &settings.resolution,
        &mut on_progress,
    );
    match result {
        Ok((_path, sidecar)) => {
            let keep = expected_proxy_sidecar_path(&cache_root, &asset, &settings.resolution);
            remove_other_asset_proxies(&cache_root, &asset.asset_id, &keep);
            let limit = settings.cache_limit_mb.saturating_mul(1024 * 1024);
            let _ = enforce_proxy_cache_limit(&cache_root, limit);
            if let Ok(mut st) = state.proxy_manager.statuses.lock() {
                st.insert(
                    asset.asset_id.clone(),
                    ProxyAssetState {
                        status: "done".to_string(),
                        progress: 1.0,
                        error: None,
                        width: Some(sidecar.width),
                        height: Some(sidecar.height),
                        proxy_rel_path: Some(sidecar.proxy_rel_path),
                    },
                );
            }
            if state.playback_running.load(Ordering::Acquire) {
                state.proxy_manager.mark_needs_decoder_refresh();
            } else {
                refresh_decoders_for_proxy(&state);
            }
        }
        Err(err) => {
            if let Ok(mut st) = state.proxy_manager.statuses.lock() {
                st.insert(
                    asset.asset_id.clone(),
                    ProxyAssetState {
                        status: "failed".to_string(),
                        progress: 0.0,
                        error: Some(err.to_string()),
                        width: None,
                        height: None,
                        proxy_rel_path: None,
                    },
                );
            }
        }
    }
    state.proxy_manager.wake();
}

/// Periodic autosave: every 30s while dirty, materialize a durable generation
/// snapshot in addition to the per-edit op_log fsync. Weak reference stops the
/// worker automatically when the state is dropped.
fn start_autosave_worker(state: &Arc<ServerState>) {
    let weak = Arc::downgrade(state);
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(30));
        let Some(state) = weak.upgrade() else {
            break;
        };
        if let Ok(mut host) = state.host.lock()
            && host.store.is_some()
            && host.is_dirty()
        {
            let _ = host.save_generation();
        }
    });
}

fn start_proxy_worker(state: &Arc<ServerState>) {
    let weak: Weak<ServerState> = Arc::downgrade(state);
    std::thread::spawn(move || loop {
        let Some(state) = weak.upgrade() else {
            break;
        };
        let settings = state
            .proxy_manager
            .settings
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();
        let cache_root = resolve_proxy_cache_root(&state.config.cache_dir, &settings);
        let (project, media_root, project_root, playhead) = {
            let Ok(host) = state.host.lock() else {
                std::thread::sleep(Duration::from_millis(200));
                continue;
            };
            (
                host.session.project().clone(),
                host.media_root.clone(),
                host.project_root.clone(),
                host.session.view_state().playhead.num,
            )
        };
        let playing = state.playback_running.load(Ordering::Acquire);
        let elapsed_ms = state.start_instant.elapsed().as_millis() as u64;
        let idle_ms = elapsed_ms.saturating_sub(state.last_activity_ms.load(Ordering::Acquire));
        let edit_idle_ms =
            elapsed_ms.saturating_sub(state.last_edit_activity_ms.load(Ordering::Acquire));
        let scrub_idle_ms =
            elapsed_ms.saturating_sub(state.last_scrub_activity_ms.load(Ordering::Acquire));

        // Reconcile statuses with on-disk proxies for the active preset/cache root.
        let video_assets: Vec<MediaAsset> = project
            .assets
            .iter()
            .filter(|a| proxy_eligible_asset(a))
            .cloned()
            .collect();
        {
            let mut statuses = match state.proxy_manager.statuses.lock() {
                Ok(g) => g,
                Err(_) => continue,
            };
            statuses.retain(|id, _| video_assets.iter().any(|a| &a.asset_id == id));
            for asset in &video_assets {
                let ready = proxy_is_ready(&cache_root, asset, &settings.resolution);
                let entry = statuses.entry(asset.asset_id.clone()).or_default();
                match entry.status.as_str() {
                    "generating" => {}
                    "done" if !ready => {
                        entry.status = "pending".to_string();
                        entry.progress = 0.0;
                        entry.error = None;
                    }
                    "done" => {}
                    _ if ready => {
                        entry.status = "done".to_string();
                        entry.progress = 1.0;
                        entry.error = None;
                    }
                    "failed" => {}
                    _ => {
                        if entry.status != "pending" {
                            entry.status = "pending".to_string();
                            entry.progress = 0.0;
                        }
                    }
                }
            }
        }

        let requested: HashSet<String> = state
            .proxy_manager
            .requested
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();
        let urgent: VecDeque<String> = state
            .proxy_manager
            .imported_urgent
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();

        let generating_now = state
            .proxy_manager
            .statuses
            .lock()
            .map(|st| {
                st.values()
                    .filter(|s| s.status == "generating")
                    .count()
            })
            .unwrap_or(0);
        let cores = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4);
        let idle_workers = (cores / 2).clamp(1, 4);
        let desired = match settings.generate_timing.as_str() {
            "manual" => {
                if requested.is_empty() {
                    0
                } else if playing {
                    1
                } else {
                    idle_workers
                }
            }
            "idle" => {
                if playing {
                    0
                } else if !requested.is_empty() {
                    idle_workers
                } else if idle_ms >= 1500 {
                    idle_workers
                } else {
                    0
                }
            }
            _ => {
                if playing {
                    // Keep one gentle background proxy worker during playback so
                    // upcoming scrubs/seeks have proxies without stealing frames.
                    1
                } else if edit_idle_ms < 800 || scrub_idle_ms < 500 {
                    // Pause new background proxy jobs while the user is actively
                    // editing or scrubbing so ffmpeg proxy work does not contend
                    // with interactive latency.
                    0
                } else {
                    idle_workers
                }
            }
        };
        let can_auto = settings.auto_generate || !requested.is_empty() || !urgent.is_empty();
        let slots = if can_auto {
            desired.saturating_sub(generating_now)
        } else {
            0
        };

        if slots > 0 {
            let pending: Vec<(u8, i64, i64, MediaAsset)> = video_assets
                .iter()
                .filter(|asset| {
                    let status = state
                        .proxy_manager
                        .statuses
                        .lock()
                        .ok()
                        .and_then(|st| st.get(&asset.asset_id).map(|s| s.status.clone()))
                        .unwrap_or_else(|| "pending".to_string());
                    if status != "pending" {
                        return false;
                    }
                    match settings.generate_timing.as_str() {
                        "manual" => requested.contains(&asset.asset_id),
                        _ => true,
                    }
                })
                .map(|asset| {
                    let (tier, dist, overlap) = proxy_asset_priority(asset, &project, playhead);
                    let is_urgent = requested.contains(&asset.asset_id)
                        || urgent.iter().any(|id| id == &asset.asset_id);
                    let tier = if is_urgent { 0 } else { tier.max(1) };
                    (tier, dist, overlap, asset.clone())
                })
                .collect();
            let mut pending = pending;
            pending.sort_by(|a, b| {
                (a.0, a.1, a.2, &a.3.asset_id).cmp(&(b.0, b.1, b.2, &b.3.asset_id))
            });
            for (_, _, _, asset) in pending.into_iter().take(slots) {
                let Some(abs) = resolve_asset_abs_path(&asset, media_root.as_deref(), project_root.as_deref()) else {
                    if let Ok(mut st) = state.proxy_manager.statuses.lock() {
                        st.insert(
                            asset.asset_id.clone(),
                            ProxyAssetState {
                                status: "failed".to_string(),
                                progress: 0.0,
                                error: Some("source media file not found".to_string()),
                                width: None,
                                height: None,
                                proxy_rel_path: None,
                            },
                        );
                    }
                    continue;
                };
                {
                    let mut st = match state.proxy_manager.statuses.lock() {
                        Ok(g) => g,
                        Err(_) => continue,
                    };
                    st.insert(
                        asset.asset_id.clone(),
                        ProxyAssetState {
                            status: "generating".to_string(),
                            progress: 0.0,
                            error: None,
                            width: None,
                            height: None,
                            proxy_rel_path: None,
                        },
                    );
                }
                if let Ok(mut req) = state.proxy_manager.requested.lock() {
                    req.remove(&asset.asset_id);
                }
                if let Ok(mut u) = state.proxy_manager.imported_urgent.lock() {
                    u.retain(|id| id != &asset.asset_id);
                }
                let state_job = Arc::clone(&state);
                let job_asset = asset.clone();
                let job_settings = settings.clone();
                let job_root = cache_root.clone();
                std::thread::spawn(move || {
                    run_proxy_job(state_job, job_asset, abs, job_settings, job_root);
                });
            }
        }
        drop(state);
        if let Some(state) = weak.upgrade() {
            if let Ok(g) = state.proxy_manager.wake_lock.lock() {
                let _ = state
                    .proxy_manager
                    .wake_cv
                    .wait_timeout(g, Duration::from_millis(250));
            }
        } else {
            break;
        }
    });
}

#[derive(Default)]
pub struct AudioPreviewLoaded {
    signature: Option<(String, i64, i64, u64)>,
    source: Option<PathBuf>,
}

fn audio_preview_signature(project: &Project) -> (String, i64, i64, u64) {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    for a in &project.assets {
        a.asset_id.hash(&mut h);
        a.rel_path.hash(&mut h);
        a.content_sha256.hash(&mut h);
        a.media_kind.as_str().hash(&mut h);
    }
    (
        project.project_id.clone(),
        project.current_rev,
        project.audit_seq,
        h.finish(),
    )
}

pub struct ServerState {
    pub config: HostRuntimeConfig,
    pub manifest: Option<PlaybackManifest>,
    pub host: Mutex<ProjectHost>,
    pub waveform_cache: Mutex<HashMap<(String, u32), Vec<i16>>>,
    pub preview_info_cache: Mutex<HashMap<String, AssetPreviewInfoResp>>,
    /// Cached `/api/bootstrap` media scan keyed by asset list + on-disk metadata.
    /// Re-probing/hashing every asset on each poll held the host mutex and could
    /// starve concurrent edit commits (FLAKY-multimouse-timeout).
    pub media_scan_cache: Mutex<Option<(String, Vec<MediaScanEntry>)>>,
    pub compositor: Arc<CompositorContext>,
    pub audio_player: Arc<AudioPlayer>,
    pub audio_preview_source: Mutex<AudioPreviewLoaded>,
    pub audio_refresh_epoch: AtomicU64,
    pub audio_refresh_done: AtomicU64,
    pub audio_refresh_running: AtomicBool,
    pub detached_surface: Arc<Mutex<Option<Box<dyn PreviewSurface>>>>,
    /// Active preview surface mode: "embedded" (in-app) or "detached" (separate Metal window).
    pub preview_mode: Mutex<String>,
    pub detached_visible: AtomicBool,
    pub show_safe_area: AtomicBool,
    pub show_timecode: AtomicBool,
    pub show_subtitles: AtomicBool,
    /// 미리보기 전/후 비교 분할 (미리보기 전용 · MP4 출력과 무관).
    pub preview_split_mode: Mutex<PreviewSplitMode>,
    /// 분할선 비율 0..1 (bits). `preview_split_mode`가 off면 무시된다.
    pub preview_split_ratio_bits: AtomicU64,
    pub playback_rate_bits: AtomicU64,
    pub event_proxy: EventLoopProxy<HostEvent>,
    pub latest_intent_epoch: AtomicU64,
    pub latest_scrub_epoch: AtomicU64,
    pub playback_running: Arc<AtomicBool>,
    pub playback_generation: Arc<AtomicU64>,
    pub playback_error: Mutex<Option<String>>,
    pub playback_frame_cache: Mutex<VecDeque<CachedPlaybackFrame>>,
    pub media_generation: AtomicU64,
    pub detached_tx: broadcast::Sender<String>,
    pub start_instant: Instant,
    pub last_activity_ms: Arc<AtomicU64>,
    pub last_edit_activity_ms: Arc<AtomicU64>,
    pub last_scrub_activity_ms: Arc<AtomicU64>,
    pub render_job: Arc<Mutex<RenderJobState>>,
    pub proxy_manager: Arc<ProxyManager>,
}

fn collect_extra_proxy_roots(
    config: &HostRuntimeConfig,
    media_root: Option<&Path>,
    project_root: Option<&Path>,
) -> Vec<PathBuf> {
    let mut roots = vec![config.cache_dir.clone()];
    if let Some(ref md) = config.manifest_dir {
        roots.push(md.clone());
    }
    if let Some(ref hc) = config.u08_htp_copy {
        roots.push(hc.clone());
    }
    if let Some(mr) = media_root {
        roots.push(mr.to_path_buf());
    }
    if let Some(pr) = project_root {
        roots.push(pr.to_path_buf());
    }
    if let Ok(u05) = std::env::var("MONTACUT_U05_CACHE")
        && !u05.trim().is_empty()
    {
        roots.push(PathBuf::from(u05));
    }
    roots
}

fn swap_audio_player_for_project(
    audio_player: &AudioPlayer,
    loaded_source: &Mutex<AudioPreviewLoaded>,
    project: &Project,
    media_root: Option<&Path>,
    cache_dir: &Path,
) {
    let signature = audio_preview_signature(project);
    if let Ok(guard) = loaded_source.lock()
        && guard.signature.as_ref() == Some(&signature)
    {
        return;
    }
    let pcm = resolve_preview_audio_pcm(project, media_root, cache_dir);
    let Ok(mut guard) = loaded_source.lock() else {
        return;
    };
    if guard.signature.as_ref() == Some(&signature) {
        return;
    }
    if let Some((sr, pcm)) = pcm {
        audio_player.replace_pcm(sr, pcm);
        guard.source = None;
    } else {
        audio_player.replace_pcm(48_000, Arc::new(vec![0.0_f32; 48_000 * 2]));
        guard.source = None;
    }
    guard.signature = Some(signature);
}

fn refresh_audio_for_state(state: &ServerState) {
    let (project, media_root) = match state.host.lock() {
        Ok(host) => (
            host.session.project().clone(),
            host.media_root.clone(),
        ),
        Err(_) => return,
    };
    swap_audio_player_for_project(
        &state.audio_player,
        &state.audio_preview_source,
        &project,
        media_root.as_deref(),
        &state.config.cache_dir,
    );
}

/// A transition-free split preserves the exact preview audio waveform, so when
/// the loaded PCM still matches the pre-split project we can advance the audio
/// signature without recomputing the mix (keeps post-split playback start fast).
fn advance_audio_preview_signature(
    state: &ServerState,
    before: &(String, i64, i64, u64),
    after_project: &Project,
) {
    if let Ok(mut guard) = state.audio_preview_source.lock()
        && guard.signature.as_ref() == Some(before)
    {
        guard.signature = Some(audio_preview_signature(after_project));
    }
}

fn project_has_no_transitions(project: &Project) -> bool {
    project.timeline.clips.iter().all(|c| {
        c.transition_in.is_none() && c.transition_out.is_none()
    })
}

/// Coalesces preview-audio refreshes after edits so rapid edits never run the
/// mix synchronously on the HTTP response path. Playback start always performs
/// a synchronous refresh before the audio clock starts.
fn schedule_audio_refresh(state: &Arc<ServerState>) {
    state.audio_refresh_epoch.fetch_add(1, Ordering::AcqRel);
    if state
        .audio_refresh_running
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let state = Arc::clone(state);
    std::thread::spawn(move || loop {
        // Debounce rapid edits so background preview-audio mixing never competes
        // continuously with interactive editing.
        let mut target;
        loop {
            target = state.audio_refresh_epoch.load(Ordering::Acquire);
            std::thread::sleep(Duration::from_millis(500));
            if state.audio_refresh_epoch.load(Ordering::Acquire) == target {
                break;
            }
        }
        refresh_audio_for_state(&state);
        state.audio_refresh_done.store(target, Ordering::Release);
        state.audio_refresh_running.store(false, Ordering::Release);
        if state.audio_refresh_epoch.load(Ordering::Acquire) == target {
            break;
        }
        if state
            .audio_refresh_running
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            break;
        }
    });
}

impl ServerState {
    pub fn touch_activity(&self) {
        let now_ms = self.start_instant.elapsed().as_millis() as u64;
        self.last_activity_ms.store(now_ms, Ordering::Release);
    }

    pub fn touch_edit_activity(&self) {
        let now_ms = self.start_instant.elapsed().as_millis() as u64;
        self.last_edit_activity_ms.store(now_ms, Ordering::Release);
    }

    pub fn touch_scrub_activity(&self) {
        let now_ms = self.start_instant.elapsed().as_millis() as u64;
        self.last_scrub_activity_ms.store(now_ms, Ordering::Release);
    }

    pub fn clear_transient_caches(&self) {
        self.invalidate_playback_media_cache();
        if let Ok(mut cache) = self.preview_info_cache.lock() {
            cache.clear();
        }
        if let Ok(mut cache) = self.waveform_cache.lock() {
            cache.clear();
        }
        self.compositor.decoders.clear_frame_cache();
        self.compositor.decoders.close_pipes();
    }

    fn invalidate_playback_media_cache(&self) -> u64 {
        invalidate_playback_media_cache(&self.playback_frame_cache, &self.media_generation)
    }

    fn register_project_decoders(
        &self,
        project: &Project,
        media_root: Option<&Path>,
        extra_roots: &[PathBuf],
    ) {
        self.compositor
            .decoders
            .register_project_assets_with_roots(project, media_root, extra_roots);
        self.invalidate_playback_media_cache();
    }

    pub fn extra_proxy_roots(
        &self,
        media_root: Option<&Path>,
        project_root: Option<&Path>,
    ) -> Vec<PathBuf> {
        let mut roots =
            collect_extra_proxy_roots(&self.config, media_root, project_root);
        let settings = self
            .proxy_manager
            .settings
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();
        let proxy_root = resolve_proxy_cache_root(&self.config.cache_dir, &settings);
        if !roots.contains(&proxy_root) {
            roots.insert(0, proxy_root);
        }
        roots
    }

    pub fn resolved_keymap_path(&self) -> PathBuf {
        if let Some(ref p) = self.config.keymap_file {
            return p.clone();
        }
        if let Some(ref sdir) = self.config.store_dir {
            return sdir.join("keymap.user.json");
        }
        self.config.cache_dir.join("keymap.user.json")
    }

    pub fn current_surface_mode(&self) -> String {
        self.preview_mode
            .lock()
            .map(|g| normalize_surface_mode(&g).to_string())
            .unwrap_or_else(|_| "embedded".to_string())
    }

    pub fn apply_surface_mode(&self, mode: &str) -> String {
        let normalized = normalize_surface_mode(mode).to_string();
        if let Ok(mut g) = self.preview_mode.lock() {
            *g = normalized.clone();
        }
        self.detached_visible
            .store(normalized == "detached", Ordering::Release);
        let _ = save_surface_mode(&self.config.cache_dir, &normalized);
        normalized
    }

    /// 현재 미리보기 비교 분할 상태(방향 + 비율).
    pub fn current_preview_split(&self) -> PreviewSplitState {
        let mode = self
            .preview_split_mode
            .lock()
            .map(|g| *g)
            .unwrap_or(PreviewSplitMode::Off);
        let ratio = f64::from_bits(self.preview_split_ratio_bits.load(Ordering::Acquire)) as f32;
        PreviewSplitState::normalized(mode, ratio)
    }

    /// 미리보기 비교 분할 상태를 바꾸고 정규화된 값을 돌려준다.
    pub fn apply_preview_split(&self, mode: PreviewSplitMode, ratio: Option<f32>) -> PreviewSplitState {
        let ratio = ratio.unwrap_or_else(|| self.current_preview_split().ratio);
        let next = PreviewSplitState::normalized(mode, ratio);
        if let Ok(mut g) = self.preview_split_mode.lock() {
            *g = next.mode;
        }
        self.preview_split_ratio_bits
            .store((next.ratio as f64).to_bits(), Ordering::Release);
        next
    }

    /// Keeps the last few frames rendered by the playback thread so the
    /// app-integrated PNG preview can reuse them instead of decoding and
    /// compositing every playback frame a second time.
    fn store_playback_frame(
        &self,
        key: PlaybackFrameKey,
        image: Arc<RgbaImage>,
        preview_png: Option<(u32, u32, Arc<Vec<u8>>)>,
    ) {
        if let Ok(mut cache) = self.playback_frame_cache.lock() {
            if let Some(pos) = cache.iter().position(|entry| entry.key == key) {
                cache.remove(pos);
            }
            while cache.len() >= PLAYBACK_FRAME_CACHE_CAPACITY {
                cache.pop_front();
            }
            cache.push_back(CachedPlaybackFrame {
                key,
                image,
                preview_png,
            });
        }
    }

    fn lookup_playback_frame(
        &self,
        key: &PlaybackFrameKey,
    ) -> Option<(Arc<RgbaImage>, Option<(u32, u32, Arc<Vec<u8>>)>)> {
        let cache = self.playback_frame_cache.lock().ok()?;
        cache
            .iter()
            .find(|entry| &entry.key == key)
            .map(|entry| (Arc::clone(&entry.image), entry.preview_png.clone()))
    }

    pub fn build(
        config: HostRuntimeConfig,
        detached_surface: Arc<Mutex<Option<Box<dyn PreviewSurface>>>>,
        event_proxy: EventLoopProxy<HostEvent>,
    ) -> Result<Arc<Self>, String> {
        let mut host = ProjectHost::open_initial(
            config.store_dir.as_deref(),
            config.project_path.as_deref(),
            config.media_root.as_deref(),
            &config.cache_dir,
        )?;
        montacut_media::font_resolve::resolve_bundled_wedding_fonts()
            .map_err(|e| format!("bundled wedding font binding failed: {e}"))?;
        reconcile_wedding_workflow_delivery(&mut host)?;

        let mut manifest: Option<PlaybackManifest> = None;
        let compositor = if let Some(ref mdir) = config.manifest_dir {
            let mpath = mdir.join("playback_manifest.json");
            if mpath.exists() {
                let m: PlaybackManifest =
                    serde_json::from_slice(&fs::read(&mpath).map_err(|e| e.to_string())?)
                        .map_err(|e| format!("parse manifest: {e}"))?;
                let ctx = CompositorContext::load(mdir, &m, config.enable_scrub_cache)?;
                manifest = Some(m);
                Arc::new(ctx)
            } else {
                Arc::new(CompositorContext::empty(config.enable_scrub_cache))
            }
        } else {
            Arc::new(CompositorContext::empty(config.enable_scrub_cache))
        };
        if let Ok(mut g) = compositor.lut_root.lock() {
            *g = host.media_root.clone().or_else(|| host.project_root.clone());
        }

        let initial_proxy_settings = load_proxy_settings(&config.cache_dir);
        let initial_proxy_root =
            resolve_proxy_cache_root(&config.cache_dir, &initial_proxy_settings);
        let mut extra_roots = collect_extra_proxy_roots(
            &config,
            host.media_root.as_deref(),
            host.project_root.as_deref(),
        );
        if !extra_roots.contains(&initial_proxy_root) {
            extra_roots.insert(0, initial_proxy_root);
        }
        compositor.decoders.register_project_assets_with_roots(
            host.session.project(),
            host.media_root.as_deref(),
            &extra_roots,
        );

        let initial_audio_signature = audio_preview_signature(host.session.project());
        let mut initial_audio_source: Option<PathBuf> = None;
        let audio_player = if let Some((sr, pcm)) = resolve_preview_audio_pcm(
            host.session.project(),
            host.media_root.as_deref(),
            &config.cache_dir,
        ) {
            let _ = resolve_preview_audio_wav; // keep legacy WAV path referenced for tests/tools
            initial_audio_source = None;
            Arc::new(AudioPlayer::new(sr, pcm))
        } else if let (Some(mdir), Some(m)) = (&config.manifest_dir, &manifest) {
            let wav_path = mdir.join(&m.master_wav_60s_rel_path);
            if wav_path.exists() {
                let (sr, pcm) = load_wav_pcm_f32_stereo(&wav_path)?;
                initial_audio_source = Some(wav_path);
                Arc::new(AudioPlayer::new(sr, Arc::new(pcm)))
            } else {
                Arc::new(AudioPlayer::silent_default())
            }
        } else {
            Arc::new(AudioPlayer::silent_default())
        };

        let _ = host.scan_media();
        let (detached_tx, _) = broadcast::channel(512);
        let initial_mode = normalize_surface_mode(&config.surface_mode).to_string();
        let initial_detached = initial_mode == "detached";

        let state = Arc::new(Self {
            config,
            manifest,
            host: Mutex::new(host),
            waveform_cache: Mutex::new(HashMap::new()),
            preview_info_cache: Mutex::new(HashMap::new()),
            media_scan_cache: Mutex::new(None),
            compositor,
            audio_player,
            audio_preview_source: Mutex::new(AudioPreviewLoaded {
                signature: Some(initial_audio_signature),
                source: initial_audio_source,
            }),
            audio_refresh_epoch: AtomicU64::new(0),
            audio_refresh_done: AtomicU64::new(0),
            audio_refresh_running: AtomicBool::new(false),
            detached_surface,
            preview_mode: Mutex::new(initial_mode),
            detached_visible: AtomicBool::new(initial_detached),
            show_safe_area: AtomicBool::new(true),
            show_timecode: AtomicBool::new(true),
            show_subtitles: AtomicBool::new(true),
            preview_split_mode: Mutex::new(PreviewSplitMode::Off),
            preview_split_ratio_bits: AtomicU64::new(
                (montacut_core::command::PREVIEW_SPLIT_RATIO_DEFAULT as f64).to_bits(),
            ),
            playback_rate_bits: AtomicU64::new(1.0_f64.to_bits()),
            event_proxy,
            latest_intent_epoch: AtomicU64::new(0),
            latest_scrub_epoch: AtomicU64::new(0),
            playback_running: Arc::new(AtomicBool::new(false)),
            playback_generation: Arc::new(AtomicU64::new(0)),
            playback_error: Mutex::new(None),
            playback_frame_cache: Mutex::new(VecDeque::with_capacity(
                PLAYBACK_FRAME_CACHE_CAPACITY,
            )),
            media_generation: AtomicU64::new(0),
            detached_tx,
            start_instant: Instant::now(),
            last_activity_ms: Arc::new(AtomicU64::new(0)),
            last_edit_activity_ms: Arc::new(AtomicU64::new(0)),
            last_scrub_activity_ms: Arc::new(AtomicU64::new(0)),
            render_job: Arc::new(Mutex::new(RenderJobState::default())),
            proxy_manager: Arc::new(ProxyManager::new(initial_proxy_settings)),
        });
        if let Ok(mut host) = state.host.lock() {
            sanitize_title_plate_for_project(&mut host);
        }
        sync_title_plate_layer(&state);
        start_proxy_worker(&state);
        start_autosave_worker(&state);
        Ok(state)
    }

    pub fn resolve_waveform_files(&self, asset_id: &str) -> Result<(PathBuf, PathBuf), String> {
        // Check cache_dir/waveforms and optional manifest_dir/u05_cache_root
        let candidate_dirs = [
            Some(self.config.cache_dir.join("waveforms")),
            self.config.manifest_dir.as_ref().map(|d| d.join("waveforms")),
            self.manifest
                .as_ref()
                .map(|m| PathBuf::from(&m.u05_cache_root).join("waveforms")),
        ];
        for dir in candidate_dirs.into_iter().flatten() {
            if !dir.exists() {
                continue;
            }
            let direct_peaks = dir.join(format!("{asset_id}.wfpeaks"));
            let direct_idx = dir.join(format!("{asset_id}.wfidx.json"));
            if direct_peaks.exists() && direct_idx.exists() {
                return Ok((direct_peaks, direct_idx));
            }
            if let Ok(rd) = fs::read_dir(&dir) {
                let mut best: Option<(u64, PathBuf, PathBuf)> = None;
                for ent in rd.flatten() {
                    let p = ent.path();
                    if let Some(name) = p.file_name().and_then(|s| s.to_str())
                        && name.ends_with(".wfidx.json")
                    {
                        let peaks = PathBuf::from(
                            p.to_string_lossy().replace(".wfidx.json", ".wfpeaks"),
                        );
                        if !peaks.exists() {
                            continue;
                        }
                        let Ok(bytes) = fs::read(&p) else { continue };
                        let Ok(idx) = serde_json::from_slice::<WaveformIndex>(&bytes) else {
                            continue;
                        };
                        if idx.asset_id != asset_id {
                            continue;
                        }
                        if best.as_ref().is_none_or(|b| idx.total_samples > b.0) {
                            best = Some((idx.total_samples, peaks, p));
                        }
                    }
                }
                if let Some((_, wp, ip)) = best {
                    return Ok((wp, ip));
                }
            }
        }
        Err(format!("waveform files not found for asset_id={asset_id}"))
    }
}

pub fn router(state: Arc<ServerState>) -> Router {
    Router::new()
        .route("/", get(serve_index))
        .route("/reference", get(serve_index))
        .route("/reference/{*path}", get(serve_index))
        .route("/assets/{*path}", get(serve_dist_asset))
        .route("/media/{*path}", get(serve_media_range))
        .route("/api/bootstrap", get(api_bootstrap))
        .route("/api/project/open", post(api_project_open))
        .route("/api/project/save", post(api_project_save))
        .route("/api/project/reopen_store", post(api_project_reopen_store))
        .route("/api/project/load_specimen", post(api_load_specimen))
        .route("/api/session/intent", post(api_session_intent))
        .route("/api/range/edit", post(api_range_edit))
        .route("/api/selection/edit", post(api_selection_edit))
        .route("/api/tracks/control", post(api_track_control))
        .route("/api/audio/detach", post(api_audio_detach))
        .route("/api/beat/analyze", post(api_beat_analyze))
        .route("/api/beat/plan", post(api_beat_plan))
        .route("/api/beat/edit", post(api_beat_edit))
        .route("/api/autoedit/recipe", post(api_autoedit_recipe))
        .route("/api/text-clips/recipe", post(api_text_clips_recipe))
        .route("/api/workflow/state", get(api_workflow_state))
        .route("/api/workflow/cut-thumbnail", get(api_workflow_cut_thumbnail))
        .route("/api/workflow/action", post(api_workflow_action))
        .route("/api/workflow/handoff", get(api_workflow_handoff))
        .route("/api/wedding/state", get(api_wedding_state))
        .route("/api/wedding/action", post(api_wedding_action))
        .route("/api/wedding/output/precheck", get(api_wedding_output_precheck))
        .route("/api/wedding/output/loudness", post(api_wedding_output_loudness))
        .route("/api/wedding/output", post(api_wedding_output_run))
        .route("/api/wedding/output/report", get(api_wedding_output_report))
        .route("/api/titleplate/state", get(api_titleplate_state))
        .route("/api/titleplate/action", post(api_titleplate_action))
        .route("/api/titleplate/recipe", post(api_titleplate_recipe))
        .route("/api/mcp/tools/call", post(api_mcp_tools_call))
        .route("/api/visualizer/analyze", post(api_visualizer_analyze))
        .route("/api/visualizer/render", post(api_visualizer_render))
        .route("/api/visualizer/recipe", post(api_visualizer_render))
        .route("/api/audio/preview_wav", get(api_audio_preview_wav))
        .route("/api/session/preview_impact", post(api_preview_impact))
        .route("/api/session/edit", post(api_session_edit))
        .route("/api/session/keyboard", post(api_session_keyboard))
        .route("/api/session/pointer", post(api_session_pointer))
        .route("/api/session/undo", post(api_session_undo))
        .route("/api/session/redo", post(api_session_redo))
        .route("/api/session/branches/select", post(api_select_branch))
        .route("/api/effects/state", get(api_effects_state))
        .route("/api/effects/set", post(api_effects_set))
        .route("/api/effects/apply", post(api_effects_apply))
        .route("/api/effects/remove", post(api_effects_remove))
        .route("/api/effects/move", post(api_effects_move))
        .route("/api/effects/enable", post(api_effects_enable))
        .route("/api/effects/params", post(api_effects_params))
        .route("/api/effects/copy", post(api_effects_copy))
        .route("/api/effects/paste", post(api_effects_paste))
        .route("/api/effects/remove_all", post(api_effects_remove_all))
        .route("/api/effects/clear", post(api_effects_clear))
        .route("/api/lut/state", get(api_lut_state))
        .route("/api/lut/apply", post(api_lut_apply))
        .route("/api/lut/action", post(api_lut_apply))
        .route("/api/lut/params", post(api_lut_params))
        .route("/api/lut/strength", post(api_lut_params))
        .route("/api/lut/recipe", post(api_lut_recipe))
        .route("/api/overlap/state", get(api_overlap_state))
        .route("/api/overlap/mode", post(api_overlap_mode))
        .route("/api/overlap-mode", post(api_overlap_mode))
        .route("/api/overlap/apply", post(api_overlap_apply))
        .route("/api/overlap/clear", post(api_overlap_clear))
        .route("/api/relink", post(api_relink))
        .route("/api/media/import", post(api_media_import))
        .route("/api/media/import_dialog", post(api_media_import_dialog))
        .route("/api/pre_render_gate", get(api_pre_render_gate))
        .route("/api/waveform", get(api_waveform))
        .route("/api/media/preview_info", get(api_media_preview_info))
        .route("/api/media/thumbnail", get(api_media_thumbnail))
        .route("/api/sound_align/analyze", post(api_sound_align_analyze))
        .route("/api/keymap", get(api_get_keymap).post(api_save_keymap))
        .route("/api/proxy/status", get(api_proxy_status))
        .route("/api/proxy/settings", post(api_proxy_settings))
        .route("/api/proxy/generate", post(api_proxy_generate))
        .route("/api/proxy/cleanup", post(api_proxy_cleanup))
        .route(
            "/api/detached/present_frame",
            post(api_detached_present_frame),
        )
        .route("/api/preview/frame.png", get(api_preview_frame_png))
        .route(
            "/api/preview/split",
            get(api_preview_split_state).post(api_preview_split_set),
        )
        .route("/api/detached/playback", post(api_detached_playback))
        .route(
            "/api/detached/playback_status",
            get(api_detached_playback_status),
        )
        .route("/api/detached/toggle", post(api_detached_toggle))
        .route("/api/preview/surface", post(api_preview_surface))
        .route("/api/host_window", post(api_host_window))
        .route("/api/sys_metrics", get(api_sys_metrics))
        .route("/api/telemetry", post(api_telemetry))
        .route("/api/u07/run_core_parity", post(api_u07_run_core_parity))
        .route("/api/u07/write_artifact", post(api_u07_write_artifact))
        .route("/api/u07/capture_detached_png", post(api_u07_capture_detached_png))
        .route("/api/u07/export_human_check", post(api_u07_export_human_check))
        .route("/api/render/local", post(api_render_local))
        .route("/api/render/verify", post(api_render_verify))
        .route("/api/render/status", get(api_render_status))
        .route("/api/render/cancel", post(api_render_cancel))
        .route("/api/render/reveal", post(api_render_reveal))
        .route("/api/render/play", post(api_render_play))
        .route("/api/export/select_folder", post(api_export_select_folder))
        .route("/api/u08/run_chorus_e2e", post(api_u08_run_chorus_e2e))
        .route("/api/u08/export_human_check", post(api_u08_export_human_check))
        .route("/api/shorts/transform", post(api_shorts_transform))
        .route("/api/shorts/audio-mix", post(api_shorts_audio_mix))
        .route("/api/shorts/subtitle-check", post(api_shorts_subtitle_check))
        .route("/api/u11/run_shorts_e2e", post(api_u11_run_shorts_e2e))
        .route("/api/u11/export_human_check", post(api_u11_export_human_check))
        .route("/api/review/state", get(api_review_state))
        .route("/api/review/load_pack", post(api_review_load_pack))
        .route("/api/review/solve", post(api_review_solve))
        .route("/api/review/preview_diff", post(api_review_preview_diff))
        .route("/api/review/decision", post(api_review_decision))
        .route("/api/review/reject_branch", post(api_review_reject_branch))
        .route("/api/review/apply", post(api_review_apply))
        .route("/api/review/recompare", post(api_review_recompare))
        .route("/api/u10/run_e2e", post(api_u10_run_e2e))
        .route("/api/u10/export_human_check", post(api_u10_export_human_check))
        .route("/api/u12/export_human_check", post(api_u12_export_human_check))
        .route("/api/u12/level2_matrix", get(api_u12_level2_matrix))
        .route("/api/heartbeat", post(api_heartbeat))
        .route("/api/autorun_done", post(api_autorun_done))
        .route("/api/quit", post(api_quit))
        .route("/ws/detached", get(ws_detached))
        .with_state(state)
}

pub fn is_safe_relative_path(rel: &str) -> bool {
    let p = Path::new(rel);
    if p.is_absolute() {
        return false;
    }
    !p.components()
        .any(|c| matches!(c, std::path::Component::ParentDir | std::path::Component::RootDir | std::path::Component::Prefix(_)))
}

pub fn content_type_for_path(path: &Path) -> &'static str {
    match path.extension().and_then(|s| s.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "webm" => "video/webm",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "ogg" | "opus" => "audio/ogg",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => "application/octet-stream",
    }
}

include!(concat!(env!("OUT_DIR"), "/embedded_web.rs"));

fn embedded_web_file(rel: &str) -> Option<&'static [u8]> {
    EMBEDDED_WEB
        .iter()
        .find(|(name, _)| *name == rel)
        .map(|(_, bytes)| *bytes)
}

async fn serve_index(State(state): State<Arc<ServerState>>) -> Response {
    serve_static_file(&state.config.dist_dir.join("index.html"), "index.html")
}

async fn serve_dist_asset(
    State(state): State<Arc<ServerState>>,
    AxumPath(path): AxumPath<String>,
) -> Response {
    let clean = path.trim_start_matches('/');
    if !is_safe_relative_path(clean) {
        return (StatusCode::BAD_REQUEST, "invalid path").into_response();
    }
    let rel = format!("assets/{clean}");
    serve_static_file(&state.config.dist_dir.join("assets").join(clean), &rel)
}

fn serve_static_file(path: &Path, embedded_rel: &str) -> Response {
    let bytes = fs::read(path)
        .ok()
        .or_else(|| embedded_web_file(embedded_rel).map(|b| b.to_vec()));
    match bytes {
        Some(bytes) => {
            let mut headers = HeaderMap::new();
            headers.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static(content_type_for_path(path)),
            );
            headers.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("no-store, must-revalidate"),
            );
            (StatusCode::OK, headers, bytes).into_response()
        }
        None => (StatusCode::NOT_FOUND, format!("missing {}", path.display())).into_response(),
    }
}

async fn serve_media_range(
    State(state): State<Arc<ServerState>>,
    AxumPath(rel): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    state.touch_activity();
    let clean = rel.trim_start_matches('/');
    if !is_safe_relative_path(clean) {
        return (StatusCode::BAD_REQUEST, "invalid media path").into_response();
    }
    let host_media_root = state
        .host
        .lock()
        .ok()
        .and_then(|host| host.media_root.clone());
    let mut candidates = Vec::new();
    if let Some(ref mr) = host_media_root {
        candidates.push(mr.join(clean));
    }
    if let Some(ref mr) = state.config.media_root {
        candidates.push(mr.join(clean));
    }
    if let Some(ref md) = state.config.manifest_dir {
        candidates.push(md.join(clean));
    }
    candidates.push(state.config.cache_dir.join(clean));
    let Some(file_path) = candidates.into_iter().find(|p| p.exists()) else {
        return (StatusCode::NOT_FOUND, "media not found").into_response();
    };
    let Ok(mut file) = File::open(&file_path) else {
        return (StatusCode::NOT_FOUND, "cannot open media").into_response();
    };
    let Ok(meta) = file.metadata() else {
        return (StatusCode::INTERNAL_SERVER_ERROR, "metadata").into_response();
    };
    let total = meta.len();
    let ctype = content_type_for_path(&file_path);

    if let Some(range_val) = headers.get(header::RANGE).and_then(|v| v.to_str().ok())
        && let Some(spec) = range_val.strip_prefix("bytes=")
    {
        let parts: Vec<&str> = spec.split('-').collect();
        if parts.len() == 2 {
            let start = parts[0].parse::<u64>().unwrap_or(0);
            let end = if parts[1].is_empty() {
                total.saturating_sub(1)
            } else {
                parts[1]
                    .parse::<u64>()
                    .unwrap_or(total.saturating_sub(1))
                    .min(total.saturating_sub(1))
            };
            if start <= end && end < total {
                let len = (end - start + 1) as usize;
                let mut buf = vec![0u8; len];
                if file.seek(SeekFrom::Start(start)).is_ok() && file.read_exact(&mut buf).is_ok() {
                    let mut resp_headers = HeaderMap::new();
                    resp_headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(ctype));
                    resp_headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
                    if let Ok(cr) =
                        HeaderValue::from_str(&format!("bytes {start}-{end}/{total}"))
                    {
                        resp_headers.insert(header::CONTENT_RANGE, cr);
                    }
                    return (StatusCode::PARTIAL_CONTENT, resp_headers, buf).into_response();
                }
            }
        }
    }

    let mut all = Vec::new();
    let _ = file.read_to_end(&mut all);
    let mut resp_headers = HeaderMap::new();
    resp_headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(ctype));
    resp_headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    (StatusCode::OK, resp_headers, all).into_response()
}

#[derive(Serialize)]
struct BootstrapResp {
    project: Project,
    view_state: SessionViewState,
    hashes: FourStateHashes,
    canvas: CanvasSpec,
    fps_float: f64,
    dirty: bool,
    can_undo: bool,
    can_redo: bool,
    branch_slots: Vec<PreviewBranchSlot>,
    open_report: Option<StoreOpenReport>,
    pre_render_gate: PreRenderStatusDto,
    media_scan: Vec<MediaScanEntry>,
    surface_mode: String,
    detached_visible: bool,
    scrub_cache_enabled: bool,
    keymap_raw: Option<serde_json::Value>,
    pending_human_checks: Vec<PendingHumanCheckItem>,
    u08_human_checks: Vec<U08HumanCheckItemDto>,
    u10_human_checks: Vec<U10HumanCheckItemDto>,
    u11_human_checks: Vec<U11HumanCheckItemDto>,
    u12_human_checks: Vec<U12HumanCheckItemDto>,
    review_state: ReviewStateDto,
    render_status: RenderJobStatusDto,
    autorun: String,
    out_dir: String,
    machine_tag: String,
    cold_runs: u32,
    warm_runs: u32,
    measure_uncached_scrub: bool,
}

fn default_human_checks() -> Vec<PendingHumanCheckItem> {
    vec![
        PendingHumanCheckItem {
            id: "H-01".into(),
            title: "리타임·립싱크 보컬/안무 인지 정합성 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        PendingHumanCheckItem {
            id: "H-02".into(),
            title: "다해상도 실창 가독성 및 90% Safe Area 여백 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        PendingHumanCheckItem {
            id: "H-03".into(),
            title: "실제 편집 작업 중 키보드/마우스 조작감 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
        PendingHumanCheckItem {
            id: "H-04".into(),
            title: "Shorts/MV 다화면 종횡비 크롭·레터박스 정책 확인".into(),
            status: "PENDING_HUMAN_CHECK".into(),
        },
    ]
}

/// Fingerprint for cached bootstrap media scans. Includes project asset identity
/// and cheap file metadata (len + mtime) so changed/removed files still rescan.
fn media_scan_fingerprint(project: &Project, media_root: Option<&Path>) -> String {
    let Some(root) = media_root else {
        return "no-root".to_string();
    };
    let mut key = String::new();
    key.push_str(&root.to_string_lossy());
    for a in &project.assets {
        key.push('|');
        key.push_str(&a.asset_id);
        key.push(':');
        key.push_str(&a.rel_path);
        key.push(':');
        key.push_str(&a.content_sha256);
        key.push(':');
        key.push_str(&format!("{:?}", a.media_kind));
        key.push(':');
        key.push_str(&format!("{:?}", a.pool_status));
        match resolve_safe_media_path(root, &a.rel_path) {
            Ok(path) => match fs::metadata(&path) {
                Ok(meta) => {
                    let mtime_ns = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_nanos())
                        .unwrap_or(0);
                    key.push_str(&format!(":{}:{}", meta.len(), mtime_ns));
                }
                Err(_) => key.push_str(":missing"),
            },
            Err(_) => key.push_str(":invalid"),
        }
    }
    key
}

fn cached_media_scan_with_cache(
    cache_slot: &Mutex<Option<(String, Vec<MediaScanEntry>)>>,
    project: &Project,
    media_root: Option<&Path>,
) -> Vec<MediaScanEntry> {
    let key = media_scan_fingerprint(project, media_root);
    let Ok(mut cache) = cache_slot.lock() else {
        return Vec::new();
    };
    if let Some((cached_key, entries)) = cache.as_ref()
        && *cached_key == key
    {
        return entries.clone();
    }
    let entries = match media_root {
        Some(root) => {
            let mut scanned = project.clone();
            match scan_project_media_on_disk(&mut scanned, root) {
                Ok(entries) => entries,
                Err(_) => return Vec::new(),
            }
        }
        None => Vec::new(),
    };
    if entries.iter().any(|entry| entry.warning.is_some()) {
        return entries;
    }
    *cache = Some((key, entries.clone()));
    entries
}

fn cached_media_scan(
    state: &ServerState,
    project: &Project,
    media_root: Option<&Path>,
) -> Vec<MediaScanEntry> {
    cached_media_scan_with_cache(&state.media_scan_cache, project, media_root)
}

fn build_bootstrap_payload(state: &ServerState) -> Result<BootstrapResp, String> {
    let (
        project,
        view_state,
        hashes,
        canvas,
        fps_float,
        dirty,
        can_undo,
        can_redo,
        branch_slots,
        open_report,
        pre_render_gate,
        review_state,
        media_root,
    ) = {
        let mut host = state.host.lock().map_err(|_| "host lock".to_string())?;
        sync_workflow_cuts_to_timeline(&mut host)
            .map_err(|e| format!("workflow timeline reconcile failed: {e}"))?;
        let pre_render_gate = host.pre_render_status();
        let project = host.session.project().clone();
        let view_state = host.session.view_state().clone();
        let hashes = host
            .session
            .four_state_hashes_cached()
            .map_err(|e| e.to_string())?;
        let canvas = project_canvas(&project);
        let fps_float = fps_to_f64(project.timeline.sequence.fps);
        let dirty = host.is_dirty();
        let can_undo = !host.session.undo_stack().is_empty();
        let can_redo = !host.session.redo_stack().is_empty();
        let branch_slots = host.preview_branch_slots();
        let open_report = host.open_report.clone();
        let review_preview = host.resolved_preview(None, None);
        let review_state = build_review_state_dto(
            &host.session,
            &host.review_sidecar,
            branch_slots.clone(),
            review_preview.preview_warning,
        );
        let media_root = host.media_root.clone();
        (
            project,
            view_state,
            hashes,
            canvas,
            fps_float,
            dirty,
            can_undo,
            can_redo,
            branch_slots,
            open_report,
            pre_render_gate,
            review_state,
            media_root,
        )
    };
    // Run/cached media scan outside the host lock so bootstrap polling never
    // blocks an in-flight edit commit on the same mutex.
    let media_scan = cached_media_scan(state, &project, media_root.as_deref());

    let keymap_path = state.resolved_keymap_path();
    let keymap_raw = fs::read(&keymap_path)
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok());

    let out_dir = server_out_dir(&state);

    let render_status = state
        .render_job
        .lock()
        .map(|g| g.snapshot())
        .unwrap_or_default();

    Ok(BootstrapResp {
        project,
        view_state,
        hashes,
        canvas,
        fps_float,
        dirty,
        can_undo,
        can_redo,
        branch_slots,
        open_report,
        pre_render_gate,
        media_scan,
        surface_mode: state.current_surface_mode(),
        detached_visible: state.detached_visible.load(Ordering::Acquire),
        scrub_cache_enabled: state.compositor.decoders.scrub_cache_enabled(),
        keymap_raw,
        pending_human_checks: default_human_checks(),
        u08_human_checks: default_u08_human_checks(),
        u10_human_checks: default_u10_human_checks(),
        u11_human_checks: default_u11_human_checks(),
        u12_human_checks: all_23_human_checks(),
        review_state,
        render_status,
        autorun: state.config.autorun.clone(),
        out_dir: out_dir.display().to_string(),
        machine_tag: state.config.machine_tag.clone(),
        cold_runs: state.config.cold_runs,
        warm_runs: state.config.warm_runs,
        measure_uncached_scrub: state.config.measure_uncached_scrub,
    })
}

async fn api_bootstrap(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<BootstrapResp>, (StatusCode, String)> {
    state.touch_activity();
    build_bootstrap_payload(&state)
        .map(Json)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))
}

#[derive(Deserialize)]
struct OpenProjectReq {
    path: String,
}

async fn api_project_open(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<OpenProjectReq>,
) -> Result<Json<BootstrapResp>, (StatusCode, String)> {
    state.touch_activity();
    {
        let mut host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        host.open_project_json_in_session(Path::new(&req.path), &state.config.cache_dir)
            .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
        let extra = state.extra_proxy_roots(host.media_root.as_deref(), host.project_root.as_deref());
        state.register_project_decoders(
            host.session.project(),
            host.media_root.as_deref(),
            &extra,
        );
        swap_audio_player_for_project(
            &state.audio_player,
            &state.audio_preview_source,
            host.session.project(),
            host.media_root.as_deref(),
            &state.config.cache_dir,
        );
        state.clear_transient_caches();
        sanitize_title_plate_for_project(&mut host);
        crate::title_plate_host::sync_title_plate_layer(
            &host.title_plate,
            &state.compositor.title_plate_layer,
        );
        state.proxy_manager.on_settings_changed();
        state.proxy_manager.wake();
    }
    build_bootstrap_payload(&state)
        .map(Json)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))
}

#[derive(Serialize)]
struct SaveResp {
    ok: bool,
    generation: u64,
    snapshot_path: String,
    dirty: bool,
}

async fn api_project_save(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<SaveResp>, (StatusCode, String)> {
    state.touch_activity();
    let resp = {
        let mut host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        let meta = host
            .save_generation()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
        host.workflow_sidecar
            .save_atomic(host.store_dir.as_deref())
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
        host.wedding_sidecar
            .save_atomic(host.store_dir.as_deref())
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
        if !host.title_plate.plates.is_empty() {
            host.title_plate
                .save_atomic(host.store_dir.as_deref())
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
            crate::title_plate_host::mirror_title_plate_sidecar(
                host.store_dir.as_deref(),
                host.project_root.as_deref(),
                &host.session.project().project_id,
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
        }
        SaveResp {
            ok: true,
            generation: meta.generation,
            snapshot_path: meta.snapshot_path,
            dirty: host.is_dirty(),
        }
    };
    prewarm_workflow_cut_thumbnails(&state).await;
    Ok(Json(resp))
}

#[derive(Deserialize)]
struct LoadSpecimenReq {
    kind: String, // mv_v0 | shorts_v0 | tl400 | tl500
}

async fn api_load_specimen(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<LoadSpecimenReq>,
) -> Result<Json<BootstrapResp>, (StatusCode, String)> {
    state.touch_activity();
    let proj_path = match req.kind.as_str() {
        "mv_v0" => PathBuf::from("fixtures/synthetic/exchange/mv_v0.project.json"),
        "shorts_v0" | "shorts" => PathBuf::from("fixtures/synthetic/exchange/shorts.project.json"),
        "tl400" => {
            let (Some(md), Some(m)) = (&state.config.manifest_dir, &state.manifest) else {
                return Err((StatusCode::BAD_REQUEST, "no tl400 manifest configured".into()));
            };
            md.join(&m.tl400_project_rel_path)
        }
        "tl500" => {
            let (Some(md), Some(m)) = (&state.config.manifest_dir, &state.manifest) else {
                return Err((StatusCode::BAD_REQUEST, "no tl500 manifest configured".into()));
            };
            md.join(&m.tl500_project_rel_path)
        }
        other => {
            return Err((StatusCode::BAD_REQUEST, format!("unknown specimen {other}")));
        }
    };
    let raw = fs::read(&proj_path)
        .map_err(|e| (StatusCode::BAD_REQUEST, format!("read {}: {e}", proj_path.display())))?;
    let project: Project =
        serde_json::from_slice(&raw).map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    {
        let mut host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        host.load_project_value(project, &state.config.cache_dir)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
        let extra = state.extra_proxy_roots(host.media_root.as_deref(), host.project_root.as_deref());
        state.register_project_decoders(
            host.session.project(),
            host.media_root.as_deref(),
            &extra,
        );
        swap_audio_player_for_project(
            &state.audio_player,
            &state.audio_preview_source,
            host.session.project(),
            host.media_root.as_deref(),
            &state.config.cache_dir,
        );
        state.clear_transient_caches();
        sanitize_title_plate_for_project(&mut host);
        crate::title_plate_host::sync_title_plate_layer(
            &host.title_plate,
            &state.compositor.title_plate_layer,
        );
        state.proxy_manager.on_settings_changed();
        state.proxy_manager.wake();
    }
    build_bootstrap_payload(&state)
        .map(Json)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))
}

#[derive(Deserialize)]
struct IntentReq {
    intent: Option<SessionViewIntent>,
    seek_frame: Option<i64>,
    epoch: Option<u64>,
}

#[derive(Serialize)]
struct IntentResp {
    ok: bool,
    stale_rejected: bool,
    view_state: Option<SessionViewState>,
}

#[derive(Serialize)]
struct RangeEditHttpResp {
    ok: bool,
    project: Project,
    view_state: SessionViewState,
    hashes: FourStateHashes,
    dirty: bool,
    can_undo: bool,
    can_redo: bool,
    pre_render_gate: PreRenderStatusDto,
    applied: Vec<String>,
    clipboard: Option<Vec<RangeClipboardClip>>,
    effect_recipes: Vec<RangeEffectAssignment>,
    export_range: Option<RangeExportInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    multi_mouse: Option<MultiMousePlan>,
}

#[derive(Deserialize)]
struct RangeEditHttpReq {
    #[serde(flatten)]
    req: RangeEditReq,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_range_edit(
    State(state): State<Arc<ServerState>>,
    Json(http_req): Json<RangeEditHttpReq>,
) -> Result<Json<RangeEditHttpResp>, (StatusCode, String)> {
    let req = http_req.req;
    state.touch_activity();
    state.touch_edit_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let res: RangeEditResult = execute_range_edit(&mut host, &req)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let multi_mouse = build_plan(
        http_req.multi_mouse.as_ref(),
        actions_from_applied(&res.applied, &[]),
    );
    if host.session.project().timeline.sequence.kind == SequenceKind::Shorts {
        swap_audio_player_for_project(
            &state.audio_player,
            &state.audio_preview_source,
            host.session.project(),
            host.media_root.as_deref(),
            &state.config.cache_dir,
        );
        state.proxy_manager.on_settings_changed();
        state.proxy_manager.wake();
    }
    schedule_audio_refresh(&state);
    let hashes = host
        .session
        .four_state_hashes_cached()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(RangeEditHttpResp {
        ok: true,
        project: host.session.project().clone(),
        view_state: host.session.view_state().clone(),
        hashes,
        dirty: host.is_dirty(),
        can_undo: !host.session.undo_stack().is_empty(),
        can_redo: !host.session.redo_stack().is_empty(),
        pre_render_gate: host.pre_render_status(),
        applied: res.applied,
        clipboard: res.clipboard,
        effect_recipes: res.effect_recipes,
        export_range: res.export_range,
        multi_mouse,
    }))
}

#[derive(Serialize)]
struct SelectionEditHttpResp {
    ok: bool,
    project: Project,
    view_state: SessionViewState,
    hashes: FourStateHashes,
    dirty: bool,
    can_undo: bool,
    can_redo: bool,
    pre_render_gate: PreRenderStatusDto,
    applied: Vec<String>,
    selected_clip_ids: Vec<String>,
    new_clip_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    multi_mouse: Option<MultiMousePlan>,
}

#[derive(Deserialize)]
struct SelectionEditHttpReq {
    #[serde(flatten)]
    req: SelectionEditReq,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_selection_edit(
    State(state): State<Arc<ServerState>>,
    Json(http_req): Json<SelectionEditHttpReq>,
) -> Result<Json<SelectionEditHttpResp>, (StatusCode, String)> {
    let req = http_req.req;
    state.touch_activity();
    state.touch_edit_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let res = execute_selection_edit(&mut host, &req)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let multi_mouse = build_plan(
        http_req.multi_mouse.as_ref(),
        actions_from_applied(&res.applied, &res.new_clip_ids),
    );
    if host.session.project().timeline.sequence.kind == SequenceKind::Shorts {
        swap_audio_player_for_project(
            &state.audio_player,
            &state.audio_preview_source,
            host.session.project(),
            host.media_root.as_deref(),
            &state.config.cache_dir,
        );
        state.proxy_manager.on_settings_changed();
        state.proxy_manager.wake();
    }
    schedule_audio_refresh(&state);
    let hashes = host
        .session
        .four_state_hashes_cached()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(SelectionEditHttpResp {
        ok: true,
        project: host.session.project().clone(),
        view_state: host.session.view_state().clone(),
        hashes,
        dirty: host.is_dirty(),
        can_undo: !host.session.undo_stack().is_empty(),
        can_redo: !host.session.redo_stack().is_empty(),
        pre_render_gate: host.pre_render_status(),
        applied: res.applied,
        selected_clip_ids: res.selected_clip_ids,
        new_clip_ids: res.new_clip_ids,
        multi_mouse,
    }))
}

#[derive(Serialize)]
struct AudioDetachHttpResp {
    ok: bool,
    project: Project,
    view_state: SessionViewState,
    hashes: FourStateHashes,
    dirty: bool,
    can_undo: bool,
    can_redo: bool,
    pre_render_gate: PreRenderStatusDto,
    applied: Vec<String>,
    selected_clip_ids: Vec<String>,
    new_clip_ids: Vec<String>,
    removed_clip_ids: Vec<String>,
    pairs: Vec<crate::audio_detach_host::DetachedPairInfo>,
}

async fn api_visualizer_analyze(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<VisualizerRenderRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    state.touch_activity();
    let (project, media_root, project_root) = {
        let host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        (
            host.session.project().clone(),
            host.media_root.clone(),
            host.project_root.clone(),
        )
    };
    let options = req.resolved_options();
    let bar_count = options.bar_count;
    let req_for_task = req.clone();
    let analysis = tokio::task::spawn_blocking(move || {
        analyze_for_project(
            &project,
            media_root.as_deref(),
            project_root.as_deref(),
            req_for_task.asset_id.as_deref(),
            req_for_task.clip_id.as_deref(),
            bar_count,
        )
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("visualizer analyze task: {e}")))?
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    Ok(Json(serde_json::json!({
        "ok": true,
        "analysis": analysis,
        "options": options,
        "text": format!(
            "{} BPM · 비트 {}개 · 분석 프레임 {}개 · {}ms",
            analysis.bpm.round() as i64,
            analysis.beat_count,
            analysis.frame_count,
            analysis.total_ms.round() as i64
        ),
    })))
}

fn visualizer_outcome_error(outcome: CommandOutcome) -> String {
    match outcome {
        CommandOutcome::Committed { .. } => String::new(),
        CommandOutcome::Rejected { diagnostics, .. } => diagnostics
            .first()
            .map(|d| format!("{}", d.diagnostic.primary_code.as_str()))
            .unwrap_or_else(|| "REJECTED".into()),
        CommandOutcome::ReviewPending { reason, .. } => format!("review pending: {reason:?}"),
    }
}

async fn api_visualizer_render(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<VisualizerRenderRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    state.touch_activity();
    state.touch_edit_activity();
    let (project, media_root, project_root) = {
        let host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        (
            host.session.project().clone(),
            host.media_root.clone(),
            host.project_root.clone(),
        )
    };
    let cache_dir = state.config.cache_dir.clone();
    let req_for_task = req.clone();
    let project_task = project.clone();
    let media_root_task = media_root.clone();
    let project_root_task = project_root.clone();
    let artifact = tokio::task::spawn_blocking(move || {
        render_clip(
            &project_task,
            media_root_task.as_deref(),
            project_root_task.as_deref(),
            &cache_dir,
            &req_for_task,
        )
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("visualizer render task: {e}")))?
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let _ = write_analysis_sidecar(&artifact);

    let add_to_timeline = req.add_to_timeline.unwrap_or(true);
    let mut new_asset_id: Option<String> = None;
    let mut clip_id: Option<String> = None;
    let mut track_id: Option<String> = None;
    let mut applied: Vec<String> = Vec::new();
    let mut project_after = project.clone();
    let mut view_after = None;
    let mut hashes = None;
    let mut dirty = false;
    let mut can_undo = false;
    let mut can_redo = false;
    let mut pre_render_gate = None;

    if add_to_timeline {
        let mut host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        let imported = host
            .import_media_files_with_role_hints(
                &[artifact.out_path.clone()],
                &HashMap::new(),
                &state.config.cache_dir,
            )
            .map_err(|e| (StatusCode::BAD_REQUEST, format!("visualizer import: {e}")))?;
        let asset = imported
            .assets
            .first()
            .cloned()
            .or_else(|| {
                let file_name = Path::new(&artifact.out_path)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("");
                host.session
                    .project()
                    .assets
                    .iter()
                    .find(|a| a.rel_path.ends_with(file_name))
                    .cloned()
            })
            .ok_or_else(|| {
                (
                    StatusCode::BAD_REQUEST,
                    "visualizer import produced no asset".to_string(),
                )
            })?;
        let asset_id = asset.asset_id.clone();
        new_asset_id = Some(asset_id.clone());
        applied.push(format!("visualizer_asset:{asset_id}"));

        let (maybe_track, tid) = ensure_visualizer_track(host.session.project());
        if let Some(track) = maybe_track {
            let outcome = host
                .commit_manual(ManualCommand::AddTrack { track })
                .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
            let err = visualizer_outcome_error(outcome);
            if !err.is_empty() {
                return Err((StatusCode::BAD_REQUEST, format!("visualizer AddTrack: {err}")));
            }
            applied.push(format!("add_track:{tid}"));
        }
        let fps = host.session.project().timeline.sequence.fps;
        let target_frames = host.session.project().timeline.sequence.target_duration.num.max(1);
        let fps_f = fps.num as f64 / fps.den.max(1) as f64;
        let start_frame = artifact.timeline_start_frame.min(target_frames - 1).max(0);
        let mut dur_frames = ((artifact.duration_sec * fps_f).round() as i64).max(1);
        if start_frame + dur_frames > target_frames {
            dur_frames = (target_frames - start_frame).max(1);
        }
        let mut candidate_id = format!("clp_vis_{}", &artifact.webm_sha256[..8]);
        let mut n = 1u32;
        while host
            .session
            .project()
            .timeline
            .clips
            .iter()
            .any(|c| c.clip_id == candidate_id)
        {
            n += 1;
            candidate_id = format!("clp_vis_{}_{n}", &artifact.webm_sha256[..8]);
        }
        let cmd = ManualCommand::InsertClip {
            track_id: tid.clone(),
            at_time: frames_t(start_frame, fps),
            asset_id: asset_id.clone(),
            src_range: montacut_ir::time::TimeRange {
                start: frames_t(0, fps),
                end: frames_t(dur_frames, fps),
            },
            new_clip_id: candidate_id.clone(),
            role_hint: Some(overlay_role_hint()),
            ripple_override: Some(false),
        };
        let outcome = host
            .commit_manual(cmd)
            .map_err(|e| (StatusCode::BAD_REQUEST, format!("visualizer InsertClip: {e}")))?;
        let err = visualizer_outcome_error(outcome);
        if !err.is_empty() {
            return Err((StatusCode::BAD_REQUEST, format!("visualizer InsertClip: {err}")));
        }
        applied.push(format!("insert_clip:{candidate_id}"));
        clip_id = Some(candidate_id);
        track_id = Some(tid);
        project_after = host.session.project().clone();
        view_after = Some(host.session.view_state().clone());
        hashes = host.session.four_state_hashes_cached().ok();
        dirty = host.is_dirty();
        can_undo = !host.session.undo_stack().is_empty();
        can_redo = !host.session.redo_stack().is_empty();
        pre_render_gate = Some(host.pre_render_status());
        let extra = state.extra_proxy_roots(host.media_root.as_deref(), host.project_root.as_deref());
        state.register_project_decoders(
            host.session.project(),
            host.media_root.as_deref(),
            &extra,
        );
        if host.session.project().timeline.sequence.kind == SequenceKind::Shorts {
            swap_audio_player_for_project(
                &state.audio_player,
                &state.audio_preview_source,
                host.session.project(),
                host.media_root.as_deref(),
                &state.config.cache_dir,
            );
        }
        schedule_audio_refresh(&state);
    }

    let multi_mouse = req
        .multi_mouse
        .as_ref()
        .and_then(|value| build_plan(Some(value), Vec::new()));

    Ok(Json(serde_json::json!({
        "ok": true,
        "source_asset_id": artifact.asset_id,
        "new_asset_id": new_asset_id,
        "clip_id": clip_id,
        "track_id": track_id,
        "rel_path": Path::new(&artifact.out_path)
            .strip_prefix(media_root.as_deref().unwrap_or(Path::new("")))
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_else(|_| artifact.out_path.clone()),
        "out_path": artifact.out_path,
        "webm_sha256": artifact.webm_sha256,
        "webm_bytes": artifact.webm_bytes,
        "width": artifact.width,
        "height": artifact.height,
        "fps": artifact.fps,
        "frame_count": artifact.frame_count,
        "duration_sec": artifact.duration_sec,
        "timeline_start_frame": artifact.timeline_start_frame,
        "audio_start_sec": artifact.audio_start_sec,
        "style": artifact.style,
        "bar_count": artifact.bar_count,
        "options": artifact.options,
        "algorithm": artifact.algorithm,
        "bpm": artifact.analysis.bpm,
        "beat_count": artifact.analysis.beat_count,
        "shares": artifact.analysis.shares,
        "analysis_ms": artifact.analysis_ms,
        "render_ms": artifact.render_ms,
        "encode_ms": artifact.encode_ms,
        "total_ms": artifact.total_ms,
        "applied": applied,
        "recipe": req,
        "project": project_after,
        "view_state": view_after,
        "hashes": hashes,
        "dirty": dirty,
        "can_undo": can_undo,
        "can_redo": can_redo,
        "pre_render_gate": pre_render_gate,
        "multi_mouse": multi_mouse,
    })))
}

async fn api_audio_preview_wav(
    State(state): State<Arc<ServerState>>,
) -> Result<Response, (StatusCode, String)> {
    state.touch_activity();
    let (project, media_root) = {
        let host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        (host.session.project().clone(), host.media_root.clone())
    };
    let Some(wav) = resolve_preview_audio_wav(
        &project,
        media_root.as_deref(),
        &state.config.cache_dir,
    ) else {
        return Err((StatusCode::NOT_FOUND, "no preview audio".into()));
    };
    let bytes = tokio::fs::read(&wav)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("read preview wav: {e}")))?;
    Ok(([(header::CONTENT_TYPE, "audio/wav")], bytes).into_response())
}

#[derive(Serialize)]
struct BeatAnalyzeHttpResp {
    ok: bool,
    analysis: BeatAnalysis,
}

async fn api_beat_analyze(
    State(state): State<Arc<ServerState>>,
    Json(mut req): Json<BeatEditRequest>,
) -> Result<Json<BeatAnalyzeHttpResp>, (StatusCode, String)> {
    state.touch_activity();
    req.operations = vec![BeatEditOperation::Analyze];
    let (project, media_root, project_root) = {
        let host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        (
            host.session.project().clone(),
            host.media_root.clone(),
            host.project_root.clone(),
        )
    };
    let analysis = tokio::task::spawn_blocking(move || {
        crate::beat_host::analyze_request_for_project(
            &project,
            media_root.as_deref(),
            project_root.as_deref(),
            &req,
        )
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("beat analyze task: {e}")))?
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    Ok(Json(BeatAnalyzeHttpResp { ok: true, analysis }))
}

#[derive(Serialize)]
struct BeatPlanHttpResp {
    ok: bool,
    analysis: BeatAnalysis,
    plan: BeatCutPlan,
}

async fn api_beat_plan(
    State(state): State<Arc<ServerState>>,
    Json(mut req): Json<BeatEditRequest>,
) -> Result<Json<BeatPlanHttpResp>, (StatusCode, String)> {
    state.touch_activity();
    if req.operations.is_empty() {
        req.operations = vec![
            BeatEditOperation::Analyze,
            BeatEditOperation::Plan {
                beat_sync: None,
                energy_strength: None,
                min_clip_sec: None,
                max_clip_sec: None,
                base_clip_sec: None,
            },
        ];
    } else if !req
        .operations
        .iter()
        .any(|op| matches!(op, BeatEditOperation::Analyze))
    {
        req.operations.insert(0, BeatEditOperation::Analyze);
    }
    let (project, media_root, project_root) = {
        let host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        (
            host.session.project().clone(),
            host.media_root.clone(),
            host.project_root.clone(),
        )
    };
    let (analysis, plan) = tokio::task::spawn_blocking(move || {
        crate::beat_host::plan_beat_request_for_project(
            &project,
            media_root.as_deref(),
            project_root.as_deref(),
            &req,
        )
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("beat plan task: {e}")))?
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    Ok(Json(BeatPlanHttpResp { ok: true, analysis, plan }))
}

#[derive(Serialize)]
struct BeatEditHttpResp {
    ok: bool,
    project: Project,
    view_state: SessionViewState,
    hashes: FourStateHashes,
    dirty: bool,
    can_undo: bool,
    can_redo: bool,
    pre_render_gate: PreRenderStatusDto,
    applied: Vec<String>,
    analysis: Option<BeatAnalysis>,
    plan: Option<BeatCutPlan>,
    markers_added: usize,
    markers_removed: usize,
    new_clip_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    multi_mouse: Option<MultiMousePlan>,
}

#[derive(Deserialize)]
struct BeatEditHttpReq {
    #[serde(flatten)]
    req: BeatEditRequest,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_beat_edit(
    State(state): State<Arc<ServerState>>,
    Json(http_req): Json<BeatEditHttpReq>,
) -> Result<Json<BeatEditHttpResp>, (StatusCode, String)> {
    let req = http_req.req;
    state.touch_activity();
    state.touch_edit_activity();
    let mut analysis_attempt = 0usize;
    let (analysis, mut host) = loop {
        analysis_attempt += 1;
        let (project, snapshot_rev, media_root, project_root) = {
            let host = state
                .host
                .lock()
                .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
            (
                host.session.project().clone(),
                host.session.project().current_rev,
                host.media_root.clone(),
                host.project_root.clone(),
            )
        };
        let req_for_analysis = req.clone();
        let analysis = tokio::task::spawn_blocking(move || {
            crate::beat_host::analyze_request_for_project(
                &project,
                media_root.as_deref(),
                project_root.as_deref(),
                &req_for_analysis,
            )
        })
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("beat edit analyze task: {e}")))?
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
        let host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        if host.session.project().current_rev == snapshot_rev || analysis_attempt >= 3 {
            break (analysis, host);
        }
    };
    let res = execute_beat_edit_with_analysis(&mut host, &req, Some(analysis))
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let multi_mouse = build_plan(
        http_req.multi_mouse.as_ref(),
        actions_from_applied(&res.applied, &res.new_clip_ids),
    );
    if !res.new_clip_ids.is_empty() {
        if host.session.project().timeline.sequence.kind == SequenceKind::Shorts {
            swap_audio_player_for_project(
                &state.audio_player,
                &state.audio_preview_source,
                host.session.project(),
                host.media_root.as_deref(),
                &state.config.cache_dir,
            );
            state.proxy_manager.on_settings_changed();
            state.proxy_manager.wake();
        }
        schedule_audio_refresh(&state);
    }
    let hashes = host
        .session
        .four_state_hashes_cached()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(BeatEditHttpResp {
        ok: true,
        project: host.session.project().clone(),
        view_state: host.session.view_state().clone(),
        hashes,
        dirty: host.is_dirty(),
        can_undo: !host.session.undo_stack().is_empty(),
        can_redo: !host.session.redo_stack().is_empty(),
        pre_render_gate: host.pre_render_status(),
        applied: res.applied,
        analysis: res.analysis,
        plan: res.plan,
        markers_added: res.markers_added,
        markers_removed: res.markers_removed,
        new_clip_ids: res.new_clip_ids,
        multi_mouse,
    }))
}

async fn api_audio_detach(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<AudioDetachReq>,
) -> Result<Json<AudioDetachHttpResp>, (StatusCode, String)> {
    state.touch_activity();
    state.touch_edit_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let res = execute_audio_detach(&mut host, &req)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    if host.session.project().timeline.sequence.kind == SequenceKind::Shorts {
        swap_audio_player_for_project(
            &state.audio_player,
            &state.audio_preview_source,
            host.session.project(),
            host.media_root.as_deref(),
            &state.config.cache_dir,
        );
        state.proxy_manager.on_settings_changed();
        state.proxy_manager.wake();
    }
    schedule_audio_refresh(&state);
    let hashes = host
        .session
        .four_state_hashes_cached()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(AudioDetachHttpResp {
        ok: true,
        project: host.session.project().clone(),
        view_state: host.session.view_state().clone(),
        hashes,
        dirty: host.is_dirty(),
        can_undo: !host.session.undo_stack().is_empty(),
        can_redo: !host.session.redo_stack().is_empty(),
        pre_render_gate: host.pre_render_status(),
        applied: res.applied,
        selected_clip_ids: res.selected_clip_ids,
        new_clip_ids: res.new_clip_ids,
        removed_clip_ids: res.removed_clip_ids,
        pairs: res.pairs,
    }))
}

#[derive(Serialize)]
struct TrackControlHttpResp {
    ok: bool,
    project: Project,
    view_state: SessionViewState,
    hashes: FourStateHashes,
    dirty: bool,
    can_undo: bool,
    can_redo: bool,
    pre_render_gate: PreRenderStatusDto,
    applied: Vec<String>,
    track_output_state: Vec<serde_json::Value>,
}

async fn api_track_control(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<TrackControlReq>,
) -> Result<Json<TrackControlHttpResp>, (StatusCode, String)> {
    state.touch_activity();
    state.touch_edit_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let res = execute_track_control(&mut host, &req)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    if host.session.project().timeline.sequence.kind == SequenceKind::Shorts {
        swap_audio_player_for_project(
            &state.audio_player,
            &state.audio_preview_source,
            host.session.project(),
            host.media_root.as_deref(),
            &state.config.cache_dir,
        );
        state.proxy_manager.on_settings_changed();
        state.proxy_manager.wake();
    }
    schedule_audio_refresh(&state);
    let hashes = host
        .session
        .four_state_hashes_cached()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let track_output_state = crate::track_host::track_output_state(host.session.project());
    Ok(Json(TrackControlHttpResp {
        ok: true,
        project: host.session.project().clone(),
        view_state: host.session.view_state().clone(),
        hashes,
        dirty: host.is_dirty(),
        can_undo: !host.session.undo_stack().is_empty(),
        can_redo: !host.session.redo_stack().is_empty(),
        pre_render_gate: host.pre_render_status(),
        applied: res.applied,
        track_output_state,
    }))
}

async fn api_session_intent(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<IntentReq>,
) -> Result<Json<IntentResp>, (StatusCode, String)> {
    state.touch_activity();
    if let Some(ep) = req.epoch {
        let prev = state.latest_intent_epoch.fetch_max(ep, Ordering::AcqRel);
        if ep < prev {
            return Ok(Json(IntentResp {
                ok: false,
                stale_rejected: true,
                view_state: None,
            }));
        }
    }

    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    if let Some(seek) = req.seek_frame {
        let cur = host.session.view_state().playhead.num;
        let delta = seek - cur;
        host.apply_view_intent(SessionViewIntent::Transport(
            TransportAction::StepFrames(delta),
        ))
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    }
    if let Some(intent) = req.intent {
        host.apply_view_intent(intent)
            .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    }
    let vs = host.session.view_state().clone();
    Ok(Json(IntentResp {
        ok: true,
        stale_rejected: false,
        view_state: Some(vs),
    }))
}

async fn api_preview_impact(
    State(state): State<Arc<ServerState>>,
    Json(cmd): Json<ManualCommand>,
) -> Result<Json<ImpactPlan>, (StatusCode, String)> {
    state.touch_activity();
    let host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    host.preview_impact(&cmd)
        .map(Json)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))
}

#[derive(Serialize)]
struct EditOutcomeResp {
    outcome: CommandOutcome,
    project: Project,
    view_state: SessionViewState,
    hashes: FourStateHashes,
    dirty: bool,
    can_undo: bool,
    can_redo: bool,
    pre_render_gate: PreRenderStatusDto,
    engine_core_ms: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    multi_mouse: Option<MultiMousePlan>,
}

fn build_state_snapshot_resp(
    host: &ProjectHost,
    outcome: CommandOutcome,
    engine_core_ms: f64,
) -> Result<EditOutcomeResp, String> {
    // Hashes and the pre-render gate are independent read-only passes over the
    // committed project; run them in parallel to keep edit responses responsive
    // on large timelines.
    let (hashes_res, pre_render_gate) = std::thread::scope(|scope| {
        let hashes_handle = scope.spawn(|| host.session.four_state_hashes_cached());
        let gate_handle = scope.spawn(|| {
            compute_pre_render_status(host.session.project(), host.media_root.as_deref())
        });
        (
            hashes_handle.join().unwrap_or_else(|_| {
                Err(montacut_core::command::CoreError::InvalidOperation(
                    "hash worker panicked".into(),
                ))
            }),
            gate_handle.join().unwrap_or_else(|_| PreRenderStatusDto {
                ok: false,
                diagnostics: Vec::new(),
                note: "pre-render worker panicked".into(),
            }),
        )
    });
    Ok(EditOutcomeResp {
        outcome,
        project: host.session.project().clone(),
        view_state: host.session.view_state().clone(),
        hashes: hashes_res.map_err(|e| e.to_string())?,
        dirty: host.is_dirty(),
        can_undo: !host.session.undo_stack().is_empty(),
        can_redo: !host.session.redo_stack().is_empty(),
        pre_render_gate,
        engine_core_ms,
        multi_mouse: None,
    })
}

async fn api_session_edit(
    State(state): State<Arc<ServerState>>,
    Json(cmd): Json<ManualCommand>,
) -> Result<Response, (StatusCode, String)> {
    state.touch_activity();
    state.touch_edit_activity();
    let t0 = Instant::now();
    let trace = std::env::var_os("MONTACUT_TRACE_EDIT").is_some();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let t_lock = t0.elapsed().as_secs_f64() * 1000.0;
    let outcome = host
        .commit_manual(cmd)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    if host.session.project().timeline.sequence.kind == SequenceKind::Shorts {
        swap_audio_player_for_project(
            &state.audio_player,
            &state.audio_preview_source,
            host.session.project(),
            host.media_root.as_deref(),
            &state.config.cache_dir,
        );
        state.proxy_manager.on_settings_changed();
        state.proxy_manager.wake();
    }
    schedule_audio_refresh(&state);
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let t_commit = elapsed_ms;
    let resp = build_state_snapshot_resp(&host, outcome, elapsed_ms)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    if trace {
        let ts = Instant::now();
        let bytes = serde_json::to_vec(&resp)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        eprintln!("[edit-trace] lock={t_lock:.1} commit={t_commit:.1} resp={:.1} ser={:.1} total={:.1}", t0.elapsed().as_secs_f64()*1000.0 - t_commit - ts.elapsed().as_secs_f64()*1000.0, ts.elapsed().as_secs_f64()*1000.0, t0.elapsed().as_secs_f64()*1000.0);
        return Ok(([(header::CONTENT_TYPE, "application/json")], bytes).into_response());
    }
    Ok(Json(resp).into_response())
}

#[derive(Serialize)]
struct EffectsStateResp {
    ok: bool,
    stacks: std::collections::BTreeMap<String, Vec<EffectLayer>>,
    rev: i64,
}

async fn api_effects_state(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<EffectsStateResp>, (StatusCode, String)> {
    state.touch_activity();
    let host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let mut stacks = std::collections::BTreeMap::new();
    for clip in &host.session.project().timeline.clips {
        if !clip.effects.is_empty() {
            stacks.insert(clip.clip_id.clone(), clip.effects.clone());
        }
    }
    Ok(Json(EffectsStateResp {
        ok: true,
        stacks,
        rev: host.session.project().current_rev,
    }))
}

async fn commit_effect_command(
    state: &Arc<ServerState>,
    cmd: ManualCommand,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    commit_effect_command_with_mm(state, cmd, None).await
}

async fn commit_effect_command_with_mm(
    state: &Arc<ServerState>,
    cmd: ManualCommand,
    multi_mouse: Option<serde_json::Value>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    state.touch_activity();
    state.touch_edit_activity();
    let t0 = Instant::now();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let mm_plan = multi_mouse.as_ref().and_then(|value| {
        let actions = actions_from_manual_command(&cmd, host.session.project());
        build_plan(Some(value), actions)
    });
    let outcome = host
        .commit_manual(cmd)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    if matches!(outcome, CommandOutcome::Committed { .. }) {
        if host.session.project().timeline.sequence.kind == SequenceKind::Shorts {
            swap_audio_player_for_project(
                &state.audio_player,
                &state.audio_preview_source,
                host.session.project(),
                host.media_root.as_deref(),
                &state.config.cache_dir,
            );
            state.proxy_manager.on_settings_changed();
            state.proxy_manager.wake();
        }
        schedule_audio_refresh(state);
    }
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let mut resp = build_state_snapshot_resp(&host, outcome, elapsed_ms)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    resp.multi_mouse = mm_plan;
    Ok(Json(resp))
}

#[derive(Deserialize)]
struct EffectsSetReq {
    clip_id: String,
    #[serde(default)]
    effects: Vec<EffectLayer>,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_effects_set(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<EffectsSetReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    commit_effect_command_with_mm(
        &state,
        ManualCommand::SetClipEffects {
            clip_id: req.clip_id,
            effects: req.effects,
        },
        req.multi_mouse,
    )
    .await
}

#[derive(Deserialize)]
struct EffectsApplyReq {
    clip_id: String,
    effect: EffectLayer,
    #[serde(default)]
    index: Option<usize>,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_effects_apply(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<EffectsApplyReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    commit_effect_command_with_mm(
        &state,
        ManualCommand::AddClipEffect {
            clip_id: req.clip_id,
            effect: req.effect,
            index: req.index,
        },
        req.multi_mouse,
    )
    .await
}

#[derive(Deserialize)]
struct EffectsRemoveReq {
    clip_id: String,
    effect_id: String,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_effects_remove(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<EffectsRemoveReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    commit_effect_command_with_mm(
        &state,
        ManualCommand::RemoveClipEffect {
            clip_id: req.clip_id,
            effect_id: req.effect_id,
        },
        req.multi_mouse,
    )
    .await
}

#[derive(Deserialize)]
struct EffectsMoveReq {
    clip_id: String,
    effect_id: String,
    to_index: usize,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_effects_move(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<EffectsMoveReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    commit_effect_command_with_mm(
        &state,
        ManualCommand::MoveClipEffect {
            clip_id: req.clip_id,
            effect_id: req.effect_id,
            to_index: req.to_index,
        },
        req.multi_mouse,
    )
    .await
}

#[derive(Deserialize)]
struct EffectsEnableReq {
    clip_id: String,
    effect_id: String,
    enabled: bool,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_effects_enable(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<EffectsEnableReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    commit_effect_command_with_mm(
        &state,
        ManualCommand::SetClipEffectEnabled {
            clip_id: req.clip_id,
            effect_id: req.effect_id,
            enabled: req.enabled,
        },
        req.multi_mouse,
    )
    .await
}

#[derive(Deserialize)]
struct EffectsParamsReq {
    clip_id: String,
    effect_id: String,
    #[serde(default)]
    params: std::collections::BTreeMap<String, serde_json::Value>,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_effects_params(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<EffectsParamsReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    commit_effect_command_with_mm(
        &state,
        ManualCommand::SetClipEffectParams {
            clip_id: req.clip_id,
            effect_id: req.effect_id,
            params: req.params,
        },
        req.multi_mouse,
    )
    .await
}

#[derive(Deserialize)]
struct EffectsCopyReq {
    source_clip_id: String,
    #[serde(default)]
    target_clip_ids: Vec<String>,
    #[serde(default)]
    mode: EffectApplyMode,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_effects_copy(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<EffectsCopyReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    commit_effect_command_with_mm(
        &state,
        ManualCommand::ApplyClipEffects {
            source_clip_id: req.source_clip_id,
            target_clip_ids: req.target_clip_ids,
            mode: req.mode,
        },
        req.multi_mouse,
    )
    .await
}

#[derive(Deserialize)]
struct EffectsPasteReq {
    #[serde(default)]
    clipboard: Vec<EffectLayer>,
    #[serde(default)]
    target_clip_ids: Vec<String>,
    #[serde(default)]
    mode: EffectApplyMode,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_effects_paste(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<EffectsPasteReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    commit_effect_command_with_mm(
        &state,
        ManualCommand::PasteClipEffects {
            clipboard: req.clipboard,
            target_clip_ids: req.target_clip_ids,
            mode: req.mode,
        },
        req.multi_mouse,
    )
    .await
}

#[derive(Deserialize)]
struct EffectsRemoveAllReq {
    #[serde(default)]
    effect_id: Option<String>,
    #[serde(default)]
    effect_type: Option<String>,
    #[serde(default)]
    kind: Option<EffectKind>,
    #[serde(default)]
    clip_ids: Vec<String>,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_effects_remove_all(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<EffectsRemoveAllReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    commit_effect_command_with_mm(
        &state,
        ManualCommand::RemoveEffectFromClips {
            effect_id: req.effect_id,
            effect_type: req.effect_type,
            kind: req.kind,
            clip_ids: req.clip_ids,
        },
        req.multi_mouse,
    )
    .await
}

#[derive(Deserialize)]
struct EffectsClearReq {
    #[serde(default)]
    clip_ids: Vec<String>,
    #[serde(default)]
    multi_mouse: Option<serde_json::Value>,
}

async fn api_effects_clear(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<EffectsClearReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    commit_effect_command_with_mm(
        &state,
        ManualCommand::ClearClipEffects {
            clip_ids: req.clip_ids,
        },
        req.multi_mouse,
    )
    .await
}

// ---------------------------------------------------------------------------
// LUT (.cube) API/MCP/recipe common executor
// ---------------------------------------------------------------------------

fn lut_error_response(
    e: montacut_media::lut::LutCubeError,
    status: StatusCode,
) -> (StatusCode, Json<serde_json::Value>) {
    (
        status,
        Json(serde_json::json!({
            "ok": false,
            "code": e.code,
            "message": e.message,
            "details": e.details,
        })),
    )
}

fn lut_str_arg<'a>(payload: &'a serde_json::Value, keys: &[&str]) -> Option<&'a str> {
    for key in keys {
        if let Some(v) = payload.get(*key).and_then(|v| v.as_str()) {
            if !v.trim().is_empty() {
                return Some(v);
            }
        }
    }
    None
}

fn resolve_lut_input_path(host: &ProjectHost, raw: &str) -> Option<PathBuf> {
    let direct = PathBuf::from(raw);
    if direct.is_absolute() && direct.is_file() {
        return Some(direct);
    }
    for root in [
        host.media_root.as_deref(),
        host.project_root.as_deref(),
        Some(Path::new(".")),
    ]
    .into_iter()
    .flatten()
    {
        let candidate = root.join(raw);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    if direct.is_file() {
        Some(direct)
    } else {
        None
    }
}

fn parse_lut_strength_arg(payload: &serde_json::Value, default: f64) -> Result<f64, montacut_media::lut::LutCubeError> {
    let raw = payload.get("strength").or_else(|| payload.get("mix"));
    let Some(raw) = raw else {
        return Ok(default);
    };
    let value = if let Some(n) = raw.as_f64() {
        n
    } else if let Some(s) = raw.as_str() {
        s.trim().parse::<f64>().map_err(|_| {
            montacut_media::lut::LutCubeError::new(
                montacut_media::lut::LUT_INVALID_STRENGTH,
                format!("Invalid LUT strength \"{s}\""),
            )
        })?
    } else {
        return Err(montacut_media::lut::LutCubeError::new(
            montacut_media::lut::LUT_INVALID_STRENGTH,
            "LUT strength must be a number between 0 and 1",
        ));
    };
    if !value.is_finite() || !(0.0..=1.0).contains(&value) {
        return Err(montacut_media::lut::LutCubeError::with_details(
            montacut_media::lut::LUT_INVALID_STRENGTH,
            format!("LUT strength must be between 0 and 1 (got {value})"),
            serde_json::json!({"strength": value}),
        ));
    }
    Ok(value)
}

fn read_lut_source_from_payload(
    host: &ProjectHost,
    payload: &serde_json::Value,
) -> Result<(String, String, String), montacut_media::lut::LutCubeError> {
    // Returns (cube_text, hash, display_file_name).
    if let Some(content) = lut_str_arg(payload, &["content", "cube"]) {
        let text = content.to_string();
        let hash = montacut_media::lut::sha256_hex(text.as_bytes());
        let display = lut_str_arg(payload, &["file", "name"])
            .unwrap_or("look.cube")
            .to_string();
        return Ok((text, hash, display));
    }
    let raw_path = lut_str_arg(payload, &["path", "file_path", "file"])
        .ok_or_else(|| montacut_media::lut::LutCubeError::new(
            "LUT_FILE_REQUIRED",
            "LUT apply requires content/cube text or a .cube path",
        ))?;
    let resolved = resolve_lut_input_path(host, raw_path).ok_or_else(|| {
        montacut_media::lut::LutCubeError::with_details(
            "LUT_FILE_NOT_FOUND",
            format!("LUT file not found: {raw_path}"),
            serde_json::json!({"path": raw_path}),
        )
    })?;
    let bytes = fs::read(&resolved).map_err(|e| {
        montacut_media::lut::LutCubeError::new(
            "LUT_FILE_READ_FAILED",
            format!("Cannot read LUT file {}: {e}", resolved.display()),
        )
    })?;
    let hash = montacut_media::lut::sha256_hex(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| {
        montacut_media::lut::LutCubeError::new(
            montacut_media::lut::LUT_INVALID_ENCODING,
            format!("LUT file {} is not valid UTF-8", resolved.display()),
        )
    })?;
    let display = lut_str_arg(payload, &["file", "name"])
        .unwrap_or(raw_path)
        .to_string();
    Ok((text, hash, display))
}

fn lut_meta_json(
    params: &BTreeMap<String, serde_json::Value>,
    fallback_file: &str,
) -> serde_json::Value {
    let hash = montacut_media::lut::lut_hash_from_params(params);
    let strength = montacut_media::lut::lut_strength_from_params(params);
    let file = montacut_media::lut::lut_file_from_params(params);
    let dimension = params.get("dimension").and_then(|v| v.as_u64()).unwrap_or(0);
    let size = params.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
    let title = params.get("title").and_then(|v| v.as_str()).unwrap_or("");
    serde_json::json!({
        "file": if file.is_empty() { fallback_file.to_string() } else { file },
        "hash": hash,
        "strength": strength,
        "mode": params.get("mode").and_then(|v| v.as_str()).unwrap_or("color"),
        "dimension": dimension,
        "size": size,
        "title": title,
        "locked": params.get("cube").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false),
    })
}

fn lut_params_map(
    file: &str,
    strength: f64,
    mode: &str,
    hash: &str,
    cube_text: &str,
    cube: &montacut_media::lut::LutCube,
) -> BTreeMap<String, serde_json::Value> {
    let mut params = BTreeMap::new();
    params.insert("file".into(), serde_json::Value::String(file.to_string()));
    params.insert(
        "strength".into(),
        serde_json::Value::String(format!("{strength}")),
    );
    params.insert("mode".into(), serde_json::Value::String(mode.to_string()));
    params.insert("hash".into(), serde_json::Value::String(hash.to_string()));
    params.insert("cube".into(), serde_json::Value::String(cube_text.to_string()));
    params.insert(
        "dimension".into(),
        serde_json::Value::Number((cube.dimension as u64).into()),
    );
    params.insert(
        "size".into(),
        serde_json::Value::Number((cube.size as u64).into()),
    );
    if !cube.title.is_empty() {
        params.insert("title".into(), serde_json::Value::String(cube.title.clone()));
    }
    params
}

fn next_lut_effect_id(host: &ProjectHost, clip_id: &str) -> String {
    let used: BTreeSet<String> = host
        .session
        .project()
        .timeline
        .clips
        .iter()
        .find(|c| c.clip_id == clip_id)
        .map(|c| c.effects.iter().map(|l| l.id.clone()).collect())
        .unwrap_or_default();
    let mut n = 1usize;
    loop {
        let id = format!("fx-lut-{n}");
        if !used.contains(&id) {
            return id;
        }
        n += 1;
    }
}

fn validate_lut_effect_target(
    existing: Option<&EffectLayer>,
) -> Result<(), montacut_media::lut::LutCubeError> {
    if let Some(layer) = existing {
        if !layer.effect_type.eq_ignore_ascii_case("lut") {
            return Err(montacut_media::lut::LutCubeError::with_details(
                "LUT_EFFECT_TYPE_CONFLICT",
                format!("Effect id \"{}\" belongs to a non-LUT effect", layer.id),
                serde_json::json!({"effectId": layer.id, "effectType": layer.effect_type}),
            ));
        }
    }
    Ok(())
}

fn outcome_json_with_extras(
    host: &ProjectHost,
    outcome: CommandOutcome,
    elapsed_ms: f64,
    extras: serde_json::Value,
) -> Result<serde_json::Value, (StatusCode, Json<serde_json::Value>)> {
    let resp = build_state_snapshot_resp(host, outcome, elapsed_ms)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({
            "ok": false, "code": "LUT_STATE_SNAPSHOT_FAILED", "message": e
        }))))?;
    let mut value = serde_json::to_value(resp).map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({
            "ok": false, "code": "LUT_SERIALIZE_FAILED", "message": e.to_string()
        })))
    })?;
    if let (Some(obj), Some(extra_obj)) = (value.as_object_mut(), extras.as_object()) {
        obj.insert("ok".into(), serde_json::Value::Bool(true));
        for (k, v) in extra_obj {
            obj.insert(k.clone(), v.clone());
        }
    }
    Ok(value)
}

async fn execute_lut_action(
    state: &Arc<ServerState>,
    payload: serde_json::Value,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    state.touch_edit_activity();
    let t0 = Instant::now();
    let action = payload
        .get("action")
        .and_then(|v| v.as_str())
        .unwrap_or("apply")
        .trim()
        .to_ascii_lowercase();
    match action.as_str() {
        "validate" | "parse" | "inspect" => {
            let host = state.host.lock().map_err(|_| {
                (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({
                    "ok": false, "code": "LUT_HOST_LOCK", "message": "host lock"
                })))
            })?;
            let (text, hash, file) = read_lut_source_from_payload(&host, &payload)
                .map_err(|e| lut_error_response(e, StatusCode::BAD_REQUEST))?;
            let cube = montacut_media::lut::parse_cube(&text)
                .map_err(|e| lut_error_response(e, StatusCode::BAD_REQUEST))?;
            Ok(Json(serde_json::json!({
                "ok": true,
                "action": "validate",
                "lut": {
                    "file": file,
                    "hash": hash,
                    "dimension": cube.dimension,
                    "size": cube.size,
                    "title": cube.title,
                    "domainMin": cube.domain_min,
                    "domainMax": cube.domain_max,
                    "entryCount": cube.data.len(),
                }
            })))
        }
        "apply" | "lock" => {
            let clip_id = lut_str_arg(&payload, &["clip_id", "clipId"])
                .ok_or_else(|| lut_error_response(
                    montacut_media::lut::LutCubeError::new("LUT_CLIP_REQUIRED", "clip_id is required"),
                    StatusCode::BAD_REQUEST,
                ))?
                .to_string();
            let effect_id_arg = lut_str_arg(&payload, &["effect_id", "effectId"]).map(|s| s.to_string());
            let strength = parse_lut_strength_arg(&payload, 1.0)
                .map_err(|e| lut_error_response(e, StatusCode::BAD_REQUEST))?;
            let mode = lut_str_arg(&payload, &["mode"]).unwrap_or("color").to_ascii_lowercase();
            let mode = if mode == "bw" { "bw" } else { "color" };

            let mut host = state.host.lock().map_err(|_| {
                (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({
                    "ok": false, "code": "LUT_HOST_LOCK", "message": "host lock"
                })))
            })?;
            let (text, hash, file) = read_lut_source_from_payload(&host, &payload)
                .map_err(|e| lut_error_response(e, StatusCode::BAD_REQUEST))?;
            let cube = montacut_media::lut::parse_cube(&text)
                .map_err(|e| lut_error_response(e, StatusCode::BAD_REQUEST))?;
            let clip_exists = host
                .session
                .project()
                .timeline
                .clips
                .iter()
                .any(|c| c.clip_id == clip_id);
            if !clip_exists {
                return Err(lut_error_response(
                    montacut_media::lut::LutCubeError::with_details(
                        "LUT_CLIP_NOT_FOUND",
                        format!("Clip \"{clip_id}\" not found"),
                        serde_json::json!({"clipId": clip_id}),
                    ),
                    StatusCode::NOT_FOUND,
                ));
            }
            let params = lut_params_map(&file, strength, mode, &hash, &text, &cube);
            let existing_layer = effect_id_arg.as_ref().and_then(|id| {
                host.session
                    .project()
                    .timeline
                    .clips
                    .iter()
                    .find(|c| c.clip_id == clip_id)
                    .and_then(|c| c.effects.iter().find(|l| l.id == *id))
                    .cloned()
            });
            validate_lut_effect_target(existing_layer.as_ref())
                .map_err(|e| lut_error_response(e, StatusCode::CONFLICT))?;
            let (effect_id, cmd) = if let Some(layer) = existing_layer {
                (
                    layer.id.clone(),
                    ManualCommand::SetClipEffectParams {
                        clip_id: clip_id.clone(),
                        effect_id: layer.id,
                        params: params.clone(),
                    },
                )
            } else {
                let id = effect_id_arg
                    .unwrap_or_else(|| next_lut_effect_id(&host, &clip_id));
                let layer = EffectLayer {
                    id: id.clone(),
                    kind: EffectKind::Video,
                    effect_type: "lut".into(),
                    enabled: true,
                    bypass: false,
                    params: params.clone(),
                };
                (
                    id,
                    ManualCommand::AddClipEffect {
                        clip_id: clip_id.clone(),
                        effect: layer,
                        index: None,
                    },
                )
            };
            let outcome = host
                .commit_manual(cmd)
                .map_err(|e| lut_error_response(
                    montacut_media::lut::LutCubeError::new("LUT_COMMIT_FAILED", e),
                    StatusCode::BAD_REQUEST,
                ))?;
            let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
            let extras = serde_json::json!({
                "action": "apply",
                "clip_id": clip_id,
                "effect_id": effect_id,
                "lut": lut_meta_json(&params, &file),
            });
            let value = outcome_json_with_extras(&host, outcome, elapsed_ms, extras)?;
            drop(host);
            schedule_audio_refresh(state);
            Ok(Json(value))
        }
        "strength" | "set_strength" | "params" => {
            let clip_id = lut_str_arg(&payload, &["clip_id", "clipId"])
                .ok_or_else(|| lut_error_response(
                    montacut_media::lut::LutCubeError::new("LUT_CLIP_REQUIRED", "clip_id is required"),
                    StatusCode::BAD_REQUEST,
                ))?
                .to_string();
            let effect_id_arg = lut_str_arg(&payload, &["effect_id", "effectId"]).map(|s| s.to_string());
            let strength = parse_lut_strength_arg(&payload, -1.0)
                .map_err(|e| lut_error_response(e, StatusCode::BAD_REQUEST))?;
            if strength < 0.0 {
                return Err(lut_error_response(
                    montacut_media::lut::LutCubeError::new(
                        montacut_media::lut::LUT_INVALID_STRENGTH,
                        "LUT strength is required (0..1)",
                    ),
                    StatusCode::BAD_REQUEST,
                ));
            }
            let mut host = state.host.lock().map_err(|_| {
                (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({
                    "ok": false, "code": "LUT_HOST_LOCK", "message": "host lock"
                })))
            })?;
            let layer = {
                let clip = host
                    .session
                    .project()
                    .timeline
                    .clips
                    .iter()
                    .find(|c| c.clip_id == clip_id)
                    .ok_or_else(|| lut_error_response(
                        montacut_media::lut::LutCubeError::with_details(
                            "LUT_CLIP_NOT_FOUND",
                            format!("Clip \"{clip_id}\" not found"),
                            serde_json::json!({"clipId": clip_id}),
                        ),
                        StatusCode::NOT_FOUND,
                    ))?;
                let luts: Vec<&EffectLayer> = clip
                    .effects
                    .iter()
                    .filter(|l| l.effect_type == "lut")
                    .collect();
                let picked = if let Some(id) = effect_id_arg.as_ref() {
                    luts.iter().find(|l| l.id == *id).copied()
                } else {
                    luts.last().copied()
                };
                picked.cloned().ok_or_else(|| lut_error_response(
                    montacut_media::lut::LutCubeError::with_details(
                        "LUT_LAYER_NOT_FOUND",
                        format!("LUT layer not found on clip \"{clip_id}\""),
                        serde_json::json!({"clipId": clip_id, "effectId": effect_id_arg}),
                    ),
                    StatusCode::NOT_FOUND,
                ))?
            };
            let mut params = layer.params.clone();
            params.insert(
                "strength".into(),
                serde_json::Value::String(format!("{strength}")),
            );
            let effect_id = layer.id.clone();
            let outcome = host
                .commit_manual(ManualCommand::SetClipEffectParams {
                    clip_id: clip_id.clone(),
                    effect_id: effect_id.clone(),
                    params: params.clone(),
                })
                .map_err(|e| lut_error_response(
                    montacut_media::lut::LutCubeError::new("LUT_COMMIT_FAILED", e),
                    StatusCode::BAD_REQUEST,
                ))?;
            let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
            let extras = serde_json::json!({
                "action": "strength",
                "clip_id": clip_id,
                "effect_id": effect_id,
                "strength": strength,
                "lut": lut_meta_json(&params, ""),
            });
            let value = outcome_json_with_extras(&host, outcome, elapsed_ms, extras)?;
            drop(host);
            schedule_audio_refresh(state);
            Ok(Json(value))
        }
        other => Err(lut_error_response(
            montacut_media::lut::LutCubeError::with_details(
                "LUT_UNKNOWN_ACTION",
                format!("Unknown LUT action \"{other}\""),
                serde_json::json!({"action": other}),
            ),
            StatusCode::BAD_REQUEST,
        )),
    }
}

async fn execute_lut_recipe(
    state: &Arc<ServerState>,
    payload: serde_json::Value,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    let steps: Vec<serde_json::Value> = if let Some(arr) = payload.as_array() {
        arr.clone()
    } else if let Some(arr) = payload.get("steps").and_then(|v| v.as_array()) {
        arr.clone()
    } else if let Some(arr) = payload.get("actions").and_then(|v| v.as_array()) {
        arr.clone()
    } else if payload.get("action").and_then(|v| v.as_str()) == Some("recipe") {
        payload.get("recipe").and_then(|v| v.as_array()).cloned().unwrap_or_default()
    } else {
        vec![payload.clone()]
    };
    if steps.is_empty() {
        return Err(lut_error_response(
            montacut_media::lut::LutCubeError::new("LUT_INVALID_RECIPE", "LUT recipe steps are required"),
            StatusCode::BAD_REQUEST,
        ));
    }
    let mut results = Vec::with_capacity(steps.len());
    let mut applied = Vec::with_capacity(steps.len());
    let mut last_project: Option<serde_json::Value> = None;
    for (i, step) in steps.iter().enumerate() {
        let mut step_payload = step.clone();
        if let Some(obj) = step_payload.as_object_mut() {
            if obj.get("action").is_none() {
                obj.insert("action".into(), serde_json::Value::String("apply".into()));
            }
        }
        let Json(resp) = execute_lut_action(state, step_payload).await?;
        let action = resp.get("action").and_then(|v| v.as_str()).unwrap_or("apply").to_string();
        let clip_id = resp.get("clip_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let effect_id = resp.get("effect_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        applied.push(format!("{action}:{clip_id}:{effect_id}:{i}"));
        if let Some(project) = resp.get("project") {
            last_project = Some(project.clone());
        }
        results.push(resp);
    }
    let mut out = serde_json::json!({
        "ok": true,
        "action": "recipe",
        "applied": applied,
        "results": results,
    });
    if let Some(project) = last_project {
        if let Some(obj) = out.as_object_mut() {
            obj.insert("project".into(), project);
        }
    }
    Ok(Json(out))
}

#[derive(Serialize)]
struct LutStateResp {
    ok: bool,
    luts: Vec<serde_json::Value>,
    rev: i64,
}

async fn api_lut_state(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<LutStateResp>, (StatusCode, String)> {
    state.touch_activity();
    let host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let mut luts = Vec::new();
    for clip in &host.session.project().timeline.clips {
        for layer in clip.effects.iter().filter(|l| l.effect_type == "lut") {
            luts.push(serde_json::json!({
                "clip_id": clip.clip_id,
                "effect_id": layer.id,
                "enabled": layer.enabled && !layer.bypass,
                "params": lut_meta_json(&layer.params, ""),
            }));
        }
    }
    Ok(Json(LutStateResp {
        ok: true,
        luts,
        rev: host.session.project().current_rev,
    }))
}

async fn api_lut_apply(
    State(state): State<Arc<ServerState>>,
    Json(payload): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    execute_lut_action(&state, payload).await
}

async fn api_lut_params(
    State(state): State<Arc<ServerState>>,
    Json(mut payload): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("action".into(), serde_json::Value::String("strength".into()));
    }
    execute_lut_action(&state, payload).await
}

async fn api_lut_recipe(
    State(state): State<Arc<ServerState>>,
    Json(payload): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    execute_lut_recipe(&state, payload).await
}

#[derive(Serialize)]
struct OverlapStateResp {
    ok: bool,
    overlap_mode: bool,
    transitions: Vec<OverlapTransition>,
    rev: i64,
}

async fn api_overlap_state(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<OverlapStateResp>, (StatusCode, String)> {
    state.touch_activity();
    let host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let project = host.session.project();
    Ok(Json(OverlapStateResp {
        ok: true,
        overlap_mode: project.timeline.overlap_mode,
        transitions: collect_overlap_transitions(project),
        rev: project.current_rev,
    }))
}

#[derive(Deserialize)]
struct OverlapModeReq {
    enabled: bool,
}

async fn api_overlap_mode(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<OverlapModeReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    commit_effect_command(
        &state,
        ManualCommand::SetOverlapMode {
            enabled: req.enabled,
        },
    )
    .await
}

#[derive(Deserialize, Default)]
struct OverlapApplyReq {
    #[serde(default)]
    clip_ids: Vec<String>,
}

async fn api_overlap_apply(
    State(state): State<Arc<ServerState>>,
    body: Option<Json<OverlapApplyReq>>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    let req = body.map(|b| b.0).unwrap_or_default();
    commit_effect_command(
        &state,
        ManualCommand::ApplyOverlapTransitions {
            clip_ids: req.clip_ids,
        },
    )
    .await
}

async fn api_overlap_clear(
    State(state): State<Arc<ServerState>>,
    body: Option<Json<OverlapApplyReq>>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    let req = body.map(|b| b.0).unwrap_or_default();
    commit_effect_command(
        &state,
        ManualCommand::ClearOverlapTransitions {
            clip_ids: req.clip_ids,
        },
    )
    .await
}

async fn api_session_keyboard(
    State(state): State<Arc<ServerState>>,
    Json(intent): Json<KeyboardIntent>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    state.touch_activity();
    state.touch_edit_activity();
    let t0 = Instant::now();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let before_sig = audio_preview_signature(host.session.project());
    let plain_split = matches!(intent, KeyboardIntent::SplitAtPlayhead { .. })
        && project_has_no_transitions(host.session.project());
    let outcome = host
        .commit_keyboard(intent)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    if plain_split && matches!(outcome, CommandOutcome::Committed { .. }) {
        advance_audio_preview_signature(&state, &before_sig, host.session.project());
    } else if matches!(outcome, CommandOutcome::Committed { .. }) {
        schedule_audio_refresh(&state);
    }
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    build_state_snapshot_resp(&host, outcome, elapsed_ms)
        .map(Json)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))
}

async fn api_session_pointer(
    State(state): State<Arc<ServerState>>,
    Json(intent): Json<PointerIntent>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    state.touch_activity();
    state.touch_edit_activity();
    let t0 = Instant::now();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let before_sig = audio_preview_signature(host.session.project());
    let plain_split = matches!(intent, PointerIntent::RazorClick { .. })
        && project_has_no_transitions(host.session.project());
    let outcome = host
        .commit_pointer(intent)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    if plain_split && matches!(outcome, CommandOutcome::Committed { .. }) {
        advance_audio_preview_signature(&state, &before_sig, host.session.project());
    } else if matches!(outcome, CommandOutcome::Committed { .. }) {
        schedule_audio_refresh(&state);
    }
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    build_state_snapshot_resp(&host, outcome, elapsed_ms)
        .map(Json)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))
}

#[derive(Serialize)]
struct UndoRedoResp {
    changed: bool,
    project: Project,
    view_state: SessionViewState,
    hashes: FourStateHashes,
    dirty: bool,
    can_undo: bool,
    can_redo: bool,
    pre_render_gate: PreRenderStatusDto,
}

async fn api_session_undo(
    State(state): State<Arc<ServerState>>,
) -> Result<Response, (StatusCode, String)> {
    state.touch_activity();
    state.touch_edit_activity();
    let trace = std::env::var_os("MONTACUT_TRACE_EDIT").is_some();
    let t0 = Instant::now();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let res = host
        .commit_undo()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let t_commit = t0.elapsed().as_secs_f64() * 1000.0;
    if host.session.project().timeline.sequence.kind == SequenceKind::Shorts {
        swap_audio_player_for_project(
            &state.audio_player,
            &state.audio_preview_source,
            host.session.project(),
            host.media_root.as_deref(),
            &state.config.cache_dir,
        );
        state.proxy_manager.wake();
    }
    schedule_audio_refresh(&state);
    let out = UndoRedoResp {
        changed: res.is_some(),
        project: host.session.project().clone(),
        view_state: host.session.view_state().clone(),
        hashes: host
            .session
            .four_state_hashes_cached()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?,
        dirty: host.is_dirty(),
        can_undo: !host.session.undo_stack().is_empty(),
        can_redo: !host.session.redo_stack().is_empty(),
        pre_render_gate: host.pre_render_status(),
    };
    if trace {
        let ts = Instant::now();
        let bytes = serde_json::to_vec(&out)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        eprintln!("[undo-trace] commit={t_commit:.1} resp={:.1} ser={:.1} total={:.1}", t0.elapsed().as_secs_f64()*1000.0 - t_commit - ts.elapsed().as_secs_f64()*1000.0, ts.elapsed().as_secs_f64()*1000.0, t0.elapsed().as_secs_f64()*1000.0);
        return Ok(([(header::CONTENT_TYPE, "application/json")], bytes).into_response());
    }
    Ok(Json(out).into_response())
}

async fn api_session_redo(
    State(state): State<Arc<ServerState>>,
) -> Result<Response, (StatusCode, String)> {
    state.touch_activity();
    state.touch_edit_activity();
    let trace = std::env::var_os("MONTACUT_TRACE_EDIT").is_some();
    let t0 = Instant::now();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let res = host
        .commit_redo()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let t_commit = t0.elapsed().as_secs_f64() * 1000.0;
    if host.session.project().timeline.sequence.kind == SequenceKind::Shorts {
        swap_audio_player_for_project(
            &state.audio_player,
            &state.audio_preview_source,
            host.session.project(),
            host.media_root.as_deref(),
            &state.config.cache_dir,
        );
        state.proxy_manager.wake();
    }
    schedule_audio_refresh(&state);
    let out = UndoRedoResp {
        changed: res.is_some(),
        project: host.session.project().clone(),
        view_state: host.session.view_state().clone(),
        hashes: host
            .session
            .four_state_hashes_cached()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?,
        dirty: host.is_dirty(),
        can_undo: !host.session.undo_stack().is_empty(),
        can_redo: !host.session.redo_stack().is_empty(),
        pre_render_gate: host.pre_render_status(),
    };
    if trace {
        let ts = Instant::now();
        let bytes = serde_json::to_vec(&out)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        eprintln!("[redo-trace] commit={t_commit:.1} resp={:.1} ser={:.1} total={:.1}", t0.elapsed().as_secs_f64()*1000.0 - t_commit - ts.elapsed().as_secs_f64()*1000.0, ts.elapsed().as_secs_f64()*1000.0, t0.elapsed().as_secs_f64()*1000.0);
        return Ok(([(header::CONTENT_TYPE, "application/json")], bytes).into_response());
    }
    Ok(Json(out).into_response())
}

#[derive(Deserialize)]
struct SelectBranchReq {
    branch_id: Option<String>,
}

async fn api_select_branch(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<SelectBranchReq>,
) -> Result<Json<IntentResp>, (StatusCode, String)> {
    state.touch_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    host.apply_view_intent(SessionViewIntent::SelectPreviewBranch(req.branch_id))
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let vs = host.session.view_state().clone();
    Ok(Json(IntentResp {
        ok: true,
        stale_rejected: false,
        view_state: Some(vs),
    }))
}

#[derive(Deserialize)]
struct RelinkReq {
    asset_id: String,
    candidate_rel_path: String,
    #[serde(default = "default_true")]
    dry_run: bool,
    /// Explicit opt-in: accept a stale project JSON hash and/or container
    /// `stream_timebase`, refreshing them to the actual file values.
    /// Default false keeps strict hash/timebase verification (no silent update).
    #[serde(default, alias = "update_hash")]
    accept_hash_mismatch: bool,
}

fn default_true() -> bool {
    true
}

async fn api_relink(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<RelinkReq>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    state.touch_activity();
    state.touch_edit_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let policy = if req.accept_hash_mismatch {
        RelinkHashPolicy::AcceptMismatchAndUpdate
    } else {
        RelinkHashPolicy::Verify
    };
    let report = host
        .relink_asset_with_policy(&req.asset_id, &req.candidate_rel_path, req.dry_run, policy)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    schedule_audio_refresh(&state);
    Ok(Json(serde_json::json!({
        "report": report,
        "project": host.session.project(),
        "dirty": host.is_dirty(),
        "pre_render_gate": host.pre_render_status(),
    })))
}

#[derive(Deserialize)]
struct MediaImportReq {
    paths: Vec<String>,
    #[serde(default, alias = "roles")]
    role_hints: HashMap<String, montacut_ir::model::AssetRole>,
    #[serde(default)]
    role_hint: Option<montacut_ir::model::AssetRole>,
}

#[derive(Serialize)]
struct MediaImportResp {
    ok: bool,
    assets: Vec<MediaAsset>,
    rejected: Vec<ImportedMediaReject>,
    project: Project,
    view_state: SessionViewState,
    hashes: FourStateHashes,
    dirty: bool,
    can_undo: bool,
    can_redo: bool,
    pre_render_gate: PreRenderStatusDto,
}

async fn api_media_import(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<MediaImportReq>,
) -> Result<Json<MediaImportResp>, (StatusCode, String)> {
    let mut role_hints = req.role_hints;
    if let Some(role) = req.role_hint {
        for path in &req.paths {
            role_hints.entry(path.clone()).or_insert(role);
        }
    }
    import_media_paths_response_with_hints(state, req.paths, &role_hints).await
}

fn pick_import_paths_with_native_dialog() -> Vec<String> {
    if !cfg!(target_os = "macos") {
        return Vec::new();
    }
    let script = r#"set theFiles to choose file with prompt "몬타컷으로 가져올 영상·오디오 선택" with multiple selections allowed
set outText to ""
repeat with f in theFiles
  set outText to outText & POSIX path of f & linefeed
end repeat
return outText"#;
    let Ok(output) = Command::new("osascript").arg("-e").arg(script).output() else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(ToString::to_string)
        .collect()
}

async fn api_media_import_dialog(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<MediaImportResp>, (StatusCode, String)> {
    let paths = tokio::task::spawn_blocking(pick_import_paths_with_native_dialog)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    import_media_paths_response(state, paths).await
}

async fn import_media_paths_response(
    state: Arc<ServerState>,
    paths: Vec<String>,
) -> Result<Json<MediaImportResp>, (StatusCode, String)> {
    import_media_paths_response_with_hints(state, paths, &HashMap::new()).await
}

async fn import_media_paths_response_with_hints(
    state: Arc<ServerState>,
    paths: Vec<String>,
    role_hints: &HashMap<String, montacut_ir::model::AssetRole>,
) -> Result<Json<MediaImportResp>, (StatusCode, String)> {
    state.touch_activity();
    state.touch_edit_activity();
    let trace = std::env::var_os("MONTACUT_TRACE_IMPORT").is_some();
    let t0 = Instant::now();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let t_lock = t0.elapsed();
    let result = host
        .import_media_files_with_role_hints(&paths, role_hints, &state.config.cache_dir)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let t_import = t0.elapsed();
    let extra = state.extra_proxy_roots(host.media_root.as_deref(), host.project_root.as_deref());
    state.register_project_decoders(
        host.session.project(),
        host.media_root.as_deref(),
        &extra,
    );
    let t_register = t0.elapsed();
    let hashes = host
        .session
        .four_state_hashes_cached()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let t_hashes = t0.elapsed();
    let media_root = host.media_root.clone();
    let project_fps = host.session.project().timeline.sequence.fps;
    let assets_for_bg = result.assets.clone();
    let resp = MediaImportResp {
        ok: true,
        assets: result.assets,
        rejected: result.rejected,
        project: host.session.project().clone(),
        view_state: host.session.view_state().clone(),
        hashes,
        dirty: host.is_dirty(),
        can_undo: !host.session.undo_stack().is_empty(),
        can_redo: !host.session.redo_stack().is_empty(),
        pre_render_gate: host.pre_render_status(),
    };
    let t_resp = t0.elapsed();
    if trace {
        eprintln!(
            "[import-api-trace] lock={:.1} import={:.1} register={:.1} hashes={:.1} resp={:.1} total={:.1}",
            t_lock.as_secs_f64() * 1000.0,
            (t_import - t_lock).as_secs_f64() * 1000.0,
            (t_register - t_import).as_secs_f64() * 1000.0,
            (t_hashes - t_register).as_secs_f64() * 1000.0,
            (t_resp - t_hashes).as_secs_f64() * 1000.0,
            t_resp.as_secs_f64() * 1000.0,
        );
    }
    schedule_audio_refresh(&state);
    state.proxy_manager.notify_imported(&assets_for_bg);
    if let Some(root) = media_root {
        let cache_dir = state.config.cache_dir.clone();
        let state_bg = Arc::clone(&state);
        std::thread::spawn(move || {
            let cores = std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(4);
            let workers = (cores / 2)
                .clamp(1, 4)
                .min(assets_for_bg.len().max(1));
            let next = AtomicUsize::new(0);
            std::thread::scope(|scope| {
                for _ in 0..workers {
                    scope.spawn(|| loop {
                        let idx = next.fetch_add(1, Ordering::Relaxed);
                        if idx >= assets_for_bg.len() {
                            break;
                        }
                        let asset = &assets_for_bg[idx];
                        let abs = root.join(&asset.rel_path);
                        let _ = project_fps;
                        if asset_has_audio_for_waveform(asset) {
                            let _ = ensure_asset_waveform(asset, &abs, &cache_dir);
                        }
                    });
                }
            });
            let (project, media_root, extra) = {
                let Ok(host) = state_bg.host.lock() else {
                    return;
                };
                let extra = state_bg.extra_proxy_roots(
                    host.media_root.as_deref(),
                    host.project_root.as_deref(),
                );
                (
                    host.session.project().clone(),
                    host.media_root.clone(),
                    extra,
                )
            };
            state_bg.register_project_decoders(&project, media_root.as_deref(), &extra);
        });
    }
    Ok(Json(resp))
}

async fn api_pre_render_gate(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<PreRenderStatusDto>, (StatusCode, String)> {
    state.touch_activity();
    let host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    Ok(Json(host.pre_render_status()))
}

#[derive(Deserialize)]
struct WaveformQuery {
    asset_id: String,
    lod: u32,
    start_bin: usize,
    count: usize,
}

#[derive(Serialize)]
struct WaveformResp {
    asset_id: String,
    lod: u32,
    start_bin: usize,
    bins: Vec<[i16; 2]>,
}

fn resolve_waveform_files_with_lazy_generation(
    state: &ServerState,
    asset_id: &str,
    project_hint: Option<&Project>,
) -> Result<(PathBuf, PathBuf), String> {
    if let Ok(found) = state.resolve_waveform_files(asset_id) {
        return Ok(found);
    }
    let asset_and_path = {
        let host = state.host.lock().map_err(|_| "host lock".to_string())?;
        let asset = project_hint
            .and_then(|p| p.assets.iter().find(|a| a.asset_id == asset_id))
            .cloned()
            .or_else(|| {
                host.session
                    .project()
                    .assets
                    .iter()
                    .find(|a| a.asset_id == asset_id)
                    .cloned()
            });
        asset.and_then(|a| {
            let path = resolve_asset_abs_path(
                &a,
                host.media_root.as_deref(),
                host.project_root.as_deref(),
            )?;
            Some((a, path))
        })
    };
    if let Some((asset, path)) = asset_and_path
        && asset_has_audio_for_waveform(&asset)
    {
        ensure_asset_waveform(&asset, &path, &state.config.cache_dir)?;
    }
    state.resolve_waveform_files(asset_id)
}

fn load_asset_waveform_bins(
    state: &ServerState,
    asset_id: &str,
    lod: u32,
    project_hint: Option<&Project>,
) -> Result<Vec<WaveformBin>, String> {
    let (wfpeaks_path, wfidx_path) =
        resolve_waveform_files_with_lazy_generation(state, asset_id, project_hint)?;
    let idx_bytes = fs::read(&wfidx_path).map_err(|e| format!("wfidx: {e}"))?;
    let wf_index: WaveformIndex =
        serde_json::from_slice(&idx_bytes).map_err(|e| format!("wfidx json: {e}"))?;
    load_waveform_lod(&wfpeaks_path, &wf_index, lod).map_err(|e| e.to_string())
}

fn waveform_error_status(err: &str) -> StatusCode {
    if err.starts_with("waveform files not found") {
        StatusCode::NOT_FOUND
    } else {
        StatusCode::INTERNAL_SERVER_ERROR
    }
}

async fn api_waveform(
    State(state): State<Arc<ServerState>>,
    Query(q): Query<WaveformQuery>,
) -> Result<Json<WaveformResp>, (StatusCode, String)> {
    state.touch_activity();
    let cache_key = (q.asset_id.clone(), q.lod);
    let flat_opt = state
        .waveform_cache
        .lock()
        .ok()
        .and_then(|g| g.get(&cache_key).cloned());
    let flat = if let Some(v) = flat_opt {
        v
    } else {
        let bins = load_asset_waveform_bins(&state, &q.asset_id, q.lod, None)
            .map_err(|e| (waveform_error_status(&e), e))?;
        let mut flat_vec = Vec::with_capacity(bins.len() * 2);
        for b in bins {
            flat_vec.push(b.min);
            flat_vec.push(b.max);
        }
        if let Ok(mut g) = state.waveform_cache.lock() {
            const WAVEFORM_CACHE_MAX_ENTRIES: usize = 128;
            if g.len() >= WAVEFORM_CACHE_MAX_ENTRIES && !g.contains_key(&cache_key)
                && let Some(oldest) = g.keys().next().cloned()
            {
                g.remove(&oldest);
            }
            g.insert(cache_key, flat_vec.clone());
        }
        flat_vec
    };

    let total_bins = flat.len() / 2;
    let start = q.start_bin.min(total_bins);
    let end = (start + q.count.max(1)).min(total_bins);
    let mut out_bins = Vec::with_capacity(end - start);
    for idx in start..end {
        out_bins.push([flat[idx * 2], flat[idx * 2 + 1]]);
    }
    Ok(Json(WaveformResp {
        asset_id: q.asset_id,
        lod: q.lod,
        start_bin: start,
        bins: out_bins,
    }))
}

#[derive(Deserialize)]
struct AssetPreviewQuery {
    asset_id: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AssetPreviewInfoResp {
    asset_id: String,
    media_kind: String,
    rel_path: String,
    preview_url: String,
    thumbnail_url: String,
    width: Option<u32>,
    height: Option<u32>,
    duration_seconds: f64,
    duration_frames: i64,
    fps_num: u32,
    fps_den: u32,
    has_audio: bool,
    audio_channels: Option<u32>,
    audio_sample_rate: Option<u32>,
    stream_timebase: u32,
    thumbnail_cached: bool,
}

#[derive(Debug, Clone, Default)]
struct PreviewProbeData {
    width: Option<u32>,
    height: Option<u32>,
    fps_num: u32,
    fps_den: u32,
    has_audio: bool,
    audio_channels: Option<u32>,
    audio_sample_rate: Option<u32>,
}

fn percent_encode_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for b in raw.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(*b, b'-' | b'_' | b'.' | b'~') {
            out.push(*b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn percent_encode_path_segments(rel: &str) -> String {
    rel.split('/')
        .map(percent_encode_component)
        .collect::<Vec<_>>()
        .join("/")
}

fn asset_duration_seconds(asset: &MediaAsset) -> f64 {
    if asset.duration.timebase == 0 || asset.duration.rate_den == 0 {
        return 0.0;
    }
    (asset.duration.num as f64 * asset.duration.rate_den as f64
        / asset.duration.timebase as f64)
        .max(0.0)
}

fn parse_ratio_str(raw: &str) -> Option<(u32, u32)> {
    let (n, d) = raw.trim().split_once('/')?;
    let n = n.parse::<u32>().ok()?;
    let d = d.parse::<u32>().ok()?;
    if n > 0 && d > 0 { Some((n, d)) } else { None }
}

fn probe_asset_media_info(path: &Path) -> PreviewProbeData {
    let mut data = PreviewProbeData::default();
    let path_str = path.to_string_lossy();
    let output = Command::new(resolve_tool_bin("ffprobe"))
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=codec_type,width,height,r_frame_rate,channels,sample_rate",
            "-of",
            "json",
            path_str.as_ref(),
        ])
        .output();
    let Ok(output) = output else {
        return data;
    };
    if !output.status.success() {
        return data;
    }
    let Ok(parsed) = serde_json::from_slice::<serde_json::Value>(&output.stdout) else {
        return data;
    };
    let Some(streams) = parsed.get("streams").and_then(|v| v.as_array()) else {
        return data;
    };
    for st in streams {
        match st.get("codec_type").and_then(|v| v.as_str()) {
            Some("video") if data.width.is_none() => {
                data.width = st.get("width").and_then(|v| v.as_u64()).map(|v| v as u32);
                data.height = st.get("height").and_then(|v| v.as_u64()).map(|v| v as u32);
                if let Some((n, d)) = st
                    .get("r_frame_rate")
                    .and_then(|v| v.as_str())
                    .and_then(parse_ratio_str)
                {
                    data.fps_num = n;
                    data.fps_den = d;
                }
            }
            Some("audio") => {
                data.has_audio = true;
                if data.audio_channels.is_none() {
                    data.audio_channels = st
                        .get("channels")
                        .and_then(|v| v.as_u64())
                        .map(|v| v as u32);
                }
                if data.audio_sample_rate.is_none() {
                    data.audio_sample_rate = st
                        .get("sample_rate")
                        .and_then(|v| v.as_str())
                        .and_then(|v| v.parse::<u32>().ok());
                }
            }
            _ => {}
        }
    }
    data
}

fn asset_thumbnail_url(asset_id: &str, content_sha256: &str) -> String {
    let sha_prefix: String = content_sha256.chars().take(12).collect();
    format!(
        "/api/media/thumbnail?asset_id={}&v={}",
        percent_encode_component(asset_id),
        percent_encode_component(&sha_prefix)
    )
}

fn preview_info_cache_key(
    asset_id: &str,
    content_sha256: &str,
    rel_path: &str,
    media_kind: &str,
    seq_fps: montacut_ir::time::Fps,
) -> String {
    format!(
        "{asset_id}:{content_sha256}:{rel_path}:{media_kind}:{}:{}",
        seq_fps.num, seq_fps.den
    )
}

fn build_asset_preview_info(
    asset: &MediaAsset,
    probe: &PreviewProbeData,
    seq_fps: montacut_ir::time::Fps,
    thumbnail_cached: bool,
) -> AssetPreviewInfoResp {
    let duration_seconds = asset_duration_seconds(asset);
    let duration_frames = (duration_seconds * fps_to_f64(seq_fps)).round() as i64;
    let has_audio = asset.media_kind == MediaKind::Audio
        || asset.embedded_audio_present
        || probe.has_audio;
    let (fps_num, fps_den) = if probe.fps_num > 0 && probe.fps_den > 0 {
        (probe.fps_num, probe.fps_den)
    } else if seq_fps.num > 0 && seq_fps.den > 0 {
        (seq_fps.num, seq_fps.den)
    } else {
        (0, 1)
    };
    AssetPreviewInfoResp {
        asset_id: asset.asset_id.clone(),
        media_kind: asset.media_kind.as_str().to_string(),
        rel_path: asset.rel_path.clone(),
        preview_url: format!("/media/{}", percent_encode_path_segments(&asset.rel_path)),
        thumbnail_url: asset_thumbnail_url(&asset.asset_id, &asset.content_sha256),
        width: probe.width,
        height: probe.height,
        duration_seconds,
        duration_frames,
        fps_num,
        fps_den,
        has_audio,
        audio_channels: probe.audio_channels,
        audio_sample_rate: probe.audio_sample_rate.or_else(|| {
            if asset.media_kind == MediaKind::Audio {
                Some(asset.stream_timebase)
            } else {
                None
            }
        }),
        stream_timebase: asset.stream_timebase,
        thumbnail_cached,
    }
}

fn preview_thumbnail_cache_path(state: &ServerState, asset: &MediaAsset) -> PathBuf {
    let safe_id: String = asset
        .asset_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let sha_prefix: String = asset.content_sha256.chars().take(12).collect();
    state
        .config
        .cache_dir
        .join("thumbnails")
        .join(format!("{safe_id}_{sha_prefix}.png"))
}

fn generate_asset_thumbnail(
    source: &Path,
    kind: MediaKind,
    cache_path: &Path,
) -> Result<Vec<u8>, String> {
    let cache_dir = cache_path
        .parent()
        .ok_or_else(|| "thumbnail cache dir missing".to_string())?;
    fs::create_dir_all(cache_dir).map_err(|e| format!("thumbnail cache dir: {e}"))?;
    let file_name = cache_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("thumb.png");
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = cache_dir.join(format!(".{file_name}.{}.{}.tmp.png", std::process::id(), nanos));
    let mut cmd = Command::new(resolve_tool_bin("ffmpeg"));
    cmd.arg("-v").arg("error").arg("-y");
    match kind {
        MediaKind::Audio => {
            cmd.arg("-i")
                .arg(source)
                .arg("-filter_complex")
                .arg("showwavespic=s=320x180:colors=0x60a5fa")
                .arg("-frames:v")
                .arg("1");
        }
        MediaKind::Video => {
            cmd.arg("-ss")
                .arg("0")
                .arg("-i")
                .arg(source)
                .arg("-frames:v")
                .arg("1")
                .arg("-vf")
                .arg("scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2:color=0x0d1118");
        }
        MediaKind::Image => {
            cmd.arg("-i")
                .arg(source)
                .arg("-frames:v")
                .arg("1")
                .arg("-vf")
                .arg("scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2:color=0x0d1118");
        }
        MediaKind::Subtitle => {
            return Err("subtitle assets have no raster thumbnail".to_string());
        }
    }
    cmd.arg("-update").arg("1").arg(&tmp);
    let output = cmd
        .output()
        .map_err(|e| format!("spawn ffmpeg thumbnail: {e}"))?;
    if !output.status.success() {
        let _ = fs::remove_file(&tmp);
        return Err(format!(
            "ffmpeg thumbnail failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let bytes = fs::read(&tmp).map_err(|e| format!("read thumbnail tmp: {e}"))?;
    if bytes.is_empty() {
        let _ = fs::remove_file(&tmp);
        return Err("ffmpeg produced empty thumbnail".to_string());
    }
    if fs::rename(&tmp, cache_path).is_err() {
        let _ = fs::write(cache_path, &bytes);
        let _ = fs::remove_file(&tmp);
    }
    Ok(bytes)
}

fn workflow_cut_thumb_cache_path(
    state: &ServerState,
    slot_id: &str,
    version: u32,
    file: &str,
) -> PathBuf {
    let safe_slot: String = slot_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    file.hash(&mut hasher);
    let digest = hasher.finish();
    state
        .config
        .cache_dir
        .join("workflow-thumbnails")
        .join(format!("{safe_slot}_v{version}_{digest:016x}.png"))
}

fn resolve_workflow_cut_abs_path(
    host: &ProjectHost,
    file: &str,
) -> Option<PathBuf> {
    [host.media_root.as_ref(), host.project_root.as_ref()]
        .into_iter()
        .flatten()
        .map(|root| root.join(file))
        .find(|p| p.is_file())
        .or_else(|| {
            let p = PathBuf::from(file);
            if p.is_absolute() && p.is_file() { Some(p) } else { None }
        })
}

fn workflow_cut_thumbnail_jobs(
    state: &ServerState,
    host: &ProjectHost,
) -> Vec<(PathBuf, MediaKind, PathBuf)> {
    let mut jobs = Vec::new();
    for cut in &host.workflow_sidecar.cuts {
        if !matches!(cut.state.as_str(), "approved" | "fallback" | "review_pending") {
            continue;
        }
        let Some(file) = cut.file.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let Some(abs) = resolve_workflow_cut_abs_path(host, file) else { continue; };
        let Some(kind) = workflow_media_kind(&abs) else { continue; };
        let cache = workflow_cut_thumb_cache_path(state, &cut.slot_id, cut.version, file);
        if cache.is_file() {
            continue;
        }
        jobs.push((abs, kind, cache));
    }
    jobs
}

async fn prewarm_workflow_cut_thumbnails(state: &Arc<ServerState>) {
    let jobs = match state.host.lock() {
        Ok(host) => workflow_cut_thumbnail_jobs(state, &host),
        Err(_) => return,
    };
    if jobs.is_empty() {
        return;
    }
    let _ = tokio::task::spawn_blocking(move || {
        for (source, kind, cache) in jobs {
            let _ = generate_asset_thumbnail(&source, kind, &cache);
        }
    })
    .await;
}

#[derive(Deserialize)]
struct WorkflowCutThumbQuery {
    #[serde(rename = "slotId")]
    slot_id: String,
    #[serde(default)]
    v: Option<u32>,
    #[serde(default)]
    file: Option<String>,
}

async fn api_workflow_cut_thumbnail(
    State(state): State<Arc<ServerState>>,
    Query(q): Query<WorkflowCutThumbQuery>,
) -> Response {
    state.touch_activity();
    let (abs, kind, cache_path) = match state.host.lock() {
        Ok(host) => {
            let Some(cut) = host
                .workflow_sidecar
                .cuts
                .iter()
                .find(|c| c.slot_id == q.slot_id)
                .cloned()
            else {
                return (StatusCode::NOT_FOUND, "unknown workflow slot").into_response();
            };
            let requested = q
                .file
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let allowed = requested.as_deref().is_none_or(|f| {
                cut.file.as_deref() == Some(f)
                    || cut.fallback_still == f
                    || cut.versions.iter().any(|v| v.file.as_deref() == Some(f))
            });
            if !allowed {
                return (StatusCode::NOT_FOUND, "workflow file not found for slot").into_response();
            }
            let Some(file) = requested.or_else(|| cut.file.clone()) else {
                return (StatusCode::NOT_FOUND, "workflow cut has no file").into_response();
            };
            let Some(abs) = resolve_workflow_cut_abs_path(&host, &file) else {
                return (StatusCode::NOT_FOUND, "workflow media file not found").into_response();
            };
            let Some(kind) = workflow_media_kind(&abs) else {
                return (StatusCode::UNSUPPORTED_MEDIA_TYPE, "unsupported workflow media").into_response();
            };
            let version = q.v.unwrap_or(cut.version);
            let cache_path = workflow_cut_thumb_cache_path(&state, &cut.slot_id, version, &file);
            (abs, kind, cache_path)
        }
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, "host lock").into_response(),
    };
    if let Ok(bytes) = fs::read(&cache_path)
        && !bytes.is_empty()
    {
        return png_response(bytes);
    }
    let source = abs;
    let cache_bg = cache_path.clone();
    let result = tokio::task::spawn_blocking(move || {
        generate_asset_thumbnail(&source, kind, &cache_bg)
    })
    .await;
    match result {
        Ok(Ok(bytes)) => png_response(bytes),
        Ok(Err(e)) => (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    }
}

fn png_response(bytes: Vec<u8>) -> Response {
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/png"));
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=3600"),
    );
    (StatusCode::OK, headers, bytes).into_response()
}

async fn api_media_preview_info(
    State(state): State<Arc<ServerState>>,
    Query(q): Query<AssetPreviewQuery>,
) -> Result<Json<AssetPreviewInfoResp>, (StatusCode, String)> {
    state.touch_activity();
    let (asset, media_root, project_root, seq_fps) = {
        let host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        let project = host.session.project();
        let asset = project
            .assets
            .iter()
            .find(|a| a.asset_id == q.asset_id)
            .cloned()
            .ok_or_else(|| {
                (
                    StatusCode::NOT_FOUND,
                    format!("unknown asset_id: {}", q.asset_id),
                )
            })?;
        (
            asset,
            host.media_root.clone(),
            host.project_root.clone(),
            project.timeline.sequence.fps,
        )
    };
    let cache_key = preview_info_cache_key(
        &asset.asset_id,
        &asset.content_sha256,
        &asset.rel_path,
        asset.media_kind.as_str(),
        seq_fps,
    );
    if let Some(mut hit) = state
        .preview_info_cache
        .lock()
        .ok()
        .and_then(|g| g.get(&cache_key).cloned())
    {
        hit.thumbnail_cached = preview_thumbnail_cache_path(&state, &asset).is_file();
        return Ok(Json(hit));
    }
    let abs = resolve_asset_abs_path(&asset, media_root.as_deref(), project_root.as_deref());
    let probe = match abs {
        Some(path) => tokio::task::spawn_blocking(move || probe_asset_media_info(&path))
            .await
            .unwrap_or_default(),
        None => PreviewProbeData::default(),
    };
    let thumbnail_cached = preview_thumbnail_cache_path(&state, &asset).is_file();
    let resp = build_asset_preview_info(&asset, &probe, seq_fps, thumbnail_cached);
    if let Ok(mut g) = state.preview_info_cache.lock() {
        const PREVIEW_INFO_CACHE_MAX_ENTRIES: usize = 256;
        if g.len() >= PREVIEW_INFO_CACHE_MAX_ENTRIES && !g.contains_key(&cache_key)
            && let Some(oldest) = g.keys().next().cloned()
        {
            g.remove(&oldest);
        }
        g.insert(cache_key, resp.clone());
    }
    Ok(Json(resp))
}

async fn api_media_thumbnail(
    State(state): State<Arc<ServerState>>,
    Query(q): Query<AssetPreviewQuery>,
) -> Response {
    state.touch_activity();
    let (asset, media_root, project_root) = match state.host.lock() {
        Ok(host) => {
            let Some(asset) = host
                .session
                .project()
                .assets
                .iter()
                .find(|a| a.asset_id == q.asset_id)
                .cloned()
            else {
                return (StatusCode::NOT_FOUND, "unknown asset_id").into_response();
            };
            (asset, host.media_root.clone(), host.project_root.clone())
        }
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, "host lock").into_response(),
    };
    let Some(source) = resolve_asset_abs_path(&asset, media_root.as_deref(), project_root.as_deref())
    else {
        return (StatusCode::NOT_FOUND, "media file not found").into_response();
    };
    let cache_path = preview_thumbnail_cache_path(&state, &asset);
    if let Ok(bytes) = fs::read(&cache_path)
        && !bytes.is_empty()
    {
        return png_response(bytes);
    }
    let kind = asset.media_kind;
    let cache_path_bg = cache_path.clone();
    let result = tokio::task::spawn_blocking(move || {
        generate_asset_thumbnail(&source, kind, &cache_path_bg)
    })
    .await;
    match result {
        Ok(Ok(bytes)) => png_response(bytes),
        Ok(Err(e)) => (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    }
}

#[derive(Deserialize)]
struct SoundAlignReq {
    #[serde(default)]
    clip_ids: Vec<String>,
    #[serde(default)]
    main_track_index: usize,
}

#[derive(Serialize)]
struct SoundAlignClipDto {
    clip_id: String,
    envelope: Vec<f64>,
    locked: bool,
    current_start_frame: Option<i64>,
    start_bin: usize,
    count: usize,
}

#[derive(Serialize)]
struct SoundAlignResp {
    ok: bool,
    hop_sec: f64,
    fps: f64,
    sample_rate: u32,
    lod: u32,
    main_clip_id: String,
    main_track_index: usize,
    master_envelope: Vec<f64>,
    clips: Vec<SoundAlignClipDto>,
    plan: AlignPlan,
}

fn audio_track_ids(project: &Project) -> BTreeSet<&str> {
    project
        .timeline
        .tracks
        .iter()
        .filter(|t| {
            matches!(
                t.kind,
                TrackKind::AudioMaster
                    | TrackKind::AudioVocalGuide
                    | TrackKind::AudioMrGuide
                    | TrackKind::AudioSfx
                    | TrackKind::AudioDialogue
                    | TrackKind::AudioBgm
            )
        })
        .map(|t| t.track_id.as_str())
        .collect()
}

fn clip_envelope_for_project(
    state: &ServerState,
    project: &Project,
    bins_cache: &mut HashMap<String, Vec<WaveformBin>>,
    clip: &Clip,
    fps: montacut_ir::time::Fps,
    sample_rate: u32,
) -> Result<EnvelopeSlice, String> {
    if !bins_cache.contains_key(&clip.asset_id) {
        let bins =
            load_asset_waveform_bins(state, &clip.asset_id, SOUND_ALIGN_LOD, Some(project))?;
        bins_cache.insert(clip.asset_id.clone(), bins);
    }
    let bins = bins_cache
        .get(&clip.asset_id)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    Ok(envelope_for_clip(
        bins,
        clip,
        fps,
        sample_rate,
        SOUND_ALIGN_LOD,
    ))
}

fn sound_align_plan_for_project(
    state: &ServerState,
    project: &Project,
    clip_ids: Vec<String>,
    main_track_index: usize,
    master_clip_id: Option<&str>,
) -> Result<SoundAlignResp, (StatusCode, String)> {
    let sample_rate = project.timeline.sequence.audio_sample_rate.max(1);
    let fps = project.timeline.sequence.fps;
    let fps_val = (fps.num.max(1) as f64 / fps.den.max(1) as f64).max(1.0);
    let hop_sec = SOUND_ALIGN_LOD as f64 / sample_rate as f64;
    let audio_tracks = audio_track_ids(project);
    let master = if let Some(id) = master_clip_id {
        project
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == id)
            .ok_or_else(|| {
                (
                    StatusCode::BAD_REQUEST,
                    format!("unknown master clip_id: {id}"),
                )
            })?
    } else {
        project
            .timeline
            .clips
            .iter()
            .filter(|c| audio_tracks.contains(c.track_id.as_str()))
            .fold(None::<&Clip>, |best, c| match best {
                None => Some(c),
                Some(b) => {
                    let cd = c.tl_range.end.num - c.tl_range.start.num;
                    let bd = b.tl_range.end.num - b.tl_range.start.num;
                    if cd > bd { Some(c) } else { Some(b) }
                }
            })
            .ok_or_else(|| {
                (
                    StatusCode::BAD_REQUEST,
                    "기준 원곡(오디오 트랙)이 없습니다. 마스터 오디오를 먼저 올려주세요.".to_string(),
                )
            })?
    };
    let mut bins_cache: HashMap<String, Vec<WaveformBin>> = HashMap::new();
    let master_slice =
        clip_envelope_for_project(state, project, &mut bins_cache, master, fps, sample_rate)
            .map_err(|e| (waveform_error_status(&e), e))?;
    let requested_ids: Vec<String> = if clip_ids.is_empty() {
        project
            .timeline
            .clips
            .iter()
            .map(|c| c.clip_id.clone())
            .collect()
    } else {
        clip_ids
    };
    let mut inputs = Vec::with_capacity(requested_ids.len());
    let mut clip_dtos = Vec::with_capacity(requested_ids.len());
    for clip_id in &requested_ids {
        let clip = project
            .timeline
            .clips
            .iter()
            .find(|c| &c.clip_id == clip_id)
            .ok_or_else(|| {
                (
                    StatusCode::BAD_REQUEST,
                    format!("unknown clip_id: {clip_id}"),
                )
            })?;
        let slice =
            clip_envelope_for_project(state, project, &mut bins_cache, clip, fps, sample_rate)
                .map_err(|e| (waveform_error_status(&e), e))?;
        let locked = project.lock_table.iter().any(|l| {
            l.strength == LockStrength::HardLock
                && l.scope.clip_ids.iter().any(|id| id == clip_id)
        });
        let current_start_frame = Some(clip.tl_range.start.num);
        inputs.push(AlignClipInput {
            clip_id: clip_id.clone(),
            envelope: slice.envelope.clone(),
            locked,
            current_start_frame,
        });
        clip_dtos.push(SoundAlignClipDto {
            clip_id: clip_id.clone(),
            envelope: slice.envelope,
            locked,
            current_start_frame,
            start_bin: slice.start_bin,
            count: slice.count,
        });
    }
    let plan = plan_sound_align(
        &inputs,
        &master_slice.envelope,
        hop_sec,
        fps_val,
        main_track_index,
    );
    Ok(SoundAlignResp {
        ok: true,
        hop_sec,
        fps: fps_val,
        sample_rate,
        lod: SOUND_ALIGN_LOD,
        main_clip_id: master.clip_id.clone(),
        main_track_index,
        master_envelope: master_slice.envelope,
        clips: clip_dtos,
        plan,
    })
}

async fn api_sound_align_analyze(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<SoundAlignReq>,
) -> Result<Json<SoundAlignResp>, (StatusCode, String)> {
    state.touch_activity();
    let project = {
        let host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        host.session.project().clone()
    };
    let resp = sound_align_plan_for_project(
        &state,
        &project,
        req.clip_ids,
        req.main_track_index,
        None,
    )?;
    Ok(Json(resp))
}


fn auto_edit_error_response(err: AutoEditError) -> (StatusCode, Json<serde_json::Value>) {
    (
        StatusCode::BAD_REQUEST,
        Json(serde_json::json!({
            "ok": false,
            "code": err.code,
            "message": err.message,
            "path": err.path,
        })),
    )
}

fn auto_edit_error(
    code: &str,
    message: impl Into<String>,
    path: impl Into<String>,
) -> (StatusCode, Json<serde_json::Value>) {
    auto_edit_error_response(AutoEditError::new(code, message, path))
}

fn auto_edit_outcome_error(out: CommandOutcome) -> String {
    match out {
        CommandOutcome::Committed { .. } => String::new(),
        CommandOutcome::ReviewPending { reason, .. } => format!("review pending: {reason:?}"),
        CommandOutcome::Rejected { diagnostics, .. } => diagnostics
            .first()
            .map(|d| {
                format!(
                    "{}:{}",
                    d.diagnostic.primary_code.as_str(),
                    d.detail.suggested_resolutions.join(",")
                )
            })
            .unwrap_or_else(|| "REJECTED".into()),
    }
}

fn auto_edit_parse_role(role: Option<&str>, default: AssetRole) -> AssetRole {
    match role {
        Some(raw) => serde_json::from_value::<AssetRole>(serde_json::Value::String(raw.to_string()))
            .unwrap_or(default),
        None => default,
    }
}

fn auto_edit_rational_frames(t: &RationalTime, fps_num: u32, fps_den: u32) -> i64 {
    let secs = t.num as f64 * t.rate_den.max(1) as f64 / t.timebase.max(1) as f64;
    let fps = fps_num.max(1) as f64 / fps_den.max(1) as f64;
    (secs * fps).round().max(0.0) as i64
}

fn auto_edit_ensure_track(
    project: &Project,
    kind: TrackKind,
    preferred_id: &str,
    prefix: &str,
) -> (Option<Track>, String) {
    let track_is_empty = |track_id: &str| {
        !project
            .timeline
            .clips
            .iter()
            .any(|c| c.track_id == track_id)
    };
    if let Some(track) = project.timeline.tracks.iter().find(|t| {
        t.kind == kind && t.track_id == preferred_id && track_is_empty(&t.track_id)
    }) {
        return (None, track.track_id.clone());
    }
    if let Some(track) = project
        .timeline
        .tracks
        .iter()
        .find(|t| t.kind == kind && track_is_empty(&t.track_id))
    {
        return (None, track.track_id.clone());
    }
    let max_order = project.timeline.tracks.iter().map(|t| t.order).max().unwrap_or(0);
    let mut n = 1u32;
    let track_id = loop {
        let id = if n == 1 {
            preferred_id.to_string()
        } else {
            format!("{prefix}_{n}")
        };
        if !project.timeline.tracks.iter().any(|t| t.track_id == id) {
            break id;
        }
        n += 1;
    };
    (
        Some(Track {
            track_id: track_id.clone(),
            kind,
            order: max_order + 1,
            magnetic_mode: false,
            muted: false,
            solo: false,
            export_enabled: true,
        }),
        track_id,
    )
}

async fn run_auto_edit_recipe(
    state: &Arc<ServerState>,
    raw: serde_json::Value,
) -> Result<serde_json::Value, (StatusCode, Json<serde_json::Value>)> {
    let req: AutoEditRecipeReq = serde_json::from_value(raw).map_err(|e| {
        auto_edit_error(
            "AUTO_EDIT_PAYLOAD_INVALID",
            format!("invalid recipe shape: {e}"),
            "$",
        )
    })?;
    let recipe: NormalizedAutoEditRecipe =
        normalize_auto_edit_recipe(req).map_err(auto_edit_error_response)?;

    // Stage 1: insert sound + clip list into the timeline (host lock only here).
    let (
        project_after_insert,
        fps,
        applied_insert,
        clip_ids,
        text_clip_ids,
        sound_clip_id,
        video_track_id,
    ) = {
        let mut host = state
            .host
            .lock()
            .map_err(|_| auto_edit_error("AUTO_EDIT_EXECUTION_FAILED", "host lock", "$"))?;
        let project = host.session.project().clone();
        let fps = project.timeline.sequence.fps;
        let mut commands: Vec<ManualCommand> = Vec::new();
        let mut applied: Vec<String> = Vec::new();

        for (i, clip) in recipe.clips.iter().enumerate() {
            if !project.assets.iter().any(|a| a.asset_id == clip.asset_id) {
                return Err(auto_edit_error(
                    "AUTO_EDIT_CLIP_INVALID",
                    format!("unknown assetId: {}", clip.asset_id),
                    format!("$.clips[{i}].assetId"),
                ));
            }
        }

        let audio_track_set: BTreeSet<String> = audio_track_ids(&project)
            .into_iter()
            .map(str::to_string)
            .collect();
        let sound_clip_id: String;
        if let Some(cid) = recipe.sound.clip_id.as_deref() {
            let clip = project
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == cid)
                .ok_or_else(|| {
                    auto_edit_error(
                        "AUTO_EDIT_SOUND_INVALID",
                        format!("unknown sound clipId: {cid}"),
                        "$.sound.clipId",
                    )
                })?;
            sound_clip_id = clip.clip_id.clone();
        } else {
            let asset_id = recipe.sound.asset_id.clone().ok_or_else(|| {
                auto_edit_error(
                    "AUTO_EDIT_SOUND_INVALID",
                    "sound.assetId or sound.clipId required",
                    "$.sound",
                )
            })?;
            let asset = project
                .assets
                .iter()
                .find(|a| a.asset_id == asset_id)
                .ok_or_else(|| {
                    auto_edit_error(
                        "AUTO_EDIT_SOUND_INVALID",
                        format!("unknown sound assetId: {asset_id}"),
                        "$.sound.assetId",
                    )
                })?;
            if let Some(existing) = project
                .timeline
                .clips
                .iter()
                .find(|c| c.asset_id == asset_id && audio_track_set.contains(&c.track_id))
            {
                sound_clip_id = existing.clip_id.clone();
            } else {
                let dur_frames = auto_edit_rational_frames(&asset.duration, fps.num, fps.den).max(1);
                let (maybe_track, track_id) = auto_edit_ensure_track(
                    &project,
                    TrackKind::AudioMaster,
                    "trk_auto_audio",
                    "trk_auto_audio",
                );
                if let Some(track) = maybe_track {
                    commands.push(ManualCommand::AddTrack { track });
                    applied.push(format!("add_track:{track_id}"));
                }
                let mut new_id = "clp_auto_sound".to_string();
                let mut n = 1u32;
                while project.timeline.clips.iter().any(|c| c.clip_id == new_id) {
                    n += 1;
                    new_id = format!("clp_auto_sound_{n}");
                }
                let role = auto_edit_parse_role(Some(&recipe.sound.role), AssetRole::MasterAudio);
                commands.push(ManualCommand::InsertClip {
                    track_id: track_id.clone(),
                    at_time: frames_t(0, fps),
                    asset_id: asset_id.clone(),
                    src_range: TimeRange {
                        start: frames_t(0, fps),
                        end: frames_t(dur_frames, fps),
                    },
                    new_clip_id: new_id.clone(),
                    role_hint: Some(role),
                    ripple_override: Some(false),
                });
                applied.push(format!("insert_sound:{new_id}"));
                sound_clip_id = new_id;
            }
        }

        let (maybe_video_track, video_track_id) = auto_edit_ensure_track(
            &project,
            TrackKind::VideoPrimary,
            "trk_v1",
            "trk_auto_video",
        );
        if let Some(track) = maybe_video_track {
            commands.push(ManualCommand::AddTrack { track });
            applied.push(format!("add_track:{video_track_id}"));
        }

        let mut used_ids: BTreeSet<String> = project
            .timeline
            .clips
            .iter()
            .map(|c| c.clip_id.clone())
            .collect();
        used_ids.insert(sound_clip_id.clone());
        let mut cursor = recipe.rules.start_frame;
        let mut clip_ids: Vec<String> = Vec::new();
        for (i, clip) in recipe.clips.iter().enumerate() {
            if let Some(cid) = clip.clip_id.as_deref()
                && let Some(existing) = project.timeline.clips.iter().find(|c| c.clip_id == cid)
            {
                clip_ids.push(existing.clip_id.clone());
                cursor = cursor.max(existing.tl_range.end.num + recipe.rules.gap_frames);
                continue;
            }
            let dur = clip.src_range.end - clip.src_range.start;
            let at_frame = if recipe.rules.placement == "sequential" {
                let f = cursor;
                cursor += dur + recipe.rules.gap_frames;
                f
            } else {
                recipe.rules.start_frame + clip.src_range.start
            };
            let new_id = match clip.clip_id.as_deref() {
                Some(id) => {
                    if !used_ids.insert(id.to_string()) {
                        return Err(auto_edit_error(
                            "AUTO_EDIT_CLIP_INVALID",
                            format!("duplicate clipId: {id}"),
                            format!("$.clips[{i}].clipId"),
                        ));
                    }
                    id.to_string()
                }
                None => {
                    let mut base = format!("clp_auto_{}", i + 1);
                    let mut n = 1u32;
                    while used_ids.contains(&base) {
                        n += 1;
                        base = format!("clp_auto_{}_{n}", i + 1);
                    }
                    used_ids.insert(base.clone());
                    base
                }
            };
            let role = auto_edit_parse_role(clip.role.as_deref(), AssetRole::Drama);
            commands.push(ManualCommand::InsertClip {
                track_id: video_track_id.clone(),
                at_time: frames_t(at_frame, fps),
                asset_id: clip.asset_id.clone(),
                src_range: TimeRange {
                    start: frames_t(clip.src_range.start, fps),
                    end: frames_t(clip.src_range.end, fps),
                },
                new_clip_id: new_id.clone(),
                role_hint: Some(role),
                ripple_override: Some(false),
            });
            applied.push(format!("insert_clip:{new_id}"));
            clip_ids.push(new_id);
        }

        let mut text_clip_ids: Vec<String> = Vec::new();
        if !recipe.text_clips.is_empty() {
            let mut subtitle_track_id = project
                .timeline
                .tracks
                .iter()
                .find(|t| t.kind == TrackKind::Subtitle)
                .map(|t| t.track_id.clone());
            if subtitle_track_id.is_none() {
                let max_order = project.timeline.tracks.iter().map(|t| t.order).max().unwrap_or(0);
                let mut track_id = "trk_sub".to_string();
                let mut n = 1u32;
                while project.timeline.tracks.iter().any(|t| t.track_id == track_id) {
                    n += 1;
                    track_id = format!("trk_sub_{n}");
                }
                commands.push(ManualCommand::AddTrack {
                    track: Track {
                        track_id: track_id.clone(),
                        kind: TrackKind::Subtitle,
                        order: max_order + 1,
                        magnetic_mode: false,
                        muted: false,
                        solo: false,
                        export_enabled: true,
                    },
                });
                applied.push(format!("add_track:{track_id}"));
                subtitle_track_id = Some(track_id);
            }
            let subtitle_track_id = subtitle_track_id.unwrap_or_else(|| "trk_sub".to_string());
            let existing_subtitle_ids: BTreeSet<String> = project
                .timeline
                .subtitles
                .iter()
                .map(|s| s.subtitle_id.clone())
                .collect();
            let mut used_subtitle_ids = existing_subtitle_ids.clone();
            for (i, tc) in recipe.text_clips.iter().enumerate() {
                let subtitle_id = match tc.subtitle_id.as_deref() {
                    Some(id) => id.to_string(),
                    None => {
                        let mut base = format!("sub_txt_auto_{}", i + 1);
                        let mut n = 1u32;
                        while used_subtitle_ids.contains(&base) {
                            n += 1;
                            base = format!("sub_txt_auto_{}_{n}", i + 1);
                        }
                        base
                    }
                };
                used_subtitle_ids.insert(subtitle_id.clone());
                let tl_range = TimeRange {
                    start: frames_t(tc.start_frame, fps),
                    end: frames_t(tc.end_frame, fps),
                };
                if existing_subtitle_ids.contains(&subtitle_id) {
                    commands.push(ManualCommand::UpdateSubtitle {
                        subtitle_id: subtitle_id.clone(),
                        new_tl_range: tl_range,
                        new_text: tc.text.clone(),
                        new_style: Some(tc.style.clone()),
                    });
                    applied.push(format!("update_text_clip:{subtitle_id}"));
                } else {
                    commands.push(ManualCommand::AddSubtitle {
                        subtitle: Subtitle {
                            subtitle_id: subtitle_id.clone(),
                            track_id: subtitle_track_id.clone(),
                            tl_range,
                            text: tc.text.clone(),
                            language: "ko".into(),
                            font_sha256: None,
                            style: Some(tc.style.clone()),
                        },
                    });
                    applied.push(format!("add_text_clip:{subtitle_id}"));
                }
                text_clip_ids.push(subtitle_id);
            }
        }

        if !commands.is_empty() {
            let out = host.commit_manual_batch(commands).map_err(|e| {
                auto_edit_error("AUTO_EDIT_EXECUTION_FAILED", e, "$")
            })?;
            if !matches!(out, CommandOutcome::Committed { .. }) {
                return Err(auto_edit_error(
                    "AUTO_EDIT_EXECUTION_FAILED",
                    auto_edit_outcome_error(out),
                    "$",
                ));
            }
        }
        (
            host.session.project().clone(),
            fps,
            applied,
            clip_ids,
            text_clip_ids,
            sound_clip_id,
            video_track_id,
        )
    };

    // Stage 2: sound alignment plan (waveform lazy-generation locks host itself).
    let mut applied = applied_insert;
    let mut sound_align_summary = serde_json::json!({
        "applied": false,
        "moved": 0,
        "unplaced": 0,
        "assignments": [],
        "unplacedItems": [],
    });
    let mut aligned_ids: BTreeSet<String> = BTreeSet::new();
    let mut align_commands: Vec<ManualCommand> = Vec::new();
    if recipe.rules.sound_align {
        let align = sound_align_plan_for_project(
            state,
            &project_after_insert,
            clip_ids.clone(),
            0,
            Some(&sound_clip_id),
        )
        .map_err(|(_, msg)| {
            auto_edit_error("AUTO_EDIT_EXECUTION_FAILED", msg, "$.rules.soundAlign")
        })?;
        let base_track_id = align
            .plan
            .assignments
            .iter()
            .find_map(|a| {
                project_after_insert
                    .timeline
                    .clips
                    .iter()
                    .find(|c| c.clip_id == a.clip_id)
                    .map(|c| c.track_id.clone())
            })
            .unwrap_or_else(|| video_track_id.clone());
        let mut track_for_index: HashMap<usize, String> = HashMap::new();
        track_for_index.insert(align.plan.main_track_index, base_track_id);
        for a in &align.plan.assignments {
            if track_for_index.contains_key(&a.track_index) {
                continue;
            }
            let pref = format!("trk_auto_align_{}", a.track_index + 1);
            let (maybe_track, tid) = auto_edit_ensure_track(
                &project_after_insert,
                TrackKind::VideoPrimary,
                &pref,
                &pref,
            );
            if let Some(track) = maybe_track {
                align_commands.push(ManualCommand::AddTrack { track });
                applied.push(format!("add_track:{tid}"));
            }
            track_for_index.insert(a.track_index, tid);
        }
        let moves: Vec<ClipMoveSpec> = align
            .plan
            .assignments
            .iter()
            .map(|a| ClipMoveSpec {
                clip_id: a.clip_id.clone(),
                new_start: frames_t(a.start_frame, fps),
                target_track_id: track_for_index.get(&a.track_index).cloned(),
            })
            .collect();
        if !moves.is_empty() {
            align_commands.push(ManualCommand::MoveClips { moves });
            for a in &align.plan.assignments {
                aligned_ids.insert(a.clip_id.clone());
            }
            applied.push(format!("sound_align:{}", align.plan.assignments.len()));
        }
        sound_align_summary = serde_json::json!({
            "applied": true,
            "moved": align.plan.assignments.len(),
            "unplaced": align.plan.unplaced.len(),
            "mainClipId": align.main_clip_id,
            "assignments": align.plan.assignments,
            "unplacedItems": align.plan.unplaced,
        });
    }

    // Stage 3: apply alignment moves + capture final state.
    let (
        final_project,
        view_state,
        hashes,
        dirty,
        can_undo,
        can_redo,
        pre_render_gate,
        placements,
    ) = {
        let mut host = state
            .host
            .lock()
            .map_err(|_| auto_edit_error("AUTO_EDIT_EXECUTION_FAILED", "host lock", "$"))?;
        if !align_commands.is_empty() {
            let out = host.commit_manual_batch(align_commands).map_err(|e| {
                auto_edit_error("AUTO_EDIT_EXECUTION_FAILED", e, "$.rules.soundAlign")
            })?;
            if !matches!(out, CommandOutcome::Committed { .. }) {
                return Err(auto_edit_error(
                    "AUTO_EDIT_EXECUTION_FAILED",
                    auto_edit_outcome_error(out),
                    "$.rules.soundAlign",
                ));
            }
        }
        let final_project = host.session.project().clone();
        let mut placements = Vec::with_capacity(clip_ids.len());
        for cid in &clip_ids {
            let clip = final_project
                .timeline
                .clips
                .iter()
                .find(|c| &c.clip_id == cid)
                .ok_or_else(|| {
                    auto_edit_error(
                        "AUTO_EDIT_EXECUTION_FAILED",
                        format!("clip missing after edit: {cid}"),
                        "$.clips",
                    )
                })?;
            placements.push(serde_json::json!({
                "clipId": clip.clip_id,
                "trackId": clip.track_id,
                "startFrame": clip.tl_range.start.num,
                "endFrame": clip.tl_range.end.num,
                "aligned": aligned_ids.contains(&clip.clip_id),
            }));
        }
        let hashes = host.session.four_state_hashes_cached().map_err(|e| {
            auto_edit_error("AUTO_EDIT_EXECUTION_FAILED", e.to_string(), "$")
        })?;
        let pre_render_gate = host.pre_render_status();
        let view_state = host.session.view_state().clone();
        let dirty = host.is_dirty();
        let can_undo = !host.session.undo_stack().is_empty();
        let can_redo = !host.session.redo_stack().is_empty();
        (
            final_project,
            view_state,
            hashes,
            dirty,
            can_undo,
            can_redo,
            pre_render_gate,
            placements,
        )
    };

    let mut render_resp: Option<LocalRenderResponse> = None;
    if recipe.render.enabled {
        let project_for_render = final_project.clone();
        let media_root = {
            state
                .host
                .lock()
                .ok()
                .and_then(|h| h.media_root.clone())
        }
        .or_else(|| state.config.u08_htp_copy.clone())
        .unwrap_or_else(|| PathBuf::from("."));
        let default_out_dir = server_out_dir(state).join("renders");
        let allowed_roots = vec![state.config.cache_dir.clone(), server_out_dir(state)];
        let export_settings = match recipe.render.export_settings.clone() {
            Some(v) => Some(
                serde_json::from_value::<montacut_media::effect_render::ExportSettingsInput>(v)
                    .map_err(|e| {
                        auto_edit_error(
                            "AUTO_EDIT_RENDER_INVALID",
                            format!("invalid exportSettings: {e}"),
                            "$.render.exportSettings",
                        )
                    })?,
            ),
            None => None,
        };
        let req = LocalRenderRequest {
            compare_mode: Some("sw-bitexact".into()),
            preset: Some(recipe.render.preset.clone()),
            out_dir: recipe.render.out_dir.clone(),
            dual_verify: Some(false),
            verify_replay: None,
            compare_preview: Some(false),
            export_settings,
            effect_recipes: None,
            range_start_frame: None,
            range_end_frame: None,
        };
        let compositor = Arc::clone(&state.compositor);
        let (code, resp) = tokio::task::spawn_blocking(move || {
            execute_local_render(
                &project_for_render,
                &media_root,
                &compositor,
                &default_out_dir,
                &allowed_roots,
                &req,
            )
        })
        .await
        .map_err(|e| {
            auto_edit_error(
                "AUTO_EDIT_EXECUTION_FAILED",
                format!("render task: {e}"),
                "$.render",
            )
        })?;
        if code >= 400 || !resp.ok {
            return Err(auto_edit_error(
                "AUTO_EDIT_EXECUTION_FAILED",
                resp.error
                    .clone()
                    .unwrap_or_else(|| format!("render status {code}")),
                "$.render",
            ));
        }
        render_resp = Some(resp);
    }

    let text_clips_resp: Vec<serde_json::Value> = text_clip_ids
        .iter()
        .filter_map(|id| {
            final_project
                .timeline
                .subtitles
                .iter()
                .find(|s| &s.subtitle_id == id)
                .map(|s| {
                    serde_json::json!({
                        "subtitleId": s.subtitle_id,
                        "trackId": s.track_id,
                        "startFrame": s.tl_range.start.num,
                        "endFrame": s.tl_range.end.num,
                        "text": s.text,
                        "style": s.style,
                    })
                })
        })
        .collect();
    Ok(serde_json::json!({
        "ok": true,
        "recipeId": recipe.recipe_id,
        "recipe": recipe,
        "applied": applied,
        "placements": placements,
        "textClips": text_clips_resp,
        "soundAlign": sound_align_summary,
        "render": render_resp,
        "project": final_project,
        "view_state": view_state,
        "hashes": hashes,
        "dirty": dirty,
        "can_undo": can_undo,
        "can_redo": can_redo,
        "pre_render_gate": pre_render_gate,
    }))
}

async fn api_autoedit_recipe(
    State(state): State<Arc<ServerState>>,
    Json(raw): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    state.touch_edit_activity();
    let resp = run_auto_edit_recipe(&state, raw).await?;
    schedule_audio_refresh(&state);
    Ok(Json(resp))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct TextClipRecipeReq {
    #[serde(default, alias = "text_clips")]
    text_clips: Vec<AutoEditTextClipReq>,
}

/// AI/API recipe endpoint dedicated to adding/updating timeline text clips.
async fn api_text_clips_recipe(
    State(state): State<Arc<ServerState>>,
    Json(raw): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    state.touch_edit_activity();
    let t0 = Instant::now();
    let req: TextClipRecipeReq = serde_json::from_value(raw).map_err(|e| {
        auto_edit_error(
            "AUTO_EDIT_PAYLOAD_INVALID",
            format!("invalid text clip recipe shape: {e}"),
            "$",
        )
    })?;
    if req.text_clips.is_empty() {
        return Err(auto_edit_error(
            "AUTO_EDIT_TEXT_CLIP_INVALID",
            "textClips must contain at least one entry",
            "$.textClips",
        ));
    }
    let entries = normalize_text_clip_reqs(req.text_clips).map_err(auto_edit_error_response)?;
    let mut host = state
        .host
        .lock()
        .map_err(|_| auto_edit_error("AUTO_EDIT_EXECUTION_FAILED", "host lock", "$"))?;
    let project = host.session.project().clone();
    let fps = project.timeline.sequence.fps;
    let mut commands: Vec<ManualCommand> = Vec::new();
    let mut applied: Vec<String> = Vec::new();
    let mut subtitle_track_id = project
        .timeline
        .tracks
        .iter()
        .find(|t| t.kind == TrackKind::Subtitle)
        .map(|t| t.track_id.clone());
    if subtitle_track_id.is_none() {
        let max_order = project.timeline.tracks.iter().map(|t| t.order).max().unwrap_or(0);
        let mut track_id = "trk_sub".to_string();
        let mut n = 1u32;
        while project.timeline.tracks.iter().any(|t| t.track_id == track_id) {
            n += 1;
            track_id = format!("trk_sub_{n}");
        }
        commands.push(ManualCommand::AddTrack {
            track: Track {
                track_id: track_id.clone(),
                kind: TrackKind::Subtitle,
                order: max_order + 1,
                magnetic_mode: false,
                muted: false,
                solo: false,
                export_enabled: true,
            },
        });
        applied.push(format!("add_track:{track_id}"));
        subtitle_track_id = Some(track_id);
    }
    let subtitle_track_id = subtitle_track_id.unwrap_or_else(|| "trk_sub".to_string());
    let existing_subtitle_ids: BTreeSet<String> = project
        .timeline
        .subtitles
        .iter()
        .map(|s| s.subtitle_id.clone())
        .collect();
    let mut used_subtitle_ids = existing_subtitle_ids.clone();
    let mut text_clip_ids: Vec<String> = Vec::new();
    for (i, tc) in entries.iter().enumerate() {
        let subtitle_id = match tc.subtitle_id.as_deref() {
            Some(id) => id.to_string(),
            None => {
                let mut base = format!("sub_txt_api_{}", i + 1);
                let mut n = 1u32;
                while used_subtitle_ids.contains(&base) {
                    n += 1;
                    base = format!("sub_txt_api_{}_{n}", i + 1);
                }
                base
            }
        };
        used_subtitle_ids.insert(subtitle_id.clone());
        let tl_range = TimeRange {
            start: frames_t(tc.start_frame, fps),
            end: frames_t(tc.end_frame, fps),
        };
        if existing_subtitle_ids.contains(&subtitle_id) {
            commands.push(ManualCommand::UpdateSubtitle {
                subtitle_id: subtitle_id.clone(),
                new_tl_range: tl_range,
                new_text: tc.text.clone(),
                new_style: Some(tc.style.clone()),
            });
            applied.push(format!("update_text_clip:{subtitle_id}"));
        } else {
            commands.push(ManualCommand::AddSubtitle {
                subtitle: Subtitle {
                    subtitle_id: subtitle_id.clone(),
                    track_id: subtitle_track_id.clone(),
                    tl_range,
                    text: tc.text.clone(),
                    language: "ko".into(),
                    font_sha256: None,
                    style: Some(tc.style.clone()),
                },
            });
            applied.push(format!("add_text_clip:{subtitle_id}"));
        }
        text_clip_ids.push(subtitle_id);
    }
    let outcome = host.commit_manual_batch(commands).map_err(|e| {
        auto_edit_error("AUTO_EDIT_EXECUTION_FAILED", e, "$")
    })?;
    if !matches!(outcome, CommandOutcome::Committed { .. }) {
        return Err(auto_edit_error(
            "AUTO_EDIT_EXECUTION_FAILED",
            auto_edit_outcome_error(outcome),
            "$",
        ));
    }
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let resp = build_state_snapshot_resp(&host, outcome, elapsed_ms)
        .map_err(|e| auto_edit_error("AUTO_EDIT_EXECUTION_FAILED", e, "$"))?;
    let text_clips_resp: Vec<serde_json::Value> = text_clip_ids
        .iter()
        .filter_map(|id| {
            resp.project
                .timeline
                .subtitles
                .iter()
                .find(|s| &s.subtitle_id == id)
                .map(|s| {
                    serde_json::json!({
                        "subtitleId": s.subtitle_id,
                        "trackId": s.track_id,
                        "startFrame": s.tl_range.start.num,
                        "endFrame": s.tl_range.end.num,
                        "text": s.text,
                        "style": s.style,
                    })
                })
        })
        .collect();
    schedule_audio_refresh(&state);
    Ok(Json(serde_json::json!({
        "ok": true,
        "applied": applied,
        "textClips": text_clips_resp,
        "project": resp.project,
        "view_state": resp.view_state,
        "hashes": resp.hashes,
        "dirty": resp.dirty,
        "can_undo": resp.can_undo,
        "can_redo": resp.can_redo,
        "pre_render_gate": resp.pre_render_gate,
    })))
}

async fn api_mcp_tools_call(
    State(state): State<Arc<ServerState>>,
    Json(raw): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    let tool = raw
        .get("name")
        .or_else(|| raw.get("tool"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let payload = raw
        .get("arguments")
        .or_else(|| raw.get("payload"))
        .cloned()
        .ok_or_else(|| {
            auto_edit_error(
                "AUTO_EDIT_PAYLOAD_INVALID",
                "MCP tools/call arguments required",
                "$.arguments",
            )
        })?;
    if tool == "montacut.wedding" {
        state.touch_edit_activity();
        let action_name = payload.get("action").and_then(|v| v.as_str()).unwrap_or("");
        if matches!(action_name, "measure_loudness" | "analyze_loudness") {
            return run_wedding_measure_loudness(&state).await;
        }
        if action_name == "run_output" {
            return run_wedding_output(&state, Some(payload)).await;
        }
        if action_name == "get_output_report" {
            return get_wedding_output_report(&state).await;
        }
        let mut host = state.host.lock().map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({
                    "ok": false,
                    "code": "WEDDING_HOST_LOCK",
                    "message": "host lock",
                    "path": "$",
                })),
            )
        })?;
        let resp = apply_wedding_action_to_host(&mut host, payload)?;
        return Ok(Json(resp));
    }
    if tool == "montacut.workflow" {
        state.touch_edit_activity();
        let mut host = state.host.lock().map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({
                    "ok": false,
                    "code": "WORKFLOW_HOST_LOCK",
                    "message": "host lock",
                    "path": "$",
                })),
            )
        })?;
        let resp = apply_workflow_action_to_host(&mut host, payload)?;
        return Ok(Json(resp));
    }
    if tool == "montacut.titleplate" {
        return execute_titleplate_action(&state, payload).await;
    }
    if tool == "montacut.lut" {
        state.touch_edit_activity();
        let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("apply");
        if action == "recipe" {
            return execute_lut_recipe(&state, payload).await;
        }
        return execute_lut_action(&state, payload).await;
    }
    if tool != "montacut.auto_edit" {
        return Err(auto_edit_error(
            "AUTO_EDIT_TRANSPORT_UNSUPPORTED",
            format!("unsupported MCP tool: {tool}"),
            "$.name",
        ));
    }
    state.touch_edit_activity();
    let resp = run_auto_edit_recipe(&state, payload).await?;
    schedule_audio_refresh(&state);
    Ok(Json(resp))
}

fn sanitize_title_plate_for_project(host: &mut ProjectHost) {
    let seq = &host.session.project().timeline.sequence;
    let (w, h) = (seq.width, seq.height);
    host.title_plate.sanitize_active_for_canvas(w, h);
}

fn sync_title_plate_layer(state: &ServerState) {
    if let Ok(host) = state.host.lock() {
        crate::title_plate_host::sync_title_plate_layer(
            &host.title_plate,
            &state.compositor.title_plate_layer,
        );
    }
}

fn clear_titleplate_preview_cache(state: &ServerState) {
    if let Ok(mut cache) = state.playback_frame_cache.lock() {
        cache.clear();
    }
}

fn titleplate_project_canvas(project: &Project) -> (serde_json::Value, serde_json::Value) {
    let seq = &project.timeline.sequence;
    (
        serde_json::json!({"width": seq.width, "height": seq.height}),
        serde_json::json!({"num": seq.fps.num, "den": seq.fps.den}),
    )
}

fn inject_titleplate_canvas(
    mut payload: serde_json::Value,
    canvas: &serde_json::Value,
    fps: &serde_json::Value,
    force: bool,
) -> serde_json::Value {
    if let Some(obj) = payload.as_object_mut() {
        if force || obj.get("canvas").is_none_or(|v| v.is_null()) {
            obj.insert("canvas".into(), canvas.clone());
        }
        if force || obj.get("fps").is_none_or(|v| v.is_null()) {
            obj.insert("fps".into(), fps.clone());
        }
    }
    payload
}

fn title_plate_error_response(e: TitlePlateError) -> (StatusCode, Json<serde_json::Value>) {
    let code = if e.code == "TITLEPLATE_NOT_FOUND" {
        StatusCode::NOT_FOUND
    } else {
        StatusCode::BAD_REQUEST
    };
    (
        code,
        Json(serde_json::json!({
            "ok": false,
            "code": e.code,
            "message": e.message,
            "path": e.path,
            "validation": e.validation,
        })),
    )
}

async fn execute_titleplate_action(
    state: &Arc<ServerState>,
    payload: serde_json::Value,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    let action = payload
        .get("action")
        .and_then(|v| v.as_str())
        .unwrap_or("list")
        .to_string();
    if action == "render" || action == "export" {
        state.touch_edit_activity();
        sync_title_plate_layer(state);
        let (project, media_root_opt) = {
            let host = state
                .host
                .lock()
                .map_err(|_| title_plate_error_response(TitlePlateError::new(
                    "TITLEPLATE_HOST_LOCK", "host lock", "$",
                )))?;
            (host.session.project().clone(), host.media_root.clone())
        };
        let media_root = media_root_opt.unwrap_or_else(|| PathBuf::from("."));
        let default_out_dir = server_out_dir(state).join("renders").join("titleplate");
        let allowed_roots = vec![state.config.cache_dir.clone(), server_out_dir(state)];
        let mut req = LocalRenderRequest {
            compare_mode: payload
                .get("compareMode")
                .and_then(|v| v.as_str())
                .map(str::to_string),
            preset: payload
                .get("preset")
                .and_then(|v| v.as_str())
                .map(str::to_string),
            out_dir: payload
                .get("outDir")
                .and_then(|v| v.as_str())
                .map(str::to_string),
            dual_verify: payload.get("dualVerify").and_then(|v| v.as_bool()),
            verify_replay: payload.get("verifyReplay").and_then(|v| v.as_bool()),
            compare_preview: payload.get("comparePreview").and_then(|v| v.as_bool()),
            export_settings: payload
                .get("exportSettings")
                .cloned()
                .map(serde_json::from_value)
                .transpose()
                .map_err(|e| {
                    title_plate_error_response(TitlePlateError::new(
                        "TITLEPLATE_RENDER_SETTINGS_INVALID",
                        format!("invalid exportSettings: {e}"),
                        "$.exportSettings",
                    ))
                })?,
            effect_recipes: None,
            range_start_frame: payload.get("rangeStartFrame").and_then(|v| v.as_i64()),
            range_end_frame: payload.get("rangeEndFrame").and_then(|v| v.as_i64()),
        };
        if req.export_settings.is_none() {
            let seq = &project.timeline.sequence;
            req.export_settings = Some(montacut_media::effect_render::ExportSettingsInput {
                format: "mp4".into(),
                aspect: None,
                width: seq.width,
                height: seq.height,
                fps: seq.fps.num,
                fps_num: Some(seq.fps.num),
                fps_den: Some(seq.fps.den),
                bitrate_mbps: 8.0,
            });
        }
        montacut_media::clear_render_cancel();
        let compositor = Arc::clone(&state.compositor);
        let res = tokio::task::spawn_blocking(move || {
            execute_local_render(
                &project,
                &media_root,
                &compositor,
                &default_out_dir,
                &allowed_roots,
                &req,
            )
        })
        .await
        .map_err(|e| {
            title_plate_error_response(TitlePlateError::new(
                "TITLEPLATE_RENDER_FAILED",
                format!("render task join failed: {e}"),
                "$.render",
            ))
        })?;
        let (code, resp) = res;
        let ok = resp.ok;
        return Ok(Json(serde_json::json!({
            "ok": ok,
            "httpStatus": code,
            "render": resp,
        })));
    }
    let mutating = matches!(
        action.as_str(),
        "create" | "add" | "update" | "revise" | "remove" | "delete" | "activate" | "set_active" | "reopen" | "reload"
    );
    if mutating {
        state.touch_edit_activity();
    }
    let resp = {
        let mut host = state.host.lock().map_err(|_| {
            title_plate_error_response(TitlePlateError::new(
                "TITLEPLATE_HOST_LOCK",
                "host lock",
                "$",
            ))
        })?;
        let store_dir = host.store_dir.clone();
        let (canvas, fps) = titleplate_project_canvas(host.session.project());
        let force_canvas = matches!(
            action.as_str(),
            "create" | "add" | "update" | "revise" | "activate" | "set_active"
        );
        let payload = inject_titleplate_canvas(payload.clone(), &canvas, &fps, force_canvas);
        let result = crate::title_plate_host::execute_action(
            &mut host.title_plate,
            &payload,
            store_dir.as_deref(),
        )
        .map_err(title_plate_error_response)?;
        sanitize_title_plate_for_project(&mut host);
        crate::title_plate_host::sync_title_plate_layer(
            &host.title_plate,
            &state.compositor.title_plate_layer,
        );
        if mutating || action == "save" {
            crate::title_plate_host::mirror_title_plate_sidecar(
                host.store_dir.as_deref(),
                host.project_root.as_deref(),
                &host.session.project().project_id,
            )
            .map_err(|e| {
                title_plate_error_response(TitlePlateError::new(
                    "TITLEPLATE_MIRROR_FAILED",
                    e,
                    "$.store",
                ))
            })?;
        }
        result
    };
    if mutating {
        clear_titleplate_preview_cache(state);
    }
    Ok(Json(resp))
}

async fn api_titleplate_state(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    let host = state.host.lock().map_err(|_| {
        title_plate_error_response(TitlePlateError::new(
            "TITLEPLATE_HOST_LOCK",
            "host lock",
            "$",
        ))
    })?;
    Ok(Json(host.title_plate.list_payload()))
}

async fn api_titleplate_action(
    State(state): State<Arc<ServerState>>,
    Json(payload): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    execute_titleplate_action(&state, payload).await
}

async fn api_titleplate_recipe(
    State(state): State<Arc<ServerState>>,
    Json(recipe): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    state.touch_edit_activity();
    let resp = {
        let mut host = state.host.lock().map_err(|_| {
            title_plate_error_response(TitlePlateError::new(
                "TITLEPLATE_HOST_LOCK",
                "host lock",
                "$",
            ))
        })?;
        let store_dir = host.store_dir.clone();
        let (canvas, fps) = titleplate_project_canvas(host.session.project());
        let mut recipe = recipe.clone();
        if let Some(steps) = recipe.get_mut("steps").and_then(|v| v.as_array_mut()) {
            for step in steps.iter_mut() {
                let op = step
                    .get("op")
                    .or_else(|| step.get("action"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("list")
                    .to_string();
                let force = matches!(
                    op.as_str(),
                    "create" | "add" | "update" | "revise" | "activate" | "set_active"
                );
                *step = inject_titleplate_canvas(step.clone(), &canvas, &fps, force);
            }
        }
        let result = crate::title_plate_host::run_recipe(
            &mut host.title_plate,
            &recipe,
            store_dir.as_deref(),
        );
        sanitize_title_plate_for_project(&mut host);
        crate::title_plate_host::sync_title_plate_layer(
            &host.title_plate,
            &state.compositor.title_plate_layer,
        );
        crate::title_plate_host::mirror_title_plate_sidecar(
            host.store_dir.as_deref(),
            host.project_root.as_deref(),
            &host.session.project().project_id,
        )
        .map_err(|e| {
            title_plate_error_response(TitlePlateError::new(
                "TITLEPLATE_MIRROR_FAILED",
                e,
                "$.store",
            ))
        })?;
        result
    };
    clear_titleplate_preview_cache(&state);
    let resp = resp.map_err(title_plate_error_response)?;
    Ok(Json(resp))
}

fn workflow_error_response(e: WorkflowError) -> (StatusCode, Json<serde_json::Value>) {
    (
        StatusCode::BAD_REQUEST,
        Json(serde_json::json!({
            "ok": false,
            "code": e.code,
            "message": e.message,
            "path": e.path,
        })),
    )
}

async fn api_workflow_state(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    state.touch_activity();
    let payload = {
        let mut host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        reconcile_wedding_workflow_delivery(&mut host)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("workflow reconcile: {e}")))?;
        sync_workflow_cuts_to_timeline(&mut host).map_err(|e| {
            (StatusCode::INTERNAL_SERVER_ERROR, format!("workflow timeline reconcile failed: {e}"))
        })?;
        let deliver_gate = if wedding_project_matches_workflow(&host) {
            wedding_deliver_gate(&host)
        } else {
            serde_json::Value::Null
        };
        serde_json::json!({
            "ok": true,
            "state": host.workflow_sidecar,
            "counts": workflow_counts(&host.workflow_sidecar),
            "timelineSlots": build_timeline_slots(&host.workflow_sidecar),
            "handoff": build_handoff_manifest(&host.workflow_sidecar, None),
            "deliverGate": deliver_gate,
        })
    };
    prewarm_workflow_cut_thumbnails(&state).await;
    Ok(Json(payload))
}

async fn api_workflow_handoff(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    state.touch_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    reconcile_wedding_workflow_delivery(&mut host)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("workflow reconcile: {e}")))?;
    sync_workflow_cuts_to_timeline(&mut host).map_err(|e| {
        (StatusCode::INTERNAL_SERVER_ERROR, format!("workflow timeline reconcile failed: {e}"))
    })?;
    Ok(Json(build_handoff_manifest(&host.workflow_sidecar, None)))
}

/// Applies approved/fallback workflow cut files to the edit project timeline so
/// generation review selections flow into the edit project and final render
/// without manual re-entry. Existing clips (`clp_<slotId>`) keep their ids,
/// timeline ranges and effects; only the source asset is replaced. Asset
/// registration and clip replacement are committed as one atomic batch.
fn workflow_media_kind(path: &Path) -> Option<MediaKind> {
    let ext = path.extension().and_then(|s| s.to_str())?.to_ascii_lowercase();
    match ext.as_str() {
        "mp4" | "mov" | "mkv" | "webm" | "avi" | "m4v" | "mpg" | "mpeg" | "ts" => Some(MediaKind::Video),
        "mp3" | "wav" | "m4a" | "aac" | "flac" | "ogg" | "opus" | "wma" | "aiff" => Some(MediaKind::Audio),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "tiff" | "tif" | "heic" | "svg" | "avif" => Some(MediaKind::Image),
        _ => None,
    }
}

fn sync_workflow_cuts_to_timeline(
    host: &mut crate::project_host::ProjectHost,
) -> Result<(), String> {
    let cuts = host.workflow_sidecar.cuts.clone();
    let project = host.session.project().clone();
    let media_root = host.media_root.clone();
    let project_root = host.project_root.clone();
    let sequence = project.timeline.sequence.clone();
    let fps = sequence.fps;
    let target_frames = sequence
        .target_duration
        .frame_index_rounded(fps.num, fps.den)
        .unwrap_or(0);
    let all_cut_frames: i64 = cuts.iter().map(|c| c.duration_frames).sum();
    let has_wedding_clips = !cuts.is_empty()
        && project
            .timeline
            .clips
            .iter()
            .filter(|c| c.clip_id.starts_with("clp_S"))
            .count()
            >= cuts.len();
    let wedding_project = host
        .wedding_sidecar
        .0
        .get("projectId")
        .and_then(|v| v.as_str())
        .is_some();
    let is_wedding_timeline = has_wedding_clips
        || (wedding_project
            && all_cut_frames > 0
            && target_frames >= all_cut_frames
            && project.timeline.clips.len() >= cuts.len());
    if !is_wedding_timeline {
        return Ok(());
    }
    let mut pending: Vec<(String, String, String)> = Vec::new();
    for cut in &cuts {
        if cut.state != "approved" && cut.state != "fallback" {
            continue;
        }
        let clip_id = format!("clp_{}", cut.slot_id);
        let clip = project
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == clip_id)
            .ok_or_else(|| format!("workflow cut {} has no edit clip {clip_id}", cut.slot_id))?;
        let file = cut
            .file
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("workflow cut {} passed without file", cut.slot_id))?
            .to_string();
        let abs = [media_root.as_ref(), project_root.as_ref()]
            .into_iter()
            .flatten()
            .map(|root| root.join(&file))
            .find(|p| p.is_file())
            .or_else(|| {
                let p = PathBuf::from(&file);
                if p.is_absolute() && p.is_file() { Some(p) } else { None }
            })
            .ok_or_else(|| format!("workflow approved file not found on disk: {file}"))?;
        let current_rel = project
            .assets
            .iter()
            .find(|a| a.asset_id == clip.asset_id)
            .map(|a| a.rel_path.as_str());
        if current_rel == Some(file.as_str()) {
            let _ = abs;
            continue;
        }
        pending.push((clip_id, cut.slot_id.clone(), file));
    }
    if pending.is_empty() {
        return Ok(());
    }

    let mut assets = project.assets.clone();
    let mut new_assets: Vec<MediaAsset> = Vec::new();
    let mut file_to_asset: HashMap<String, String> = HashMap::new();
    let mut asset_ids: BTreeSet<String> = assets.iter().map(|a| a.asset_id.clone()).collect();
    for (_, _, file) in &pending {
        if file_to_asset.contains_key(file) {
            continue;
        }
        if let Some(existing) = assets.iter().find(|a| a.rel_path == *file) {
            file_to_asset.insert(file.clone(), existing.asset_id.clone());
            continue;
        }
        let abs = [media_root.as_ref(), project_root.as_ref()]
            .into_iter()
            .flatten()
            .map(|root| root.join(file))
            .find(|p| p.is_file())
            .or_else(|| {
                let p = PathBuf::from(file);
                if p.is_absolute() && p.is_file() { Some(p) } else { None }
            })
            .ok_or_else(|| format!("workflow approved file not found on disk: {file}"))?;
        let kind = workflow_media_kind(&abs)
            .ok_or_else(|| format!("unsupported workflow file type: {file}"))?;
        let probe = montacut_media::probe::probe_media_file(&abs)
            .map_err(|e| format!("workflow file probe failed ({file}): {e}"))?;
        let stem = Path::new(file)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("cut");
        let clean: String = stem
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '_' })
            .collect();
        let mut asset_id = format!("ast_wf_{clean}");
        let mut n = 2u32;
        while asset_ids.contains(&asset_id) {
            asset_id = format!("ast_wf_{clean}_{n}");
            n += 1;
        }
        asset_ids.insert(asset_id.clone());
        let entry = montacut_media::probe::IngestManifestEntry {
            asset_id: asset_id.clone(),
            rel_path: file.clone(),
            media_kind: kind,
            role: if kind == MediaKind::Audio { AssetRole::Other } else { AssetRole::Drama },
            sub_role: None,
            source_part_id: Some("workflow-handoff".into()),
            pool_status: PoolStatus::ActiveValid,
            quarantine_reason: None,
            rights_note: "workflow_approved_cut".into(),
        };
        let asset = montacut_media::probe::probe_to_media_asset(
            &entry,
            &probe,
            sequence.fps,
            sequence.audio_sample_rate,
        )
        .map_err(|e| format!("workflow asset build failed ({file}): {e}"))?;
        file_to_asset.insert(file.clone(), asset_id);
        assets.push(asset.clone());
        new_assets.push(asset);
    }

    let pending_len = pending.len();
    let mut cmds: Vec<ManualCommand> = Vec::new();
    if !new_assets.is_empty() {
        cmds.push(ManualCommand::AddAssets { assets: new_assets });
    }
    let mut seen_clips = BTreeSet::new();
    for (clip_id, slot_id, file) in &pending {
        if !seen_clips.insert(clip_id.clone()) {
            continue;
        }
        let Some(clip) = project.timeline.clips.iter().find(|c| c.clip_id == *clip_id) else {
            return Err(format!("workflow clip disappeared: {clip_id}"));
        };
        let Some(asset_id) = file_to_asset.get(file) else {
            return Err(format!("workflow asset missing after probe: {file}"));
        };
        let Some(asset) = assets.iter().find(|asset| asset.asset_id == *asset_id) else {
            return Err(format!("workflow asset missing after probe: {file}"));
        };
        if clip.asset_id == *asset_id {
            continue;
        }
        let tl_dur = clip
            .tl_range
            .duration()
            .map_err(|e| format!("workflow clip {slot_id} duration error: {e}"))?;
        let src_dur = tl_dur
            .scale(clip.speed)
            .map_err(|e| format!("workflow clip {slot_id} speed scale error: {e}"))?;
        // A replacement asset has its own source origin; never carry the old clip's offset
        // across the replacement. Keep the timeline duration by scaling it with clip speed.
        let new_src_end = asset
            .source_start
            .add(&src_dur)
            .map_err(|e| format!("workflow clip {slot_id} src range error: {e}"))?;
        let asset_end = asset
            .source_start
            .add(&asset.duration)
            .map_err(|e| format!("workflow asset {file} source range error: {e}"))?;
        if new_src_end
            .cmp_time(&asset_end)
            .map_err(|e| format!("workflow clip {slot_id} asset duration comparison error: {e}"))?
            == std::cmp::Ordering::Greater
        {
            return Err(format!(
                "workflow cut {slot_id} asset is too short: clip needs {src_dur:?} from {:?}, asset ends at {asset_end:?}",
                asset.source_start
            ));
        }
        cmds.push(ManualCommand::ReplaceClipAsset {
            clip_id: clip.clip_id.clone(),
            asset_id: asset_id.clone(),
            src_range: TimeRange {
                start: asset.source_start,
                end: new_src_end,
            },
        });
    }
    if pending_len > 0 && cmds.is_empty() {
        return Err("workflow timeline sync produced no commands for pending cuts".into());
    }
    if cmds.is_empty() {
        return Ok(());
    }
    match host.commit_manual_batch(cmds)? {
        CommandOutcome::Committed { .. } => Ok(()),
        other => Err(format!("workflow timeline sync rejected: {other:?}")),
    }
}

fn apply_workflow_action_to_host(
    host: &mut crate::project_host::ProjectHost,
    raw: serde_json::Value,
) -> Result<serde_json::Value, (StatusCode, Json<serde_json::Value>)> {
    reconcile_wedding_workflow_delivery(host).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({
                "ok": false,
                "code": "WORKFLOW_PERSIST_FAILED",
                "message": e,
                "path": "$.store",
            })),
        )
    })?;
    if raw["action"].as_str().map(str::trim) == Some("deliver")
        && wedding_project_matches_workflow(host)
    {
        refresh_wedding_measurement(host);
        let precheck = build_wedding_output_precheck(
            &host.wedding_sidecar.0,
            &host.workflow_sidecar,
            None,
        );
        if precheck.get("ok").and_then(|v| v.as_bool()) != Some(true) {
            let reasons = precheck.get("reasons").cloned().unwrap_or_else(|| serde_json::json!([]));
            let message = reasons
                .as_array()
                .map(|items| items.iter().filter_map(|v| v.as_str()).collect::<Vec<_>>().join(" · "))
                .filter(|message| !message.is_empty())
                .unwrap_or_else(|| "output precheck failed".into());
            return Err(wedding_output_error(
                StatusCode::CONFLICT,
                "WEDDING_OUTPUT_PRECHECK_FAILED",
                message,
                Some(precheck),
            ));
        }
        let gate = wedding_deliver_gate(host);
        if gate.get("ok").and_then(|v| v.as_bool()) != Some(true) {
            let message = gate
                .get("reasons")
                .and_then(|v| v.as_array())
                .map(|items| items.iter().filter_map(|v| v.as_str()).collect::<Vec<_>>().join(" · "))
                .filter(|message| !message.is_empty())
                .unwrap_or_else(|| "deliver gate failed".into());
            return Err((
                StatusCode::CONFLICT,
                Json(serde_json::json!({
                    "ok": false,
                    "blocked": true,
                    "code": "WEDDING_DELIVER_GATE_FAILED",
                    "message": message,
                    "path": "$.deliver",
                    "deliverGate": gate,
                })),
            ));
        }
    }
    let previous = host.workflow_sidecar.clone();
    let next = apply_workflow_action(&host.workflow_sidecar, &raw).map_err(workflow_error_response)?;
    next.save_atomic(host.store_dir.as_deref()).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({
                "ok": false,
                "code": "WORKFLOW_PERSIST_FAILED",
                "message": e,
                "path": "$.store",
            })),
        )
    })?;
    host.workflow_sidecar = next;
    let prev_session = host.session.clone();
    if let Err(e) = sync_workflow_cuts_to_timeline(host) {
        host.session = prev_session;
        host.workflow_sidecar = previous.clone();
        let rollback = previous.save_atomic(host.store_dir.as_deref());
        let message = match rollback {
            Ok(()) => e,
            Err(re) => format!("{e} (workflow rollback save failed: {re})"),
        };
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({
                "ok": false,
                "code": "WORKFLOW_TIMELINE_SYNC_FAILED",
                "message": message,
                "path": "$.timeline",
            })),
        ));
    }
    reconcile_wedding_workflow_delivery(host).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({
                "ok": false,
                "code": "WORKFLOW_PERSIST_FAILED",
                "message": e,
                "path": "$.store",
            })),
        )
    })?;
    let manifest = build_handoff_manifest(&host.workflow_sidecar, None);
    let deliver_gate = if wedding_project_matches_workflow(host) {
        wedding_deliver_gate(host)
    } else {
        serde_json::Value::Null
    };
    Ok(serde_json::json!({
        "ok": true,
        "state": host.workflow_sidecar,
        "counts": workflow_counts(&host.workflow_sidecar),
        "timelineSlots": build_timeline_slots(&host.workflow_sidecar),
        "handoff": manifest,
        "deliverGate": deliver_gate,
    }))
}

async fn api_workflow_action(
    State(state): State<Arc<ServerState>>,
    Json(raw): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    state.touch_edit_activity();
    let mut host = state.host.lock().map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({
                "ok": false,
                "code": "WORKFLOW_HOST_LOCK",
                "message": "host lock",
                "path": "$",
            })),
        )
    })?;
    let resp = apply_workflow_action_to_host(&mut host, raw)?;
    Ok(Json(resp))
}

fn wedding_error_response(e: WeddingError) -> (StatusCode, Json<serde_json::Value>) {
    (
        StatusCode::BAD_REQUEST,
        Json(serde_json::json!({
            "ok": false,
            "code": e.code,
            "message": e.message,
            "path": e.path,
        })),
    )
}

// Keep the full path in the persisted sidecar for restore-time verification.
#[test]
fn wedding_nested_master_paths_are_response_only() {
    let original = serde_json::json!({"output":[{"state":{"summary":{"w4":{"loudness":{
        "masterPath":"/private/master.wav","input":{"path":"C:\\private\\master.wav"},
        "normalizedWav":"/private/norm.wav"
    }}}}}]});
    let view = wedding_status_view(original.clone());
    let key = "/output/0/state/summary/w4/loudness";
    let masked = view.pointer(key).unwrap();
    assert_eq!(masked["masterPath"], "master.wav");
    assert_eq!(masked["input"]["path"], "master.wav");
    assert_eq!(masked["normalizedWav"], "norm.wav");
    assert_eq!(original.pointer(key).unwrap()["normalizedWav"], "/private/norm.wav");
    assert_eq!(original.pointer(key).unwrap()["masterPath"], "/private/master.wav");
    assert_eq!(original.pointer(key).unwrap()["input"]["path"], "C:\\private\\master.wav");
}

fn wedding_status_view(mut response: serde_json::Value) -> serde_json::Value {
    fn mask(value: &mut serde_json::Value) {
        match value {
            serde_json::Value::Object(fields) => {
                for key in ["masterPath", "normalizedWav"] {
                    if let Some(path) = fields.get_mut(key) {
                        filename(path);
                    }
                }
                if let Some(path) = fields.get_mut("input").and_then(|input| input.get_mut("path")) {
                    filename(path);
                }
                fields.values_mut().for_each(mask);
            }
            serde_json::Value::Array(items) => items.iter_mut().for_each(mask),
            _ => {}
        }
    }

    fn filename(value: &mut serde_json::Value) {
        if let Some(name) = value.as_str().and_then(|path| path.rsplit(['/', '\\']).next()) {
            *value = name.into();
        }
    }

    mask(&mut response);
    response
}

async fn api_wedding_state(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    state.touch_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    reconcile_wedding_workflow_delivery(&mut host)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("workflow reconcile: {e}")))?;
    // Reconcile legacy/resumed wedding sidecars whose captions were never projected to the timeline.
    sync_wedding_subtitles_to_timeline(&mut host)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("subtitle sync: {e}")))?;
    refresh_wedding_measurement(&mut host);
    let precheck = build_wedding_output_precheck(&host.wedding_sidecar.0, &host.workflow_sidecar, None);
    let w4 = host.wedding_sidecar.0.get("w4").cloned().unwrap_or(serde_json::Value::Null);
    let deliver_gate = if wedding_project_matches_workflow(&host) {
        wedding_deliver_gate(&host)
    } else {
        serde_json::Value::Null
    };
    let font_binding = wedding_font_binding_view()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(wedding_status_view(serde_json::json!({
        "ok": true,
        "state": host.wedding_sidecar,
        "summary": wedding_summary_with_workflow(&host.wedding_sidecar.0, Some(&host.workflow_sidecar)),
        "workflowCuts": build_wedding_workflow_cuts(&host.wedding_sidecar.0),
        "timelineSlots": build_timeline_slots(&host.workflow_sidecar),
        "handoff": build_handoff_manifest(&host.workflow_sidecar, None),
        "precheck": precheck,
        "w4": w4,
        "deliverGate": deliver_gate,
        "fontBinding": font_binding,
    }))))
}

/// Wedding captions are always no-box Noto Serif KR; the shared rasterizer
/// enforces the 85% bottom safe line and soft shadow for this family.
fn wedding_subtitle_style() -> Option<TextClipStyle> {
    Some(TextClipStyle {
        preset: "subtitle".into(),
        font_family: "Noto Serif KR".into(),
        font_size_px: 48,
        color: "#ffffff".into(),
        position: TextClipPosition::BottomCenter,
        background_color: "#000000".into(),
        background_alpha: 0,
        outline_color: "#000000".into(),
        outline_width_px: 1,
    })
}

/// Projects wedding typography subtitles onto the render timeline so the 10 wedding
/// captions are actually burned into the final MP4. Subtitles stay anchored to their
/// slot; multiple captions on one slot split that slot's frame range deterministically.
fn sync_wedding_subtitles_to_timeline(
    host: &mut crate::project_host::ProjectHost,
) -> Result<(), String> {
    let project = host.session.project().clone();
    let fps = project.timeline.sequence.fps;
    let wedding = host.wedding_sidecar.0.clone();
    let subs = wedding
        .pointer("/typography/subtitles")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut slot_ranges: Vec<(String, i64, i64)> = Vec::new();
    if let Some(slots) = wedding.get("slots").and_then(|v| v.as_array()) {
        for slot in slots {
            let Some(slot_id) = slot.get("slotId").and_then(|v| v.as_str()) else { continue };
            let start = slot.get("startFrame").and_then(|v| v.as_i64()).unwrap_or(0);
            let end = slot
                .get("endFrame")
                .and_then(|v| v.as_i64())
                .or_else(|| {
                    slot.get("durationFrames")
                        .and_then(|v| v.as_i64())
                        .map(|d| start + d)
                })
                .unwrap_or(start);
            if end > start {
                slot_ranges.push((slot_id.to_string(), start, end));
            }
        }
    }

    let mut slot_groups: Vec<Vec<(String, String)>> = vec![Vec::new(); slot_ranges.len()];
    let mut orphans: Vec<(String, String)> = Vec::new();
    for (idx, sub) in subs.iter().enumerate() {
        let text = sub.get("text").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        if text.is_empty() {
            continue;
        }
        let raw_id = sub
            .get("id")
            .and_then(|v| v.as_str())
            .map(|v| v.trim())
            .filter(|v| !v.is_empty())
            .map(|v| v.to_string())
            .unwrap_or_else(|| format!("sub-{}", idx + 1));
        let id = format!("sub_wedding_{raw_id}");
        let slot_id = sub.get("slotId").and_then(|v| v.as_str());
        if let Some(pos) = slot_id
            .and_then(|sid| slot_ranges.iter().position(|(id, _, _)| id == sid))
        {
            slot_groups[pos].push((id, text));
        } else {
            orphans.push((id, text));
        }
    }

    let total_frames = project.timeline.sequence.target_duration.num.max(1);
    let main_end = total_frames.saturating_sub(72).max(1);
    let mut desired: Vec<(String, String, i64, i64)> = Vec::new();
    for (si, group) in slot_groups.iter().enumerate() {
        if group.is_empty() {
            continue;
        }
        let (_, start, end) = slot_ranges[si];
        let n = group.len() as i64;
        if n == 1 {
            let (id, text) = &group[0];
            desired.push((id.clone(), text.clone(), start, end.max(start + 1)));
            continue;
        }
        // Multiple captions on one slot would otherwise flash for <1s each. Keep a
        // readable 4s window with a 0.5s gap, laid out sequentially from the slot start.
        let available = (main_end - start).max(1);
        let step = (available / n).clamp(1, 108);
        let duration = if step <= 24 { step } else { (step - 12).min(96) };
        for (i, (id, text)) in group.iter().enumerate() {
            let s = (start + i as i64 * step).min(main_end.saturating_sub(1));
            let mut e = (s + duration).min(main_end);
            if e <= s {
                e = s + 1;
            }
            desired.push((id.clone(), text.clone(), s, e));
        }
    }
    if !orphans.is_empty() {
        let total = project.timeline.sequence.target_duration.num.max(1);
        let n = orphans.len() as i64;
        for (i, (id, text)) in orphans.iter().enumerate() {
            let s = (total * i as i64) / n;
            let mut e = (total * (i as i64 + 1)) / n;
            if e <= s {
                e = s + 1;
            }
            desired.push((id.clone(), text.clone(), s, e));
        }
    }

    let existing: Vec<Subtitle> = project
        .timeline
        .subtitles
        .iter()
        .filter(|s| s.subtitle_id.starts_with("sub_wedding_"))
        .cloned()
        .collect();
    if desired.is_empty() && existing.is_empty() {
        return Ok(());
    }

    let mut commands: Vec<ManualCommand> = Vec::new();
    let mut subtitle_track_id = project
        .timeline
        .tracks
        .iter()
        .find(|t| t.kind == TrackKind::Subtitle)
        .map(|t| t.track_id.clone());
    if subtitle_track_id.is_none() && !desired.is_empty() {
        let max_order = project.timeline.tracks.iter().map(|t| t.order).max().unwrap_or(0);
        let mut track_id = "trk_sub".to_string();
        let mut n = 1u32;
        while project.timeline.tracks.iter().any(|t| t.track_id == track_id) {
            n += 1;
            track_id = format!("trk_sub_{n}");
        }
        commands.push(ManualCommand::AddTrack {
            track: Track {
                track_id: track_id.clone(),
                kind: TrackKind::Subtitle,
                order: max_order + 1,
                magnetic_mode: false,
                muted: false,
                solo: false,
                export_enabled: true,
            },
        });
        subtitle_track_id = Some(track_id);
    }
    let subtitle_track_id = subtitle_track_id.unwrap_or_else(|| "trk_sub".to_string());
    let style = wedding_subtitle_style();
    for (id, text, s, e) in &desired {
        let tl_range = TimeRange {
            start: frames_t(*s, fps),
            end: frames_t(*e, fps),
        };
        if let Some(existing_sub) = existing.iter().find(|x| &x.subtitle_id == id) {
            if existing_sub.tl_range != tl_range
                || existing_sub.text != *text
                || existing_sub.style != style
                || existing_sub.track_id != subtitle_track_id
            {
                commands.push(ManualCommand::UpdateSubtitle {
                    subtitle_id: id.clone(),
                    new_tl_range: tl_range,
                    new_text: text.clone(),
                    new_style: style.clone(),
                });
            }
        } else {
            commands.push(ManualCommand::AddSubtitle {
                subtitle: Subtitle {
                    subtitle_id: id.clone(),
                    track_id: subtitle_track_id.clone(),
                    tl_range,
                    text: text.clone(),
                    language: "ko".into(),
                    font_sha256: None,
                    style: style.clone(),
                },
            });
        }
    }
    for old in &existing {
        if !desired.iter().any(|(id, _, _, _)| id == &old.subtitle_id) {
            commands.push(ManualCommand::DeleteSubtitle {
                subtitle_id: old.subtitle_id.clone(),
            });
        }
    }
    if commands.is_empty() {
        return Ok(());
    }
    let out = host.commit_manual_batch(commands)?;
    if matches!(out, CommandOutcome::Committed { .. }) {
        Ok(())
    } else {
        Err(format!("timeline subtitle sync rejected: {out:?}"))
    }
}

fn refresh_wedding_measurement(host: &mut ProjectHost) {
    if let (Some(root), Some(store)) = (host.media_root.as_deref(), host.store_dir.as_deref()) {
        host.wedding_sidecar.refresh_measurement(host.session.project(), root, store);
    } else {
        host.wedding_sidecar.clear_measurement();
    }
}

fn wedding_project_matches_workflow(host: &ProjectHost) -> bool {
    host.wedding_sidecar
        .0
        .get("projectId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .is_some_and(|id| !id.is_empty())
}

fn wedding_font_binding_view() -> Result<serde_json::Value, String> {
    let fonts = montacut_media::font_resolve::resolve_bundled_wedding_fonts()?;
    let mut items = Vec::with_capacity(fonts.len());
    for font in fonts {
        let path = Path::new(&font.font_path);
        if !path.is_absolute() || !path.is_file() {
            return Err(format!(
                "bound wedding font '{}' is not an absolute existing file: {}",
                font.font_id, font.font_path
            ));
        }
        items.push(serde_json::json!({
            "fontId": font.font_id,
            "path": font.font_path,
            "absolute": true,
            "sha256": font.font_sha256,
        }));
    }
    Ok(serde_json::json!({
        "strategy": "bundled-absolute-exact-file",
        "fonts": items,
    }))
}

fn wedding_verified_report_ok(report: &serde_json::Value) -> bool {
    if !report.is_object() {
        return false;
    }
    if report.get("pass").and_then(|v| v.as_bool()) != Some(true) {
        return false;
    }
    let Some(ffprobe) = report.get("ffprobe") else { return false };
    let Some(video) = ffprobe.get("video").filter(|v| v.is_object()) else { return false };
    let Some(audio) = ffprobe.get("audio").filter(|v| v.is_object()) else { return false };
    if video.get("codec").and_then(|v| v.as_str()) != Some("h264")
        || video.get("profile").and_then(|v| v.as_str()) != Some("High")
        || video.get("level").and_then(|v| v.as_i64()) != Some(42)
        || video.get("width").and_then(|v| v.as_i64()) != Some(1920)
        || video.get("height").and_then(|v| v.as_i64()) != Some(1080)
        || video.get("fps").and_then(|v| v.as_str()) != Some("24/1")
        || video.get("nbFrames").and_then(|v| v.as_i64()) != Some(3384)
    {
        return false;
    }
    if audio.get("codec").and_then(|v| v.as_str()) != Some("aac")
        || audio.get("sampleRate").and_then(|v| v.as_i64()) != Some(48000)
        || audio.get("channels").and_then(|v| v.as_i64()) != Some(2)
    {
        return false;
    }
    let Some(ebur) = report.get("ebur128") else { return false };
    if ebur.get("pass").and_then(|v| v.as_bool()) != Some(true) {
        return false;
    }
    let Some(i) = ebur.get("integratedLufs").and_then(|v| v.as_f64()) else { return false };
    let Some(tp) = ebur.get("truePeakDbtp").and_then(|v| v.as_f64()) else { return false };
    if (i + 14.0).abs() > 1.0 + 1e-9 || tp > -1.0 + 1e-9 {
        return false;
    }
    match report.get("checks").and_then(|v| v.as_array()) {
        Some(checks) if !checks.is_empty() && checks.iter().all(|c| c.get("pass").and_then(|v| v.as_bool()) == Some(true)) => true,
        _ => false,
    }
}

fn wedding_deliver_gate(host: &ProjectHost) -> serde_json::Value {
    let finalized = host.workflow_sidecar.finalize.done
        && host.workflow_sidecar.finalize.by.as_deref() == Some("human");
    let w4 = &host.wedding_sidecar.0["w4"];
    let export = &w4["w4Export"];
    let status = export.get("status").and_then(|v| v.as_str()).unwrap_or("");
    let export_passed = status == "passed";
    let report = export.get("verifiedReport").cloned().unwrap_or(serde_json::Value::Null);
    let report_passed = wedding_verified_report_ok(&report);
    let current_rev = host.session.project().current_rev;
    let export_rev = export.get("projectRevision").and_then(|v| v.as_i64());
    let revision_ok = export_rev == Some(current_rev);
    let precheck = build_wedding_output_precheck(&host.wedding_sidecar.0, &host.workflow_sidecar, None);
    let precheck_ok = precheck.get("ok").and_then(|v| v.as_bool()) == Some(true);
    let mut reasons: Vec<String> = Vec::new();
    if !finalized {
        reasons.push("마감 확정(사람) 필요".into());
    }
    if !export_passed {
        reasons.push("W4 출력 PASS(w4Export.status='passed') 필요".into());
    }
    if !report_passed {
        reasons.push("ffprobe+ebur128 검증 리포트 PASS 필요".into());
    }
    if !revision_ok {
        reasons.push(format!(
            "w4Export.projectRevision({}) != currentProjectRevision({})",
            export_rev.map(|v| v.to_string()).unwrap_or_else(|| "없음".into()),
            current_rev
        ));
    }
    if !precheck_ok {
        if let Some(arr) = precheck.get("reasons").and_then(|v| v.as_array()) {
            for r in arr.iter().filter_map(|v| v.as_str()) {
                reasons.push(r.to_string());
            }
        }
    }
    serde_json::json!({
        "ok": reasons.is_empty(),
        "finalizedByHuman": finalized,
        "w4ExportStatus": status,
        "w4ExportPassed": export_passed,
        "verifiedReportPassed": report_passed,
        "revisionMatch": revision_ok,
        "w4ExportProjectRevision": export_rev,
        "currentProjectRevision": current_rev,
        "precheckOk": precheck_ok,
        "reasons": reasons,
    })
}

fn reconcile_wedding_workflow_delivery(host: &mut ProjectHost) -> Result<bool, String> {
    if !wedding_project_matches_workflow(host) {
        return Ok(false);
    }
    // Transiently unavailable media/store must not permanently erase delivery confirmation.
    let roots_available = host.media_root.as_deref().is_some_and(|p| p.exists())
        && host.store_dir.as_deref().is_some_and(|p| p.exists());
    if !roots_available {
        return Ok(false);
    }
    refresh_wedding_measurement(host);
    let gate = wedding_deliver_gate(host);
    if !host.workflow_sidecar.deliver.done
        || gate.get("ok").and_then(|v| v.as_bool()) == Some(true)
    {
        return Ok(false);
    }
    let mut next = host.workflow_sidecar.clone();
    next.deliver.done = false;
    next.deliver.by = None;
    next.deliver.manifest = None;
    next.save_atomic(host.store_dir.as_deref())?;
    host.workflow_sidecar = next;
    Ok(true)
}

fn wedding_output_identity(host: &ProjectHost) -> serde_json::Value {
    let project = host.session.project();
    let measured = &host.wedding_sidecar.0["w4"]["loudness"];
    serde_json::json!([project.project_id, project.current_rev, measured["masterAssetId"],
        measured["masterSha256"], measured["normalizedWavSha256"],
        host.wedding_sidecar.0["w4"]["reportGeneration"].as_u64().unwrap_or(0)])
}

fn apply_wedding_action_to_host(
    host: &mut crate::project_host::ProjectHost,
    raw: serde_json::Value,
) -> Result<serde_json::Value, (StatusCode, Json<serde_json::Value>)> {
    if raw["action"].as_str().map(str::trim) == Some("set_output_report") {
        return Err((StatusCode::FORBIDDEN, Json(serde_json::json!({
            "ok": false, "code": "WEDDING_OUTPUT_REPORT_FORBIDDEN",
            "message": "Only published wedding output can set the output report",
            "path": "$.action"
        }))));
    }
    persist_wedding_action(host, raw)
}

fn persist_wedding_action(
    host: &mut crate::project_host::ProjectHost,
    raw: serde_json::Value,
) -> Result<serde_json::Value, (StatusCode, Json<serde_json::Value>)> {
    reconcile_wedding_workflow_delivery(host).map_err(|e| {
        wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WORKFLOW_PERSIST_FAILED", e, None)
    })?;
    if raw["action"].as_str().map(str::trim) == Some("set_loudness_report") {
        let report = raw.get("report").unwrap_or(&raw["loudness"]);
        let root = host.media_root.as_deref().ok_or_else(|| wedding_output_error(
            StatusCode::BAD_REQUEST, "WEDDING_MEASUREMENT_INVALID", "media root missing", None))?;
        let store = host.store_dir.as_deref().ok_or_else(|| wedding_output_error(
            StatusCode::BAD_REQUEST, "WEDDING_MEASUREMENT_INVALID", "measurement directory missing", None))?;
        crate::wedding_output::validate_measured_report(host.session.project(), root, store, report)
            .map_err(|e| wedding_output_error(StatusCode::BAD_REQUEST, "WEDDING_MEASUREMENT_INVALID", e, None))?;
    }
    let prev_wedding = host.wedding_sidecar.clone();
    let prev_workflow = host.workflow_sidecar.clone();
    let outcome = apply_wedding_action(&host.wedding_sidecar, &raw).map_err(wedding_error_response)?;
    let next_workflow = if let Some(cuts) = outcome.workflow_cuts.as_ref() {
        if outcome.reset_workflow {
            let pid = outcome
                .state
                .0
                .get("projectId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            Some(workflow_from_cuts(cuts, pid.as_deref()))
        } else {
            Some(sync_workflow_cuts(&host.workflow_sidecar, cuts))
        }
    } else {
        None
    };
    if let Some(ref wf) = next_workflow {
        wf.save_atomic(host.store_dir.as_deref()).map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({
                    "ok": false,
                    "code": "WORKFLOW_PERSIST_FAILED",
                    "message": e,
                    "path": "$.store",
                })),
            )
        })?;
    }
    if let Err(e) = outcome.state.save_atomic(host.store_dir.as_deref()) {
        let rollback = if next_workflow.is_some() {
            prev_workflow.save_atomic(host.store_dir.as_deref())
        } else {
            Ok(())
        };
        let message = match rollback {
            Ok(()) => e,
            Err(re) => format!("{e} (workflow rollback save failed: {re})"),
        };
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({
                "ok": false,
                "code": "WEDDING_PERSIST_FAILED",
                "message": message,
                "path": "$.store",
            })),
        ));
    }
    if let Some(wf) = next_workflow {
        host.workflow_sidecar = wf;
    }
    host.wedding_sidecar = outcome.state;
    let prev_session = host.session.clone();
    let sync = sync_workflow_cuts_to_timeline(host)
        .map_err(|e| ("WORKFLOW_TIMELINE_SYNC_FAILED", "$.timeline", e))
        .and_then(|_| sync_wedding_subtitles_to_timeline(host)
            .map_err(|e| ("WEDDING_SUBTITLE_SYNC_FAILED", "$.typography.subtitles", e)));
    if let Err((code, path, e)) = sync {
        host.session = prev_session;
        host.wedding_sidecar = prev_wedding;
        host.workflow_sidecar = prev_workflow;
        let wb = host.wedding_sidecar.save_atomic(host.store_dir.as_deref());
        let kf = host.workflow_sidecar.save_atomic(host.store_dir.as_deref());
        let message = match (wb, kf) {
            (Ok(()), Ok(())) => e,
            (wb, kf) => format!(
                "{e} (rollback save failed: wedding={:?}, workflow={:?})",
                wb.err(), kf.err()
            ),
        };
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({
                "ok": false,
                "code": code,
                "message": message,
                "path": path,
            })),
        ));
    }
    refresh_wedding_measurement(host);
    reconcile_wedding_workflow_delivery(host).map_err(|e| {
        wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WORKFLOW_PERSIST_FAILED", e, None)
    })?;
    let precheck = build_wedding_output_precheck(&host.wedding_sidecar.0, &host.workflow_sidecar, None);
    let w4 = host.wedding_sidecar.0.get("w4").cloned().unwrap_or(serde_json::Value::Null);
    let deliver_gate = if wedding_project_matches_workflow(host) {
        wedding_deliver_gate(host)
    } else {
        serde_json::Value::Null
    };
    Ok(wedding_status_view(serde_json::json!({
        "ok": true,
        "state": host.wedding_sidecar,
        "summary": wedding_summary_with_workflow(&host.wedding_sidecar.0, Some(&host.workflow_sidecar)),
        "workflowCuts": build_wedding_workflow_cuts(&host.wedding_sidecar.0),
        "timelineSlots": build_timeline_slots(&host.workflow_sidecar),
        "handoff": build_handoff_manifest(&host.workflow_sidecar, None),
        "precheck": precheck,
        "w4": w4,
        "deliverGate": deliver_gate,
    })))
}

async fn api_wedding_action(
    State(state): State<Arc<ServerState>>,
    Json(raw): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    state.touch_edit_activity();
    let action_name = raw.get("action").and_then(|v| v.as_str()).unwrap_or("");
    if matches!(action_name, "measure_loudness" | "analyze_loudness") {
        return run_wedding_measure_loudness(&state).await;
    }
    if action_name == "run_output" {
        return run_wedding_output(&state, Some(raw)).await;
    }
    if action_name == "get_output_report" {
        return get_wedding_output_report(&state).await;
    }
    let mut host = state.host.lock().map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({
                "ok": false,
                "code": "WEDDING_HOST_LOCK",
                "message": "host lock",
                "path": "$",
            })),
        )
    })?;
    let resp = apply_wedding_action_to_host(&mut host, raw)?;
    Ok(Json(resp))
}

fn wedding_output_error(
    status: StatusCode,
    code: &str,
    message: impl Into<String>,
    precheck: Option<serde_json::Value>,
) -> (StatusCode, Json<serde_json::Value>) {
    (
        status,
        Json(serde_json::json!({
            "ok": false,
            "blocked": status == StatusCode::CONFLICT,
            "code": code,
            "message": message.into(),
            "path": "$.output",
            "precheck": precheck,
        })),
    )
}

async fn api_wedding_output_precheck(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WEDDING_HOST_LOCK", "host lock", None))?;
    reconcile_wedding_workflow_delivery(&mut host).map_err(|e| {
        wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WORKFLOW_PERSIST_FAILED", e, None)
    })?;
    sync_workflow_cuts_to_timeline(&mut host).map_err(|e| {
        wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WORKFLOW_TIMELINE_SYNC_FAILED", e, None)
    })?;
    sync_wedding_subtitles_to_timeline(&mut host).map_err(|e| {
        wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WEDDING_SUBTITLE_SYNC_FAILED", e, None)
    })?;
    Ok(Json(wedding_precheck_view(&mut host)))
}

fn wedding_precheck_view(host: &mut ProjectHost) -> serde_json::Value {
    refresh_wedding_measurement(host);
    let precheck = build_wedding_output_precheck(&host.wedding_sidecar.0, &host.workflow_sidecar, None);
    let w4 = host.wedding_sidecar.0.get("w4").cloned().unwrap_or(serde_json::Value::Null);
    wedding_status_view(serde_json::json!({
        "ok": true,
        "precheck": precheck,
        "preset": w4.get("outputPreset"),
        "loudness": w4.get("loudness"),
        "report": w4.get("report"),
    }))
}

async fn api_wedding_output_loudness(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    run_wedding_measure_loudness(&state).await
}

async fn run_wedding_measure_loudness(
    state: &Arc<ServerState>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    state.touch_edit_activity();
    let (project, media_root, work_dir) = {
        let mut host = state
            .host
            .lock()
            .map_err(|_| wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WEDDING_HOST_LOCK", "host lock", None))?;
        sync_workflow_cuts_to_timeline(&mut host).map_err(|e| {
            wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WORKFLOW_TIMELINE_SYNC_FAILED", e, None)
        })?;
        let media_root = host.media_root.clone().ok_or_else(|| wedding_output_error(
            StatusCode::CONFLICT, "WEDDING_MEASUREMENT_INVALID", "media root missing", None))?;
        let work_dir = host.store_dir.clone().ok_or_else(|| wedding_output_error(
            StatusCode::CONFLICT, "WEDDING_MEASUREMENT_INVALID", "measurement directory missing", None))?;
        (host.session.project().clone(), media_root, work_dir)
    };
    let state = Arc::clone(state);
    tokio::task::spawn_blocking(move || {
        let (report, measurement) = measure_and_normalize_loudness(&project, &media_root, &work_dir)
            .map_err(|e| wedding_output_error(StatusCode::BAD_REQUEST, "WEDDING_LOUDNESS_FAILED", e, None))?;
        apply_wedding_measurement(&state.host, &work_dir, report, measurement)
    })
    .await
    .map_err(|e| wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WEDDING_LOUDNESS_FAILED", format!("task join: {e}"), None))?
}

fn apply_wedding_measurement(
    host: &Mutex<ProjectHost>,
    store: &std::path::Path,
    report: serde_json::Value,
    measurement: crate::wedding_output::PrivateDir,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    // Match publication order. Keep the previous WAV live through any host rollback.
    let _output = crate::wedding_output::output_lock();
    let mut host = host.lock()
        .map_err(|_| wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WEDDING_HOST_LOCK", "host lock", None))?;
    let previous = host.wedding_sidecar.0["w4"]["loudness"].clone();
    let resp = apply_wedding_action_to_host(
        &mut host,
        serde_json::json!({ "action": "set_loudness_report", "report": report }),
    )?;
    measurement.keep();
    if previous["normalizedWav"] != report["normalizedWav"] {
        crate::wedding_output::remove_measurement(store, &previous);
    }
    Ok(Json(resp))
}

async fn api_wedding_output_run(
    State(state): State<Arc<ServerState>>,
    Json(raw): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    run_wedding_output(&state, Some(raw)).await
}

fn resolve_wedding_out_dir(
    raw: &serde_json::Value,
    media_root: &Path,
    store: &Path,
    default_dir: impl FnOnce() -> PathBuf,
) -> Result<PathBuf, (StatusCode, Json<serde_json::Value>)> {
    let invalid = || wedding_output_error(
        StatusCode::BAD_REQUEST, "WEDDING_OUTPUT_OUT_DIR_INVALID", "invalid wedding output directory", None,
    );
    let mut selected = None;
    for value in [raw.get("out_dir"), raw.get("outDir")].into_iter().flatten() {
        let name = value.as_str().ok_or_else(invalid)?;
        if name.trim().is_empty() {
            continue;
        }
        if name.starts_with(['/', '\\']) || name.contains('\0')
            || name.split(['/', '\\']).any(|part| part == ".." || part.as_bytes().get(1) == Some(&b':'))
        {
            return Err(invalid());
        }
        let root = media_root.canonicalize().map_err(|_| invalid())?;
        let candidate = root.join(name);
        let mut ancestor = candidate.as_path();
        loop {
            match fs::symlink_metadata(ancestor) {
                Ok(_) => break,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    ancestor = ancestor.parent().ok_or_else(invalid)?;
                }
                Err(_) => return Err(invalid()),
            }
        }
        // A dangling symlink exists but cannot be resolved safely.
        let actual = ancestor.canonicalize().map_err(|_| invalid())?;
        if !actual.is_dir() || !(actual.starts_with(&root)
            || store.canonicalize().is_ok_and(|dir| actual.starts_with(dir)))
        {
            return Err(invalid());
        }
        selected.get_or_insert(actual.join(candidate.strip_prefix(ancestor).map_err(|_| invalid())?));
    }
    Ok(selected.unwrap_or_else(default_dir))
}

async fn run_wedding_output(
    state: &Arc<ServerState>,
    raw: Option<serde_json::Value>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    state.touch_edit_activity();
    let (project, media_root, out_dir, wedding_state, store, identity) = {
        let mut host = state
            .host
            .lock()
            .map_err(|_| wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WEDDING_HOST_LOCK", "host lock", None))?;
        sync_workflow_cuts_to_timeline(&mut host).map_err(|e| {
            wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WORKFLOW_TIMELINE_SYNC_FAILED", e, None)
        })?;
        sync_wedding_subtitles_to_timeline(&mut host).map_err(|e| {
            wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WEDDING_SUBTITLE_SYNC_FAILED", e, None)
        })?;
        refresh_wedding_measurement(&mut host);
        reconcile_wedding_workflow_delivery(&mut host).map_err(|e| {
            wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WORKFLOW_PERSIST_FAILED", e, None)
        })?;
        let precheck = build_wedding_output_precheck(&host.wedding_sidecar.0, &host.workflow_sidecar, None);
        if precheck.get("ok").and_then(|v| v.as_bool()) != Some(true) {
            let reasons = precheck.get("reasons").cloned().unwrap_or(serde_json::json!([]));
            let message = reasons
                .as_array()
                .map(|a| a.iter().filter_map(|v| v.as_str()).collect::<Vec<_>>().join(" · "))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "output precheck failed".into());
            return Err(wedding_output_error(
                StatusCode::CONFLICT,
                "WEDDING_OUTPUT_PRECHECK_FAILED",
                message,
                Some(precheck),
            ));
        }
        let media_root = host.media_root.clone().ok_or_else(|| wedding_output_error(
            StatusCode::CONFLICT, "WEDDING_MEASUREMENT_INVALID", "media root missing", None))?;
        let store = host.store_dir.clone().ok_or_else(|| wedding_output_error(StatusCode::CONFLICT,
            "WEDDING_MEASUREMENT_INVALID", "measurement directory missing", None))?;
        let request = raw.as_ref().unwrap_or(&serde_json::Value::Null);
        let out_dir = resolve_wedding_out_dir(request, &media_root, &store, || {
            server_out_dir(state).join("renders").join("wedding_w4")
        })?;
        (
            host.session.project().clone(),
            media_root,
            out_dir,
            host.wedding_sidecar.0.clone(),
            store,
            wedding_output_identity(&host),
        )
    };
    let state = Arc::clone(state);
    tokio::task::spawn_blocking(move || {
        let failed = |e| wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WEDDING_OUTPUT_FAILED", e, None);
        let out_dir = resolve_wedding_out_dir(
            raw.as_ref().unwrap_or(&serde_json::Value::Null), &media_root, &store, || out_dir,
        )?;
        let project_revision = project.current_rev;
        let staged = stage_w4_output(&project, &media_root, &wedding_state, &out_dir, &store)
            .map_err(failed)?;
        let mut host = state.host.lock()
            .map_err(|_| wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WEDDING_HOST_LOCK", "host lock", None))?;
        refresh_wedding_measurement(&mut host);
        let published = staged.publish_if_current(identity == wedding_output_identity(&host))
            .map_err(failed)?
            .ok_or_else(|| wedding_output_error(StatusCode::CONFLICT, "WEDDING_OUTPUT_STALE",
                "project ID, revision, measurement or report changed during output", None))?;
        let export_path = out_dir.join("wedding_w4_final.mp4");
        let report_path = out_dir.join("wedding_w4_output_report.json");
        let export_path_abs = export_path.canonicalize().unwrap_or_else(|_| export_path.clone());
        let report_path_abs = report_path.canonicalize().unwrap_or_else(|_| report_path.clone());
        let verified = wedding_verified_report_ok(&published.report);
        let w4_export = serde_json::json!({
            "status": if verified { "passed" } else { "failed" },
            "path": export_path_abs.to_string_lossy(),
            "outputPath": export_path_abs.to_string_lossy(),
            "sha256": published.report.get("sha256").cloned().unwrap_or(serde_json::Value::Null),
            "bytes": published.report.get("bytes").cloned().unwrap_or(serde_json::Value::Null),
            "reportPath": report_path_abs.to_string_lossy(),
            "verifiedReport": published.report.clone(),
            "projectRevision": project_revision,
            "fonts": published.report.get("fonts").cloned().unwrap_or_else(|| serde_json::json!([])),
        });
        match persist_wedding_action(
            &mut host,
            serde_json::json!({
                "action": "set_output_report",
                "report": published.report.clone(),
                "w4Export": w4_export,
            }),
        ) {
            Ok(resp) => {
                published.commit();
                Ok(Json(resp))
            }
            Err(error) => match published.rollback() {
                Ok(()) => Err(error),
                Err(rollback) => Err(failed(format!(
                    "state update failed ({}): {}, output rollback failed: {rollback}", error.0, error.1.0
                ))),
            },
        }
    })
    .await
    .map_err(|e| wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WEDDING_OUTPUT_FAILED", format!("task join: {e}"), None))?
}

async fn api_wedding_output_report(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    get_wedding_output_report(&state).await
}

async fn get_wedding_output_report(
    state: &Arc<ServerState>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    state.touch_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WEDDING_HOST_LOCK", "host lock", None))?;
    reconcile_wedding_workflow_delivery(&mut host).map_err(|e| {
        wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WORKFLOW_PERSIST_FAILED", e, None)
    })?;
    sync_workflow_cuts_to_timeline(&mut host).map_err(|e| {
        wedding_output_error(StatusCode::INTERNAL_SERVER_ERROR, "WORKFLOW_TIMELINE_SYNC_FAILED", e, None)
    })?;
    Ok(Json(wedding_report_view(&mut host)))
}

fn wedding_report_view(host: &mut ProjectHost) -> serde_json::Value {
    refresh_wedding_measurement(host);
    let precheck = build_wedding_output_precheck(&host.wedding_sidecar.0, &host.workflow_sidecar, None);
    let w4 = host.wedding_sidecar.0.get("w4").cloned().unwrap_or(serde_json::Value::Null);
    let report = w4.get("report").cloned().unwrap_or(serde_json::Value::Null);
    wedding_status_view(serde_json::json!({
        "ok": true,
        "state": host.wedding_sidecar,
        "summary": wedding_summary_with_workflow(&host.wedding_sidecar.0, Some(&host.workflow_sidecar)),
        "precheck": precheck,
        "preset": w4.get("outputPreset"),
        "loudness": w4.get("loudness"),
        "report": report,
        "output": report,
    }))
}

async fn api_proxy_status(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<ProxyStatusResp>, (StatusCode, String)> {
    // Polling status must not count as editing activity or idle proxy generation never starts.
    Ok(Json(state.proxy_manager.status_snapshot(&state)))
}

async fn api_proxy_settings(
    State(state): State<Arc<ServerState>>,
    Json(raw): Json<serde_json::Value>,
) -> Result<Json<ProxyStatusResp>, (StatusCode, String)> {
    state.touch_activity();
    let settings_value = raw.get("settings").cloned().unwrap_or(raw);
    let parsed: ProxySettings = serde_json::from_value(settings_value)
        .map_err(|e| (StatusCode::BAD_REQUEST, format!("invalid proxy settings: {e}")))?;
    let normalized = normalize_proxy_settings(parsed);
    save_proxy_settings(&state.config.cache_dir, &normalized)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    if let Ok(mut g) = state.proxy_manager.settings.lock() {
        *g = normalized.clone();
    }
    state.proxy_manager.on_settings_changed();
    let cache_root = resolve_proxy_cache_root(&state.config.cache_dir, &normalized);
    let _ = enforce_proxy_cache_limit(
        &cache_root,
        normalized.cache_limit_mb.saturating_mul(1024 * 1024),
    );
    state.proxy_manager.wake();
    Ok(Json(state.proxy_manager.status_snapshot(&state)))
}

#[derive(Deserialize, Default)]
struct ProxyGenerateReq {
    #[serde(default)]
    asset_ids: Option<Vec<String>>,
}

async fn api_proxy_generate(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ProxyGenerateReq>,
) -> Result<Json<ProxyStatusResp>, (StatusCode, String)> {
    state.touch_activity();
    let ids = {
        let host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        proxy_generate_asset_ids(host.session.project(), req.asset_ids.as_deref())
    };
    state.proxy_manager.request_generation(Some(ids));
    Ok(Json(state.proxy_manager.status_snapshot(&state)))
}

#[derive(Deserialize, Default)]
struct ProxyCleanupReq {
    #[serde(default)]
    all: bool,
}

async fn api_proxy_cleanup(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ProxyCleanupReq>,
) -> Result<Json<ProxyStatusResp>, (StatusCode, String)> {
    state.touch_activity();
    let settings = state
        .proxy_manager
        .settings
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    let cache_root = resolve_proxy_cache_root(&state.config.cache_dir, &settings);
    if req.all {
        let _ = cleanup_all_proxies(&cache_root);
        state.proxy_manager.on_settings_changed();
        if !state.playback_running.load(Ordering::Acquire) {
            refresh_decoders_for_proxy(&state);
        } else {
            state.proxy_manager.mark_needs_decoder_refresh();
        }
    } else {
        let _ = enforce_proxy_cache_limit(
            &cache_root,
            settings.cache_limit_mb.saturating_mul(1024 * 1024),
        );
    }
    state.proxy_manager.wake();
    Ok(Json(state.proxy_manager.status_snapshot(&state)))
}

async fn api_get_keymap(State(state): State<Arc<ServerState>>) -> Json<serde_json::Value> {
    let path = state.resolved_keymap_path();
    let val = fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .unwrap_or(serde_json::Value::Null);
    Json(serde_json::json!({
        "path": path.to_string_lossy(),
        "keymap": val,
    }))
}

async fn api_save_keymap(
    State(state): State<Arc<ServerState>>,
    Json(payload): Json<serde_json::Value>,
) -> Result<Json<SimpleOk>, (StatusCode, String)> {
    state.touch_activity();
    let path = state.resolved_keymap_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(&payload)
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    fs::write(&tmp, text.as_bytes())
        .and_then(|_| fs::rename(&tmp, &path))
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(SimpleOk { ok: true }))
}

#[derive(Deserialize)]
struct PresentFrameReq {
    timeline_frame: i64,
    epoch: Option<u64>,
    #[serde(default)]
    use_cache: Option<bool>,
    #[serde(default)]
    show_safe_area: Option<bool>,
    #[serde(default)]
    show_timecode: Option<bool>,
    #[serde(default)]
    show_subtitles: Option<bool>,
}

#[derive(Serialize)]
struct PresentFrameResp {
    ok: bool,
    stale_rejected: bool,
    decode_ms: f64,
    surface_present_ms: f64,
    cache_hit: bool,
    width: u32,
    height: u32,
}

async fn api_detached_present_frame(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<PresentFrameReq>,
) -> Result<Json<PresentFrameResp>, (StatusCode, String)> {
    state.touch_activity();
    state.touch_scrub_activity();
    if let Some(ep) = req.epoch {
        let prev = state.latest_scrub_epoch.fetch_max(ep, Ordering::AcqRel);
        if ep < prev {
            return Ok(Json(PresentFrameResp {
                ok: false,
                stale_rejected: true,
                decode_ms: 0.0,
                surface_present_ms: 0.0,
                cache_hit: false,
                width: 0,
                height: 0,
            }));
        }
    }

    if let Some(sa) = req.show_safe_area {
        state.show_safe_area.store(sa, Ordering::Release);
    }
    if let Some(tc) = req.show_timecode {
        state.show_timecode.store(tc, Ordering::Release);
    }
    if let Some(sub) = req.show_subtitles {
        state.show_subtitles.store(sub, Ordering::Release);
    }

    let (proj, branch_badge) = {
        let mut host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        let resolved = host.resolved_preview(None, None);
        (resolved.project, resolved.branch_badge)
    };
    let flags = PreviewRenderFlags {
        sequential: false,
        cache_override: req.use_cache,
        show_safe_area: state.show_safe_area.load(Ordering::Acquire),
        show_timecode: state.show_timecode.load(Ordering::Acquire),
        show_subtitles: state.show_subtitles.load(Ordering::Acquire),
        active_branch_badge: branch_badge.as_deref(),
        effects_bypass: false,
        include_title_plate: true,
    };
    let (img, decode_ms, cache_hit) = state
        .compositor
        .render_timeline_frame(&proj, req.timeline_frame, flags)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;

    if let Some(ep) = req.epoch {
        let latest = state.latest_scrub_epoch.load(Ordering::Acquire);
        if ep < latest {
            return Ok(Json(PresentFrameResp {
                ok: false,
                stale_rejected: true,
                decode_ms,
                surface_present_ms: 0.0,
                cache_hit,
                width: img.width,
                height: img.height,
            }));
        }
    }

    let present_ms = if state.current_surface_mode() == "detached" {
        if let Ok(mut sg) = state.detached_surface.lock() {
            if let Some(ref mut surf) = *sg {
                surf.present_rgba(&img)
                    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?
            } else {
                0.0
            }
        } else {
            0.0
        }
    } else {
        0.0
    };

    Ok(Json(PresentFrameResp {
        ok: true,
        stale_rejected: false,
        decode_ms,
        surface_present_ms: present_ms,
        cache_hit,
        width: img.width,
        height: img.height,
    }))
}

#[derive(Deserialize)]
struct PreviewPngQuery {
    timeline_frame: i64,
    show_safe_area: Option<bool>,
    show_timecode: Option<bool>,
    show_subtitles: Option<bool>,
    include_title_plate: Option<bool>,
    branch: Option<String>,
    sel: Option<String>,
    max_width: Option<u32>,
    max_height: Option<u32>,
    /// 미리보기 전/후 비교 분할 방향 (`off`/`left_right`/`top_bottom`).
    split_mode: Option<String>,
    /// 분할선 비율 0..1.
    split_ratio: Option<f32>,
}

/// Fits the preview PNG into an optional display-sized box while preserving the
/// sequence aspect ratio. Without caps the full sequence resolution is kept.
fn fit_preview_png_dims(
    width: u32,
    height: u32,
    max_width: Option<u32>,
    max_height: Option<u32>,
) -> (u32, u32) {
    let width = width.max(2);
    let height = height.max(2);
    let cap_w = max_width
        .filter(|v| *v > 0)
        .map(|v| v.min(width))
        .unwrap_or(width);
    let cap_h = max_height
        .filter(|v| *v > 0)
        .map(|v| v.min(height))
        .unwrap_or(height);
    if cap_w >= width && cap_h >= height {
        return (width, height);
    }
    let scale = (cap_w as f64 / width as f64).min(cap_h as f64 / height as f64);
    let w = ((width as f64 * scale).round() as u32).clamp(2, width);
    let h = ((height as f64 * scale).round() as u32).clamp(2, height);
    (w, h)
}

/// Box-averaged downscale for preview delivery. Keeps edge pixels stable while
/// shrinking the PNG payload and browser decode/GC pressure during playback.
fn downscale_rgba(src: &RgbaImage, dst_w: u32, dst_h: u32) -> RgbaImage {
    if dst_w == src.width && dst_h == src.height {
        return src.clone();
    }
    let sw = src.width.max(1);
    let sh = src.height.max(1);
    let mut out = vec![0u8; (dst_w as usize).saturating_mul(dst_h as usize).saturating_mul(4)];
    for dy in 0..dst_h {
        let y0 = (dy as u64 * sh as u64 / dst_h as u64) as u32;
        let y1 = ((((dy as u64 + 1) * sh as u64 + dst_h as u64 - 1) / dst_h as u64) as u32)
            .max(y0 + 1)
            .min(sh);
        for dx in 0..dst_w {
            let x0 = (dx as u64 * sw as u64 / dst_w as u64) as u32;
            let x1 = ((((dx as u64 + 1) * sw as u64 + dst_w as u64 - 1) / dst_w as u64) as u32)
                .max(x0 + 1)
                .min(sw);
            let mut sum = [0u64; 4];
            let mut count = 0u64;
            for y in y0..y1 {
                let row = (y as usize) * (sw as usize) * 4;
                for x in x0..x1 {
                    let i = row + (x as usize) * 4;
                    sum[0] += src.data[i] as u64;
                    sum[1] += src.data[i + 1] as u64;
                    sum[2] += src.data[i + 2] as u64;
                    sum[3] += src.data[i + 3] as u64;
                    count += 1;
                }
            }
            let o = ((dy as usize) * (dst_w as usize) + dx as usize) * 4;
            let c = count.max(1);
            out[o] = (sum[0] / c) as u8;
            out[o + 1] = (sum[1] / c) as u8;
            out[o + 2] = (sum[2] / c) as u8;
            out[o + 3] = (sum[3] / c) as u8;
        }
    }
    RgbaImage {
        width: dst_w,
        height: dst_h,
        data: out,
    }
}

fn encode_rgba_png(img: &RgbaImage) -> Result<Vec<u8>, String> {
    let mut png_bytes = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut png_bytes, img.width, img.height);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Fast);
        let mut writer = enc.write_header().map_err(|e| e.to_string())?;
        writer.write_image_data(&img.data).map_err(|e| e.to_string())?;
    }
    Ok(png_bytes)
}

fn render_preview_png(
    img: &RgbaImage,
    max_width: Option<u32>,
    max_height: Option<u32>,
) -> Result<(u32, u32, Vec<u8>), String> {
    let (dst_w, dst_h) = fit_preview_png_dims(img.width, img.height, max_width, max_height);
    let scaled = if dst_w != img.width || dst_h != img.height {
        Some(downscale_rgba(img, dst_w, dst_h))
    } else {
        None
    };
    let out_img = scaled.as_ref().unwrap_or(img);
    Ok((dst_w, dst_h, encode_rgba_png(out_img)?))
}

async fn api_preview_frame_png(
    State(state): State<Arc<ServerState>>,
    Query(q): Query<PreviewPngQuery>,
) -> Response {
    state.touch_activity();
    let sel_vec: Option<Vec<String>> = q.sel.as_deref().and_then(|raw| {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            None
        } else if trimmed == "__none__" {
            Some(Vec::new())
        } else {
            Some(
                trimmed
                    .split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .collect(),
            )
        }
    });
    let media_generation = state.media_generation.load(Ordering::Acquire);
    let (proj, branch_badge) = match state.host.lock() {
        Ok(mut host) => {
            let branch_ovr = q.branch.as_deref().map(|s| {
                let t = s.trim();
                if t.is_empty() { None } else { Some(t) }
            });
            let resolved = host.resolved_preview(branch_ovr, sel_vec.as_deref());
            (resolved.project, resolved.branch_badge)
        }
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, "host lock").into_response(),
    };
    let flags = PreviewRenderFlags {
        sequential: false,
        cache_override: None,
        show_safe_area: q.show_safe_area.unwrap_or_else(|| state.show_safe_area.load(Ordering::Acquire)),
        show_timecode: q.show_timecode.unwrap_or_else(|| state.show_timecode.load(Ordering::Acquire)),
        show_subtitles: q.show_subtitles.unwrap_or_else(|| state.show_subtitles.load(Ordering::Acquire)),
        active_branch_badge: branch_badge.as_deref(),
        effects_bypass: false,
        include_title_plate: q.include_title_plate.unwrap_or(true),
    };
    let cache_key = PlaybackFrameKey {
        timeline_frame: q.timeline_frame,
        project_rev: proj.current_rev,
        show_safe_area: flags.show_safe_area,
        show_timecode: flags.show_timecode,
        show_subtitles: flags.show_subtitles,
        include_title_plate: flags.include_title_plate,
        branch_badge: branch_badge.clone(),
        media_generation,
    };
    let (cached_img, cached_png) = match state.lookup_playback_frame(&cache_key) {
        Some((img, png)) => (Some(img), png),
        None => (None, None),
    };
    let img = if let Some(cached) = cached_img {
        cached
    } else {
        match state
            .compositor
            .render_timeline_frame(&proj, q.timeline_frame, flags)
        {
            Ok((img, _decode_ms, _hit)) => Arc::new(img),
            Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
        }
    };
    let (dst_w, dst_h) = fit_preview_png_dims(img.width, img.height, q.max_width, q.max_height);
    // 미리보기 전/후 비교 분할: 분할이 켜진 미리보기 요청에서만 같은 프레임을
    // "효과 적용 전" 기준으로 한 번 더 렌더해 한 장의 PNG로 합친다.
    // MP4 출력(`/api/render/local`)은 이 경로를 지나지 않는다.
    let split_state = match q.split_mode.as_deref() {
        Some(m) => {
            let stored_ratio =
                f64::from_bits(state.preview_split_ratio_bits.load(Ordering::Acquire)) as f32;
            crate::preview_split::parse_split_query(Some(m), Some(q.split_ratio.unwrap_or(stored_ratio)))
        }
        None => state.current_preview_split(),
    };
    let png_bytes = if split_state.mode.is_active() {
        let before_flags = PreviewRenderFlags {
            effects_bypass: true,
            ..flags
        };
        let before_img = match state
            .compositor
            .render_timeline_frame(&proj, q.timeline_frame, before_flags)
        {
            Ok((img, _ms, _hit)) => img,
            Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
        };
        let composed = crate::preview_split::compose_split_frame(&before_img, &img, split_state);
        match render_preview_png(&composed, q.max_width, q.max_height) {
            Ok((_, _, bytes)) => bytes,
            Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
        }
    } else if let Some((pw, ph, bytes)) = cached_png
        && (pw, ph) == (dst_w, dst_h)
    {
        bytes.as_ref().clone()
    } else {
        match render_preview_png(&img, q.max_width, q.max_height) {
            Ok((_, _, bytes)) => bytes,
            Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
        }
    };
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/png"));
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store, must-revalidate"),
    );
    (StatusCode::OK, headers, png_bytes).into_response()
}

/// Waits until `deadline` with sub-millisecond precision. Plain `thread::sleep`
/// on macOS regularly overshoots by ~7-10ms (timer coalescing), which exceeds
/// the playback late-frame threshold often enough to count as dropped frames.
/// Sleep most of the wait, then spin over the final window so presentation
/// starts on schedule.
fn wait_until_deadline(deadline: Instant) {
    const SPIN_WINDOW: Duration = Duration::from_millis(10);
    loop {
        let now = Instant::now();
        if now >= deadline {
            return;
        }
        let remaining = deadline - now;
        if remaining <= SPIN_WINDOW {
            break;
        }
        std::thread::sleep(remaining - SPIN_WINDOW);
    }
    while Instant::now() < deadline {
        std::hint::spin_loop();
    }
}

/// Returns `(target_frame, skipped_frames)` when forward playback has fallen at
/// least two timeline frames behind the audio clock. A one-frame lead/lag is
/// normal scheduling/audio-callback jitter and is left to the frame schedule.
fn playback_catch_up_target(
    start_f: i64,
    current_f: i64,
    audio_clock_ms: f64,
    fps_val: f64,
    end_limit: i64,
) -> Option<(i64, i64)> {
    let desired_offset = (audio_clock_ms.max(0.0) * fps_val / 1000.0).floor() as i64;
    let desired_f = (start_f + desired_offset).min(end_limit);
    let skipped = desired_f - current_f;
    if skipped >= 2 {
        Some((desired_f, skipped))
    } else {
        None
    }
}

#[derive(Debug, Clone, Copy)]
struct PlaybackTimingState {
    catch_up_base_frame: i64,
    accum_frames: f64,
    tick_origin: Instant,
}

impl PlaybackTimingState {
    fn start(start_f: i64, tick_origin: Instant) -> Self {
        Self {
            catch_up_base_frame: start_f,
            accum_frames: -1.0,
            tick_origin,
        }
    }

    fn reset_at_frame(&mut self, current_f: i64, now: Instant) {
        self.catch_up_base_frame = current_f;
        self.accum_frames = -1.0;
        self.tick_origin = now;
    }

    fn restart_schedule(&mut self, now: Instant) {
        self.tick_origin = now;
        self.accum_frames = -1.0;
    }

    fn scheduled_deadline(&self, fps_val: f64, abs_rate: f64) -> Instant {
        let frame_dur_ms = (1000.0 / fps_val) / abs_rate;
        self.tick_origin
            + Duration::from_secs_f64((self.accum_frames * frame_dur_ms) / 1000.0)
    }

    fn catch_up_target(
        &self,
        current_f: i64,
        audio_clock_ms: f64,
        fps_val: f64,
        end_limit: i64,
    ) -> Option<(i64, i64)> {
        playback_catch_up_target(
            self.catch_up_base_frame,
            current_f,
            audio_clock_ms,
            fps_val,
            end_limit,
        )
    }
}

#[derive(Deserialize)]
struct PlaybackReq {
    action: String, // play | pause | stop | toggle
    start_frame: Option<i64>,
    rate: Option<f64>, // 1.0, 2.0, -1.0 (J muted reverse)
    duration_frames: Option<i64>,
}

struct PlaybackRunGuard {
    running: Arc<AtomicBool>,
    generation: Arc<AtomicU64>,
    generation_id: u64,
}

impl Drop for PlaybackRunGuard {
    fn drop(&mut self) {
        if self.generation.load(Ordering::Acquire) == self.generation_id {
            self.running.store(false, Ordering::Release);
        }
    }
}

async fn api_detached_playback(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<PlaybackReq>,
) -> Result<Json<SimpleOk>, (StatusCode, String)> {
    state.touch_activity();
    if req.action == "pause" || req.action == "stop" {
        state.playback_generation.fetch_add(1, Ordering::AcqRel);
        state.playback_running.store(false, Ordering::Release);
        if let Ok(mut err) = state.playback_error.lock() {
            *err = None;
        }
        state.audio_player.stop();
        state.compositor.decoders.close_pipes();
        if state.proxy_manager.take_needs_decoder_refresh() {
            refresh_decoders_for_proxy(&state);
        }
        state.proxy_manager.wake();
        return Ok(Json(SimpleOk { ok: true }));
    }
    if req.action == "toggle" && state.playback_running.load(Ordering::Acquire) {
        state.playback_generation.fetch_add(1, Ordering::AcqRel);
        state.playback_running.store(false, Ordering::Release);
        if let Ok(mut err) = state.playback_error.lock() {
            *err = None;
        }
        state.audio_player.stop();
        state.compositor.decoders.close_pipes();
        if state.proxy_manager.take_needs_decoder_refresh() {
            refresh_decoders_for_proxy(&state);
        }
        state.proxy_manager.wake();
        return Ok(Json(SimpleOk { ok: true }));
    }

    let rate = req.rate.unwrap_or(1.0);
    state
        .playback_rate_bits
        .store(rate.to_bits(), Ordering::Release);

    if state.playback_running.load(Ordering::Acquire) {
        // Live speed adjustment is applied atomically by the playback thread at
        // its current frame so audio/video baselines reset together.
        if let Ok(mut err) = state.playback_error.lock() {
            *err = None;
        }
        return Ok(Json(SimpleOk { ok: true }));
    }

    let generation_id = state.playback_generation.fetch_add(1, Ordering::AcqRel) + 1;
    state.playback_running.store(true, Ordering::Release);
    if let Ok(mut err) = state.playback_error.lock() {
        *err = None;
    }
    state.compositor.decoders.close_pipes();

    let (proj, start_f, branch_badge) = {
        let mut host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        swap_audio_player_for_project(
            &state.audio_player,
            &state.audio_preview_source,
            host.session.project(),
            host.media_root.as_deref(),
            &state.config.cache_dir,
        );
        let sf = req
            .start_frame
            .unwrap_or_else(|| host.session.view_state().playhead.num);
        if rate < 0.0 {
            let _ = host.apply_view_intent(SessionViewIntent::Transport(TransportAction::JReverse));
        } else {
            let _ = host.apply_view_intent(SessionViewIntent::Transport(TransportAction::LForward));
        }
        let resolved = host.resolved_preview(None, None);
        (resolved.project, sf, resolved.branch_badge)
    };

    let fps = proj.timeline.sequence.fps;
    let fps_val = fps_to_f64(fps);
    let max_frame = proj.timeline.sequence.target_duration.num.max(1);
    let end_limit = req
        .duration_frames
        .map(|d| (start_f + d.max(1)).min(max_frame))
        .unwrap_or(max_frame);
    let any_solo = proj.timeline.any_solo();
    let video_track_ids: BTreeSet<&str> = proj
        .timeline
        .tracks
        .iter()
        .filter(|t| {
            matches!(t.kind, TrackKind::VideoPrimary | TrackKind::VideoOverlay)
                && t.is_output_active(any_solo)
        })
        .map(|t| t.track_id.as_str())
        .collect();
    let cuts: BTreeSet<i64> = proj
        .timeline
        .clips
        .iter()
        .filter(|c| video_track_ids.contains(c.track_id.as_str()))
        .filter_map(|c| c.tl_range.start.frame_index(fps.num, fps.den).ok())
        .collect();

    let st = Arc::clone(&state);
    std::thread::spawn(move || {
        let _guard = PlaybackRunGuard {
            running: Arc::clone(&st.playback_running),
            generation: Arc::clone(&st.playback_generation),
            generation_id,
        };
        st.touch_activity();
        let mut current_f = start_f.clamp(0, max_frame);
        let mut seq_num = 1u64;
        let mut prev_underruns = 0u64;
        // The first prepared frame is presented immediately at audio clock t=0.
        let mut playback_error: Option<String> = None;
        let mut prewarmed_cut: Option<i64> = None;

        // Pre-roll the first frame before starting the audio clock. Spawning ffmpeg and
        // decoding frame 0 can take hundreds of ms on a cold pipe; if the clock starts
        // first, every later frame is late and the preview visibly stutters/catches up.
        let initial_rate = f64::from_bits(st.playback_rate_bits.load(Ordering::Acquire));
        let initial_abs_rate = initial_rate.abs().clamp(0.25, 8.0);
        let initial_flags = PreviewRenderFlags {
            sequential: initial_rate > 0.0 && initial_abs_rate <= 2.1,
            cache_override: None,
            show_safe_area: st.show_safe_area.load(Ordering::Acquire),
            show_timecode: st.show_timecode.load(Ordering::Acquire),
            show_subtitles: st.show_subtitles.load(Ordering::Acquire),
            active_branch_badge: branch_badge.as_deref(),
            effects_bypass: false,
            include_title_plate: true,
        };
        let initial_render_t0 = Instant::now();
        let initial_media_generation = st.media_generation.load(Ordering::Acquire);
        let mut prepared = match st
            .compositor
            .render_timeline_frame(&proj, current_f, initial_flags)
        {
            Ok(v) => Some(v),
            Err(e) => {
                playback_error = Some(format!("frame {current_f}: {e}"));
                None
            }
        };
        let mut prepared_generation = initial_media_generation;
        let mut prepared_render_ms = initial_render_t0.elapsed().as_secs_f64() * 1000.0;
        let mut tick_origin = Instant::now();
        if playback_error.is_none() {
            if initial_rate >= 0.0 {
                st.audio_player
                    .seek_start_and_play(start_f, fps, initial_rate.abs(), false);
            } else {
                st.audio_player.stop();
            }
            tick_origin = Instant::now();
        }
        let mut timing = PlaybackTimingState::start(start_f, tick_origin);
        let mut applied_rate = initial_rate;

        while playback_error.is_none()
            && st.playback_running.load(Ordering::Acquire)
            && st.playback_generation.load(Ordering::Acquire) == generation_id
        {
            st.touch_activity();
            let cur_rate = f64::from_bits(st.playback_rate_bits.load(Ordering::Acquire));
            let abs_rate = cur_rate.abs().clamp(0.25, 8.0);
            if cur_rate != applied_rate {
                applied_rate = cur_rate;
                if cur_rate >= 0.0 {
                    st.audio_player
                        .seek_start_and_play(current_f, fps, abs_rate, false);
                } else {
                    st.audio_player.stop();
                }
                timing.reset_at_frame(current_f, Instant::now());
            }
            let frame_dur_ms = (1000.0 / fps_val) / abs_rate;

            // Prewarm the next cut's decoder pipe in the background well before the
            // boundary so ffmpeg spawn/first-frame decode does not stall the cut.
            if cur_rate > 0.0
                && let Some(next_cut) = cuts
                    .range((current_f + 1)..)
                    .next()
                    .copied()
                    .filter(|c| *c <= end_limit)
                && next_cut - current_f <= 45
                && prewarmed_cut != Some(next_cut)
            {
                prewarmed_cut = Some(next_cut);
                for (proxy_id, src_frame) in st
                    .compositor
                    .timeline_frame_decode_targets(&proj, next_cut)
                {
                    let decoders = Arc::clone(&st.compositor.decoders);
                    std::thread::spawn(move || {
                        let _ = decoders.prewarm_clip_pipe(&proxy_id, src_frame);
                    });
                }
            }

            // Catch up to the audio clock by dropping stale forward frames instead of
            // rendering every frame behind real time. Keep the schedule aligned with
            // the skipped timeline distance.
            let mut skipped = 0i64;
            if cur_rate > 0.0 {
                let audio_ms = st.audio_player.audio_clock_ms();
                if let Some((desired_f, skip)) =
                    timing.catch_up_target(current_f, audio_ms, fps_val, end_limit)
                {
                    skipped = skip;
                    current_f = desired_f;
                    let flags = PreviewRenderFlags {
                        sequential: cur_rate > 0.0 && abs_rate <= 2.1,
                        cache_override: None,
                        show_safe_area: st.show_safe_area.load(Ordering::Acquire),
                        show_timecode: st.show_timecode.load(Ordering::Acquire),
                        show_subtitles: st.show_subtitles.load(Ordering::Acquire),
                        active_branch_badge: branch_badge.as_deref(),
                        effects_bypass: false,
                        include_title_plate: true,
                    };
                    let render_t0 = Instant::now();
                    let render_generation = st.media_generation.load(Ordering::Acquire);
                    prepared = match st
                        .compositor
                        .render_timeline_frame(&proj, current_f, flags)
                    {
                        Ok(v) => {
                            prepared_generation = render_generation;
                            Some(v)
                        }
                        Err(e) => {
                            playback_error = Some(format!("frame {current_f}: {e}"));
                            break;
                        }
                    };
                    prepared_render_ms = render_t0.elapsed().as_secs_f64() * 1000.0;
                }
            }

            timing.accum_frames += 1.0 + skipped as f64;
            let scheduled = timing.scheduled_deadline(fps_val, abs_rate);
            let step = if cur_rate < 0.0 { -1 } else { 1 };
            let next_f = current_f + step;
            let next_in_range = next_f >= 0 && next_f <= end_limit;

            // Lookahead: decode/composite the next frame while waiting for this frame's
            // scheduled presentation slot, so decode time stays off the present path.
            let mut next_prepared: Option<(crate::overlay::RgbaImage, f64, bool)> = None;
            let mut next_prepared_generation = prepared_generation;
            let mut next_prepared_render_ms = 0.0_f64;
            let mut next_render_error: Option<String> = None;
            if next_in_range {
                let flags = PreviewRenderFlags {
                    sequential: cur_rate > 0.0 && abs_rate <= 2.1,
                    cache_override: None,
                    show_safe_area: st.show_safe_area.load(Ordering::Acquire),
                    show_timecode: st.show_timecode.load(Ordering::Acquire),
                    show_subtitles: st.show_subtitles.load(Ordering::Acquire),
                    active_branch_badge: branch_badge.as_deref(),
                    effects_bypass: false,
                    include_title_plate: true,
                };
                let la_t0 = Instant::now();
                let next_generation = st.media_generation.load(Ordering::Acquire);
                match st
                    .compositor
                    .render_timeline_frame(&proj, next_f, flags)
                {
                    Ok(v) => {
                        next_prepared = Some(v);
                        next_prepared_generation = next_generation;
                    }
                    Err(e) => next_render_error = Some(format!("frame {next_f}: {e}")),
                }
                next_prepared_render_ms = la_t0.elapsed().as_secs_f64() * 1000.0;
            }

            wait_until_deadline(scheduled);
            let late_ms = Instant::now()
                .saturating_duration_since(scheduled)
                .as_secs_f64()
                * 1000.0;

            let (img, decode_ms, cache_hit) = match prepared.take() {
                Some(v) => v,
                None => {
                    let flags = PreviewRenderFlags {
                        sequential: cur_rate > 0.0 && abs_rate <= 2.1,
                        cache_override: None,
                        show_safe_area: st.show_safe_area.load(Ordering::Acquire),
                        show_timecode: st.show_timecode.load(Ordering::Acquire),
                        show_subtitles: st.show_subtitles.load(Ordering::Acquire),
                        active_branch_badge: branch_badge.as_deref(),
                        effects_bypass: false,
                        include_title_plate: true,
                    };
                    let fb_t0 = Instant::now();
                    let fallback_generation = st.media_generation.load(Ordering::Acquire);
                    let v = match st
                        .compositor
                        .render_timeline_frame(&proj, current_f, flags)
                    {
                        Ok(v) => {
                            prepared_generation = fallback_generation;
                            v
                        }
                        Err(e) => {
                            playback_error = Some(format!("frame {current_f}: {e}"));
                            break;
                        }
                    };
                    prepared_render_ms = fb_t0.elapsed().as_secs_f64() * 1000.0;
                    v
                }
            };

            let cached_img = Arc::new(img);
            let cache_key = PlaybackFrameKey {
                timeline_frame: current_f,
                project_rev: proj.current_rev,
                show_safe_area: st.show_safe_area.load(Ordering::Acquire),
                show_timecode: st.show_timecode.load(Ordering::Acquire),
                show_subtitles: st.show_subtitles.load(Ordering::Acquire),
                include_title_plate: true,
                branch_badge: branch_badge.clone(),
                media_generation: prepared_generation,
            };
            // Detached Metal preview presents RGBA directly; skip PNG encode unless embedded.
            let preview_png = if st.current_surface_mode() == "detached" {
                None
            } else {
                render_preview_png(
                    cached_img.as_ref(),
                    Some(EMBEDDED_PREVIEW_MAX_WIDTH),
                    Some(EMBEDDED_PREVIEW_MAX_HEIGHT),
                )
                .ok()
                .map(|(w, h, bytes)| (w, h, Arc::new(bytes)))
            };
            st.store_playback_frame(cache_key, Arc::clone(&cached_img), preview_png);
            let present_ms = if st.current_surface_mode() == "detached" {
                if let Ok(mut sg) = st.detached_surface.lock() {
                    if let Some(ref mut surf) = *sg {
                        surf.present_rgba(cached_img.as_ref()).unwrap_or(0.0)
                    } else {
                        0.0
                    }
                } else {
                    0.0
                }
            } else {
                0.0
            };

            let render_elapsed_ms = Instant::now()
                .saturating_duration_since(scheduled)
                .as_secs_f64()
                * 1000.0;
            let late_frame = render_elapsed_ms > frame_dur_ms || late_ms > 16.67;
            let dropped = seq_num > 10 && (skipped > 0 || late_frame);
            let warmup_drop = seq_num <= 10 && (skipped > 0 || late_frame);
            let audio_clock_ms = st.audio_player.audio_clock_ms();
            let video_elapsed_ms = timing.accum_frames * (1000.0 / fps_val);
            let av_drift_ms = if cur_rate > 0.0 {
                (video_elapsed_ms - audio_clock_ms).abs()
            } else {
                0.0
            };
            let underruns_now = st.audio_player.underruns();
            let frame_underrun = underruns_now > prev_underruns;
            prev_underruns = underruns_now;

            if let Ok(mut host) = st.host.lock() {
                let cur_ph = host.session.view_state().playhead.num;
                let _ = host.apply_view_intent(SessionViewIntent::Transport(
                    TransportAction::StepFrames(current_f - cur_ph),
                ));
            }

            let tick = DetachedPlayheadTick {
                kind: "playback_tick".to_string(),
                playhead_frame: current_f,
                audio_clock_ms,
                av_drift_ms,
                surface_present_ms: present_ms,
                decode_ms,
                render_ms: prepared_render_ms,
                cache_hit,
                dropped_frame: dropped,
                warmup_dropped: warmup_drop,
                cut_boundary: cuts.contains(&current_f),
                audio_underrun: frame_underrun,
                playback_rate: cur_rate,
                seq: seq_num,
            };
            if let Ok(json_s) = serde_json::to_string(&tick) {
                let _ = st.detached_tx.send(json_s);
            }
            seq_num += 1;

            if let Some(err) = next_render_error {
                playback_error = Some(err);
                break;
            }
            if !next_in_range {
                break;
            }
            current_f = next_f;
            prepared = next_prepared;
            prepared_generation = next_prepared_generation;
            prepared_render_ms = next_prepared_render_ms;
            if timing.tick_origin.elapsed() > Duration::from_secs(600) {
                timing.restart_schedule(Instant::now());
            }
        }

        if st.playback_generation.load(Ordering::Acquire) == generation_id {
            st.playback_running.store(false, Ordering::Release);
            st.audio_player.stop();
            st.compositor.decoders.close_pipes();
            if st.proxy_manager.take_needs_decoder_refresh() {
                refresh_decoders_for_proxy(&st);
            }
            st.proxy_manager.wake();
            if let Some(ref err) = playback_error
                && let Ok(mut slot) = st.playback_error.lock()
            {
                *slot = Some(err.clone());
            }
            let _ = st.detached_tx.send(
                serde_json::json!({
                    "kind": "playback_done",
                    "playhead_frame": current_f,
                    "frames_rendered": seq_num.saturating_sub(1),
                    "error": playback_error,
                })
                .to_string(),
            );
        }
    });
    state.proxy_manager.wake();

    Ok(Json(SimpleOk { ok: true }))
}

#[derive(Deserialize)]
struct ToggleDetachedReq {
    visible: bool,
}

async fn api_detached_toggle(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ToggleDetachedReq>,
) -> Result<Json<WindowActionReport>, (StatusCode, String)> {
    let action = if req.visible {
        "reopen_detached"
    } else {
        "hide_detached"
    }
    .to_string();
    dispatch_host_window_action(&state, action, None, None).await
}

#[derive(Deserialize)]
struct PreviewSurfaceReq {
    mode: String,
}

async fn api_preview_surface(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<PreviewSurfaceReq>,
) -> Result<Json<WindowActionReport>, (StatusCode, String)> {
    let action = if normalize_surface_mode(&req.mode) == "detached" {
        "reopen_detached"
    } else {
        "hide_detached"
    }
    .to_string();
    dispatch_host_window_action(&state, action, None, None).await
}

/// 미리보기 전/후 비교 분할 상태 응답 (미리보기 전용).
#[derive(Serialize)]
struct PreviewSplitResp {
    ok: bool,
    split_mode: String,
    split_ratio: f32,
    /// 분할은 미리보기 렌더에만 적용되고 MP4 출력에는 반영되지 않는다.
    preview_only: bool,
}

#[derive(Deserialize)]
struct PreviewSplitReq {
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    split_mode: Option<String>,
    #[serde(default)]
    ratio: Option<f32>,
    #[serde(default)]
    split_ratio: Option<f32>,
    /// `false`를 보내면 방향과 무관하게 분할을 끈다 (UI 토글 편의).
    #[serde(default)]
    enabled: Option<bool>,
}

fn preview_split_resp(state: PreviewSplitState) -> PreviewSplitResp {
    PreviewSplitResp {
        ok: true,
        split_mode: state.mode.as_str().to_string(),
        split_ratio: state.ratio,
        preview_only: true,
    }
}

async fn api_preview_split_state(
    State(state): State<Arc<ServerState>>,
) -> Json<PreviewSplitResp> {
    Json(preview_split_resp(state.current_preview_split()))
}

/// 미리보기 비교 분할 모드를 설정한다. AI 레시피·자동화에서 그대로 호출 가능하다.
/// `mode`: `off` | `left_right` | `top_bottom`, `ratio`: 0.05..0.95.
async fn api_preview_split_set(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<PreviewSplitReq>,
) -> Result<Json<PreviewSplitResp>, (StatusCode, String)> {
    state.touch_activity();
    let current = state.current_preview_split();
    let raw_mode = req.mode.or(req.split_mode);
    let raw_ratio = req.ratio.or(req.split_ratio);
    // 요청에 없는 필드는 현재 값을 유지한다. 예: `{mode:"left_right"}`만 보내면
    // 이미 조절해 둔 분할선 비율을 그대로 둔다.
    let parsed_mode = raw_mode.as_deref().map(PreviewSplitMode::parse);
    let mode = match (parsed_mode, req.enabled) {
        (_, Some(false)) => PreviewSplitMode::Off,
        (Some(m), Some(true)) => {
            if m.is_active() {
                m
            } else {
                // `enabled: true` + `mode: "off"` → 현재 방향 유지, 꺼져 있으면 좌우 기본값.
                if current.mode.is_active() {
                    current.mode
                } else {
                    PreviewSplitMode::LeftRight
                }
            }
        }
        (Some(m), None) => m,
        (None, Some(true)) => {
            if current.mode.is_active() {
                current.mode
            } else {
                PreviewSplitMode::LeftRight
            }
        }
        (None, None) => current.mode,
    };
    // SessionViewIntent로도 같은 값을 남겨 세션 뷰 상태와 동기화한다.
    let next = state.apply_preview_split(mode, raw_ratio);
    if let Ok(mut host) = state.host.lock() {
        let _ = host.apply_view_intent(SessionViewIntent::SetPreviewSplit(next));
    }
    Ok(Json(preview_split_resp(next)))
}

#[derive(Deserialize)]
struct HostWindowReq {
    action: String,
    width: Option<u32>,
    height: Option<u32>,
}

async fn dispatch_host_window_action(
    state: &Arc<ServerState>,
    action: String,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<Json<WindowActionReport>, (StatusCode, String)> {
    state.touch_activity();
    let (tx, rx) = oneshot::channel();
    state
        .event_proxy
        .send_event(HostEvent::WindowAction {
            action,
            width,
            height,
            reply: tx,
        })
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "event loop closed".into()))?;
    let report = rx
        .await
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "window action dropped".into()))?
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    Ok(Json(report))
}

async fn api_host_window(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<HostWindowReq>,
) -> Result<Json<WindowActionReport>, (StatusCode, String)> {
    dispatch_host_window_action(&state, req.action, req.width, req.height).await
}

#[derive(Serialize)]
struct SysMetricsResp {
    rss_mb: f64,
    cpu_pct: f64,
}

async fn api_sys_metrics(State(state): State<Arc<ServerState>>) -> Json<SysMetricsResp> {
    state.touch_activity();
    let pid = std::process::id().to_string();
    let mut rss_mb = 0.0;
    let mut cpu_pct = 0.0;
    if let Ok(out) = Command::new("ps")
        .arg("-o")
        .arg("rss=,%cpu=")
        .arg("-p")
        .arg(&pid)
        .output()
        && out.status.success()
    {
        let s = String::from_utf8_lossy(&out.stdout);
        let parts: Vec<&str> = s.split_whitespace().collect();
        if parts.len() >= 2 {
            let rss_kb: f64 = parts[0].parse().unwrap_or(0.0);
            rss_mb = rss_kb / 1024.0;
            cpu_pct = parts[1].parse().unwrap_or(0.0);
        }
    }
    Json(SysMetricsResp { rss_mb, cpu_pct })
}

#[derive(Deserialize)]
struct TelemetryBatchReq {
    filename: String,
    records: Vec<TelemetryRecord>,
}

#[derive(Serialize)]
struct TelemetryBatchResp {
    written: usize,
}

async fn api_telemetry(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<TelemetryBatchReq>,
) -> Result<Json<TelemetryBatchResp>, (StatusCode, String)> {
    state.touch_activity();
    let clean = req.filename.replace(['/', '\\'], "_");
    let out_path = state.config.cache_dir.join("telemetry").join(&clean);
    if let Some(p) = out_path.parent() {
        fs::create_dir_all(p)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&out_path)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let mut w = std::io::BufWriter::new(file);
    for r in &req.records {
        let line = serde_json::to_string(r)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        writeln!(w, "{line}").map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    w.flush()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(TelemetryBatchResp {
        written: req.records.len(),
    }))
}

#[derive(Serialize)]
struct SimpleOk {
    ok: bool,
}

#[derive(Deserialize)]
struct HeartbeatReq {
    status: Option<String>,
}

async fn api_heartbeat(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<HeartbeatReq>,
) -> Json<SimpleOk> {
    state.touch_activity();
    if let Some(msg) = req.status {
        println!("[montacut_desktop] {msg}");
    }
    Json(SimpleOk { ok: true })
}

#[derive(Serialize)]
struct PlaybackStatusResp {
    running: bool,
    rate: f64,
    error: Option<String>,
    audio: crate::audio_out::AudioDiagnostics,
}

async fn api_detached_playback_status(
    State(state): State<Arc<ServerState>>,
) -> Json<PlaybackStatusResp> {
    Json(PlaybackStatusResp {
        running: state.playback_running.load(Ordering::Acquire),
        rate: f64::from_bits(state.playback_rate_bits.load(Ordering::Acquire)),
        error: state.playback_error.lock().ok().and_then(|err| err.clone()),
        audio: state.audio_player.diagnostics(),
    })
}

async fn api_autorun_done(State(state): State<Arc<ServerState>>) -> Json<SimpleOk> {
    request_shutdown(&state);
    Json(SimpleOk { ok: true })
}

async fn api_quit(State(state): State<Arc<ServerState>>) -> Json<SimpleOk> {
    request_shutdown(&state);
    Json(SimpleOk { ok: true })
}

fn request_shutdown(state: &ServerState) {
    state.touch_activity();
    state.playback_running.store(false, Ordering::Release);
    state.audio_player.stop();
    let _ = state.event_proxy.send_event(HostEvent::Shutdown);
}

fn resolve_server_out_dir(config_out_dir: Option<&Path>, cache_dir: &Path) -> PathBuf {
    let raw = config_out_dir
        .map(Path::to_path_buf)
        .unwrap_or_else(|| cache_dir.join("u07_out"));
    if raw.is_absolute() {
        raw
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(&raw))
            .unwrap_or(raw)
    }
}

fn server_out_dir(state: &ServerState) -> PathBuf {
    resolve_server_out_dir(state.config.out_dir.as_deref(), &state.config.cache_dir)
}

async fn api_project_reopen_store(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<ReopenReportDto>, (StatusCode, String)> {
    state.touch_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let rep = host
        .reopen_store_from_disk()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let extra = state.extra_proxy_roots(host.media_root.as_deref(), host.project_root.as_deref());
    state.register_project_decoders(
        host.session.project(),
        host.media_root.as_deref(),
        &extra,
    );
    swap_audio_player_for_project(
        &state.audio_player,
        &state.audio_preview_source,
        host.session.project(),
        host.media_root.as_deref(),
        &state.config.cache_dir,
    );
    sanitize_title_plate_for_project(&mut host);
    crate::title_plate_host::sync_title_plate_layer(
        &host.title_plate,
        &state.compositor.title_plate_layer,
    );
    state.clear_transient_caches();
    Ok(Json(rep))
}

async fn api_u07_run_core_parity(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<ParitySuiteReport>, (StatusCode, String)> {
    state.touch_activity();
    let out_root = server_out_dir(&state);
    let store_root = out_root.join("stores").join("core_parity");
    let resolve_rel = |rel: &str| {
        let direct = PathBuf::from(rel);
        if direct.exists() {
            direct
        } else {
            PathBuf::from("..").join(rel)
        }
    };
    let mv_path = resolve_rel("fixtures/synthetic/exchange/mv_v0.project.json");
    let shorts_path = resolve_rel("fixtures/synthetic/exchange/shorts.project.json");
    let report = run_core_parity_suite(&mv_path, &shorts_path, &store_root)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let artifact_path = out_root.join("raw").join("core_parity_ux20.json");
    if let Some(p) = artifact_path.parent() {
        fs::create_dir_all(p)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    let body = serde_json::to_vec_pretty(&report)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    fs::write(&artifact_path, body)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(report))
}

#[derive(Deserialize)]
struct WriteArtifactReq {
    rel_path: String,
    content: String,
    #[serde(default)]
    append: bool,
}

#[derive(Serialize)]
struct WriteArtifactResp {
    ok: bool,
    path: String,
    bytes: usize,
}

async fn api_u07_write_artifact(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<WriteArtifactReq>,
) -> Result<Json<WriteArtifactResp>, (StatusCode, String)> {
    state.touch_activity();
    if !is_safe_relative_path(&req.rel_path) {
        return Err((StatusCode::BAD_REQUEST, "unsafe relative artifact path".into()));
    }
    let target = server_out_dir(&state).join(&req.rel_path);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    let bytes = req.content.as_bytes();
    if req.append {
        let mut f = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&target)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        f.write_all(bytes)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    } else {
        fs::write(&target, bytes)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    Ok(Json(WriteArtifactResp {
        ok: true,
        path: target.display().to_string(),
        bytes: bytes.len(),
    }))
}

#[derive(Deserialize)]
struct CapturePngReq {
    filename: String,
    timeline_frame: Option<i64>,
    #[serde(default)]
    from_window: Option<bool>,
}

#[derive(Serialize)]
struct CapturePngResp {
    ok: bool,
    path: String,
    width: u32,
    height: u32,
    source: String,
    max_channel_diff_vs_ref: Option<u8>,
}

async fn api_u07_capture_detached_png(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<CapturePngReq>,
) -> Result<Json<CapturePngResp>, (StatusCode, String)> {
    state.touch_activity();
    let clean = req.filename.replace(['/', '\\'], "_");
    if clean.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "empty filename".into()));
    }
    let screen_path = server_out_dir(&state).join("screens").join(&clean);
    if let Some(p) = screen_path.parent() {
        fs::create_dir_all(p)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }

    if req.from_window.unwrap_or(false) {
        let (width, height) = crate::platform_window::capture_detached_window_png(&screen_path)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
        return Ok(Json(CapturePngResp {
            ok: true,
            path: screen_path.display().to_string(),
            width,
            height,
            source: "macos_window_capture".to_string(),
            max_channel_diff_vs_ref: None,
        }));
    }

    let last_img = if let Ok(sg) = state.detached_surface.lock() {
        sg.as_ref()
            .and_then(|s| s.last_rgba_handle().lock().ok().and_then(|g| g.clone()))
    } else {
        None
    };

    let (proj, branch_badge) = {
        let mut host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        let resolved = host.resolved_preview(None, None);
        (resolved.project, resolved.branch_badge)
    };

    let (img, source, max_diff) = match last_img {
        Some(surface_img) => {
            let max_diff = if let Some(tf) = req.timeline_frame {
                let flags = PreviewRenderFlags {
                    sequential: false,
                    cache_override: None,
                    show_safe_area: state.show_safe_area.load(Ordering::Acquire),
                    show_timecode: state.show_timecode.load(Ordering::Acquire),
                    show_subtitles: state.show_subtitles.load(Ordering::Acquire),
                    active_branch_badge: branch_badge.as_deref(),
                    effects_bypass: false,
                    include_title_plate: true,
                };
                state
                    .compositor
                    .render_timeline_frame(&proj, tf, flags)
                    .ok()
                    .map(|(ref_img, _, _)| {
                        if ref_img.data.len() != surface_img.data.len() {
                            255u8
                        } else {
                            ref_img
                                .data
                                .iter()
                                .zip(surface_img.data.iter())
                                .map(|(a, b)| a.abs_diff(*b))
                                .max()
                                .unwrap_or(0)
                        }
                    })
            } else {
                None
            };
            (surface_img, last_rgba_source_label().to_string(), max_diff)
        }
        None => {
            let tf = req.timeline_frame.unwrap_or(0);
            let flags = PreviewRenderFlags {
                sequential: false,
                cache_override: None,
                show_safe_area: state.show_safe_area.load(Ordering::Acquire),
                show_timecode: state.show_timecode.load(Ordering::Acquire),
                show_subtitles: state.show_subtitles.load(Ordering::Acquire),
                active_branch_badge: branch_badge.as_deref(),
                effects_bypass: false,
                include_title_plate: true,
            };
            let (ref_img, _, _) = state
                .compositor
                .render_timeline_frame(&proj, tf, flags)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
            (ref_img, "compositor_fallback".to_string(), Some(0))
        }
    };

    let mut png_bytes = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut png_bytes, img.width, img.height);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut writer = enc
            .write_header()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        writer
            .write_image_data(&img.data)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    fs::write(&screen_path, png_bytes)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(CapturePngResp {
        ok: true,
        path: screen_path.display().to_string(),
        width: img.width,
        height: img.height,
        source,
        max_channel_diff_vs_ref: max_diff,
    }))
}

#[derive(Deserialize)]
struct ExportHumanCheckReq {
    items: serde_json::Value,
    notes: Option<String>,
    filename: Option<String>,
}

#[derive(Serialize)]
struct ExportHumanCheckResp {
    ok: bool,
    json_path: String,
    markdown_path: String,
    overall_status: String,
}

async fn api_u07_export_human_check(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ExportHumanCheckReq>,
) -> Result<Json<ExportHumanCheckResp>, (StatusCode, String)> {
    state.touch_activity();
    let out_dir = server_out_dir(&state).join("summary");
    fs::create_dir_all(&out_dir)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let base_name = req
        .filename
        .unwrap_or_else(|| "human_check_package".to_string())
        .replace(['/', '\\'], "_");
    let json_path = out_dir.join(format!("{base_name}.json"));
    let md_path = out_dir.join(format!("{base_name}.md"));

    let payload = build_human_check_template(
        &state.config.machine_tag,
        req.items,
        req.notes.as_deref(),
    );
    let json_bytes = serde_json::to_vec_pretty(&payload)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    fs::write(&json_path, json_bytes)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let notes_str = req.notes.unwrap_or_default();
    let md = format!(
        "# Montacut U07 Human Check Record (`PENDING_HUMAN_CHECK`)\n\n\
         - machine_tag: `{}`\n\
         - overall_status: `PENDING_HUMAN_CHECK` (automated check NEVER replaces human review)\n\
         - notes: {}\n\n\
         | ID | 항목 | 판정 (`PENDING_HUMAN_CHECK` / `PASS` / `FAIL`) | 확인자 메모 |\n\
         |---|---|---|---|\n\
         | H-01 | 리타임·립싱크 보컬/안무 인지 정합성 + 한글 IME 실감 확인 | PENDING_HUMAN_CHECK | |\n\
         | H-02 | 다해상도 실창 가독성 및 90% Safe Area 여백 확인 | PENDING_HUMAN_CHECK | |\n\
         | H-03 | 실제 편집 작업 중 키보드/마우스 조작감 및 60s A/V 체감 동기 | PENDING_HUMAN_CHECK | |\n\
         | H-04 | Shorts/MV 다화면 종횡비 크롭·레터박스 정책 확인 | PENDING_HUMAN_CHECK | |\n",
        state.config.machine_tag,
        if notes_str.is_empty() { "-" } else { &notes_str }
    );
    fs::write(&md_path, md)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(ExportHumanCheckResp {
        ok: true,
        json_path: json_path.display().to_string(),
        markdown_path: md_path.display().to_string(),
        overall_status: "PENDING_HUMAN_CHECK".to_string(),
    }))
}

fn is_render_cancel_error(error: &str) -> bool {
    let text = error.trim().to_ascii_lowercase();
    ["render cancelled", "render canceled"].iter().any(|needle| {
        text == *needle || text.ends_with(&format!(": {needle}"))
    })
}

async fn api_render_status(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<RenderJobStatusDto>, (StatusCode, String)> {
    state.touch_activity();
    let job = state
        .render_job
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "render_job lock".into()))?;
    Ok(Json(job.snapshot()))
}

#[derive(Debug, Serialize)]
struct RenderActionResp {
    ok: bool,
    path: String,
    message: Option<String>,
}

async fn api_render_cancel(State(state): State<Arc<ServerState>>) -> Json<RenderActionResp> {
    state.touch_activity();
    let Ok(job) = state.render_job.lock() else {
        return Json(RenderActionResp {
            ok: false,
            path: String::new(),
            message: Some("render_job lock failed".into()),
        });
    };
    if job.status.phase != RenderJobPhase::Running {
        return Json(RenderActionResp {
            ok: false,
            path: String::new(),
            message: Some("no active render job".into()),
        });
    }
    montacut_media::request_render_cancel();
    Json(RenderActionResp {
        ok: true,
        path: String::new(),
        message: Some("render cancel requested".into()),
    })
}

#[derive(Debug, Deserialize)]
struct RenderPathReq {
    path: String,
}

fn open_render_path(path: &str, reveal: bool) -> RenderActionResp {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return RenderActionResp {
            ok: false,
            path: String::new(),
            message: Some("path is empty".into()),
        };
    }
    let p = PathBuf::from(trimmed);
    let target = if p.is_file() {
        if reveal {
            p.clone()
        } else {
            p.clone()
        }
    } else if p.is_dir() {
        p.clone()
    } else {
        return RenderActionResp {
            ok: false,
            path: trimmed.to_string(),
            message: Some("file or folder not found".into()),
        };
    };
    let mut cmd = Command::new("open");
    if reveal {
        if target.is_file() {
            cmd.arg("-R").arg(&target);
        } else {
            cmd.arg(&target);
        }
    } else {
        cmd.arg(&target);
    }
    match cmd.status() {
        Ok(status) if status.success() => RenderActionResp {
            ok: true,
            path: target.to_string_lossy().into_owned(),
            message: None,
        },
        Ok(status) => RenderActionResp {
            ok: false,
            path: target.to_string_lossy().into_owned(),
            message: Some(format!("open exited with {status}")),
        },
        Err(e) => RenderActionResp {
            ok: false,
            path: target.to_string_lossy().into_owned(),
            message: Some(format!("open failed: {e}")),
        },
    }
}

async fn api_render_reveal(Json(req): Json<RenderPathReq>) -> Json<RenderActionResp> {
    let path = req.path;
    let resp = tokio::task::spawn_blocking(move || open_render_path(&path, true))
        .await
        .unwrap_or_else(|e| RenderActionResp {
            ok: false,
            path: String::new(),
            message: Some(format!("reveal task failed: {e}")),
        });
    Json(resp)
}

async fn api_render_play(Json(req): Json<RenderPathReq>) -> Json<RenderActionResp> {
    let path = req.path;
    let resp = tokio::task::spawn_blocking(move || open_render_path(&path, false))
        .await
        .unwrap_or_else(|e| RenderActionResp {
            ok: false,
            path: String::new(),
            message: Some(format!("play task failed: {e}")),
        });
    Json(resp)
}

#[derive(Debug, Deserialize)]
struct SelectFolderReq {
    start_dir: Option<String>,
}

#[derive(Debug, Serialize)]
struct SelectFolderResp {
    ok: bool,
    path: Option<String>,
    message: Option<String>,
}

fn pick_export_folder_with_native_dialog(start_dir: Option<&str>) -> SelectFolderResp {
    if !cfg!(target_os = "macos") {
        return SelectFolderResp {
            ok: false,
            path: None,
            message: Some("folder dialog is only implemented on macOS".into()),
        };
    }
    let script = match start_dir.map(str::trim).filter(|s| !s.is_empty()) {
        Some(dir) => {
            let escaped = dir.replace('\\', "\\\\").replace('"', "\\\"");
            format!(
                "set startDir to POSIX file \"{escaped}\"\nset chosen to choose folder with prompt \"출력 폴더 선택\" default location startDir\nreturn POSIX path of chosen"
            )
        }
        None => "set chosen to choose folder with prompt \"출력 폴더 선택\"\nreturn POSIX path of chosen".to_string(),
    };
    let output = match Command::new("osascript").arg("-e").arg(&script).output() {
        Ok(o) => o,
        Err(e) => {
            return SelectFolderResp {
                ok: false,
                path: None,
                message: Some(format!("osascript failed: {e}")),
            };
        }
    };
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        // User cancel (-128) is a normal outcome, not an error.
        if stderr.contains("-128") || stderr.is_empty() {
            return SelectFolderResp {
                ok: true,
                path: None,
                message: None,
            };
        }
        return SelectFolderResp {
            ok: false,
            path: None,
            message: Some(stderr),
        };
    }
    let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
    SelectFolderResp {
        ok: true,
        path: if path.is_empty() { None } else { Some(path) },
        message: None,
    }
}

async fn api_export_select_folder(
    Json(req): Json<SelectFolderReq>,
) -> Json<SelectFolderResp> {
    let resp = tokio::task::spawn_blocking(move || {
        pick_export_folder_with_native_dialog(req.start_dir.as_deref())
    })
    .await
    .unwrap_or_else(|e| SelectFolderResp {
        ok: false,
        path: None,
        message: Some(format!("folder dialog task failed: {e}")),
    });
    Json(resp)
}

async fn api_render_local(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<LocalRenderRequest>,
) -> (StatusCode, Json<LocalRenderResponse>) {
    state.touch_activity();
    let (project, media_root_opt) = match state.host.lock() {
        Ok(g) => (g.session.project().clone(), g.media_root.clone()),
        Err(_) => {
            let err_resp = LocalRenderResponse {
                ok: false,
                blocked: false,
                compare_mode: req.compare_mode.unwrap_or_else(|| "sw-bitexact".into()),
                preset: req.preset.unwrap_or_else(|| "medium".into()),
                out_dir: String::new(),
                run_a_mp4: String::new(),
                run_a_wav: String::new(),
                run_b_mp4: None,
                run_b_wav: None,
                recipe_path: String::new(),
                recipe_hash: String::new(),
                mp4_sha256: String::new(),
                wav_sha256: String::new(),
                mp4_bytes_equal: None,
                wav_bytes_equal: None,
                decoded_video_framemd5_equal: None,
                decoded_audio_pcm_equal: None,
                master_pcm_max_abs_diff: None,
                nb_frames: None,
                wav_sample_count: None,
                replay_matches_run_a: None,
                preview_vs_output: None,
                verify_report: None,
                diagnostics: Vec::new(),
                elapsed_ms: 0,
                error: Some("host lock failed".into()),
            };
            return (StatusCode::INTERNAL_SERVER_ERROR, Json(err_resp));
        }
    };

    let media_root = media_root_opt
        .or_else(|| state.config.u08_htp_copy.clone())
        .unwrap_or_else(|| PathBuf::from("."));
    let default_out_dir = server_out_dir(&state).join("renders");
    let allowed_roots = vec![state.config.cache_dir.clone(), server_out_dir(&state)];

    {
        if let Ok(mut job) = state.render_job.lock() {
            montacut_media::clear_render_cancel();
            job.status.phase = RenderJobPhase::Running;
            job.status.last_error = None;
            job.status.elapsed_ms = 0;
            job.started_at = Some(Instant::now());
        }
    }

    let compositor = Arc::clone(&state.compositor);
    let state_clone = Arc::clone(&state);
    let res = tokio::task::spawn_blocking(move || {
        execute_local_render(
            &project,
            &media_root,
            &compositor,
            &default_out_dir,
            &allowed_roots,
            &req,
        )
    })
    .await;

    let (code, resp) = match res {
        Ok((c, r)) => (
            StatusCode::from_u16(c).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            r,
        ),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            LocalRenderResponse {
                ok: false,
                blocked: false,
                compare_mode: "sw-bitexact".into(),
                preset: "medium".into(),
                out_dir: String::new(),
                run_a_mp4: String::new(),
                run_a_wav: String::new(),
                run_b_mp4: None,
                run_b_wav: None,
                recipe_path: String::new(),
                recipe_hash: String::new(),
                mp4_sha256: String::new(),
                wav_sha256: String::new(),
                mp4_bytes_equal: None,
                wav_bytes_equal: None,
                decoded_video_framemd5_equal: None,
                decoded_audio_pcm_equal: None,
                master_pcm_max_abs_diff: None,
                nb_frames: None,
                wav_sample_count: None,
                replay_matches_run_a: None,
                preview_vs_output: None,
                verify_report: None,
                diagnostics: Vec::new(),
                elapsed_ms: 0,
                error: Some(format!("render task join failed: {e}")),
            },
        ),
    };

    if let Ok(mut job) = state_clone.render_job.lock() {
        job.started_at = None;
        job.status.elapsed_ms = resp.elapsed_ms;
        job.status.last_out_dir = Some(resp.out_dir.clone());
        job.status.last_error = resp.error.clone();
        job.status.phase = if resp.ok {
            RenderJobPhase::Done
        } else if resp.blocked {
            RenderJobPhase::Blocked
        } else if resp
            .error
            .as_deref()
            .is_some_and(is_render_cancel_error)
        {
            RenderJobPhase::Cancelled
        } else {
            RenderJobPhase::Failed
        };
        job.status.last_response = Some(resp.clone());
    }
    state_clone.touch_activity();
    (code, Json(resp))
}

async fn api_render_verify(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<VerifyPairRequest>,
) -> Result<Json<VerifyRenderReport>, (StatusCode, String)> {
    state.touch_activity();
    let (project, media_root_opt) = {
        let host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        (host.session.project().clone(), host.media_root.clone())
    };
    let media_root = media_root_opt
        .or_else(|| state.config.u08_htp_copy.clone())
        .unwrap_or_else(|| PathBuf::from("."));
    let default_out_dir = server_out_dir(&state).join("renders");
    let allowed_roots = vec![state.config.cache_dir.clone(), server_out_dir(&state)];

    let report = tokio::task::spawn_blocking(move || {
        execute_verify_pair(&project, &media_root, &default_out_dir, &allowed_roots, &req)
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;

    Ok(Json(report))
}

#[derive(Deserialize, Default)]
struct RunU08E2eReq {
    copy_root: Option<String>,
    out_dir: Option<String>,
}

async fn api_u08_run_chorus_e2e(
    State(state): State<Arc<ServerState>>,
    body: Option<Json<RunU08E2eReq>>,
) -> Result<Json<U08ChorusE2eReport>, (StatusCode, String)> {
    state.touch_activity();
    let req = body.map(|b| b.0).unwrap_or_default();
    let copy_root = req
        .copy_root
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| state.config.u08_htp_copy.clone())
        .or_else(|| state.config.media_root.clone())
        .ok_or_else(|| (StatusCode::BAD_REQUEST, "u08 copy_root not configured".into()))?;
    let out_dir = req
        .out_dir
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| server_out_dir(&state).join("u08"));
    let cache_dir = state.config.cache_dir.clone();
    let desktop_bin = std::env::current_exe().ok().filter(|p| {
        p.file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.contains("montacut_desktop"))
    });

    let rep = tokio::task::spawn_blocking(move || {
        run_u08_chorus_e2e(&copy_root, &cache_dir, &out_dir, desktop_bin.as_deref())
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;

    state.touch_activity();
    Ok(Json(rep))
}

#[derive(Deserialize)]
struct ExportU08HumanCheckReq {
    #[serde(default)]
    items: Vec<U08HumanCheckItemDto>,
    notes: Option<String>,
    filename: Option<String>,
}

async fn api_u08_export_human_check(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ExportU08HumanCheckReq>,
) -> Result<Json<ExportHumanCheckResp>, (StatusCode, String)> {
    state.touch_activity();
    let out_dir = server_out_dir(&state).join("summary");
    fs::create_dir_all(&out_dir)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let base_name = req
        .filename
        .unwrap_or_else(|| "u08_human_check_package".to_string())
        .replace(['/', '\\'], "_");
    let json_path = out_dir.join(format!("{base_name}.json"));
    let md_path = out_dir.join(format!("{base_name}.md"));

    let payload =
        build_u08_human_check_template(&state.config.machine_tag, &req.items, req.notes.as_deref());
    let json_bytes = serde_json::to_vec_pretty(&payload)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    fs::write(&json_path, json_bytes)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let notes_str = req.notes.unwrap_or_default();
    let md = format!(
        "# Montacut U08 Human Check Record (`PENDING_HUMAN_CHECK`)\n\n\
         - machine_tag: `{}`\n\
         - overall_status: `PENDING_HUMAN_CHECK` (automated check NEVER replaces human review)\n\
         - notes: {}\n\n\
         | ID | 항목 | 판정 (`PENDING_HUMAN_CHECK` / `PASS` / `FAIL`) | 확인자 메모 |\n\
         |---|---|---|---|\n\
         | M-01 | 46컷 풀 인제스트·640px 이하 프록시·서브롤/블라인드 격리·무단 리타임 없음 | PENDING_HUMAN_CHECK | |\n\
         | M-02 | 비트/보컬 앵커 립싱크·가창 체감(후렴 30초, A01~A10) | PENDING_HUMAN_CHECK | |\n\
         | M-03 | 2회 수정(V0→V1→V2)·재열기 Undo/Redo 조작감 및 컷 전환 자연스러움 | PENDING_HUMAN_CHECK | |\n\
         | M-04 | ExportModal 실출력물(SwBitExact/HwDecodeExact) 시청·마스터 오디오 청취 | PENDING_HUMAN_CHECK | |\n\
         | M-05 | 전곡 별지(docs/U08-FULL-SONG-LOG.md) Level 2 이관 및 원점/스토리지 확인 | PENDING_HUMAN_CHECK | |\n",
        state.config.machine_tag,
        if notes_str.is_empty() { "-" } else { &notes_str }
    );
    fs::write(&md_path, md)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(ExportHumanCheckResp {
        ok: true,
        json_path: json_path.display().to_string(),
        markdown_path: md_path.display().to_string(),
        overall_status: "PENDING_HUMAN_CHECK".to_string(),
    }))
}

#[derive(Deserialize)]
struct ShortsTransformReq {
    clip_id: String,
    transform: Transform,
}

async fn api_shorts_transform(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ShortsTransformReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    state.touch_activity();
    let t0 = Instant::now();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let outcome = host
        .commit_manual(ManualCommand::SetClipTransform {
            clip_id: req.clip_id,
            transform: req.transform,
        })
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    schedule_audio_refresh(&state);
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    build_state_snapshot_resp(&host, outcome, elapsed_ms)
        .map(Json)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))
}

#[derive(Deserialize)]
struct ShortsAudioMixReq {
    clip_id: String,
    gain_milli_db: i64,
    muted: bool,
    fade_in_frames: u32,
    fade_out_frames: u32,
}

async fn api_shorts_audio_mix(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ShortsAudioMixReq>,
) -> Result<Json<EditOutcomeResp>, (StatusCode, String)> {
    state.touch_activity();
    let t0 = Instant::now();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let outcome = host
        .commit_manual(ManualCommand::SetClipAudioMix {
            clip_id: req.clip_id,
            gain_milli_db: req.gain_milli_db,
            muted: req.muted,
            fade_in_frames: req.fade_in_frames,
            fade_out_frames: req.fade_out_frames,
        })
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    swap_audio_player_for_project(
        &state.audio_player,
        &state.audio_preview_source,
        host.session.project(),
        host.media_root.as_deref(),
        &state.config.cache_dir,
    );
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    build_state_snapshot_resp(&host, outcome, elapsed_ms)
        .map(Json)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))
}

#[derive(Deserialize)]
struct ShortsSubtitleCheckReq {
    text: String,
    width: Option<u32>,
    height: Option<u32>,
}

async fn api_shorts_subtitle_check(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ShortsSubtitleCheckReq>,
) -> Result<Json<SubtitleCheckMetrics>, (StatusCode, String)> {
    state.touch_activity();
    let (seq_w, seq_h) = {
        let host = state
            .host
            .lock()
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
        let s = &host.session.project().timeline.sequence;
        (s.width, s.height)
    };
    let w = req.width.unwrap_or(seq_w);
    let h = req.height.unwrap_or(seq_h);
    check_subtitle_metrics(&req.text, w, h)
        .map(Json)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))
}

#[derive(Deserialize, Default)]
struct RunU11E2eReq {
    work_root: Option<String>,
    out_dir: Option<String>,
}

async fn api_u11_run_shorts_e2e(
    State(state): State<Arc<ServerState>>,
    body: Option<Json<RunU11E2eReq>>,
) -> Result<Json<U11ShortsE2eReport>, (StatusCode, String)> {
    state.touch_activity();
    let req = body.map(|b| b.0).unwrap_or_default();
    let work_root = req
        .work_root
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| state.config.media_root.clone())
        .unwrap_or_else(|| state.config.cache_dir.join("u11_work"));
    let out_dir = req
        .out_dir
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| server_out_dir(&state).join("u11"));
    let cache_dir = state.config.cache_dir.clone();
    let desktop_bin = std::env::current_exe().ok().filter(|p| {
        p.file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.contains("montacut_desktop"))
    });

    let rep = tokio::task::spawn_blocking(move || {
        run_u11_shorts_e2e(&work_root, &cache_dir, &out_dir, desktop_bin.as_deref())
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;

    state.touch_activity();
    Ok(Json(rep))
}

#[derive(Deserialize)]
struct ExportU11HumanCheckReq {
    #[serde(default)]
    items: Vec<U11HumanCheckItemDto>,
    notes: Option<String>,
    filename: Option<String>,
}

async fn api_u11_export_human_check(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ExportU11HumanCheckReq>,
) -> Result<Json<ExportHumanCheckResp>, (StatusCode, String)> {
    state.touch_activity();
    let out_dir = server_out_dir(&state).join("summary");
    fs::create_dir_all(&out_dir)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let base_name = req
        .filename
        .unwrap_or_else(|| "u11_human_check_package".to_string())
        .replace(['/', '\\'], "_");
    let json_path = out_dir.join(format!("{base_name}.json"));
    let md_path = out_dir.join(format!("{base_name}.md"));

    let payload =
        build_u11_human_check_template(&state.config.machine_tag, &req.items, req.notes.as_deref());
    let json_bytes = serde_json::to_vec_pretty(&payload)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    fs::write(&json_path, json_bytes)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let notes_str = req.notes.unwrap_or_default();
    let md = format!(
        "# Montacut U11b Human Check Record (`PENDING_HUMAN_CHECK`)\n\n\
         - machine_tag: `{}`\n\
         - overall_status: `PENDING_HUMAN_CHECK` (automated synthetic E2E NEVER replaces human review)\n\
         - notes: {}\n\n\
         | ID | 항목 | 판정 (`PENDING_HUMAN_CHECK` / `PASS` / `FAIL`) | 확인자 메모 |\n\
         |---|---|---|---|\n\
         | S-01 | 실제 낙원당구장 쇼츠 원본 1개 스튜디오 스테이징 및 9:16 리프레임 시각 구도 확인 | PENDING_HUMAN_CHECK | |\n\
         | S-02 | 한글 자막 줄바꿈·Safe Area 여백·가독성·IME 입력 실감 확인 | PENDING_HUMAN_CHECK | |\n\
         | S-03 | 대화/효과음/BGM 다중 트랙 믹싱 밸런스·페이드 청취 및 가이드 미노출 확인 | PENDING_HUMAN_CHECK | |\n\
         | S-04 | 프리뷰 vs 실렌더 9:16 결과물(SwBitExact/HwDecodeExact) 컷 전환 0f 체감 동기 확인 | PENDING_HUMAN_CHECK | |\n\
         | S-05 | LOCK-05 상대 타이밍 보호 규칙 체감 및 수동 Undo/Redo 복원 확인 | PENDING_HUMAN_CHECK | |\n",
        state.config.machine_tag,
        if notes_str.is_empty() { "-" } else { &notes_str }
    );
    fs::write(&md_path, md)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(ExportHumanCheckResp {
        ok: true,
        json_path: json_path.display().to_string(),
        markdown_path: md_path.display().to_string(),
        overall_status: "PENDING_HUMAN_CHECK".to_string(),
    }))
}

// ---------------------------------------------------------------------------
// U10 Review + Solver + Recompare HTTP handlers
// ---------------------------------------------------------------------------

fn snapshot_review_state(host: &mut ProjectHost) -> ReviewStateDto {
    let slots = host.preview_branch_slots();
    let resolved = host.resolved_preview(None, None);
    build_review_state_dto(
        &host.session,
        &host.review_sidecar,
        slots,
        resolved.preview_warning,
    )
}

async fn api_review_state(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<ReviewStateDto>, (StatusCode, String)> {
    state.touch_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    Ok(Json(snapshot_review_state(&mut host)))
}

async fn api_review_load_pack(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<LoadPackRequest>,
) -> Result<Json<ReviewStateDto>, (StatusCode, String)> {
    state.touch_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let mut store = host.store.take();
    let h = &mut *host;
    let res = execute_load_pack(
        &mut store,
        &mut h.session,
        &mut h.review_sidecar,
        h.store_dir.as_deref(),
        &mut h.preview_cache,
        req,
    );
    h.store = store;
    res.map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    Ok(Json(snapshot_review_state(&mut host)))
}

fn should_analyze_solve_beat(beat_sync: bool, energy_strength: Option<f64>) -> bool {
    beat_sync || energy_strength.unwrap_or(0.0) > 0.0
}

async fn api_review_solve(
    State(state): State<Arc<ServerState>>,
    body: Option<Json<SolveReviewRequest>>,
) -> Result<Json<SolveReviewResponse>, (StatusCode, String)> {
    state.touch_activity();
    let mut req = body.map(|b| b.0).unwrap_or_default();
    if let Some(raw) = req
        .master_wav_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        let validated = crate::beat_host::validate_master_wav_path(raw)
            .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
        req.master_wav_path = Some(validated.to_string_lossy().into_owned());
    }
    let (analysis, mut host) = if should_analyze_solve_beat(req.beat_sync, req.energy_strength) {
        let mut analysis_attempt = 0usize;
        loop {
            analysis_attempt += 1;
            let (project, snapshot_rev, media_root, project_root) = {
                let host = state
                    .host
                    .lock()
                    .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
                (
                    host.session.project().clone(),
                    host.session.project().current_rev,
                    host.media_root.clone(),
                    host.project_root.clone(),
                )
            };
            let master_wav = req.master_wav_path.clone();
            let beat_asset_id = req.beat_asset_id.clone();
            let analysis = tokio::task::spawn_blocking(move || -> Result<BeatAnalysis, String> {
                let fps = project.timeline.sequence.fps;
                let duration_frames = project.timeline.sequence.target_duration.num;
                match master_wav.as_deref().filter(|s| !s.trim().is_empty()) {
                    Some(wav) => {
                        let path = crate::beat_host::validate_master_wav_path(wav)?;
                        crate::beat_host::analyze_audio_file(
                            &path,
                            "master_wav",
                            fps,
                            duration_frames,
                            &crate::beat_host::BeatAnalysisOptions::default(),
                        )
                    }
                    None => crate::beat_host::analyze_project_audio(
                        &project,
                        media_root.as_deref(),
                        project_root.as_deref(),
                        beat_asset_id.as_deref(),
                    ),
                }
            })
            .await
            .map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("review solve beat analyze task: {e}"),
                )
            })?
            .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
            let host = state
                .host
                .lock()
                .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
            if host.session.project().current_rev == snapshot_rev || analysis_attempt >= 3 {
                break (Some(analysis), host);
            }
        }
    } else {
        (
            None,
            state
                .host
                .lock()
                .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?,
        )
    };
    if let Some(analysis) = analysis {
        let fps = host.session.project().timeline.sequence.fps;
        let mut overrides = req.overrides.take().unwrap_or_default();
        let include_beats = req.beat_sync;
        let strength = req
            .energy_strength
            .or(if req.beat_sync { Some(0.6) } else { None });
        crate::beat_host::inject_analysis_into_overrides(
            &analysis,
            fps,
            &mut overrides,
            strength,
            include_beats,
        );
        req.overrides = Some(overrides);
    }
    let mut store = host.store.take();
    let h = &mut *host;
    let res = execute_solve_review(
        &mut store,
        &mut h.session,
        &mut h.review_sidecar,
        h.store_dir.as_deref(),
        &mut h.preview_cache,
        req,
    );
    h.store = store;
    let summary = res.map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let review_state = snapshot_review_state(&mut host);
    Ok(Json(SolveReviewResponse {
        ok: true,
        outcome: summary.outcome,
        solver_summary: summary,
        state: review_state,
    }))
}

async fn api_review_preview_diff(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<PreviewDiffRequest>,
) -> Result<Json<ReviewDiffResponse>, (StatusCode, String)> {
    state.touch_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let h = &mut *host;
    let resp = execute_preview_diff(
        &h.session,
        &mut h.review_sidecar,
        h.store_dir.as_deref(),
        req,
    )
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    Ok(Json(resp))
}

async fn api_review_decision(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<BundleDecisionRequest>,
) -> Result<Json<ReviewStateDto>, (StatusCode, String)> {
    state.touch_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let mut store = host.store.take();
    let h = &mut *host;
    let res = execute_bundle_decision(
        &mut store,
        &mut h.session,
        &mut h.review_sidecar,
        h.store_dir.as_deref(),
        &mut h.preview_cache,
        req,
    );
    h.store = store;
    res.map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    Ok(Json(snapshot_review_state(&mut host)))
}

async fn api_review_reject_branch(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<RejectBranchRequest>,
) -> Result<Json<ReviewStateDto>, (StatusCode, String)> {
    state.touch_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let mut store = host.store.take();
    let h = &mut *host;
    let res = execute_reject_branch(
        &mut store,
        &mut h.session,
        &mut h.review_sidecar,
        h.store_dir.as_deref(),
        &mut h.preview_cache,
        req,
    );
    h.store = store;
    res.map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    Ok(Json(snapshot_review_state(&mut host)))
}

#[derive(Serialize)]
struct ReviewApplyHttpResp {
    ok: bool,
    outcome_kind: String,
    rev: i64,
    audit_seq: i64,
    state_hash: String,
    frame_map_hash: String,
    impact_plan: ImpactPlan,
    diff_report: Option<montacut_ir::model::DiffReport>,
    diagnostics: Vec<montacut_ir::model::DiagnosticEnvelope>,
    warnings: Vec<montacut_ir::model::DiagnosticEnvelope>,
    pending_reason: Option<String>,
    pending_anchors: Vec<String>,
    pending_flash_ranges: Vec<montacut_ir::time::TimeRange>,
    conflict_code: Option<String>,
    project: Project,
    view_state: SessionViewState,
    hashes: FourStateHashes,
    dirty: bool,
    can_undo: bool,
    can_redo: bool,
    pre_render_gate: PreRenderStatusDto,
    state: ReviewStateDto,
}

async fn api_review_apply(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ApplyReviewRequest>,
) -> Result<Json<ReviewApplyHttpResp>, (StatusCode, String)> {
    state.touch_activity();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let mut store = host.store.take();
    let h = &mut *host;
    let res = execute_apply_review(
        &mut store,
        &mut h.session,
        &mut h.review_sidecar,
        h.store_dir.as_deref(),
        &mut h.preview_cache,
        req,
    );
    h.store = store;
    let (outcome, _intent_id) = res.map_err(|e| (StatusCode::BAD_REQUEST, e))?;

    let hashes = host
        .session
        .four_state_hashes_cached()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let rev = host.session.project().current_rev;
    let audit_seq = host.session.project().audit_seq;
    let project = host.session.project().clone();
    let view_state = host.session.view_state().clone();
    let dirty = host.is_dirty();
    let can_undo = !host.session.undo_stack().is_empty();
    let can_redo = !host.session.redo_stack().is_empty();
    let pre_render_gate = host.pre_render_status();
    let review_state = snapshot_review_state(&mut host);

    let resp = match outcome {
        CommandOutcome::Committed {
            impact_plan,
            diff_report,
            warnings,
            ..
        } => ReviewApplyHttpResp {
            ok: true,
            outcome_kind: "Committed".into(),
            rev,
            audit_seq,
            state_hash: hashes.state_hash.clone(),
            frame_map_hash: hashes.frame_map_hash.clone(),
            impact_plan,
            diff_report: Some(diff_report),
            diagnostics: Vec::new(),
            warnings,
            pending_reason: None,
            pending_anchors: Vec::new(),
            pending_flash_ranges: Vec::new(),
            conflict_code: None,
            project,
            view_state,
            hashes,
            dirty,
            can_undo,
            can_redo,
            pre_render_gate,
            state: review_state,
        },
        CommandOutcome::ReviewPending {
            reason,
            impact_plan,
            diagnostics,
            pending_anchors,
            pending_flash_ranges,
        } => {
            let code = Some(first_conflict_code_str(&diagnostics));
            ReviewApplyHttpResp {
                ok: false,
                outcome_kind: "ReviewPending".into(),
                rev,
                audit_seq,
                state_hash: hashes.state_hash.clone(),
                frame_map_hash: hashes.frame_map_hash.clone(),
                impact_plan,
                diff_report: None,
                diagnostics,
                warnings: Vec::new(),
                pending_reason: Some(format!("{reason:?}")),
                pending_anchors,
                pending_flash_ranges,
                conflict_code: code,
                project,
                view_state,
                hashes,
                dirty,
                can_undo,
                can_redo,
                pre_render_gate,
                state: review_state,
            }
        }
        CommandOutcome::Rejected {
            impact_plan,
            diagnostics,
        } => {
            let code = Some(first_conflict_code_str(&diagnostics));
            ReviewApplyHttpResp {
                ok: false,
                outcome_kind: "Rejected".into(),
                rev,
                audit_seq,
                state_hash: hashes.state_hash.clone(),
                frame_map_hash: hashes.frame_map_hash.clone(),
                impact_plan,
                diff_report: None,
                diagnostics,
                warnings: Vec::new(),
                pending_reason: None,
                pending_anchors: Vec::new(),
                pending_flash_ranges: Vec::new(),
                conflict_code: code,
                project,
                view_state,
                hashes,
                dirty,
                can_undo,
                can_redo,
                pre_render_gate,
                state: review_state,
            }
        }
    };
    Ok(Json(resp))
}

async fn api_review_recompare(
    State(state): State<Arc<ServerState>>,
    body: Option<Json<RecompareRequest>>,
) -> Result<Json<SolveReviewResponse>, (StatusCode, String)> {
    state.touch_activity();
    let req = body.map(|b| b.0).unwrap_or_default();
    let mut host = state
        .host
        .lock()
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "host lock".into()))?;
    let mut store = host.store.take();
    let h = &mut *host;
    let res = execute_recompare(
        &mut store,
        &mut h.session,
        &mut h.review_sidecar,
        h.store_dir.as_deref(),
        &mut h.preview_cache,
        req,
    );
    h.store = store;
    let summary = res.map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let review_state = snapshot_review_state(&mut host);
    Ok(Json(SolveReviewResponse {
        ok: true,
        outcome: summary.outcome,
        solver_summary: summary,
        state: review_state,
    }))
}

#[derive(Deserialize, Default)]
struct RunU10E2eReq {
    work_root: Option<String>,
    out_dir: Option<String>,
}

async fn api_u10_run_e2e(
    State(state): State<Arc<ServerState>>,
    body: Option<Json<RunU10E2eReq>>,
) -> Result<Json<U10ReviewE2eReport>, (StatusCode, String)> {
    state.touch_activity();
    let req = body.map(|b| b.0).unwrap_or_default();
    let work_root = req
        .work_root
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| state.config.cache_dir.join("u10_work"));
    let out_dir = req
        .out_dir
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| server_out_dir(&state).join("u10"));
    let cache_dir = state.config.cache_dir.clone();
    let u10_htp_copy = state.config.u10_htp_copy.clone();
    let desktop_bin = std::env::current_exe().ok().filter(|p| {
        p.file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.contains("montacut_desktop"))
    });

    let rep = tokio::task::spawn_blocking(move || {
        run_u10_review_e2e(
            &work_root,
            &cache_dir,
            &out_dir,
            desktop_bin.as_deref(),
            u10_htp_copy.as_deref(),
        )
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;

    state.touch_activity();
    Ok(Json(rep))
}

#[derive(Deserialize)]
struct ExportU10HumanCheckReq {
    #[serde(default)]
    items: Vec<U10HumanCheckItemDto>,
    notes: Option<String>,
    filename: Option<String>,
}

async fn api_u10_export_human_check(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ExportU10HumanCheckReq>,
) -> Result<Json<ExportHumanCheckResp>, (StatusCode, String)> {
    state.touch_activity();
    let out_dir = server_out_dir(&state).join("summary");
    fs::create_dir_all(&out_dir)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let base_name = req
        .filename
        .unwrap_or_else(|| "u10_human_check_package".to_string())
        .replace(['/', '\\'], "_");
    let json_path = out_dir.join(format!("{base_name}.json"));
    let md_path = out_dir.join(format!("{base_name}.md"));

    let payload =
        build_u10_human_check_template(&state.config.machine_tag, &req.items, req.notes.as_deref());
    let json_bytes = serde_json::to_vec_pretty(&payload)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    fs::write(&json_path, json_bytes)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let notes_str = req.notes.unwrap_or_default();
    let md = format!(
        "# Montacut U10a Human Check Record (`PENDING_HUMAN_CHECK`)\n\n\
         - machine_tag: `{}`\n\
         - overall_status: `PENDING_HUMAN_CHECK` (automated E2E NEVER replaces human review)\n\
         - notes: {}\n\n\
         | ID | 항목 | 판정 (`PENDING_HUMAN_CHECK` / `PASS` / `FAIL`) | 확인자 메모 |\n\
         |---|---|---|---|\n\
         | C-01 | 후보 비교(Orig / Option A / Option B) 전환 시 재생·오디오 드리프트 및 프리뷰 정확성 체감 | PENDING_HUMAN_CHECK | |\n\
         | C-02 | 부분 적용(번들 선택)·Undo/Redo·재열기 후 타임라인/Diff 일치 체감 | PENDING_HUMAN_CHECK | |\n\
         | R-01 | AI_GUARD 자동 잠금 보호 및 수동 해제/재편집 UX 납득성 | PENDING_HUMAN_CHECK | |\n\
         | R-02 | ReviewPending(<=3f 플래시 확인) 및 ConflictModal 닫힘 후 포커스/선택/B-trim/Undo 복구감 | PENDING_HUMAN_CHECK | |\n\
         | R-03 | 실제 하트투파트 후렴 2차 수정 E2E 적용·보컬/비트 싱크 체감 | PENDING_HUMAN_CHECK | |\n",
        state.config.machine_tag,
        if notes_str.is_empty() { "-" } else { &notes_str }
    );
    fs::write(&md_path, md)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(ExportHumanCheckResp {
        ok: true,
        json_path: json_path.display().to_string(),
        markdown_path: md_path.display().to_string(),
        overall_status: "PENDING_HUMAN_CHECK".to_string(),
    }))
}

#[derive(Deserialize)]
struct ExportU12HumanCheckReq {
    #[serde(default)]
    items: Vec<U12HumanCheckItemDto>,
    notes: Option<String>,
    filename: Option<String>,
}

async fn api_u12_export_human_check(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ExportU12HumanCheckReq>,
) -> Result<Json<ExportHumanCheckResp>, (StatusCode, String)> {
    state.touch_activity();
    let out_dir = server_out_dir(&state).join("summary");
    fs::create_dir_all(&out_dir)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let base_name = req
        .filename
        .unwrap_or_else(|| "u12_human_check_package".to_string())
        .replace(['/', '\\'], "_");
    let json_path = out_dir.join(format!("{base_name}.json"));
    let md_path = out_dir.join(format!("{base_name}.md"));

    let payload =
        build_u12_human_check_template(&state.config.machine_tag, &req.items, req.notes.as_deref());
    let json_bytes = serde_json::to_vec_pretty(&payload)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    fs::write(&json_path, json_bytes)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let canonical = all_23_human_checks();
    let mut rows = String::new();
    for chk in &canonical {
        rows.push_str(&format!(
            "| {} | {} | {} | PENDING_HUMAN_CHECK | |\n",
            chk.id, chk.group, chk.title
        ));
    }
    let notes_str = req.notes.unwrap_or_default();
    let md = format!(
        "# Montacut U12 Level 2 Integrated Human Check Record (`PENDING_HUMAN_CHECK`)\n\n\
         - machine_tag: `{}`\n\
         - overall_status: `PENDING_HUMAN_CHECK` (`auto_pass_prohibited: true`, 23 checks total)\n\
         - notes: {}\n\n\
         | ID | Group | 항목 | 판정 (`PENDING_HUMAN_CHECK` / `PASS` / `FAIL`) | 확인자 메모 |\n\
         |---|---|---|---|---|\n\
         {rows}",
        state.config.machine_tag,
        if notes_str.is_empty() { "-" } else { &notes_str }
    );
    fs::write(&md_path, md)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(ExportHumanCheckResp {
        ok: true,
        json_path: json_path.display().to_string(),
        markdown_path: md_path.display().to_string(),
        overall_status: "PENDING_HUMAN_CHECK".to_string(),
    }))
}

#[derive(Serialize)]
struct Level2MatrixResp {
    schema_version: String,
    overall_status: String,
    rows: Vec<Level2AxisRow>,
    human_checks: Vec<U12HumanCheckItemDto>,
}

async fn api_u12_level2_matrix(
    State(state): State<Arc<ServerState>>,
) -> Result<Json<Level2MatrixResp>, (StatusCode, String)> {
    state.touch_activity();
    let summary_file = server_out_dir(&state).join("summary/u12_evidence_summary.json");
    if summary_file.exists() {
        if let Ok(bytes) = fs::read(&summary_file) {
            if let Ok(parsed) =
                serde_json::from_slice::<crate::u12_harness::U12EvidenceSummary>(&bytes)
            {
                return Ok(Json(Level2MatrixResp {
                    schema_version: parsed.schema_version,
                    overall_status: parsed.level2_overall_status,
                    rows: parsed.level2_axes,
                    human_checks: parsed.human_checks,
                }));
            }
        }
    }
    let auto_gates: std::collections::BTreeMap<String, U12GateStatusEntry> = Default::default();
    let real_gates: std::collections::BTreeMap<String, U12RealGateStatusEntry> = Default::default();
    let checks = all_23_human_checks();
    let rows = build_level2_8row_matrix(&auto_gates, &real_gates, &checks);
    Ok(Json(Level2MatrixResp {
        schema_version: crate::u12_harness::U12_EVIDENCE_SCHEMA_VERSION.into(),
        overall_status: "PENDING_REAL_WORKS_AND_HUMAN_CHECK".into(),
        rows,
        human_checks: checks,
    }))
}

async fn ws_detached(ws: WebSocketUpgrade, State(state): State<Arc<ServerState>>) -> Response {
    ws.on_upgrade(move |socket| handle_ws_detached(socket, state))
}

async fn handle_ws_detached(mut socket: WebSocket, state: Arc<ServerState>) {
    let mut rx = state.detached_tx.subscribe();
    while let Ok(msg) = rx.recv().await {
        if socket.send(Message::Text(msg.into())).await.is_err() {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titleplate_canvas_injection_uses_project_sequence_when_missing() {
        let canvas = serde_json::json!({"width": 1080, "height": 1920});
        let fps = serde_json::json!({"num": 30000, "den": 1001});
        let injected = inject_titleplate_canvas(serde_json::json!({"action": "validate"}), &canvas, &fps, false);
        assert_eq!(injected["canvas"]["width"], 1080);
        assert_eq!(injected["canvas"]["height"], 1920);
        assert_eq!(injected["fps"]["num"], 30000);
        let explicit = inject_titleplate_canvas(
            serde_json::json!({"canvas": {"width": 1920, "height": 1080}}),
            &canvas,
            &fps,
            false,
        );
        assert_eq!(explicit["canvas"]["width"], 1920);
        let forced = inject_titleplate_canvas(
            serde_json::json!({"action": "create", "canvas": {"width": 1920, "height": 1080}}),
            &canvas,
            &fps,
            true,
        );
        assert_eq!(forced["canvas"]["width"], 1080);
        assert_eq!(forced["canvas"]["height"], 1920);
    }

    #[test]
    fn lut_apply_rejects_existing_effect_id_of_another_type() {
        let layer = EffectLayer {
            id: "shared-id".into(),
            kind: EffectKind::Video,
            effect_type: "blur".into(),
            enabled: true,
            bypass: false,
            params: Default::default(),
        };
        let error = validate_lut_effect_target(Some(&layer)).unwrap_err();
        assert_eq!(error.code, "LUT_EFFECT_TYPE_CONFLICT");
        assert_eq!(layer.params, Default::default());
    }

    #[test]
    fn preview_surface_mode_defaults_to_embedded_and_persists_choice() {
        assert_eq!(normalize_surface_mode(""), "embedded");
        assert_eq!(normalize_surface_mode("integrated"), "embedded");
        assert_eq!(normalize_surface_mode("embedded"), "embedded");
        assert_eq!(normalize_surface_mode("detached"), "detached");
        assert_eq!(normalize_surface_mode("unknown"), "embedded");

        let dir = std::env::temp_dir().join(format!(
            "montacut-preview-prefs-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(load_saved_surface_mode(&dir), None);
        save_surface_mode(&dir, "detached").expect("save detached");
        assert_eq!(load_saved_surface_mode(&dir).as_deref(), Some("detached"));
        save_surface_mode(&dir, "embedded").expect("save embedded");
        assert_eq!(load_saved_surface_mode(&dir).as_deref(), Some("embedded"));
        fs::write(preview_prefs_path(&dir), b"{not-json").expect("write corrupt");
        assert_eq!(load_saved_surface_mode(&dir), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn wedding_subtitle_style_forces_serif_without_bar() {
        let style = wedding_subtitle_style().expect("wedding style");
        assert_eq!(style.font_family, "Noto Serif KR");
        assert_eq!(style.background_alpha, 0);
        assert_eq!(style.position, TextClipPosition::BottomCenter);
        let effective = montacut_media::subtitle_png::subtitle_style_for_text_clip(
            1920,
            1080,
            Some(&style),
        );
        assert_eq!(effective.bg_alpha, 0);
        assert_eq!(effective.font_family.as_deref(), Some("Noto Serif KR"));
    }

    #[test]
    fn static_path_guard_rejects_traversal_and_absolute_paths() {
        assert!(is_safe_relative_path("index-123.js"));
        assert!(is_safe_relative_path("media/clip.mp4"));
        assert!(!is_safe_relative_path("../secret.json"));
        assert!(!is_safe_relative_path("foo/../../etc/passwd"));
        assert!(!is_safe_relative_path("/etc/passwd"));
    }

    #[test]
    fn media_scan_fingerprint_tracks_asset_and_file_metadata_changes() {
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fixtures/synthetic/exchange/mv_v0.project.json");
        let raw = fs::read(&fixture).expect("read fixture");
        let mut project: Project = serde_json::from_slice(&raw).expect("parse fixture");
        let base = std::env::temp_dir().join(format!(
            "montacut-media-scan-cache-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let asset = project.assets.first_mut().expect("fixture asset");
        asset.rel_path = "media.bin".into();
        let path = base.join("media.bin");
        fs::write(&path, b"aaaa").unwrap();
        let first = media_scan_fingerprint(&project, Some(&base));
        let same = media_scan_fingerprint(&project, Some(&base));
        assert_eq!(first, same);
        fs::write(&path, b"bbbbb").unwrap();
        let changed = media_scan_fingerprint(&project, Some(&base));
        assert_ne!(first, changed);
        fs::remove_file(&path).unwrap();
        let missing = media_scan_fingerprint(&project, Some(&base));
        assert_ne!(changed, missing);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn content_types_cover_web_and_media_extensions() {
        assert!(content_type_for_path(Path::new("a.html")).starts_with("text/html"));
        assert!(content_type_for_path(Path::new("a.js")).contains("javascript"));
        assert!(content_type_for_path(Path::new("a.css")).starts_with("text/css"));
        assert_eq!(content_type_for_path(Path::new("a.mp4")), "video/mp4");
        assert_eq!(content_type_for_path(Path::new("a.wav")), "audio/wav");
        assert_eq!(content_type_for_path(Path::new("a.png")), "image/png");
        assert_eq!(content_type_for_path(Path::new("a.mov")), "video/quicktime");
        assert_eq!(content_type_for_path(Path::new("a.flac")), "audio/flac");
    }

    #[test]
    fn preview_info_cache_key_tracks_content_path_kind_and_sequence_fps() {
        let fps = montacut_ir::time::Fps { num: 30, den: 1 };
        let base = preview_info_cache_key("ast_1", "sha_a", "clips/a.mp4", "video", fps);
        assert_eq!(
            base,
            preview_info_cache_key("ast_1", "sha_a", "clips/a.mp4", "video", fps)
        );
        assert_ne!(
            base,
            preview_info_cache_key("ast_1", "sha_b", "clips/a.mp4", "video", fps)
        );
        assert_ne!(
            base,
            preview_info_cache_key("ast_1", "sha_a", "clips/b.mp4", "video", fps)
        );
        assert_ne!(
            base,
            preview_info_cache_key("ast_1", "sha_a", "clips/a.mp4", "audio", fps)
        );
        assert_ne!(
            base,
            preview_info_cache_key(
                "ast_1",
                "sha_a",
                "clips/a.mp4",
                "video",
                montacut_ir::time::Fps { num: 24, den: 1 }
            )
        );
        assert_eq!(
            asset_thumbnail_url("ast 1", "abcdef1234567890"),
            "/api/media/thumbnail?asset_id=ast%201&v=abcdef123456"
        );
    }

    #[test]
    fn playback_catch_up_skips_only_when_two_or_more_frames_behind_audio() {
        // 30fps: 100ms of audio corresponds to 3 timeline frames.
        assert_eq!(
            playback_catch_up_target(0, 0, 100.0, 30.0, 240),
            Some((3, 3))
        );
        // One-frame lead/lag is normal jitter and must not drop frames.
        assert_eq!(playback_catch_up_target(0, 1, 33.4, 30.0, 240), None);
        assert_eq!(playback_catch_up_target(0, 2, 66.0, 30.0, 240), None);
        // Resume from a non-zero start frame uses the same relative offset.
        assert_eq!(
            playback_catch_up_target(60, 61, 200.0, 30.0, 240),
            Some((66, 5))
        );
        // Never jump past the playback end limit.
        assert_eq!(
            playback_catch_up_target(0, 0, 99999.0, 30.0, 240),
            Some((240, 240))
        );
        // Negative/zero audio clock cannot move playback backwards.
        assert_eq!(playback_catch_up_target(10, 10, -5.0, 30.0, 240), None);
    }

    #[test]
    fn h88_live_speed_change_resets_playback_timing_at_current_frame() {
        let t0 = Instant::now();
        let mut timing = PlaybackTimingState::start(0, t0);
        // Simulate 10s at 2x: accum_frames has advanced ~600 timeline frames.
        timing.accum_frames = 599.0;
        let change_at = t0 + Duration::from_secs(10);
        timing.reset_at_frame(600, change_at);
        assert_eq!(timing.catch_up_base_frame, 600);
        timing.accum_frames += 1.0;
        let scheduled = timing.scheduled_deadline(30.0, 1.0);
        assert!(
            scheduled.saturating_duration_since(change_at) < Duration::from_millis(1),
            "speed change must rebase video schedule at current frame, got {:?}",
            scheduled.saturating_duration_since(change_at)
        );
        assert_eq!(
            timing.catch_up_target(600, 0.0, 30.0, 2400),
            None,
            "audio catch-up basis must also rebase at current frame"
        );
        assert_eq!(
            timing.catch_up_target(600, 200.0, 30.0, 2400),
            Some((606, 6))
        );
        assert_eq!(timing.catch_up_base_frame, 600);
    }

    #[test]
    fn preview_png_dims_fit_optional_display_caps_without_upscaling() {
        assert_eq!(fit_preview_png_dims(1920, 1080, None, None), (1920, 1080));
        assert_eq!(
            fit_preview_png_dims(1920, 1080, Some(1280), Some(720)),
            (1280, 720)
        );
        assert_eq!(
            fit_preview_png_dims(1920, 1080, Some(960), None),
            (960, 540)
        );
        assert_eq!(
            fit_preview_png_dims(1080, 1920, Some(1280), Some(720)),
            (405, 720)
        );
        assert_eq!(
            fit_preview_png_dims(640, 360, Some(1280), Some(720)),
            (640, 360)
        );
        assert_eq!(fit_preview_png_dims(1920, 1080, Some(0), Some(0)), (1920, 1080));
    }

    #[test]
    fn preview_png_downscale_box_averages_source_pixels() {
        let mut src = RgbaImage::new(4, 4, [0, 0, 0, 255]);
        for y in 0..4 {
            for x in 0..4 {
                let i = (y * 4 + x) * 4;
                let v = if x < 2 && y < 2 {
                    10
                } else if x >= 2 && y < 2 {
                    30
                } else if x < 2 && y >= 2 {
                    50
                } else {
                    70
                };
                src.data[i] = v;
                src.data[i + 1] = v;
                src.data[i + 2] = v;
                src.data[i + 3] = 200;
            }
        }
        let out = downscale_rgba(&src, 2, 2);
        assert_eq!((out.width, out.height), (2, 2));
        assert_eq!(&out.data[0..4], &[10, 10, 10, 200]);
        assert_eq!(&out.data[4..8], &[30, 30, 30, 200]);
        assert_eq!(&out.data[8..12], &[50, 50, 50, 200]);
        assert_eq!(&out.data[12..16], &[70, 70, 70, 200]);
        let same = downscale_rgba(&src, 4, 4);
        assert_eq!(same.data, src.data);
    }

    #[test]
    fn h88_media_generation_invalidates_playback_cache_and_keys() {
        let key = PlaybackFrameKey {
            timeline_frame: 12,
            project_rev: 3,
            show_safe_area: true,
            show_timecode: true,
            show_subtitles: true,
            include_title_plate: true,
            branch_badge: None,
            media_generation: 1,
        };
        let newer = PlaybackFrameKey {
            media_generation: 2,
            ..key.clone()
        };
        assert_ne!(key, newer);
        let cache = Mutex::new(VecDeque::from([CachedPlaybackFrame {
            key: key.clone(),
            image: Arc::new(RgbaImage::new(1, 1, [0, 0, 0, 255])),
            preview_png: None,
        }]));
        let generation = AtomicU64::new(0);
        let next = invalidate_playback_media_cache(&cache, &generation);
        assert_eq!(next, 1);
        assert_eq!(generation.load(Ordering::Acquire), 1);
        assert!(cache.lock().unwrap().is_empty());
    }

    #[test]
    fn proxy_settings_normalize_persist_and_resolve_cache_root() {
        let raw = ProxySettings {
            auto_generate: false,
            resolution: "4k".into(),
            generate_timing: "later".into(),
            cache_dir: "  /tmp/custom-proxy-cache  ".into(),
            cache_limit_mb: 1,
        };
        let normalized = normalize_proxy_settings(raw);
        assert_eq!(normalized.resolution, "540p");
        assert_eq!(normalized.generate_timing, "immediate");
        assert_eq!(normalized.cache_dir, "/tmp/custom-proxy-cache");
        assert_eq!(normalized.cache_limit_mb, 64);
        assert_eq!(normalized.auto_generate, false);

        let base = std::env::temp_dir().join(format!(
            "montacut_proxy_settings_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let saved = ProxySettings {
            auto_generate: true,
            resolution: "1/4".into(),
            generate_timing: "idle".into(),
            cache_dir: "".into(),
            cache_limit_mb: 512,
        };
        save_proxy_settings(&base, &saved).unwrap();
        let loaded = load_proxy_settings(&base);
        assert_eq!(loaded, saved);
        assert_eq!(
            resolve_proxy_cache_root(&base, &loaded),
            base.clone()
        );
        let custom = ProxySettings { cache_dir: "/tmp/custom".into(), ..loaded.clone() };
        assert_eq!(
            resolve_proxy_cache_root(&base, &custom),
            PathBuf::from("/tmp/custom")
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn h88_proxy_generate_targets_use_worker_filter_and_empty_stays_empty() {
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fixtures/synthetic/exchange/mv_v0.project.json");
        let raw = fs::read(fixture).expect("fixture");
        let mut project: Project = serde_json::from_slice(&raw).expect("parse fixture");
        let template = project.assets[0].clone();
        let mut mp4 = template.clone();
        mp4.asset_id = "ast_mp4".into();
        mp4.media_kind = MediaKind::Video;
        mp4.rel_path = "clip.mp4".into();
        let mut webm = template.clone();
        webm.asset_id = "ast_webm".into();
        webm.media_kind = MediaKind::Video;
        webm.rel_path = "clip.WEBM".into();
        let mut audio = template.clone();
        audio.asset_id = "ast_wav".into();
        audio.media_kind = MediaKind::Audio;
        audio.rel_path = "song.wav".into();
        project.assets = vec![mp4, webm, audio];

        assert_eq!(
            proxy_generate_asset_ids(&project, None),
            vec!["ast_mp4".to_string()]
        );
        assert_eq!(
            proxy_generate_asset_ids(&project, Some(&["ast_webm".to_string()])),
            Vec::<String>::new()
        );
        assert_eq!(
            proxy_generate_asset_ids(
                &project,
                Some(&["ast_mp4".to_string(), "ast_webm".to_string()])
            ),
            vec!["ast_mp4".to_string()]
        );

        let mgr = ProxyManager::new(ProxySettings::default());
        mgr.statuses
            .lock()
            .unwrap()
            .insert("stale".to_string(), ProxyAssetState::default());
        mgr.request_generation(Some(Vec::new()));
        let requested = mgr.requested.lock().unwrap().clone();
        assert!(
            requested.is_empty(),
            "empty eligible target list must not fall back to stale statuses: {requested:?}"
        );
    }

    #[test]
    fn proxy_cache_eviction_removes_oldest_pairs_to_stay_under_limit() {
        let base = std::env::temp_dir().join(format!(
            "montacut_proxy_evict_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let dir = base.join("proxies");
        fs::create_dir_all(&dir).unwrap();
        for i in 0..3 {
            let mp4 = dir.join(format!("ast_{i}.mp4"));
            let side = dir.join(format!("ast_{i}.proxy_map.json"));
            fs::write(&mp4, vec![0u8; 1024]).unwrap();
            fs::write(&side, b"{}").unwrap();
            std::thread::sleep(std::time::Duration::from_millis(12));
        }
        let (before_bytes, before_files) = scan_proxy_cache(&base);
        assert_eq!(before_files, 6);
        assert_eq!(before_bytes, 3 * (1024 + 2));
        let removed = enforce_proxy_cache_limit(&base, 2048);
        assert!(removed >= 1);
        let (after_bytes, after_files) = scan_proxy_cache(&base);
        assert!(after_bytes <= 2048);
        assert!(after_files < before_files);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn relative_out_dir_is_absolutized_before_bootstrap_and_render() {
        let cache = Path::new("/tmp/montacut-cache");
        let resolved = resolve_server_out_dir(Some(Path::new("out")), cache);
        assert!(resolved.is_absolute());
        assert!(resolved.ends_with("out"));
        let default_render = resolved.join("renders");
        let abs = std::env::current_dir().unwrap().join("out/renders");
        assert_eq!(default_render, abs);
        assert!(!default_render.ends_with("out/renders/out/renders"));
        // Absolute --out-dir stays unchanged.
        let abs_cfg = Path::new("/tmp/custom-out");
        assert_eq!(
            resolve_server_out_dir(Some(abs_cfg), cache),
            abs_cfg.to_path_buf()
        );
    }
}

#[cfg(test)]
mod beat_review_fix_tests {
    use super::should_analyze_solve_beat;

    #[test]
    fn solve_beat_analysis_condition_ignores_disabled_zero_energy() {
        assert!(!should_analyze_solve_beat(false, None));
        assert!(!should_analyze_solve_beat(false, Some(0.0)));
        assert!(should_analyze_solve_beat(false, Some(0.6)));
        assert!(should_analyze_solve_beat(true, None));
        assert!(should_analyze_solve_beat(true, Some(0.0)));
    }
}
#[cfg(test)]
mod workflow_cut_sync_tests {
    use super::*;
    use crate::project_host::ProjectHost;
    use crate::review_host::ReviewSidecarFile;
    use crate::wedding_host::{WeddingState, wedding_summary};
    use crate::workflow_host::{WorkflowCut, WorkflowState};
    use montacut_core::session::Session;

    fn test_root() -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "montacut-workflow-sync-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn cut(slot_id: &str, state: &str, file: &str) -> WorkflowCut {
        serde_json::from_value(serde_json::json!({
            "slotId": slot_id,
            "cutId": slot_id,
            "title": slot_id,
            "state": state,
            "beatIndex": 0,
            "durationFrames": 60,
            "file": file,
            "thumbnail": null,
            "fallbackStill": "",
            "version": 1,
            "revisionCount": 0,
            "approvedBy": "human",
            "fallbackSelected": state == "fallback",
            "versions": []
        }))
        .unwrap()
    }

    fn host(root: &Path, cut: WorkflowCut) -> ProjectHost {
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fixtures/synthetic/exchange/mv_v0.project.json");
        let raw = fs::read(fixture).unwrap();
        let mut project: Project = serde_json::from_slice(&raw).unwrap();
        project.lock_table.clear();
        project.cumulative_protected_set.entries.clear();
        project
            .cumulative_protected_set
            .protected_lock_id_set
            .clear();
        let clip = project
            .timeline
            .clips
            .iter_mut()
            .find(|clip| clip.clip_id == "clp_expr_F")
            .unwrap();
        clip.clip_id = format!("clp_{}", cut.slot_id);
        clip.src_range = TimeRange {
            start: RationalTime::new(40, 30, 1),
            end: RationalTime::new(100, 30, 1),
        };
        clip.speed = montacut_ir::time::Speed { num: 3, den: 2 };
        let session = Session::new(project);
        let last_saved_view = session.view_state().clone();
        ProjectHost {
            session,
            store: None,
            store_dir: None,
            media_root: Some(root.to_path_buf()),
            project_root: None,
            open_report: None,
            last_saved_rev: 0,
            last_saved_view,
            review_sidecar: ReviewSidecarFile::default(),
            workflow_sidecar: WorkflowState {
                cuts: vec![cut],
                ..WorkflowState::default()
            },
            wedding_sidecar: WeddingState::default(),
            title_plate: crate::title_plate_host::TitlePlateState::default(),
            preview_cache: Default::default(),
        }
    }

    #[test]
    fn wedding_output_identity_rejects_report_clear_and_replacement() {
        let (root, mut host, _, _) = measured_wedding_host();
        let saved = host.wedding_sidecar.clone();
        let start = wedding_output_identity(&host);
        let err = apply_wedding_action_to_host(&mut host, serde_json::json!({
            "action":" set_output_report ", "internal":true, "report":{"pass":true}
        })).unwrap_err();
        assert_eq!(err.0, StatusCode::FORBIDDEN);
        assert_eq!(host.wedding_sidecar.0, saved.0);
        for action in ["clear_output_report", "set_output_report"] {
            host.wedding_sidecar = saved.clone();
            let raw = serde_json::json!({"action":action, "report":{"pass":false}});
            if action == "clear_output_report" {
                apply_wedding_action_to_host(&mut host, raw).unwrap();
                assert!(host.wedding_sidecar.0["w4"]["report"].is_null());
            } else {
                persist_wedding_action(&mut host, raw).unwrap();
                assert_eq!(host.wedding_sidecar.0["w4"]["report"]["pass"], false);
            }
            let measured = &host.wedding_sidecar.0["w4"]["loudness"];
            for key in ["masterAssetId", "masterSha256", "normalizedWavSha256"] {
                assert_eq!(measured[key], saved.0["w4"]["loudness"][key]);
            }
            assert_eq!(host.wedding_sidecar.0["w4"]["reportGeneration"], 1);
            assert_ne!(start, wedding_output_identity(&host));
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn wedding_output_identity_rejects_project_revision_and_hash_changes() {
        let root = test_root();
        let mut host = host(&root, cut("w4", "approved", "a.mov"));
        host.wedding_sidecar.0["w4"]["loudness"] = serde_json::json!({
            "masterSha256":"master", "normalizedWavSha256":"normalized"
        });
        let start = wedding_output_identity(&host);
        for key in ["masterSha256", "normalizedWavSha256"] {
            let old = host.wedding_sidecar.0["w4"]["loudness"][key].take();
            assert_ne!(start, wedding_output_identity(&host));
            host.wedding_sidecar.0["w4"]["loudness"][key] = old;
        }
        let mut project = host.session.project().clone();
        project.current_rev += 1;
        host.session = Session::new(project.clone());
        assert_ne!(start, wedding_output_identity(&host));
        project.current_rev -= 1;
        project.project_id.push_str("-other");
        host.session = Session::new(project);
        assert_ne!(start, wedding_output_identity(&host));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn wedding_output_relative_and_default_dirs() {
        let root = test_root().canonicalize().unwrap();
        let resolve = |raw| resolve_wedding_out_dir(&raw, &root, &root, || root.join("renders/wedding_w4"));
        for raw in [serde_json::json!({}), serde_json::json!({"outDir":""}), serde_json::json!({"out_dir":"  "})] {
            assert_eq!(resolve(raw).unwrap(), root.join("renders/wedding_w4"));
        }
        fs::create_dir(root.join("real")).unwrap();
        assert_eq!(resolve(serde_json::json!({"outDir":"real"})).unwrap(), root.join("real"));
        assert_eq!(resolve(serde_json::json!({"out_dir":"real/new/deep"})).unwrap(), root.join("real/new/deep"));
        assert!(!root.join("real/new").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn wedding_output_rejects_invalid_dirs() {
        let root = test_root();
        fs::write(root.join("file"), "x").unwrap();
        for value in serde_json::json!([root, "a/../b", "../b", r"a\..\b", r"\root", r"C:\foo", "x\0", null, 1, "file/sub"]).as_array().unwrap() {
            let (status, Json(body)) = resolve_wedding_out_dir(&serde_json::json!({"outDir":value}), &root, &root, PathBuf::new).unwrap_err();
            assert_eq!(status, StatusCode::BAD_REQUEST);
            assert_eq!(body["code"], "WEDDING_OUTPUT_OUT_DIR_INVALID");
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn wedding_output_checks_symlink_ancestors() {
        use std::os::unix::fs::symlink;
        let root = test_root().canonicalize().unwrap();
        let media = root.join("media");
        let store = root.join("store");
        fs::create_dir_all(media.join("real")).unwrap();
        fs::create_dir(&store).unwrap();
        let link = media.join("link");
        let resolve = || resolve_wedding_out_dir(&serde_json::json!({"out_dir":"link/new"}), &media, &store, PathBuf::new);
        for target in [media.join("real"), store.clone(), root.clone(), root.join("missing")] {
            symlink(&target, &link).unwrap();
            if target.starts_with(&media) || target == store {
                assert_eq!(resolve().unwrap(), target.join("new"));
            } else {
                assert!(resolve().is_err());
            }
            fs::remove_file(&link).unwrap();
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn wedding_subtitle_sync_failure_restores_output_report() {
        let (root, mut host, _, _) = measured_wedding_host();
        // Isolate subtitle commands from the measurement fixture’s missing media.
        let mut project = host.session.project().clone();
        project.timeline.clips.clear();
        host.session = Session::new(project);
        let sub = serde_json::json!({"id":"dup","text":"first"});
        host.wedding_sidecar.0["typography"] = serde_json::json!({"subtitles":[{"id":"old","text":"old"}]});
        sync_wedding_subtitles_to_timeline(&mut host).unwrap();
        host.wedding_sidecar.0["typography"]["subtitles"] = serde_json::json!([sub, sub]);
        host.wedding_sidecar.0["w4"]["reportGeneration"] = serde_json::json!(7);
        host.wedding_sidecar.save_atomic(Some(&root)).unwrap();
        let saved = host.wedding_sidecar.0.clone();
        let workflow = serde_json::to_value(&host.workflow_sidecar).unwrap();
        let rev = host.session.max_issued_rev();
        let subtitles = serde_json::to_value(&host.session.project().timeline.subtitles).unwrap();
        let (status, Json(body)) = persist_wedding_action(&mut host, serde_json::json!({
            "action":"set_output_report", "report":{"pass":false}
        })).unwrap_err();
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(body["code"], "WEDDING_SUBTITLE_SYNC_FAILED");
        assert_eq!(host.wedding_sidecar.0, saved);
        let disk: serde_json::Value = serde_json::from_slice(&fs::read(root.join("wedding_state.json")).unwrap()).unwrap();
        assert_eq!(disk["w4"], saved["w4"]);
        assert_eq!(serde_json::to_value(&host.workflow_sidecar).unwrap(), workflow);
        assert_eq!(host.session.max_issued_rev(), rev);
        assert_eq!(serde_json::to_value(&host.session.project().timeline.subtitles).unwrap(), subtitles);
        fs::remove_dir_all(root).unwrap();
    }

    fn measured_wedding_host() -> (PathBuf, ProjectHost, PathBuf, PathBuf) {
        let root = test_root().canonicalize().unwrap();
        let mut host = host(&root, cut("w4", "approved", "a.mov"));
        host.store_dir = Some(root.clone());
        let mut project = host.session.project().clone();
        project.timeline = crate::u08_harness::assemble_htp_chorus_v0_project(Vec::new(), "w4").timeline;
        project.assets[0].asset_id = project.timeline.clips[0].asset_id.clone();
        project.assets.truncate(1);
        let asset = &mut project.assets[0];
        asset.media_kind = montacut_ir::model::MediaKind::Audio;
        asset.role = montacut_ir::model::AssetRole::MasterAudio;
        asset.rel_path = "master.wav".into();
        let master = root.join("master.wav");
        let dir = root.join("w4-1-2-0");
        fs::create_dir(&dir).unwrap();
        let wav = dir.join("wedding_w4_master_norm.wav");
        fs::write(&master, "master").unwrap();
        fs::write(&wav, "normalized").unwrap();
        let report = serde_json::json!({
            "masterAssetId": asset.asset_id, "masterPath":"master.wav",
            "masterSha256": montacut_media::probe::hash_file_streaming(&master).unwrap(),
            "normalizedWav": wav,
            "normalizedWavSha256": montacut_media::probe::hash_file_streaming(&wav).unwrap(),
            "pass":true, "integratedLufs":-14, "truePeakDbtp":-2
        });
        host.session = Session::new(project);
        host.wedding_sidecar.0["w4"]["loudness"] = report.clone();
        host.wedding_sidecar.0["w4"]["report"] = serde_json::json!({"pass":true});
        (root, host, master, wav)
    }

    #[test]
    fn wedding_deliver_rejects_without_loudness_and_preserves_workflow() {
        let (root, mut host, _, _) = measured_wedding_host();
        host.wedding_sidecar.0["projectId"] = serde_json::json!("wedding-test");
        host.wedding_sidecar.0["w4"]["loudness"] = serde_json::Value::Null;
        host.wedding_sidecar.0["w4"]["report"] = serde_json::Value::Null;
        host.workflow_sidecar.project_id = Some("wedding-test".into());
        host.workflow_sidecar.finalize.done = true;
        host.workflow_sidecar.finalize.by = Some("human".into());
        let before = host.workflow_sidecar.clone();

        let (status, Json(body)) = apply_workflow_action_to_host(
            &mut host,
            serde_json::json!({"action": "deliver", "actor": "human"}),
        )
        .unwrap_err();
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["code"], "WEDDING_OUTPUT_PRECHECK_FAILED");
        assert_eq!(body["blocked"], true);
        assert_eq!(body["precheck"]["ok"], false);
        assert_eq!(host.workflow_sidecar.deliver.done, before.deliver.done);
        assert_eq!(host.workflow_sidecar.deliver.by, before.deliver.by);
        assert_eq!(host.workflow_sidecar.deliver.manifest, before.deliver.manifest);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn wedding_deliver_succeeds_after_precheck_passes() {
        let (root, mut host, _, _) = measured_wedding_host();
        host.workflow_sidecar.cuts = vec![cut("htp_master", "approved", "master.wav")];
        host.wedding_sidecar.0["projectId"] = serde_json::json!("wedding-test");
        host.workflow_sidecar.project_id = Some("wedding-test".into());
        host.workflow_sidecar.finalize.done = true;
        host.workflow_sidecar.finalize.by = Some("human".into());
        let rev = host.session.project().current_rev;
        host.wedding_sidecar.0["w4"]["w4Export"] = serde_json::json!({
            "status": "passed",
            "path": "/tmp/wedding_w4_final.mp4",
            "sha256": "abc123",
            "reportPath": "/tmp/wedding_w4_output_report.json",
            "projectRevision": rev,
            "verifiedReport": {
                "pass": true,
                "ffprobe": {
                    "video": {"codec":"h264","profile":"High","level":42,"width":1920,"height":1080,"fps":"24/1","nbFrames":3384},
                    "audio": {"codec":"aac","sampleRate":48000,"channels":2}
                },
                "ebur128": {"integratedLufs":-14.05,"truePeakDbtp":-2.4,"pass":true},
                "checks": [{"id":"container","pass":true},{"id":"ebur128","pass":true}]
            }
        });

        let response = apply_workflow_action_to_host(
            &mut host,
            serde_json::json!({"action": "deliver", "actor": "human"}),
        )
        .unwrap();
        assert_eq!(response["ok"], true);
        assert_eq!(host.workflow_sidecar.deliver.done, true);
        assert_eq!(host.workflow_sidecar.deliver.by.as_deref(), Some("human"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn wedding_deliver_gate_requires_w4_export_report_and_revision() {
        let (root, mut host, _, _) = measured_wedding_host();
        host.workflow_sidecar.cuts = vec![cut("htp_master", "approved", "master.wav")];
        host.wedding_sidecar.0["projectId"] = serde_json::json!("wedding-test");
        host.workflow_sidecar.project_id = Some("wedding-test".into());
        host.workflow_sidecar.finalize.done = true;
        host.workflow_sidecar.finalize.by = Some("human".into());
        let (status, Json(body)) = apply_workflow_action_to_host(
            &mut host,
            serde_json::json!({"action": "deliver", "actor": "human"}),
        )
        .unwrap_err();
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["code"], "WEDDING_DELIVER_GATE_FAILED");
        assert_eq!(body["deliverGate"]["w4ExportPassed"], false);
        assert_eq!(body["deliverGate"]["verifiedReportPassed"], false);
        assert_eq!(body["deliverGate"]["revisionMatch"], false);
        assert_eq!(host.workflow_sidecar.deliver.done, false);

        let rev = host.session.project().current_rev;
        let report = serde_json::json!({
            "pass": true,
            "ffprobe": {
                "video": {"codec":"h264","profile":"High","level":42,"width":1920,"height":1080,"fps":"24/1","nbFrames":3384},
                "audio": {"codec":"aac","sampleRate":48000,"channels":2}
            },
            "ebur128": {"integratedLufs":-14.05,"truePeakDbtp":-2.4,"pass":true},
            "checks": [{"id":"container","pass":true},{"id":"ebur128","pass":true}]
        });
        host.wedding_sidecar.0["w4"]["w4Export"] = serde_json::json!({
            "status": "passed", "projectRevision": rev - 1, "verifiedReport": report
        });
        let (status, Json(body)) = apply_workflow_action_to_host(
            &mut host,
            serde_json::json!({"action": "deliver", "actor": "human"}),
        )
        .unwrap_err();
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["deliverGate"]["revisionMatch"], false);
        assert_eq!(body["deliverGate"]["verifiedReportPassed"], true);

        host.wedding_sidecar.0["w4"]["w4Export"]["projectRevision"] = serde_json::json!(rev);
        let response = apply_workflow_action_to_host(
            &mut host,
            serde_json::json!({"action": "deliver", "actor": "human"}),
        )
        .unwrap();
        assert_eq!(response["deliverGate"]["ok"], true);
        assert_eq!(host.workflow_sidecar.deliver.done, true);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn wedding_workflow_contradiction_reconciles_delivery_only() {
        let (root, mut host, _, _) = measured_wedding_host();
        host.wedding_sidecar.0["projectId"] = serde_json::json!("wedding-test");
        host.wedding_sidecar.0["w4"]["loudness"] = serde_json::Value::Null;
        host.wedding_sidecar.0["w4"]["report"] = serde_json::Value::Null;
        host.workflow_sidecar.project_id = Some("wedding-test".into());
        host.workflow_sidecar.finalize.done = true;
        host.workflow_sidecar.finalize.by = Some("human".into());
        host.workflow_sidecar.deliver.done = true;
        host.workflow_sidecar.deliver.by = Some("human".into());
        host.workflow_sidecar.deliver.manifest = Some(serde_json::json!({"stale": true}));

        assert!(reconcile_wedding_workflow_delivery(&mut host).unwrap());
        assert_eq!(host.workflow_sidecar.deliver.done, false);
        assert_eq!(host.workflow_sidecar.deliver.by, None);
        assert_eq!(host.workflow_sidecar.deliver.manifest, None);
        assert_eq!(host.workflow_sidecar.finalize.done, true);
        let disk: serde_json::Value = serde_json::from_slice(
            &fs::read(root.join("workflow_state.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(disk["deliver"]["done"], false);
        assert_eq!(disk["finalize"]["done"], true);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn wedding_summary_reports_unblocked_when_workflow_precheck_passes() {
        let (root, mut host, _, _) = measured_wedding_host();
        host.wedding_sidecar.0["projectId"] = serde_json::json!("wedding-test");
        host.workflow_sidecar.project_id = Some("wedding-test".into());
        let summary = wedding_summary_with_workflow(
            &host.wedding_sidecar.0,
            Some(&host.workflow_sidecar),
        );
        assert_eq!(summary["w4"]["outputBlocked"], false);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn wedding_remeasurement_waits_for_output_and_reclaims_only_after_success() {
        let (root, host, _, old) = measured_wedding_host();
        let saved = host.wedding_sidecar.0.clone();
        let host = Mutex::new(host);
        for reject in [true, false] {
            let dir = crate::wedding_output::PrivateDir::new(&root).unwrap();
            let wav = dir.0.join("wedding_w4_master_norm.wav");
            fs::copy(&old, &wav).unwrap();
            let mut report = saved["w4"]["loudness"].clone();
            report["normalizedWav"] = serde_json::json!(wav);
            if reject {
                report["masterSha256"] = serde_json::json!("invalid");
                assert!(apply_wedding_measurement(&host, &root, report, dir).is_err());
                assert!(!wav.parent().unwrap().exists());
                assert_eq!(host.lock().unwrap().wedding_sidecar.0, saved);
                assert!(old.exists());
                continue;
            }
            std::thread::scope(|scope| {
                let output = crate::wedding_output::output_lock();
                let (tx, rx) = std::sync::mpsc::channel();
                let (lock, store) = (&host, &root);
                let worker = scope.spawn(move || {
                    tx.send(()).unwrap();
                    apply_wedding_measurement(lock, store, report, dir).unwrap().0
                });
                rx.recv().unwrap();
                std::thread::sleep(std::time::Duration::from_millis(50));
                assert!(!worker.is_finished());
                assert!(old.exists());
                assert_eq!(host.lock().unwrap().wedding_sidecar.0, saved);
                drop(output);
                worker.join().unwrap();
            });
            assert!(!old.parent().unwrap().exists());
            assert!(wav.exists());
            assert_eq!(host.lock().unwrap().wedding_sidecar.0["w4"]["loudness"]["normalizedWav"], serde_json::json!(wav));
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn wedding_direct_precheck_and_report_invalidate_changed_inputs() {
        let (root, mut host, master, wav) = measured_wedding_host();
        let report = host.wedding_sidecar.0["w4"]["loudness"].clone();
        let saved = host.wedding_sidecar.clone();
        for key in ["masterPath", "normalizedWav"] {
            let mut invalid = report.clone();
            invalid[key] = serde_json::json!(master);
            let err = apply_wedding_action_to_host(&mut host, serde_json::json!({
                "action":"set_loudness_report", "report":invalid
            })).unwrap_err();
            assert_eq!(err.0, StatusCode::BAD_REQUEST);
            assert_eq!(host.wedding_sidecar.0, saved.0);
        }
        for path in [&master, &wav] {
            host.wedding_sidecar = saved.clone();
            refresh_wedding_measurement(&mut host);
            assert_eq!(wedding_summary(&host.wedding_sidecar.0)["w4"]["outputPassed"], true);
            let bytes = fs::read(path).unwrap();
            fs::write(path, "changed").unwrap();
            let response = wedding_report_view(&mut host);
            assert!(response["report"].is_null() && response["output"].is_null());
            assert_eq!(response["summary"]["w4"]["outputPassed"], false);
            host.wedding_sidecar = saved.clone();
            let precheck = wedding_precheck_view(&mut host);
            assert_eq!(precheck["precheck"]["ok"], false);
            assert!(precheck["report"].is_null() && precheck["loudness"].is_null());
            assert!(host.wedding_sidecar.0["w4"]["report"].is_null());
            assert_eq!(wedding_summary(&host.wedding_sidecar.0)["w4"]["outputPassed"], false);
            assert_eq!(build_wedding_output_precheck(&host.wedding_sidecar.0, &host.workflow_sidecar, None)["ok"], false);
            fs::write(path, bytes).unwrap();
        }
        fs::remove_dir_all(root).unwrap();
    }

    fn copy_fixture(root: &Path, fixture: &str, target: &str) {
        let source = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join(fixture);
        fs::copy(source, root.join(target)).unwrap();
    }

    #[test]
    fn approved_cut_uses_new_asset_start_and_speed_scaled_duration() {
        let root = test_root();
        copy_fixture(
            &root,
            "evidence/p65-review-regression/fixture/media/src/red_440.mp4",
            "cut.mp4",
        );
        let mut host = host(&root, cut("S01", "approved", "cut.mp4"));
        let target_tl = host
            .session
            .project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_S01")
            .unwrap()
            .tl_range;
        let untouched_before = host
            .session
            .project()
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_dance_D")
            .unwrap()
            .clone();

        sync_workflow_cuts_to_timeline(&mut host).unwrap();

        let project = host.session.project();
        let clip = project
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_S01")
            .unwrap();
        let asset = project
            .assets
            .iter()
            .find(|a| a.asset_id == clip.asset_id)
            .unwrap();
        assert_eq!(clip.src_range.start, asset.source_start);
        assert_eq!(
            clip.src_range
                .duration()
                .unwrap()
                .cmp_time(&target_tl.duration().unwrap().scale(clip.speed).unwrap()),
            Ok(std::cmp::Ordering::Equal)
        );
        assert_eq!(clip.asset_id, "ast_wf_cut");
        assert_eq!(
            project
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == "clp_dance_D")
                .unwrap(),
            &untouched_before
        );
        assert_eq!(
            project
                .assets
                .iter()
                .filter(|a| a.rel_path == "cut.mp4")
                .count(),
            1
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn fallback_cut_replaces_the_clip_mapped_by_its_slot() {
        let root = test_root();
        copy_fixture(
            &root,
            "evidence/p65-review-regression/fixture/media/src/red_440.mp4",
            "fallback.mp4",
        );
        let mut host = host(&root, cut("S01", "fallback", "fallback.mp4"));

        sync_workflow_cuts_to_timeline(&mut host).unwrap();

        let project = host.session.project();
        let clip = project
            .timeline
            .clips
            .iter()
            .find(|c| c.clip_id == "clp_S01")
            .unwrap();
        let asset = project
            .assets
            .iter()
            .find(|a| a.asset_id == clip.asset_id)
            .unwrap();
        assert_eq!(asset.rel_path, "fallback.mp4");
        assert_eq!(clip.src_range.start, asset.source_start);
        assert_eq!(
            clip.src_range
                .duration()
                .unwrap()
                .cmp_time(&clip.tl_range.duration().unwrap().scale(clip.speed).unwrap()),
            Ok(std::cmp::Ordering::Equal)
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn invalid_workflow_file_leaves_project_and_workflow_unchanged() {
        let root = test_root();
        fs::write(root.join("broken.mp4"), b"not a media file").unwrap();
        let mut host = host(&root, cut("S01", "review_pending", "broken.mp4"));
        let before_project = host.session.state_hash().unwrap();
        let before_workflow = serde_json::to_value(&host.workflow_sidecar).unwrap();

        let error = apply_workflow_action_to_host(
            &mut host,
            serde_json::json!({"action": "approve_cut", "actor": "human", "slotId": "S01"}),
        )
        .unwrap_err();

        assert_eq!(error.0, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(error.1.0["code"], "WORKFLOW_TIMELINE_SYNC_FAILED");
        assert!(
            error.1.0["message"]
                .as_str()
                .unwrap()
                .contains("probe failed")
        );
        assert_eq!(host.session.state_hash().unwrap(), before_project);
        assert_eq!(
            serde_json::to_value(&host.workflow_sidecar).unwrap(),
            before_workflow
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn missing_workflow_file_leaves_project_and_workflow_unchanged() {
        let root = test_root();
        let mut host = host(&root, cut("S01", "review_pending", "missing.mp4"));
        let before_project = host.session.state_hash().unwrap();
        let before_workflow = serde_json::to_value(&host.workflow_sidecar).unwrap();

        let error = apply_workflow_action_to_host(
            &mut host,
            serde_json::json!({"action": "approve_cut", "actor": "human", "slotId": "S01"}),
        )
        .unwrap_err();

        assert_eq!(error.0, StatusCode::INTERNAL_SERVER_ERROR);
        assert!(
            error.1.0["message"]
                .as_str()
                .unwrap()
                .contains("not found on disk")
        );
        assert_eq!(host.session.state_hash().unwrap(), before_project);
        assert_eq!(
            serde_json::to_value(&host.workflow_sidecar).unwrap(),
            before_workflow
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn too_short_workflow_asset_rejects_without_partial_batch_commit() {
        let root = test_root();
        copy_fixture(
            &root,
            "evidence/p65-review-regression/fixture/media/src/red_440.mp4",
            "short.mp4",
        );
        let mut host = host(&root, cut("S01", "review_pending", "short.mp4"));
        let mut project = host.session.project().clone();
        let clip = project
            .timeline
            .clips
            .iter_mut()
            .find(|c| c.clip_id == "clp_S01")
            .unwrap();
        clip.tl_range = TimeRange {
            start: RationalTime::new(0, 30, 1),
            end: RationalTime::new(240, 30, 1),
        };
        clip.src_range = TimeRange {
            start: RationalTime::new(0, 30, 1),
            end: RationalTime::new(240, 30, 1),
        };
        host.session = Session::new(project);
        let before_project = host.session.state_hash().unwrap();
        let before_assets = host.session.project().assets.len();

        let error = apply_workflow_action_to_host(
            &mut host,
            serde_json::json!({"action": "approve_cut", "actor": "human", "slotId": "S01"}),
        )
        .unwrap_err();

        assert_eq!(error.0, StatusCode::INTERNAL_SERVER_ERROR);
        assert!(error.1.0["message"].as_str().unwrap().contains("too short"));
        assert_eq!(host.session.state_hash().unwrap(), before_project);
        assert_eq!(host.session.project().assets.len(), before_assets);
        assert_eq!(
            serde_json::to_value(&host.workflow_sidecar).unwrap()["cuts"][0]["state"],
            "review_pending"
        );
        assert_eq!(
            host.session
                .project()
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == "clp_S01")
                .unwrap()
                .asset_id,
            "ast_expr_F"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn repeated_workflow_sync_is_idempotent() {
        let root = test_root();
        copy_fixture(
            &root,
            "evidence/p65-review-regression/fixture/media/src/red_440.mp4",
            "cut.mp4",
        );
        let mut host = host(&root, cut("S01", "approved", "cut.mp4"));
        sync_workflow_cuts_to_timeline(&mut host).unwrap();
        let after_first_hash = host.session.state_hash().unwrap();
        let assets_after_first = host.session.project().assets.len();

        sync_workflow_cuts_to_timeline(&mut host).unwrap();

        assert_eq!(host.session.state_hash().unwrap(), after_first_hash);
        assert_eq!(host.session.project().assets.len(), assets_after_first);
        let _ = fs::remove_dir_all(root);
    }
}

#[cfg(test)]
mod g87_media_scan_server_tests {
    use super::*;
    use montacut_ir::model::{AssetStatus, PoolStatus};

    fn fixture_project() -> Project {
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fixtures/synthetic/exchange/mv_v0.project.json");
        let raw = fs::read(fixture).expect("fixture");
        let mut project: Project = serde_json::from_slice(&raw).expect("parse fixture");
        project.assets.truncate(1);
        project.assets[0].rel_path = "missing.wav".into();
        project.assets[0].pool_status = PoolStatus::ActiveValid;
        project.assets[0].status = AssetStatus::Online;
        project
    }

    #[test]
    fn cached_media_scan_returns_offline_warning_when_root_missing() {
        let base = std::env::temp_dir().join(format!(
            "montacut-g87-server-root-missing-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&base).unwrap();
        let missing_root = base.join("detached-media");
        let project = fixture_project();
        let cache = Mutex::new(None);
        let entries = cached_media_scan_with_cache(&cache, &project, Some(&missing_root));
        assert_eq!(entries.len(), 1, "entries={entries:?}");
        assert_eq!(entries[0].new_status, AssetStatus::Offline);
        let json = serde_json::to_value(&entries[0]).unwrap();
        assert!(
            json.get("warning")
                .and_then(|w| w.as_str())
                .is_some_and(|w| w.contains("media_root")),
            "root warning missing: {json}"
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn render_cancel_error_classifier_ignores_filenames() {
        assert!(is_render_cancel_error("render cancelled"));
        assert!(is_render_cancel_error("render canceled"));
        assert!(is_render_cancel_error("render run A: media I/O error: render cancelled"));
        assert!(!is_render_cancel_error("disk full writing /out/cancelled.mov"));
        assert!(!is_render_cancel_error("render cancelled.mov not found"));
    }

    #[test]
    fn cached_media_scan_does_not_cache_scan_failure_as_empty() {
        let base = std::env::temp_dir().join(format!(
            "montacut-g87-server-cache-failure-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&base).unwrap();
        let mut project = fixture_project();
        project.assets[0].rel_path = "../escape.wav".into();
        let cache = Mutex::new(None);
        let entries = cached_media_scan_with_cache(&cache, &project, Some(&base));
        assert!(entries.is_empty(), "entries={entries:?}");
        assert!(
            cache.lock().unwrap().is_none(),
            "failed scan must not be cached as a normal empty result"
        );
        let _ = fs::remove_dir_all(&base);
    }
}
