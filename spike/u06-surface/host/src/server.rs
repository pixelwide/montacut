use crate::audio_out::CoreAudioPlayer;
use crate::decoder::{CompositorContext, load_wav_pcm_f32_stereo};
use crate::metal_preview::DetachedMetalSurface;
use crate::{
    MachineProfile, PlaybackManifest, PoolAssetEntry, TELEMETRY_SCHEMA, TelemetryAssertions,
    TelemetryMetrics, TelemetryRecord,
};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::Engine;
use montacut_core::command::{
    ClipEdge, CommandOutcome, ManualCommand, SessionViewIntent, TransportAction,
};
use montacut_core::session::Session;
use montacut_ir::model::{MediaKind, Project};
use montacut_ir::time::{Fps, RationalTime};
use montacut_media::proxy::{WaveformIndex, generate_proxy, generate_waveform, load_waveform_lod};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tao::event_loop::EventLoopProxy;
use tokio::sync::{broadcast, oneshot};

#[derive(Debug, Clone)]
pub struct HostRuntimeConfig {
    pub combo_id: String,
    pub surface_mode: String,      // embedded | detached
    pub timeline_renderer: String, // canvas | dom
    pub autorun: String,           // all | none
    pub cold_runs: u32,
    pub warm_runs: u32,
    pub u06_cache_dir: PathBuf,
    pub dist_dir: PathBuf,
}

#[derive(Debug, Clone, Serialize)]
pub struct WindowActionReport {
    pub ok: bool,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub fullscreen: bool,
    pub focus_ok: bool,
    pub layout_drift_px: f64,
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
    pub dropped_frame: bool,
    pub warmup_dropped: bool,
    pub cut_boundary: bool,
    pub audio_underrun: bool,
    pub seq: u64,
}

pub struct ServerState {
    pub config: HostRuntimeConfig,
    pub manifest: PlaybackManifest,
    pub machine_profile: Option<MachineProfile>,
    pub tl400_template: Project,
    pub tl500_template: Project,
    pub cut_frames_tl400: BTreeSet<i64>,
    pub cut_frames_tl500: BTreeSet<i64>,
    pub active_load: Mutex<String>,
    pub session: Mutex<Session>,
    pub pool500: Vec<PoolAssetEntry>,
    pub waveform_cache: Mutex<HashMap<(String, u32), Vec<i16>>>,
    pub compositor: Arc<CompositorContext>,
    pub audio_player: Arc<CoreAudioPlayer>,
    pub detached_surface: Arc<Mutex<Option<DetachedMetalSurface>>>,
    pub event_proxy: EventLoopProxy<HostEvent>,
    pub latest_intent_epoch: AtomicU64,
    pub latest_scrub_epoch: AtomicU64,
    pub edit_seq: AtomicU64,
    pub playback_running: Arc<AtomicBool>,
    pub detached_tx: broadcast::Sender<String>,
    pub bg_worker_running: Arc<AtomicBool>,
    pub bg_worker_iterations: Arc<AtomicU64>,
    pub start_instant: Instant,
    pub last_activity_ms: Arc<AtomicU64>,
}

impl ServerState {
    pub fn touch_activity(&self) {
        let now_ms = self.start_instant.elapsed().as_millis() as u64;
        self.last_activity_ms.store(now_ms, Ordering::Release);
    }

    pub fn build(
        config: HostRuntimeConfig,
        detached_surface: Arc<Mutex<Option<DetachedMetalSurface>>>,
        event_proxy: EventLoopProxy<HostEvent>,
    ) -> Result<Arc<Self>, String> {
        let inputs_dir = config.u06_cache_dir.join("inputs");
        let manifest_path = inputs_dir.join("playback_manifest.json");
        let manifest: PlaybackManifest = serde_json::from_slice(
            &fs::read(&manifest_path).map_err(|e| format!("read manifest: {e}"))?,
        )
        .map_err(|e| format!("parse manifest: {e}"))?;

        let machine_profile = fs::read(config.u06_cache_dir.join("env/machine_profile.json"))
            .ok()
            .and_then(|b| serde_json::from_slice::<MachineProfile>(&b).ok());

        let tl400_template: Project = serde_json::from_slice(
            &fs::read(inputs_dir.join(&manifest.tl400_project_rel_path))
                .map_err(|e| format!("read tl400: {e}"))?,
        )
        .map_err(|e| e.to_string())?;
        let tl500_template: Project = serde_json::from_slice(
            &fs::read(inputs_dir.join(&manifest.tl500_project_rel_path))
                .map_err(|e| format!("read tl500: {e}"))?,
        )
        .map_err(|e| e.to_string())?;

        let cut_frames_tl400 = tl400_template
            .timeline
            .clips
            .iter()
            .filter(|c| c.track_id == "trk_v1")
            .map(|c| c.tl_range.start.num)
            .collect();
        let cut_frames_tl500 = tl500_template
            .timeline
            .clips
            .iter()
            .filter(|c| c.track_id == "trk_v1")
            .map(|c| c.tl_range.start.num)
            .collect();

        let pool500: Vec<PoolAssetEntry> = serde_json::from_slice(
            &fs::read(inputs_dir.join(&manifest.pool500_catalog_rel_path))
                .map_err(|e| format!("read pool500: {e}"))?,
        )
        .map_err(|e| e.to_string())?;

        let compositor = Arc::new(CompositorContext::load(&inputs_dir, &manifest)?);
        let wav_path = inputs_dir.join(&manifest.master_wav_60s_rel_path);
        let (sr, pcm) = load_wav_pcm_f32_stereo(&wav_path)?;
        let audio_player = Arc::new(CoreAudioPlayer::new(sr, Arc::new(pcm)));

        let session = Session::new(tl500_template.clone());
        let (detached_tx, _) = broadcast::channel(512);

        Ok(Arc::new(Self {
            config,
            manifest,
            machine_profile,
            tl400_template,
            tl500_template,
            cut_frames_tl400,
            cut_frames_tl500,
            active_load: Mutex::new("L-TL500".to_string()),
            session: Mutex::new(session),
            pool500,
            waveform_cache: Mutex::new(HashMap::new()),
            compositor,
            audio_player,
            detached_surface,
            event_proxy,
            latest_intent_epoch: AtomicU64::new(0),
            latest_scrub_epoch: AtomicU64::new(0),
            edit_seq: AtomicU64::new(1),
            playback_running: Arc::new(AtomicBool::new(false)),
            detached_tx,
            bg_worker_running: Arc::new(AtomicBool::new(false)),
            bg_worker_iterations: Arc::new(AtomicU64::new(0)),
            start_instant: Instant::now(),
            last_activity_ms: Arc::new(AtomicU64::new(0)),
        }))
    }

