use montacut_ir::model::Project;
use montacut_ir::time::Fps;
use serde::{Deserialize, Serialize};

pub mod ai_review_host;
pub mod autoedit_host;
pub mod audio_detach_host;
pub mod beat_host;
pub mod audio_out;
pub mod decoder;
#[cfg(target_os = "macos")]
pub mod metal_preview;
pub mod multi_mouse;
pub mod overlay;
pub mod platform_drag_drop;
pub mod platform_window;
pub mod preview_split;
pub mod preview_surface;
pub mod project_host;
pub mod range_host;
pub mod recipe_txn;
pub mod render_host;
pub mod review_host;
pub mod selection_host;
pub mod server;
pub mod sound_align;
pub mod subtitle_raster;
pub mod title_plate_host;
pub mod track_host;
pub mod u07_harness;
pub mod u08_harness;
pub mod u10_harness;
pub mod u11_harness;
pub mod u12_harness;
pub mod u12_real_harness;
pub mod visualizer_host;
pub mod workflow_host;
pub mod wedding_host;
pub mod wedding_output;

pub const DEFAULT_FALLBACK_WIDTH: u32 = 1344;
pub const DEFAULT_FALLBACK_HEIGHT: u32 = 768;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct CanvasSpec {
    pub width: u32,
    pub height: u32,
}

impl Default for CanvasSpec {
    fn default() -> Self {
        Self {
            width: DEFAULT_FALLBACK_WIDTH,
            height: DEFAULT_FALLBACK_HEIGHT,
        }
    }
}

pub fn project_canvas(project: &Project) -> CanvasSpec {
    let seq = &project.timeline.sequence;
    CanvasSpec {
        width: seq.width.max(16),
        height: seq.height.max(16),
    }
}

pub fn fps_to_f64(fps: Fps) -> f64 {
    let den = (fps.den.max(1)) as f64;
    let num = (fps.num.max(1)) as f64;
    (num / den).max(1.0)
}

pub fn frames_to_seconds(frames: i64, fps: Fps) -> f64 {
    (frames.max(0) as f64) / fps_to_f64(fps)
}

pub fn format_timecode(frame: i64, fps: Fps) -> String {
    let clamped = frame.max(0);
    let rounded_fps = fps_to_f64(fps).round().max(1.0) as i64;
    let ff = clamped % rounded_fps;
    let total_secs = clamped / rounded_fps;
    let ss = total_secs % 60;
    let mm = (total_secs / 60) % 60;
    let hh = total_secs / 3600;
    format!("F:{clamped:05} | {hh:02}:{mm:02}:{ss:02}:{ff:02}")
}

