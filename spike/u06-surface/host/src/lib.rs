use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::Read;
use std::path::Path;

pub mod analyze;
pub mod audio_out;
pub mod decoder;
pub mod metal_preview;
pub mod overlay;
pub mod prepare;
pub mod server;

pub const TELEMETRY_SCHEMA: &str = "u06.telemetry.v1";
pub const MANIFEST_SCHEMA: &str = "u06.manifest.v1";
pub const NORMALIZED_W: u32 = 1344;
pub const NORMALIZED_H: u32 = 768;
pub const SUBTITLE_TEST_TEXT: &str = "가나다라 후렴 컷 동기 테스트 01";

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
pub struct MachineProfile {
    pub generated_utc: String,
    pub repo_head_sha: String,
    pub os_name: String,
    pub os_version: String,
    pub os_build: String,
    pub kernel_arch: String,
    pub model_id: String,
    pub cpu_physical: u32,
    pub cpu_perf: u32,
    pub cpu_eff: u32,
    pub ram_bytes: u64,
    pub gpu_cores: u32,
    pub metal_support: String,
    pub displays: Vec<DisplayInfo>,
    pub rustc_version: String,
    pub node_version: String,
    pub ffmpeg_version: String,
    pub cargo_tauri_version: String,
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
pub struct ParityTarget {
    pub index: usize,
    pub timeline_frame: i64,
    pub clip_id: String,
    pub v1_asset_id: String,
    pub v1_proxy_asset_id: String,
    pub v1_source_frame: i64,
    pub v2_asset_id: Option<String>,
    pub v2_proxy_asset_id: Option<String>,
    pub v2_source_frame: Option<i64>,
    pub ref_png_rel_path: String,
    pub ref_png_sha256: String,
    pub expected_timecode: String,
    pub subtitle_text: String,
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
    pub scrub_sequence_120: Vec<i64>,
    pub pool500_sample_indices_50: Vec<usize>,
    pub proxy_bindings: Vec<ProxyBinding>,
    pub parity_targets: Vec<ParityTarget>,
    pub canonical_sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TelemetryMetrics {
    pub total_ms: Option<f64>,
    pub ui_input_to_ipc_ms: Option<f64>,
    pub ipc_roundtrip_ms: Option<f64>,
    pub engine_core_ms: Option<f64>,
    pub surface_paint_ms: Option<f64>,
    pub ui_overhead_ms: Option<f64>,
    pub surface_present_ms: Option<f64>,
    pub sync_ipc_ms: Option<f64>,
    pub decode_ms: Option<f64>,
    pub dropped_frame: Option<bool>,
    pub warmup_dropped: Option<bool>,
    pub coalesced_frames: Option<u32>,
    pub audio_underrun: Option<bool>,
    pub av_drift_ms: Option<f64>,
    pub rss_mb: Option<f64>,
    pub cpu_pct: Option<f64>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TelemetryAssertions {
    pub focus_restored: Option<bool>,
    pub position_error_frames: Option<i64>,
    pub layout_drift_px: Option<f64>,
    pub zorder_ok: Option<bool>,
    pub cancel_residual: Option<bool>,
    pub ime_leaked: Option<bool>,
    pub frame_id_mismatch: Option<bool>,
    pub stale_epoch_rejected: Option<bool>,
    pub missed_input: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelemetryRecord {
    pub schema: String,
    pub combo_id: String,
    pub surface_mode: String,
    pub timeline_renderer: String,
    pub load_id: String,
    pub scenario_id: String,
    pub cache_state: String,
    pub run_idx: u32,
    pub seq: u64,
    pub event_kind: String,
    pub playhead_frame: i64,
    pub zoom_px_per_sec: f64,
    pub wf_lod: u32,
    pub metrics: TelemetryMetrics,
    pub assertions: TelemetryAssertions,
}

pub fn sha256_bytes(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    format!("sha256:{digest:x}")
}

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut f = File::open(path).map_err(|e| format!("open {}: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = f
            .read(&mut buf)
            .map_err(|e| format!("read {}: {e}", path.display()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    Ok(format!("sha256:{digest:x}"))
}

/// Nearest-rank percentile `ceil(p * n)` on 1-based sorted ascending slice, no interpolation.
pub fn nearest_rank_percentile(sorted: &[f64], p: f64) -> Option<f64> {
    if sorted.is_empty() {
        return None;
    }
    let n = sorted.len();
    let rank = ((p * (n as f64)).ceil() as usize).clamp(1, n);
    Some(sorted[rank - 1])
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PercentileStats {
    pub n: usize,
    pub p50: Option<f64>,
    pub p95: Option<f64>,
    pub p99: Option<f64>,
    pub max: Option<f64>,
    pub small_sample_p95: bool,
    pub small_sample_p99: bool,
}

pub fn summarize_samples(values: &[f64]) -> PercentileStats {
    if values.is_empty() {
        return PercentileStats {
            n: 0,
            p50: None,
            p95: None,
            p99: None,
            max: None,
            small_sample_p95: true,
            small_sample_p99: true,
        };
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let n = sorted.len();
    PercentileStats {
        n,
        p50: nearest_rank_percentile(&sorted, 0.50),
        p95: nearest_rank_percentile(&sorted, 0.95),
        p99: nearest_rank_percentile(&sorted, 0.99),
        max: sorted.last().copied(),
        small_sample_p95: n < 20,
        small_sample_p99: n < 100,
    }
}

pub fn format_timecode_30fps(frame: i64) -> String {
    let f_clamped = frame.max(0);
    let ff = f_clamped % 30;
    let total_secs = f_clamped / 30;
    let ss = total_secs % 60;
    let mm = (total_secs / 60) % 60;
    let hh = total_secs / 3600;
    format!("F:{f_clamped:05} | {hh:02}:{mm:02}:{ss:02}:{ff:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nearest_rank_matches_spec() {
        let vals = [10.0, 20.0, 30.0, 40.0, 50.0, 60.0, 70.0, 80.0, 90.0, 100.0];
        let st = summarize_samples(&vals);
        assert_eq!(st.p50, Some(50.0));
        assert_eq!(st.p95, Some(100.0));
        assert_eq!(st.max, Some(100.0));
        assert!(st.small_sample_p95);
        assert!(st.small_sample_p99);
    }

    #[test]
    fn timecode_formats_deterministically() {
        assert_eq!(format_timecode_30fps(9000), "F:09000 | 00:05:00:00");
        assert_eq!(format_timecode_30fps(9015), "F:09015 | 00:05:00:15");
    }
}