    fn resolve_waveform_paths(&self, asset_id: &str) -> Result<(PathBuf, PathBuf), String> {
        let inputs_dir = self.config.u06_cache_dir.join("inputs");
        let u05_dir = Path::new(&self.manifest.u05_cache_root);

        for b in &self.manifest.proxy_bindings {
            if (b.asset_id == asset_id || b.source_asset_id == asset_id)
                && let (Some(wf), Some(idx)) = (&b.wfpeaks_rel_path, &b.wfidx_rel_path)
            {
                let wp = u05_dir.join(wf);
                let ip = u05_dir.join(idx);
                if wp.exists() && ip.exists() {
                    return Ok((wp, ip));
                }
            }
        }
        // Check a* tracks directly inside u05/waveforms (e.g. ast_vocal_guide -> latest matching wfidx)
        let u05_wf_dir = u05_dir.join("waveforms");
        if u05_wf_dir.exists() {
            let mut candidates: Vec<(u64, PathBuf, PathBuf)> = Vec::new();
            if let Ok(rd) = fs::read_dir(&u05_wf_dir) {
                for ent in rd.flatten() {
                    let p = ent.path();
                    if let Some(name) = p.file_name().and_then(|s| s.to_str())
                        && name.starts_with(asset_id)
                        && name.ends_with(".wfidx.json")
                    {
                        let peaks =
                            PathBuf::from(p.to_string_lossy().replace(".wfidx.json", ".wfpeaks"));
                        if peaks.exists() {
                            let len_s = fs::read(&p)
                                .ok()
                                .and_then(|b| serde_json::from_slice::<WaveformIndex>(&b).ok())
                                .map(|idx| idx.total_samples)
                                .unwrap_or(0);
                            candidates.push((len_s, peaks, p));
                        }
                    }
                }
            }
            if let Some(best) = candidates.into_iter().max_by_key(|c| c.0) {
                return Ok((best.1, best.2));
            }
        }
        for p in &self.pool500 {
            if p.asset_id == asset_id {
                return Ok((
                    inputs_dir.join(&p.wfpeaks_rel_path),
                    inputs_dir.join(&p.wfidx_rel_path),
                ));
            }
        }
        Err(format!("waveform files not found for asset_id={asset_id}"))
    }
}

pub fn router(state: Arc<ServerState>) -> Router {
    Router::new()
        .route("/", get(serve_index))
        .route("/assets/{*path}", get(serve_dist_asset))
        .route("/media/{*path}", get(serve_media_range))
        .route("/api/bootstrap", get(api_bootstrap))
        .route("/api/load_project", post(api_load_project))
        .route("/api/waveform", get(api_waveform))
        .route("/api/pool500/catalog", get(api_pool500_catalog))
        .route("/api/pool500/switch", post(api_pool500_switch))
        .route("/api/session/intent", post(api_session_intent))
        .route("/api/session/edit", post(api_session_edit))
        .route(
            "/api/detached/present_frame",
            post(api_detached_present_frame),
        )
        .route("/api/detached/playback", post(api_detached_playback))
        .route(
            "/api/detached/playback_status",
            get(api_detached_playback_status),
        )
        .route("/api/detached/parity", post(api_detached_parity))
        .route("/api/screenshot", post(api_screenshot))
        .route("/api/host_window", post(api_host_window))
        .route("/api/sc07_bgload", post(api_sc07_bgload))
        .route("/api/sys_metrics", get(api_sys_metrics))
        .route("/api/telemetry", post(api_telemetry))
        .route("/api/heartbeat", post(api_heartbeat))
        .route("/api/autorun_done", post(api_autorun_done))
        .route("/ws/detached", get(ws_detached))
        .with_state(state)
}

async fn serve_index(State(state): State<Arc<ServerState>>) -> Response {
    serve_static_file(&state.config.dist_dir.join("index.html"))
}

async fn serve_dist_asset(
    State(state): State<Arc<ServerState>>,
    AxumPath(path): AxumPath<String>,
) -> Response {
    let clean = path.trim_start_matches('/');
    if clean.contains("..") {
        return (StatusCode::BAD_REQUEST, "invalid path").into_response();
    }
    serve_static_file(&state.config.dist_dir.join("assets").join(clean))
}

fn serve_static_file(path: &Path) -> Response {
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(_) => return (StatusCode::NOT_FOUND, "not found").into_response(),
    };
    let mime = match path.extension().and_then(|s| s.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    };
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    (StatusCode::OK, headers, bytes).into_response()
}

async fn serve_media_range(
    State(state): State<Arc<ServerState>>,
    AxumPath(rel): AxumPath<String>,
    req_headers: HeaderMap,
) -> Response {
    let clean = rel.trim_start_matches('/');
    if clean.contains("..") {
        return (StatusCode::BAD_REQUEST, "invalid path").into_response();
    }
    let inputs_dir = state.config.u06_cache_dir.join("inputs");
    let u05_dir = Path::new(&state.manifest.u05_cache_root);

    let full_path = if let Some(rest) = clean.strip_prefix("u05/") {
        u05_dir.join(rest)
    } else if let Some(rest) = clean.strip_prefix("pool500/") {
        inputs_dir.join("pool500").join(rest)
    } else if clean == "subtitle_tile.png"
        || clean.starts_with("overlays/")
        || clean.ends_with(".wav")
    {
        inputs_dir.join(clean)
    } else {
        let p_in = inputs_dir.join(clean);
        if p_in.exists() {
            p_in
        } else {
            u05_dir.join("proxies").join(clean)
        }
    };

    let Ok(meta) = fs::metadata(&full_path) else {
        return (StatusCode::NOT_FOUND, "media not found").into_response();
    };
    let total_len = meta.len();
    let mime = match full_path.extension().and_then(|s| s.to_str()).unwrap_or("") {
        "mp4" => "video/mp4",
        "wav" => "audio/wav",
        "png" => "image/png",
        "json" => "application/json",
        _ => "application/octet-stream",
    };

    let mut start = 0u64;
    let mut end = total_len.saturating_sub(1);
    let mut is_range = false;

    if let Some(range_val) = req_headers.get(header::RANGE).and_then(|v| v.to_str().ok())
        && let Some(spec) = range_val.strip_prefix("bytes=")
    {
        is_range = true;
        let parts: Vec<&str> = spec.split('-').collect();
        if parts.len() == 2 {
            if !parts[0].is_empty() {
                start = parts[0].parse::<u64>().unwrap_or(0);
            }
            if !parts[1].is_empty() {
                end = parts[1]
                    .parse::<u64>()
                    .unwrap_or(end)
                    .min(total_len.saturating_sub(1));
            } else {
                // Cap single chunk cleanly at 1MB for fast seek responses
                end = (start + 1024 * 1024 - 1).min(total_len.saturating_sub(1));
            }
        }
    }

    if start >= total_len || start > end {
        return (StatusCode::RANGE_NOT_SATISFIABLE, "invalid range").into_response();
    }
    let chunk_len = (end - start + 1) as usize;
    let mut buf = vec![0u8; chunk_len];
    let Ok(mut file) = File::open(&full_path) else {
        return (StatusCode::INTERNAL_SERVER_ERROR, "open failed").into_response();
    };
    if file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut buf).is_err() {
        return (StatusCode::INTERNAL_SERVER_ERROR, "read failed").into_response();
    }

    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    headers.insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&chunk_len.to_string()).unwrap(),
    );
    if is_range {
        headers.insert(
            header::CONTENT_RANGE,
            HeaderValue::from_str(&format!("bytes {start}-{end}/{total_len}")).unwrap(),
        );
        (StatusCode::PARTIAL_CONTENT, headers, buf).into_response()
    } else {
        (StatusCode::OK, headers, buf).into_response()
    }
}