/// Computes integer aspect-preserving `[x, y, w, h]` inside `(canvas_w, canvas_h)`
/// for letterbox/pillarbox composition without distortion.
pub fn compute_fit_rect(src_w: u32, src_h: u32, canvas_w: u32, canvas_h: u32) -> [u32; 4] {
    if src_w == 0 || src_h == 0 || canvas_w == 0 || canvas_h == 0 {
        return [0, 0, canvas_w.max(1), canvas_h.max(1)];
    }
    let src_aspect = (src_w as f64) / (src_h as f64);
    let dst_aspect = (canvas_w as f64) / (canvas_h as f64);
    if (src_aspect - dst_aspect).abs() < 1e-4 {
        return [0, 0, canvas_w, canvas_h];
    }
    if src_aspect > dst_aspect {
        let fit_w = canvas_w;
        let fit_h = (((canvas_w as f64) / src_aspect).round() as u32).clamp(1, canvas_h);
        let y = (canvas_h.saturating_sub(fit_h)) / 2;
        [0, y, fit_w, fit_h]
    } else {
        let fit_h = canvas_h;
        let fit_w = (((canvas_h as f64) * src_aspect).round() as u32).clamp(1, canvas_w);
        let x = (canvas_w.saturating_sub(fit_w)) / 2;
        [x, 0, fit_w, fit_h]
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DisplayInfo {
    pub name: String,
    pub physical_resolution: String,
    pub ui_looks_like: String,
    pub refresh_hz: f64,
    pub backing_scale: f64,
    pub main_display: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PoolAssetEntry {
    pub asset_id: String,
    pub role: String,
    pub keywords: Vec<String>,
    pub rgb: [u8; 3],
    pub proxy_rel_path: String,
    pub proxy_sha256: String,
    pub wfpeaks_rel_path: String,
    pub wfidx_rel_path: String,
    pub wfpeaks_sha256: String,
    pub width: u32,
    pub height: u32,
    pub nb_frames: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProxyBinding {
    pub asset_id: String,
    pub source_asset_id: String,
    pub proxy_rel_path: String,
    pub proxy_sha256: String,
    pub width: u32,
    pub height: u32,
    pub nb_frames: i64,
    pub wfpeaks_rel_path: Option<String>,
    pub wfidx_rel_path: Option<String>,
    pub wfpeaks_sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackWindowSpec {
    pub start_frame: i64,
    pub end_frame_exclusive: i64,
    pub fps_num: u32,
    pub fps_den: u32,
    pub cut_boundary_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackManifest {
    pub schema: String,
    pub seed: u64,
    pub u05_cache_root: String,
    pub pool500_catalog_rel_path: String,
    pub pool500_catalog_sha256: String,
    pub pool500_count: usize,
    pub tl400_project_rel_path: String,
    pub tl400_project_sha256: String,
    pub tl400_cuts: usize,
    pub tl400_total_frames: i64,
    pub tl500_project_rel_path: String,
    pub tl500_project_sha256: String,
    pub tl500_cuts: usize,
    pub tl500_total_frames: i64,
    pub master_wav_60s_rel_path: String,
    pub master_wav_60s_sha256: String,
    pub playback_window: PlaybackWindowSpec,
    #[serde(default)]
    pub scrub_sequence_120: Vec<i64>,
    #[serde(default)]
    pub pool500_sample_indices_50: Vec<usize>,
    #[serde(default)]
    pub proxy_bindings: Vec<ProxyBinding>,
    pub canonical_sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TelemetryMetrics {
    pub total_ms: Option<f64>,
    pub ui_input_to_ipc_ms: Option<f64>,
    pub ipc_roundtrip_ms: Option<f64>,
    pub engine_core_ms: Option<f64>,
    pub decode_ms: Option<f64>,
    pub surface_present_ms: Option<f64>,
    pub dropped_frame: Option<bool>,
    pub warmup_dropped: Option<bool>,
    pub audio_underrun: Option<bool>,
    pub av_drift_ms: Option<f64>,
    pub dom_nodes_count: Option<usize>,
    pub stale_rejected: Option<bool>,
    pub extra: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelemetryRecord {
    pub schema: String,
    pub mode: String,
    pub surface_mode: String,
    pub seq: u64,
    pub event_kind: String,
    pub playhead_frame: i64,
    pub metrics: TelemetryMetrics,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rational_fps_and_timecode_work_across_rates() {
        let fps30 = Fps { num: 30, den: 1 };
        assert_eq!(format_timecode(9015, fps30), "F:09015 | 00:05:00:15");
        let fps24 = Fps { num: 24, den: 1 };
        assert_eq!(format_timecode(240, fps24), "F:00240 | 00:00:10:00");
        let fps_ntsc = Fps {
            num: 30000,
            den: 1001,
        };
        assert!((frames_to_seconds(300, fps_ntsc) - 10.01).abs() < 1e-6);
    }

    #[test]
    fn fit_rect_preserves_aspect_for_landscape_and_shorts_portrait() {
        // Exact 1344x768 inside 1344x768 -> full rect
        assert_eq!(compute_fit_rect(1344, 768, 1344, 768), [0, 0, 1344, 768]);
        // 16:9 / 1344x768 inside 1080x1920 vertical Shorts canvas -> letterboxed vertically
        let letterbox = compute_fit_rect(1344, 768, 1080, 1920);
        assert_eq!(letterbox[0], 0);
        assert_eq!(letterbox[2], 1080);
        assert!(letterbox[1] > 0 && letterbox[3] < 1920);
        // 9:16 portrait source inside 1344x768 landscape canvas -> pillarboxed horizontally
        let pillarbox = compute_fit_rect(1080, 1920, 1344, 768);
        assert_eq!(pillarbox[1], 0);
        assert_eq!(pillarbox[3], 768);
        assert!(pillarbox[0] > 0 && pillarbox[2] < 1344);
    }
}
