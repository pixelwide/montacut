export interface PlaybackWindowSpec {
  start_frame: number;
  end_frame_exclusive: number;
  fps_num: number;
  fps_den: number;
  cut_boundary_count: number;
}

export interface PoolAssetEntry {
  asset_id: string;
  role: string;
  keywords: string[];
  rgb: [number, number, number];
  proxy_rel_path: string;
  proxy_sha256: string;
  wfpeaks_rel_path: string;
  wfidx_rel_path: string;
  wfpeaks_sha256: string;
  width: number;
  height: number;
  nb_frames: number;
}

export interface ProxyBinding {
  asset_id: string;
  source_asset_id: string;
  proxy_rel_path: string;
  proxy_sha256: string;
  width: number;
  height: number;
  nb_frames: number;
  wfpeaks_rel_path: string | null;
  wfidx_rel_path: string | null;
  wfpeaks_sha256: string | null;
}

export interface ParityTarget {
  index: number;
  timeline_frame: number;
  clip_id: string;
  v1_asset_id: string;
  v1_proxy_asset_id: string;
  v1_source_frame: number;
  v2_asset_id: string | null;
  v2_proxy_asset_id: string | null;
  v2_source_frame: number | null;
  ref_png_rel_path: string;
  ref_png_sha256: string;
  expected_timecode: string;
  subtitle_text: string;
}

export interface PlaybackManifest {
  schema: string;
  seed: number;
  u05_cache_root: string;
  pool500_catalog_rel_path: string;
  pool500_catalog_sha256: string;
  pool500_count: number;
  tl400_project_rel_path: string;
  tl400_project_sha256: string;
  tl400_cuts: number;
  tl400_total_frames: number;
  tl500_project_rel_path: string;
  tl500_project_sha256: string;
  tl500_cuts: number;
  tl500_total_frames: number;
  master_wav_60s_rel_path: string;
  master_wav_60s_sha256: string;
  playback_window: PlaybackWindowSpec;
  scrub_sequence_120: number[];
  pool500_sample_indices_50: number[];
  proxy_bindings: ProxyBinding[];
  parity_targets: ParityTarget[];
  canonical_sha256: string;
}

export interface BootstrapResponse {
  combo_id: string;
  surface_mode: 'embedded' | 'detached';
  timeline_renderer: 'canvas' | 'dom';
  autorun: string;
  cold_runs: number;
  warm_runs: number;
  manifest: PlaybackManifest;
  machine_profile: Record<string, unknown> | null;
}

export interface ClipView {
  id: string;
  track_id: string;
  asset_id: string;
  proxy_asset_id: string;
  proxy_media_url: string;
  start_frame: number;
  duration_frames: number;
  src_start_frame: number;
  lock: string;
  ai_guard: boolean;
}

export interface TrackView {
  id: string;
  name: string;
  kind: string;
  order: number;
}

export interface BeatView {
  frame: number;
  kind: string;
}

export interface ProjectViewData {
  load_id: string;
  engine_core_ms: number;
  total_frames: number;
  fps_num: number;
  fps_den: number;
  tracks: TrackView[];
  clips: ClipView[];
  beats: BeatView[];
  playhead_frame: number;
  selected_clip_ids: string[];
}

export interface WaveformData {
  asset_id: string;
  lod: number;
  peaks_i16: number[];
  bins: number;
  load_ms: number;
}

export interface TelemetryRecord {
  schema: 'u06.telemetry.v1';
  combo_id: string;
  surface_mode: string;
  timeline_renderer: string;
  load_id: string;
  scenario_id: string;
  cache_state: string;
  run_idx: number;
  seq: number;
  event_kind: string;
  playhead_frame: number;
  zoom_px_per_sec: number;
  wf_lod: number;
  metrics: {
    total_ms?: number | null;
    ui_input_to_ipc_ms?: number | null;
    ipc_roundtrip_ms?: number | null;
    engine_core_ms?: number | null;
    surface_paint_ms?: number | null;
    ui_overhead_ms?: number | null;
    surface_present_ms?: number | null;
    sync_ipc_ms?: number | null;
    decode_ms?: number | null;
    dropped_frame?: boolean | null;
    warmup_dropped?: boolean | null;
    coalesced_frames?: number | null;
    audio_underrun?: boolean | null;
    av_drift_ms?: number | null;
    rss_mb?: number | null;
    cpu_pct?: number | null;
    note?: string | null;
  };
  assertions: {
    focus_restored?: boolean | null;
    position_error_frames?: number | null;
    layout_drift_px?: number | null;
    zorder_ok?: boolean | null;
    cancel_residual?: boolean | null;
    ime_leaked?: boolean | null;
    frame_id_mismatch?: boolean | null;
    stale_epoch_rejected?: boolean | null;
    missed_input?: boolean | null;
  };
}

export interface PlaybackFrameEvent {
  frame: number;
  decodeMs: number;
  presentMs: number;
  dropped: boolean;
  warmupDropped: boolean;
  cutBoundary: boolean;
  avDriftMs: number;
  audioUnderrun: boolean;
}

export function selectLodForZoom(pxPerSec: number): 256 | 1024 | 4096 {
  if (pxPerSec < 20) return 4096;
  if (pxPerSec < 100) return 1024;
  return 256;
}

export function formatTimecode30(frame: number): string {
  const f = Math.max(0, Math.floor(frame));
  const ff = f % 30;
  const totalSec = Math.floor(f / 30);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad5 = (n: number) => String(n).padStart(5, '0');
  return `F:${pad5(f)} | ${pad2(hh)}:${pad2(mm)}:${pad2(ss)}:${pad2(ff)}`;
}