#[derive(Serialize)]
struct BootstrapResponse {
    combo_id: String,
    surface_mode: String,
    timeline_renderer: String,
    autorun: String,
    cold_runs: u32,
    warm_runs: u32,
    manifest: PlaybackManifest,
    machine_profile: Option<MachineProfile>,
}

async fn api_bootstrap(State(state): State<Arc<ServerState>>) -> Json<BootstrapResponse> {
    state.touch_activity();
    Json(BootstrapResponse {
        combo_id: state.config.combo_id.clone(),
        surface_mode: state.config.surface_mode.clone(),
        timeline_renderer: state.config.timeline_renderer.clone(),
        autorun: state.config.autorun.clone(),
        cold_runs: state.config.cold_runs,
        warm_runs: state.config.warm_runs,
        manifest: state.manifest.clone(),
        machine_profile: state.machine_profile.clone(),
    })
}

#[derive(Deserialize)]
struct LoadProjectReq {
    load: String, // L-TL400 | L-TL500
}

#[derive(Serialize)]
struct ClipViewDto {
    id: String,
    track_id: String,
    asset_id: String,
    proxy_asset_id: String,
    proxy_media_url: String,
    start_frame: i64,
    duration_frames: i64,
    src_start_frame: i64,
    lock: String,
    ai_guard: bool,
}

#[derive(Serialize)]
struct TrackViewDto {
    id: String,
    name: String,
    kind: String,
    order: u32,
}

#[derive(Serialize)]
struct BeatViewDto {
    frame: i64,
    kind: String,
}

#[derive(Serialize)]
struct LoadProjectResp {
    load_id: String,
    engine_core_ms: f64,
    total_frames: i64,
    fps_num: u32,
    fps_den: u32,
    tracks: Vec<TrackViewDto>,
    clips: Vec<ClipViewDto>,
    beats: Vec<BeatViewDto>,
    playhead_frame: i64,
    selected_clip_ids: Vec<String>,
}

async fn api_load_project(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<LoadProjectReq>,
) -> Result<Json<LoadProjectResp>, (StatusCode, String)> {
    state.touch_activity();
    let t2 = Instant::now();
    let template = match req.load.as_str() {
        "L-TL400" => state.tl400_template.clone(),
        "L-TL500" => state.tl500_template.clone(),
        other => return Err((StatusCode::BAD_REQUEST, format!("unknown load {other}"))),
    };
    let mut new_sess = Session::new(template);
    // Position initial playhead cleanly inside window for playback/edit readiness
    let _ = new_sess.apply_view_intent(SessionViewIntent::Transport(TransportAction::StepFrames(
        state.manifest.playback_window.start_frame,
    )));
    let engine_core_ms = t2.elapsed().as_secs_f64() * 1000.0;

    let src_to_proxy: HashMap<String, String> = state
        .manifest
        .proxy_bindings
        .iter()
        .map(|b| (b.source_asset_id.clone(), b.asset_id.clone()))
        .collect();
    let proxy_urls: HashMap<String, String> = state
        .manifest
        .proxy_bindings
        .iter()
        .map(|b| {
            (
                b.asset_id.clone(),
                format!("/media/u05/{}", b.proxy_rel_path),
            )
        })
        .collect();

    let proj = new_sess.project().clone();
    let vs = new_sess.view_state().clone();

    if let Ok(mut guard) = state.session.lock() {
        *guard = new_sess;
    }
    if let Ok(mut al) = state.active_load.lock() {
        *al = req.load.clone();
    }

    let tracks = proj
        .timeline
        .tracks
        .iter()
        .map(|t| TrackViewDto {
            id: t.track_id.clone(),
            name: t.track_id.clone(),
            kind: format!("{:?}", t.kind),
            order: t.order,
        })
        .collect();

    let mut lock_by_clip: HashMap<String, String> = HashMap::new();
    for le in &proj.lock_table {
        let strength_str = format!("{:?}", le.strength);
        for cid in &le.scope.clip_ids {
            lock_by_clip.insert(cid.clone(), strength_str.clone());
        }
    }

    let clips = proj
        .timeline
        .clips
        .iter()
        .map(|c| {
            let pid = src_to_proxy
                .get(&c.asset_id)
                .cloned()
                .unwrap_or_else(|| c.asset_id.clone());
            let purl = proxy_urls.get(&pid).cloned().unwrap_or_else(|| {
                "/media/u05/proxies/ast_intro_I_1632bd56686fe569.mp4".to_string()
            });
            let lock_str = lock_by_clip
                .get(&c.clip_id)
                .cloned()
                .unwrap_or_else(|| "None".to_string());
            let is_locked = lock_str.contains("Hard") || lock_str.contains("Guard");
            ClipViewDto {
                id: c.clip_id.clone(),
                track_id: c.track_id.clone(),
                asset_id: c.asset_id.clone(),
                proxy_asset_id: pid,
                proxy_media_url: purl,
                start_frame: c.tl_range.start.num,
                duration_frames: c.tl_range.duration().map(|d| d.num).unwrap_or(0),
                src_start_frame: c.src_range.start.num,
                lock: lock_str,
                ai_guard: is_locked,
            }
        })
        .collect();

    let beats = proj
        .timeline
        .markers
        .beats
        .iter()
        .map(|b| BeatViewDto {
            frame: b.time.num,
            kind: format!("{:?}", b.kind),
        })
        .collect();

    let total_frames = proj
        .timeline
        .clips
        .iter()
        .map(|c| c.tl_range.start.num + c.tl_range.duration().map(|d| d.num).unwrap_or(0))
        .max()
        .unwrap_or(state.manifest.tl500_total_frames);

    Ok(Json(LoadProjectResp {
        load_id: req.load,
        engine_core_ms,
        total_frames,
        fps_num: 30,
        fps_den: 1,
        tracks,
        clips,
        beats,
        playhead_frame: vs.playhead.num,
        selected_clip_ids: vs.selected_clip_ids,
    }))
}

#[derive(Deserialize)]
struct WaveformQuery {
    asset_id: String,
    lod: u32,
}

#[derive(Serialize)]
struct WaveformResp {
    asset_id: String,
    lod: u32,
    peaks_i16: Vec<i16>, // flat [min, max, min, max, ...]
    bins: usize,
    load_ms: f64,
}

async fn api_waveform(
    State(state): State<Arc<ServerState>>,
    Query(q): Query<WaveformQuery>,
) -> Result<Json<WaveformResp>, (StatusCode, String)> {
    let t0 = Instant::now();
    // Astra §2.3 floor check: only allow valid LOD bins >= 256
    let lod = match q.lod {
        256 | 1024 | 4096 => q.lod,
        other if other < 256 => 256,
        other => other,
    };

    if let Ok(cache) = state.waveform_cache.lock()
        && let Some(hit) = cache.get(&(q.asset_id.clone(), lod))
    {
        return Ok(Json(WaveformResp {
            asset_id: q.asset_id,
            lod,
            bins: hit.len() / 2,
            peaks_i16: hit.clone(),
            load_ms: t0.elapsed().as_secs_f64() * 1000.0,
        }));
    }

    let (wf_path, idx_path) = state
        .resolve_waveform_paths(&q.asset_id)
        .map_err(|e| (StatusCode::NOT_FOUND, e))?;
    let idx: WaveformIndex = serde_json::from_slice(
        &fs::read(&idx_path).map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?,
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let bins = load_waveform_lod(&wf_path, &idx, lod)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let mut flat = Vec::with_capacity(bins.len() * 2);
    for b in bins {
        flat.push(b.min);
        flat.push(b.max);
    }
    if let Ok(mut cache) = state.waveform_cache.lock() {
        cache.insert((q.asset_id.clone(), lod), flat.clone());
    }
    Ok(Json(WaveformResp {
        asset_id: q.asset_id,
        lod,
        bins: flat.len() / 2,
        peaks_i16: flat,
        load_ms: t0.elapsed().as_secs_f64() * 1000.0,
    }))
}

async fn api_pool500_catalog(State(state): State<Arc<ServerState>>) -> Json<Vec<PoolAssetEntry>> {
    Json(state.pool500.clone())
}

#[derive(Deserialize)]
struct PoolSwitchReq {
    asset_id: String,
    frame: Option<i64>,
}

#[derive(Serialize)]
struct PoolSwitchResp {
    asset_id: String,
    decode_ms: f64,
    present_ms: f64,
    media_url: String,
}

async fn api_pool500_switch(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<PoolSwitchReq>,
) -> Result<Json<PoolSwitchResp>, (StatusCode, String)> {
    let entry = state
        .pool500
        .iter()
        .find(|e| e.asset_id == req.asset_id)
        .cloned()
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                format!("unknown pool asset {}", req.asset_id),
            )
        })?;
    let f_idx = req.frame.unwrap_or(0);
    let (frame, decode_ms) = tokio::task::spawn_blocking({
        let comp = Arc::clone(&state.compositor);
        let id = req.asset_id.clone();
        move || comp.decoders.decode_seek_uncached(&id, f_idx, false)
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;

    let mut present_ms = 0.0;
    if state.config.surface_mode == "detached" {
        let img = crate::overlay::composite_normalized_frame(
            &frame.data,
            frame.width,
            frame.height,
            None,
            &crate::format_timecode_30fps(f_idx),
            &state.compositor.subtitle_tile,
        );
        if let Ok(mut surf_guard) = state.detached_surface.lock()
            && let Some(ref mut surf) = *surf_guard
        {
            present_ms = surf.present_rgba(&img).unwrap_or(0.0);
        }
    }
    Ok(Json(PoolSwitchResp {
        asset_id: entry.asset_id,
        decode_ms,
        present_ms,
        media_url: format!("/media/{}", entry.proxy_rel_path),
    }))
}

#[derive(Deserialize)]
struct IntentReq {
    epoch: u64,
    action: String, // next_cut | prev_cut | step | seek_frame | select_clips | set_focus
    delta: Option<i64>,
    frame: Option<i64>,
    clip_ids: Option<Vec<String>>,
    focus: Option<bool>,
}

#[derive(Serialize)]
struct IntentResp {
    stale_rejected: bool,
    epoch: u64,
    engine_core_ms: f64,
    playhead_frame: i64,
    selected_clip_ids: Vec<String>,
    timeline_focus: bool,
}

async fn api_session_intent(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<IntentReq>,
) -> Json<IntentResp> {
    let prev = state.latest_intent_epoch.load(Ordering::Acquire);
    if req.epoch < prev {
        let sess = state.session.lock().unwrap();
        let vs = sess.view_state();
        return Json(IntentResp {
            stale_rejected: true,
            epoch: req.epoch,
            engine_core_ms: 0.0,
            playhead_frame: vs.playhead.num,
            selected_clip_ids: vs.selected_clip_ids.clone(),
            timeline_focus: vs.timeline_focus,
        });
    }
    state
        .latest_intent_epoch
        .store(req.epoch, Ordering::Release);

    let t2 = Instant::now();
    let mut sess = state.session.lock().unwrap();
    match req.action.as_str() {
        "next_cut" => {
            let _ = sess.apply_view_intent(SessionViewIntent::Transport(TransportAction::NextCut));
        }
        "prev_cut" => {
            let _ = sess.apply_view_intent(SessionViewIntent::Transport(TransportAction::PrevCut));
        }
        "step" => {
            let _ = sess.apply_view_intent(SessionViewIntent::Transport(
                TransportAction::StepFrames(req.delta.unwrap_or(1)),
            ));
        }
        "seek_frame" => {
            let target = req.frame.unwrap_or(0);
            let cur = sess.view_state().playhead.num;
            let _ = sess.apply_view_intent(SessionViewIntent::Transport(
                TransportAction::StepFrames(target - cur),
            ));
        }
        "select_clips" => {
            let _ = sess.apply_view_intent(SessionViewIntent::SelectClips(
                req.clip_ids.unwrap_or_default(),
            ));
        }
        "set_focus" => {
            let _ = sess.apply_view_intent(SessionViewIntent::SetTimelineFocus(
                req.focus.unwrap_or(true),
            ));
        }
        _ => {}
    }
    let engine_core_ms = t2.elapsed().as_secs_f64() * 1000.0;
    let vs = sess.view_state().clone();

    Json(IntentResp {
        stale_rejected: false,
        epoch: req.epoch,
        engine_core_ms,
        playhead_frame: vs.playhead.num,
        selected_clip_ids: vs.selected_clip_ids,
        timeline_focus: vs.timeline_focus,
    })
}

#[derive(Deserialize)]
struct EditReq {
    epoch: u64,
    op: String, // split | trim | roll | undo | try_locked_trim
    clip_id: Option<String>,
    right_clip_id: Option<String>,
    frame: Option<i64>,
}

#[derive(Serialize)]
struct EditResp {
    ok: bool,
    stale_rejected: bool,
    lock_conflict: bool,
    error: Option<String>,
    engine_core_ms: f64,
    playhead_frame: i64,
    clip_count: usize,
    target_clip_start: Option<i64>,
    target_clip_duration: Option<i64>,
    selected_clip_ids: Vec<String>,
}

async fn api_session_edit(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<EditReq>,
) -> Json<EditResp> {
    let prev = state.latest_intent_epoch.load(Ordering::Acquire);
    if req.epoch < prev {
        let sess = state.session.lock().unwrap();
        let vs = sess.view_state();
        return Json(EditResp {
            ok: false,
            stale_rejected: true,
            lock_conflict: false,
            error: Some("stale epoch rejected".to_string()),
            engine_core_ms: 0.0,
            playhead_frame: vs.playhead.num,
            clip_count: sess.project().timeline.clips.len(),
            target_clip_start: None,
            target_clip_duration: None,
            selected_clip_ids: vs.selected_clip_ids.clone(),
        });
    }
    state
        .latest_intent_epoch
        .store(req.epoch, Ordering::Release);

    let seq = state.edit_seq.fetch_add(1, Ordering::Relaxed);
    let mut sess = state.session.lock().unwrap();
    let t2 = Instant::now();

    let (ok, error, lock_conflict, tracked_id) = match req.op.as_str() {
        "split" => {
            let clip_id = req.clip_id.clone().unwrap_or_default();
            let split_frame = req.frame.unwrap_or(sess.view_state().playhead.num);
            let res = sess.execute_manual(ManualCommand::SplitClip {
                clip_id: clip_id.clone(),
                split_time: RationalTime::new(split_frame, 30, 1),
                left_clip_id: format!("{clip_id}_L{seq}"),
                right_clip_id: format!("{clip_id}_R{seq}"),
            });
            match res {
                Ok(CommandOutcome::Committed { .. }) => {
                    (true, None, false, Some(format!("{clip_id}_L{seq}")))
                }
                Ok(CommandOutcome::Rejected { diagnostics, .. })
                | Ok(CommandOutcome::ReviewPending { diagnostics, .. }) => {
                    let msg = diagnostics
                        .first()
                        .map(|d| format!("{:?}", d.diagnostic.primary_code))
                        .unwrap_or_else(|| "rejected".to_string());
                    let lc = msg.contains("Lock");
                    (false, Some(msg), lc, Some(clip_id))
                }
                Err(e) => {
                    let msg = e.to_string();
                    let lc =
                        msg.contains("Lock") || msg.contains("locked") || msg.contains("HardLock");
                    (false, Some(msg), lc, Some(clip_id))
                }
            }
        }
        "roll" => {
            let left_clip_id = req.clip_id.clone().unwrap_or_default();
            let right_clip_id = req.right_clip_id.clone().unwrap_or_default();
            let new_boundary = req.frame.unwrap_or(0);
            let res = sess.execute_manual(ManualCommand::RollEdit {
                left_clip_id: left_clip_id.clone(),
                right_clip_id,
                new_boundary_time: RationalTime::new(new_boundary, 30, 1),
            });
            match res {
                Ok(CommandOutcome::Committed { .. }) => (true, None, false, Some(left_clip_id)),
                Ok(CommandOutcome::Rejected { diagnostics, .. })
                | Ok(CommandOutcome::ReviewPending { diagnostics, .. }) => {
                    let msg = diagnostics
                        .first()
                        .map(|d| format!("{:?}", d.diagnostic.primary_code))
                        .unwrap_or_else(|| "rejected".to_string());
                    let lc = msg.contains("Lock");
                    (false, Some(msg), lc, Some(left_clip_id))
                }
                Err(e) => {
                    let msg = e.to_string();
                    let lc = msg.contains("Lock") || msg.contains("locked") || msg.contains("Hard");
                    (false, Some(msg), lc, Some(left_clip_id))
                }
            }
        }
        "trim" | "try_locked_trim" => {
            let clip_id = req.clip_id.clone().unwrap_or_default();
            let new_end = req.frame.unwrap_or(0);
            let res = sess.execute_manual(ManualCommand::TrimEdge {
                clip_id: clip_id.clone(),
                edge: ClipEdge::End,
                new_time: RationalTime::new(new_end, 30, 1),
                ripple: false,
            });
            match res {
                Ok(CommandOutcome::Committed { .. }) => (true, None, false, Some(clip_id)),
                Ok(CommandOutcome::Rejected { diagnostics, .. })
                | Ok(CommandOutcome::ReviewPending { diagnostics, .. }) => {
                    let msg = diagnostics
                        .first()
                        .map(|d| format!("{:?}", d.diagnostic.primary_code))
                        .unwrap_or_else(|| "rejected".to_string());
                    let lc = msg.contains("Lock");
                    (false, Some(msg), lc, Some(clip_id))
                }
                Err(e) => {
                    let msg = e.to_string();
                    let lc = msg.contains("Lock")
                        || msg.contains("locked")
                        || msg.contains("Hard")
                        || msg.contains("Guard");
                    (false, Some(msg), lc, Some(clip_id))
                }
            }
        }
        "undo" => match sess.undo() {
            Ok(Some(_)) => (true, None, false, req.clip_id.clone()),
            Ok(None) => (
                false,
                Some("nothing to undo".to_string()),
                false,
                req.clip_id.clone(),
            ),
            Err(e) => (false, Some(e.to_string()), false, req.clip_id.clone()),
        },
        other => (false, Some(format!("unknown edit op {other}")), false, None),
    };
    let engine_core_ms = t2.elapsed().as_secs_f64() * 1000.0;

    let tracked_clip = tracked_id.as_ref().and_then(|cid| {
        sess.project()
            .timeline
            .clips
            .iter()
            .find(|c| &c.clip_id == cid)
    });
    let vs = sess.view_state().clone();

    Json(EditResp {
        ok,
        stale_rejected: false,
        lock_conflict,
        error,
        engine_core_ms,
        playhead_frame: vs.playhead.num,
        clip_count: sess.project().timeline.clips.len(),
        target_clip_start: tracked_clip.map(|c| c.tl_range.start.num),
        target_clip_duration: tracked_clip
            .map(|c| c.tl_range.duration().map(|d| d.num).unwrap_or(0)),
        selected_clip_ids: vs.selected_clip_ids,
    })
}

#[derive(Deserialize)]
struct PresentFrameReq {
    frame: i64,
    epoch: u64,
    sequential: Option<bool>,
}

#[derive(Serialize)]
struct PresentFrameResp {
    stale_rejected: bool,
    frame: i64,
    epoch: u64,
    decode_ms: f64,
    surface_present_ms: f64,
}

async fn api_detached_present_frame(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<PresentFrameReq>,
) -> Result<Json<PresentFrameResp>, (StatusCode, String)> {
    state.touch_activity();
    let t_ipc0 = Instant::now();
    let prev = state
        .latest_scrub_epoch
        .fetch_max(req.epoch, Ordering::AcqRel);
    if req.epoch < prev {
        return Ok(Json(PresentFrameResp {
            stale_rejected: true,
            frame: req.frame,
            epoch: req.epoch,
            decode_ms: 0.0,
            surface_present_ms: 0.0,
        }));
    }

    let proj = {
        let sess = state.session.lock().unwrap();
        sess.project().clone()
    };
    let seq_mode = req.sequential.unwrap_or(false);
    let comp = Arc::clone(&state.compositor);
    let target_f = req.frame;
    let (img, decode_ms) =
        tokio::task::spawn_blocking(move || comp.render_timeline_frame(&proj, target_f, seq_mode))
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;

    // Check cancellation after decode before Metal present (Astra epoch cancellation)
    if state.latest_scrub_epoch.load(Ordering::Acquire) > req.epoch {
        return Ok(Json(PresentFrameResp {
            stale_rejected: true,
            frame: req.frame,
            epoch: req.epoch,
            decode_ms,
            surface_present_ms: 0.0,
        }));
    }

    let mut present_ms = 0.0;
    if let Ok(mut surf_guard) = state.detached_surface.lock()
        && let Some(ref mut surf) = *surf_guard
    {
        present_ms = surf
            .present_rgba(&img)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    }
    let _total_server_ms = t_ipc0.elapsed().as_secs_f64() * 1000.0;
    Ok(Json(PresentFrameResp {
        stale_rejected: false,
        frame: req.frame,
        epoch: req.epoch,
        decode_ms,
        surface_present_ms: present_ms,
    }))
}

#[derive(Deserialize)]
struct DetachedPlaybackReq {
    action: String, // start | stop
    load_id: Option<String>,
    scenario_id: Option<String>,
    cache_state: Option<String>,
    run_idx: Option<u32>,
    start_frame: Option<i64>,
    duration_frames: Option<i64>,
}

#[derive(Serialize)]
struct DetachedPlaybackResp {
    started: bool,
    stopped: bool,
    frames_presented: u64,
    warmup_dropped: u64,
    normal_dropped: u64,
    max_consecutive_drops: u64,
    cut_boundary_drops: u64,
    audio_underruns: u64,
}

async fn api_detached_playback(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<DetachedPlaybackReq>,
) -> Json<DetachedPlaybackResp> {
    if req.action == "stop" {
        state.playback_running.store(false, Ordering::Release);
        state.audio_player.stop();
        state.compositor.decoders.close_pipes();
        return Json(DetachedPlaybackResp {
            started: false,
            stopped: true,
            frames_presented: 0,
            warmup_dropped: 0,
            normal_dropped: 0,
            max_consecutive_drops: 0,
            cut_boundary_drops: 0,
            audio_underruns: state.audio_player.underruns(),
        });
    }

    state.playback_running.store(false, Ordering::Release);
    std::thread::sleep(Duration::from_millis(20));

    let load_id = req
        .load_id
        .unwrap_or_else(|| state.active_load.lock().unwrap().clone());
    let scenario_id = req.scenario_id.unwrap_or_else(|| "SC-02".to_string());
    let cache_state = req.cache_state.unwrap_or_else(|| "warm".to_string());
    let run_idx = req.run_idx.unwrap_or(0);
    let start_f = req
        .start_frame
        .unwrap_or(state.manifest.playback_window.start_frame);
    let total_f = req.duration_frames.unwrap_or(1800);

    let proj = {
        let sess = state.session.lock().unwrap();
        sess.project().clone()
    };
    let cuts = if load_id == "L-TL400" {
        state.cut_frames_tl400.clone()
    } else {
        state.cut_frames_tl500.clone()
    };

    state.playback_running.store(true, Ordering::Release);
    state.compositor.decoders.close_pipes();

    let end_f = start_f + total_f;
    let mut upcoming_cuts: Vec<(i64, String, i64)> = Vec::new();
    for clip in &proj.timeline.clips {
        if clip.track_id != "trk_v1" && clip.track_id != "trk_v2" {
            continue;
        }
        let c_start = clip.tl_range.start.num;
        let c_end = c_start + clip.tl_range.duration().map(|d| d.num).unwrap_or(0);
        if c_end <= start_f || c_start >= end_f {
            continue;
        }
        let act_tl = c_start.max(start_f);
        let src_f = clip.src_range.start.num + (act_tl - c_start);
        if let Some(proxy_id) = state
            .compositor
            .decoders
            .proxy_id_for_source(&clip.asset_id)
        {
            upcoming_cuts.push((act_tl, proxy_id.to_string(), src_f));
        }
    }
    upcoming_cuts.sort_by_key(|(tl, _, _)| *tl);

    let mut initial_done = 0usize;
    while initial_done < upcoming_cuts.len() && upcoming_cuts[initial_done].0 <= start_f + 30 {
        let (_, ref pid, sf) = upcoming_cuts[initial_done];
        let _ = state.compositor.decoders.prewarm_clip_pipe(pid, sf);
        initial_done += 1;
    }

    state.audio_player.seek_start_and_play(start_f);

    let st = Arc::clone(&state);
    st.touch_activity();
    std::thread::spawn(move || {
        let frame_dur_ms = 1000.0 / 30.0;
        let t_start = Instant::now();
        let mut clock_drift_ms = 0.0_f64;
        let cur_tl_atomic = Arc::new(AtomicI64::new(start_f));
        let pw_stop = Arc::new(AtomicBool::new(false));
        let pw_st = Arc::clone(&st);
        let pw_cur = Arc::clone(&cur_tl_atomic);
        let pw_stop_flag = Arc::clone(&pw_stop);
        let future_cuts = upcoming_cuts.split_off(initial_done);
        let pw_handle = std::thread::spawn(move || {
            let mut idx = 0usize;
            while !pw_stop_flag.load(Ordering::Acquire)
                && pw_st.playback_running.load(Ordering::Acquire)
                && idx < future_cuts.len()
            {
                let cur_tl = pw_cur.load(Ordering::Acquire);
                while idx < future_cuts.len() && future_cuts[idx].0 <= cur_tl + 180 {
                    if pw_stop_flag.load(Ordering::Acquire)
                        || !pw_st.playback_running.load(Ordering::Acquire)
                    {
                        break;
                    }
                    let (_, ref pid, sf) = future_cuts[idx];
                    let _ = pw_st.compositor.decoders.prewarm_clip_pipe(pid, sf);
                    idx += 1;
                }
                std::thread::sleep(Duration::from_millis(15));
            }
        });
        let mut seq_num = 1u64;
        let mut prev_underruns = 0u64;
        let mut records_buf: Vec<TelemetryRecord> = Vec::with_capacity(total_f.max(256) as usize);
        let log_path = st
            .config
            .u06_cache_dir
            .join("raw")
            .join(&st.config.combo_id)
            .join(format!(
                "{}_{}_{}_run{}_detached.jsonl",
                scenario_id, load_id, cache_state, run_idx
            ));

        for offset in 0..total_f {
            if !st.playback_running.load(Ordering::Acquire) {
                break;
            }
            st.touch_activity();
            let timeline_f = start_f + offset;
            cur_tl_atomic.store(timeline_f, Ordering::Release);
            let target_ms = ((offset as f64) * frame_dur_ms + clock_drift_ms).max(0.0);
            let scheduled = t_start + Duration::from_secs_f64(target_ms / 1000.0);
            let now = Instant::now();
            if scheduled > now {
                std::thread::sleep(scheduled - now);
            }
            let late_ms = Instant::now()
                .saturating_duration_since(scheduled)
                .as_secs_f64()
                * 1000.0;

            let (img, decode_ms) =
                match st.compositor.render_timeline_frame(&proj, timeline_f, true) {
                    Ok(v) => v,
                    Err(_) => continue,
                };

            let present_ms = if let Ok(mut sg) = st.detached_surface.lock() {
                if let Some(ref mut surf) = *sg {
                    surf.present_rgba(&img).unwrap_or(0.0)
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
            // Dropped frame if frame missed the 33.33ms presentation window
            let is_late = (render_elapsed_ms > 33.33) || (late_ms > 16.67);
            let is_warmup = offset < 15;
            let dropped = !is_warmup && is_late;
            let warmup_drop = is_warmup && is_late;
            let cut_boundary = cuts.contains(&timeline_f);
            let video_elapsed_ms = (offset as f64 / 30.0) * 1000.0;
            let audio_clock_ms = st.audio_player.audio_clock_ms();
            let av_drift_ms = (video_elapsed_ms - audio_clock_ms).abs();
            if offset >= 5 && audio_clock_ms > 0.0 {
                let err_ms = video_elapsed_ms - audio_clock_ms;
                clock_drift_ms += (err_ms * 0.08).clamp(-1.5, 1.5);
            }
            let underruns_now = st.audio_player.underruns();
            let frame_underrun = underruns_now > prev_underruns;
            prev_underruns = underruns_now;

            let tick = DetachedPlayheadTick {
                kind: "playback_tick".to_string(),
                playhead_frame: timeline_f,
                audio_clock_ms,
                av_drift_ms,
                surface_present_ms: present_ms,
                decode_ms,
                dropped_frame: dropped,
                warmup_dropped: warmup_drop,
                cut_boundary,
                audio_underrun: frame_underrun,
                seq: seq_num,
            };
            if let Ok(json_s) = serde_json::to_string(&tick) {
                let _ = st.detached_tx.send(json_s);
            }

            records_buf.push(TelemetryRecord {
                schema: TELEMETRY_SCHEMA.to_string(),
                combo_id: st.config.combo_id.clone(),
                surface_mode: st.config.surface_mode.clone(),
                timeline_renderer: st.config.timeline_renderer.clone(),
                load_id: load_id.clone(),
                scenario_id: scenario_id.clone(),
                cache_state: cache_state.clone(),
                run_idx,
                seq: seq_num,
                event_kind: "playback_frame".to_string(),
                playhead_frame: timeline_f,
                zoom_px_per_sec: 40.0,
                wf_lod: 1024,
                metrics: TelemetryMetrics {
                    decode_ms: Some(decode_ms),
                    surface_present_ms: Some(present_ms),
                    total_ms: Some(decode_ms + present_ms),
                    dropped_frame: Some(dropped),
                    warmup_dropped: Some(warmup_drop),
                    audio_underrun: Some(frame_underrun),
                    av_drift_ms: Some(av_drift_ms),
                    ..Default::default()
                },
                assertions: TelemetryAssertions::default(),
            });
            seq_num += 1;
        }

        if !records_buf.is_empty() {
            let _ = append_jsonl(&log_path, &records_buf);
        }
        pw_stop.store(true, Ordering::Release);
        st.audio_player.stop();
        st.playback_running.store(false, Ordering::Release);
        let _ = pw_handle.join();
        st.compositor.decoders.close_pipes();
        let done_msg = serde_json::json!({
            "kind": "playback_done",
            "frames_presented": seq_num - 1,
            "audio_underruns": st.audio_player.underruns(),
        });
        let _ = st.detached_tx.send(done_msg.to_string());
    });

    Json(DetachedPlaybackResp {
        started: true,
        stopped: false,
        frames_presented: 0,
        warmup_dropped: 0,
        normal_dropped: 0,
        max_consecutive_drops: 0,
        cut_boundary_drops: 0,
        audio_underruns: 0,
    })
}

#[derive(Deserialize)]
struct DetachedParityReq {
    index: usize,
}

#[derive(Serialize)]
struct DetachedParityResp {
    index: usize,
    timeline_frame: i64,
    saved_path: String,
    decode_ms: f64,
    surface_present_ms: f64,
}

async fn api_detached_parity(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<DetachedParityReq>,
) -> Result<Json<DetachedParityResp>, (StatusCode, String)> {
    let target = state
        .manifest
        .parity_targets
        .iter()
        .find(|t| t.index == req.index)
        .cloned()
        .ok_or_else(|| {
            (
                StatusCode::BAD_REQUEST,
                format!("invalid parity index {}", req.index),
            )
        })?;

    let comp = Arc::clone(&state.compositor);
    let t_clone = target.clone();
    let (img, decode_ms) = tokio::task::spawn_blocking(move || comp.render_parity_target(&t_clone))
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;

    let mut present_ms = 0.0;
    if let Ok(mut sg) = state.detached_surface.lock()
        && let Some(ref mut surf) = *sg
    {
        present_ms = surf
            .present_rgba(&img)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    }

    let out_path = state
        .config
        .u06_cache_dir
        .join("screens")
        .join(&state.config.combo_id)
        .join(format!("parity_cut_{:02}_preview.png", target.index));
    img.save_png(&out_path)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;

    Ok(Json(DetachedParityResp {
        index: target.index,
        timeline_frame: target.timeline_frame,
        saved_path: out_path.to_string_lossy().to_string(),
        decode_ms,
        surface_present_ms: present_ms,
    }))
}

#[derive(Deserialize)]
struct ScreenshotReq {
    filename: String,
    png_base64: Option<String>,
}

#[derive(Serialize)]
struct ScreenshotResp {
    ok: bool,
    path: String,
}

async fn api_screenshot(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<ScreenshotReq>,
) -> Result<Json<ScreenshotResp>, (StatusCode, String)> {
    let clean = req.filename.replace(['/', '\\'], "_");
    let out_path = state
        .config
        .u06_cache_dir
        .join("screens")
        .join(&state.config.combo_id)
        .join(&clean);
    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }

    if let Some(b64) = req.png_base64 {
        let stripped = b64.strip_prefix("data:image/png;base64,").unwrap_or(&b64);
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(stripped)
            .map_err(|e| (StatusCode::BAD_REQUEST, format!("base64 decode: {e}")))?;
        fs::write(&out_path, bytes)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    } else if let Ok(sg) = state.detached_surface.lock()
        && let Some(ref surf) = *sg
    {
        let handle = surf.last_rgba_handle();
        if let Ok(last) = handle.lock()
            && let Some(ref img) = *last
        {
            img.save_png(&out_path)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
        }
    }
    Ok(Json(ScreenshotResp {
        ok: true,
        path: out_path.to_string_lossy().to_string(),
    }))
}

#[derive(Deserialize)]
struct HostWindowReq {
    action: String, // resize | fullscreen | scale_probe | reopen_embedded | restore
    width: Option<u32>,
    height: Option<u32>,
}

async fn api_host_window(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<HostWindowReq>,
) -> Result<Json<WindowActionReport>, (StatusCode, String)> {
    state.touch_activity();
    let (tx, rx) = oneshot::channel();
    state
        .event_proxy
        .send_event(HostEvent::WindowAction {
            action: req.action,
            width: req.width,
            height: req.height,
            reply: tx,
        })
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("send_event: {e}"),
            )
        })?;
    let rep = rx
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("window reply: {e}"),
            )
        })?
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(rep))
}

#[derive(Deserialize)]
struct BgLoadReq {
    action: String, // start | stop
}

#[derive(Serialize)]
struct BgLoadResp {
    running: bool,
    iterations: u64,
}

async fn api_sc07_bgload(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<BgLoadReq>,
) -> Json<BgLoadResp> {
    if req.action == "stop" {
        state.bg_worker_running.store(false, Ordering::Release);
        return Json(BgLoadResp {
            running: false,
            iterations: state.bg_worker_iterations.load(Ordering::Acquire),
        });
    }
    if !state.bg_worker_running.swap(true, Ordering::AcqRel) {
        let st = Arc::clone(&state);
        std::thread::spawn(move || {
            let src_proxy = st.config.u06_cache_dir.join("inputs/pool500/pool_0001.mp4");
            let src_wav = st
                .config
                .u06_cache_dir
                .join("inputs")
                .join(&st.manifest.master_wav_60s_rel_path);
            let scratch_dir = st.config.u06_cache_dir.join("logs/bgload_scratch");
            let _ = fs::create_dir_all(&scratch_dir);
            let base_vid = st
                .tl500_template
                .assets
                .iter()
                .find(|a| a.media_kind == MediaKind::Video)
                .cloned();
            let base_aud = st
                .tl500_template
                .assets
                .iter()
                .find(|a| a.media_kind == MediaKind::Audio)
                .cloned();
            let fps = Fps { num: 30, den: 1 };
            let mut idx = 0u64;
            while st.bg_worker_running.load(Ordering::Acquire) {
                let iter_dir = scratch_dir.join(format!("{}_{}", st.config.combo_id, idx % 4));
                if let Some(mut va) = base_vid.clone() {
                    va.asset_id = format!("bg_v_{}_{}", st.config.combo_id, idx);
                    let _ = generate_proxy(&src_proxy, &va, fps, &iter_dir);
                }
                if let Some(mut aa) = base_aud.clone() {
                    aa.asset_id = format!("bg_a_{}_{}", st.config.combo_id, idx);
                    let _ = generate_waveform(&src_wav, &aa, &iter_dir);
                }
                st.bg_worker_iterations.fetch_add(1, Ordering::Relaxed);
                idx += 1;
                std::thread::sleep(Duration::from_millis(50));
            }
        });
    }
    Json(BgLoadResp {
        running: true,
        iterations: state.bg_worker_iterations.load(Ordering::Acquire),
    })
}

#[derive(Serialize)]
struct SysMetricsResp {
    rss_mb: f64,
    cpu_pct: f64,
}

async fn api_sys_metrics() -> Json<SysMetricsResp> {
    let pid = std::process::id().to_string();
    let mut rss_mb = 0.0;
    let mut cpu_pct = 0.0;
    if let Ok(out) = Command::new("ps")
        .args(["-o", "rss=,pcpu=", "-p", &pid])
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

fn append_jsonl(path: &Path, records: &[TelemetryRecord]) -> Result<(), String> {
    if let Some(p) = path.parent() {
        fs::create_dir_all(p).map_err(|e| format!("mkdir {}: {e}", p.display()))?;
    }
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| format!("open {}: {e}", path.display()))?;
    let mut w = std::io::BufWriter::new(file);
    for r in records {
        let line = serde_json::to_string(r).map_err(|e| e.to_string())?;
        writeln!(w, "{line}").map_err(|e| e.to_string())?;
    }
    w.flush().map_err(|e| e.to_string())?;
    Ok(())
}

async fn api_telemetry(
    State(state): State<Arc<ServerState>>,
    Json(req): Json<TelemetryBatchReq>,
) -> Result<Json<TelemetryBatchResp>, (StatusCode, String)> {
    state.touch_activity();
    let clean = req.filename.replace(['/', '\\'], "_");
    let out_path = state
        .config
        .u06_cache_dir
        .join("raw")
        .join(&state.config.combo_id)
        .join(&clean);
    append_jsonl(&out_path, &req.records).map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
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
        println!("[u06_host] {msg}");
    }
    Json(SimpleOk { ok: true })
}

#[derive(Serialize)]
struct PlaybackStatusResp {
    running: bool,
}

async fn api_detached_playback_status(
    State(state): State<Arc<ServerState>>,
) -> Json<PlaybackStatusResp> {
    Json(PlaybackStatusResp {
        running: state.playback_running.load(Ordering::Acquire),
    })
}

async fn api_autorun_done(State(state): State<Arc<ServerState>>) -> Json<SimpleOk> {
    state.touch_activity();
    state.playback_running.store(false, Ordering::Release);
    state.bg_worker_running.store(false, Ordering::Release);
    state.audio_player.stop();
    let _ = state.event_proxy.send_event(HostEvent::Shutdown);
    Json(SimpleOk { ok: true })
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
