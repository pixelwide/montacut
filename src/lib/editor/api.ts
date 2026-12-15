import type {
  BootstrapResp,
  EditOutcomeResp,
  FourStateHashes,
  ImpactPlan,
  JsonProject,
  PendingHumanCheckItem,
  PreRenderStatusDto,
  SessionViewState,
} from './types';

async function postJson<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? '{}' : JSON.stringify(body),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`${url} (${res.status}): ${txt}`);
  }
  return (await res.json()) as T;
}

export async function fetchBootstrap(): Promise<BootstrapResp> {
  const res = await fetch('/api/bootstrap', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`/api/bootstrap (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as BootstrapResp;
}

export function openProjectPath(path: string): Promise<BootstrapResp> {
  return postJson('/api/project/open', { path });
}

export function loadSpecimen(kind: 'mv_v0' | 'shorts_v0' | 'tl400' | 'tl500'): Promise<BootstrapResp> {
  return postJson('/api/project/load_specimen', { kind });
}

export function saveProjectSnapshot(): Promise<{
  ok: boolean;
  generation: number;
  snapshot_path: string;
  dirty: boolean;
}> {
  return postJson('/api/project/save');
}

export function sendViewIntent(payload: {
  intent?: unknown;
  seek_frame?: number;
  epoch?: number;
}): Promise<{ ok: boolean; stale_rejected: boolean; view_state: SessionViewState | null }> {
  return postJson('/api/session/intent', payload);
}

export function previewManualImpact(cmd: unknown): Promise<ImpactPlan> {
  return postJson('/api/session/preview_impact', cmd);
}

export function commitManualCommand(cmd: unknown): Promise<EditOutcomeResp> {
  return postJson('/api/session/edit', cmd);
}

export function commitKeyboardIntent(intent: unknown): Promise<EditOutcomeResp> {
  return postJson('/api/session/keyboard', intent);
}

export function commitPointerIntent(intent: unknown): Promise<EditOutcomeResp> {
  return postJson('/api/session/pointer', intent);
}

export function commitUndo(): Promise<{
  changed: boolean;
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  pre_render_gate: PreRenderStatusDto;
}> {
  return postJson('/api/session/undo');
}

export function commitRedo(): Promise<{
  changed: boolean;
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  pre_render_gate: PreRenderStatusDto;
}> {
  return postJson('/api/session/redo');
}

export function selectPreviewBranch(
  branch_id: string | null
): Promise<{ ok: boolean; view_state: SessionViewState | null }> {
  return postJson('/api/session/branches/select', { branch_id });
}

export function relinkAsset(params: {
  asset_id: string;
  candidate_rel_path: string;
  dry_run: boolean;
}): Promise<{
  report: unknown;
  project: JsonProject;
  dirty: boolean;
  pre_render_gate: PreRenderStatusDto;
}> {
  return postJson('/api/relink', params);
}

export async function fetchWaveformLod(params: {
  asset_id: string;
  lod: 256 | 1024 | 4096;
  start_bin: number;
  count: number;
}): Promise<{ asset_id: string; lod: number; start_bin: number; bins: Array<[number, number]> }> {
  const qs = new URLSearchParams({
    asset_id: params.asset_id,
    lod: String(params.lod),
    start_bin: String(params.start_bin),
    count: String(params.count),
  });
  const res = await fetch(`/api/waveform?${qs.toString()}`, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`/api/waveform (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as {
    asset_id: string;
    lod: number;
    start_bin: number;
    bins: Array<[number, number]>;
  };
}

export function saveKeymapDoc(doc: unknown): Promise<{ ok: boolean }> {
  return postJson('/api/keymap', doc);
}

export function presentPreviewFrame(params: {
  timeline_frame: number;
  epoch?: number;
  use_cache?: boolean;
  show_safe_area?: boolean;
  show_timecode?: boolean;
  show_subtitles?: boolean;
}): Promise<{
  ok: boolean;
  stale_rejected: boolean;
  decode_ms: number;
  surface_present_ms: number;
  cache_hit: boolean;
  width: number;
  height: number;
}> {
  return postJson('/api/detached/present_frame', params);
}

export function controlPlayback(params: {
  action: 'play' | 'pause' | 'stop' | 'toggle';
  start_frame?: number;
  rate?: number;
  duration_frames?: number;
}): Promise<{ ok: boolean }> {
  return postJson('/api/detached/playback', params);
}

export function toggleDetachedWindow(visible: boolean): Promise<{
  ok: boolean;
  detached_visible: boolean;
  focus_ok: boolean;
  reopen_ms: number | null;
}> {
  return postJson('/api/detached/toggle', { visible });
}

export function sendWindowAction(
  action:
    | 'focus'
    | 'focus_main'
    | 'resize'
    | 'fullscreen'
    | 'restore'
    | 'hide_detached'
    | 'reopen_detached'
    | 'scale_probe'
    | 'monitor_info'
): Promise<{
  ok: boolean;
  width: number;
  height: number;
  scale_factor: number;
  fullscreen: boolean;
  detached_visible: boolean;
  focus_ok: boolean;
  reopen_ms: number | null;
  detail: string;
}> {
  return postJson('/api/host_window', { action });
}

export interface DetachedWsTick {
  kind: 'playback_tick' | 'playback_done' | 'detached_visibility' | 'detached_keydown';
  playhead_frame?: number;
  frames_rendered?: number;
  audio_clock_ms?: number;
  av_drift_ms?: number;
  surface_present_ms?: number;
  decode_ms?: number;
  cache_hit?: boolean;
  dropped_frame?: boolean;
  warmup_dropped?: boolean;
  audio_underrun?: boolean;
  playback_rate?: number;
  detached_visible?: boolean;
  code?: string;
  shift?: boolean;
  ctrl?: boolean;
  meta?: boolean;
  alt?: boolean;
}

export function connectDetachedWs(onMessage: (tick: DetachedWsTick) => void): () => void {
  if (typeof WebSocket === 'undefined' || typeof window === 'undefined') {
    return () => {};
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${window.location.host}/ws/detached`);
  ws.onmessage = (ev) => {
    try {
      const data = JSON.parse(String(ev.data)) as DetachedWsTick;
      onMessage(data);
    } catch {
      // ignore malformed tick
    }
  };
  return () => {
    try {
      ws.close();
    } catch {
      // ignore
    }
  };
}

export type HumanCheckRow = PendingHumanCheckItem;

export async function reopenProjectStore(): Promise<import('./types').ReopenReportDto> {
  return postJson('/api/project/reopen_store', {});
}

export async function runCoreParitySuite(): Promise<import('./types').ParitySuiteReport> {
  return postJson('/api/u07/run_core_parity', {});
}

export async function writeU07Artifact(params: {
  rel_path: string;
  content: string;
  append?: boolean;
}): Promise<{ ok: boolean; path: string; bytes: number }> {
  return postJson('/api/u07/write_artifact', params);
}

export async function captureDetachedPng(params: {
  filename: string;
  timeline_frame?: number;
}): Promise<{
  ok: boolean;
  path: string;
  width: number;
  height: number;
  source: string;
  max_channel_diff_vs_ref: number | null;
}> {
  return postJson('/api/u07/capture_detached_png', params);
}

export async function exportHumanCheckPackage(params: {
  items: PendingHumanCheckItem[];
  notes?: string;
  filename?: string;
}): Promise<{
  ok: boolean;
  json_path: string;
  markdown_path: string;
  overall_status: string;
}> {
  return postJson('/api/u07/export_human_check', params);
}

export async function fetchSysMetrics(): Promise<{ rss_mb: number; cpu_pct: number }> {
  const res = await fetch('/api/sys_metrics');
  if (!res.ok) {
    throw new Error(`/api/sys_metrics failed (${res.status})`);
  }
  return res.json();
}

export async function postHeartbeat(status: string): Promise<{ ok: boolean }> {
  return postJson('/api/heartbeat', { status });
}

export async function postAutorunDone(): Promise<{ ok: boolean }> {
  return postJson('/api/autorun_done', {});
}

export async function triggerLocalRender(
  req: import('./types').LocalRenderRequest,
): Promise<{ status: number; data: import('./types').LocalRenderResponse }> {
  const res = await fetch('/api/render/local', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = (await res.json()) as import('./types').LocalRenderResponse;
  return { status: res.status, data };
}

export async function fetchRenderStatus(): Promise<import('./types').RenderJobStatusDto> {
  const res = await fetch('/api/render/status');
  if (!res.ok) {
    throw new Error(`/api/render/status failed (${res.status})`);
  }
  return res.json();
}

export async function verifyRenderPair(params: {
  run_a_mp4: string;
  run_a_wav: string;
  run_b_mp4: string;
  run_b_wav: string;
  compare_mode?: string;
  master_wav?: string;
}): Promise<unknown> {
  return postJson('/api/render/verify', params);
}

export async function runU08ChorusE2e(params?: {
  copy_root?: string;
  out_dir?: string;
}): Promise<import('./types').U08ChorusE2eReport> {
  return postJson('/api/u08/run_chorus_e2e', params ?? {});
}

export async function exportU08HumanCheckPackage(params: {
  items: PendingHumanCheckItem[];
  notes?: string;
  filename?: string;
}): Promise<{
  ok: boolean;
  json_path: string;
  markdown_path: string;
  overall_status: string;
}> {
  return postJson('/api/u08/export_human_check', params);
}

export function setShortsTransform(params: {
  clip_id: string;
  transform: import('./types').JsonTransform;
}): Promise<EditOutcomeResp> {
  return postJson('/api/shorts/transform', params);
}

export function setShortsAudioMix(params: {
  clip_id: string;
  gain_milli_db: number;
  muted: boolean;
  fade_in_frames: number;
  fade_out_frames: number;
}): Promise<EditOutcomeResp> {
  return postJson('/api/shorts/audio-mix', params);
}

export function checkShortsSubtitle(params: {
  text: string;
  width?: number;
  height?: number;
}): Promise<import('./types').SubtitleCheckMetrics> {
  return postJson('/api/shorts/subtitle-check', params);
}

export async function runU11ShortsE2e(params?: {
  work_root?: string;
  out_dir?: string;
}): Promise<unknown> {
  return postJson('/api/u11/run_shorts_e2e', params ?? {});
}

export async function exportU11HumanCheckPackage(params: {
  items: PendingHumanCheckItem[];
  notes?: string;
  filename?: string;
}): Promise<{
  ok: boolean;
  json_path: string;
  markdown_path: string;
  overall_status: string;
}> {
  return postJson('/api/u11/export_human_check', params);
}

export async function exportU12HumanCheckPackage(params: {
  items: PendingHumanCheckItem[];
  notes?: string;
  filename?: string;
}): Promise<{
  ok: boolean;
  json_path: string;
  markdown_path: string;
  overall_status: string;
  total_count?: number;
}> {
  return postJson('/api/u12/export_human_check', params);
}

export async function fetchU12Level2Matrix(): Promise<
  import('./u12Level2').Level2MatrixResponse
> {
  const res = await fetch('/api/u12/level2_matrix');
  if (!res.ok) {
    throw new Error(await res.text());
  }
  return res.json();
}

export async function fetchReviewState(): Promise<import('./types').ReviewStateDto> {
  const res = await fetch('/api/review/state');
  if (!res.ok) {
    throw new Error(await res.text());
  }
  return res.json();
}

export function loadReviewPack(params?: {
  pack_json?: unknown;
  path?: string;
  normalize_initial?: boolean;
}): Promise<import('./types').ReviewStateDto> {
  return postJson('/api/review/load_pack', params ?? {});
}

export function solveReviewCandidates(params?: {
  intent?: import('./types').EditIntentDto;
  allowed_ranges?: import('./types').JsonTimeRange[];
  prompt_summary?: string;
  ruleset_path?: string;
  master_wav_path?: string;
  node_budget?: number;
}): Promise<import('./types').SolveReviewResponse> {
  return postJson('/api/review/solve', params ?? {});
}

export function previewReviewDiff(params: {
  branch_id: string;
  selected_bundle_ids: string[];
  explicit_flash_confirm_ranges?: import('./types').JsonTimeRange[];
}): Promise<import('./types').ReviewDiffResponse> {
  return postJson('/api/review/preview_diff', params);
}

export function setBundleDecision(params: {
  branch_id: string;
  bundle_id: string;
  decision: import('./types').ReviewDecision;
}): Promise<import('./types').ReviewStateDto> {
  return postJson('/api/review/decision', params);
}

export function rejectReviewBranch(params: {
  branch_id: string;
  reason?: string;
}): Promise<import('./types').ReviewStateDto> {
  return postJson('/api/review/reject_branch', params);
}

export function applyReviewBundles(params: {
  branch_id: string;
  selected_bundle_ids: string[];
  explicit_flash_confirm_ranges?: import('./types').JsonTimeRange[];
  payload_hash?: string;
  idempotency_key?: string;
  request_id?: string;
  mark_unselected_rejected?: boolean;
}): Promise<import('./types').ReviewApplyHttpResp> {
  return postJson('/api/review/apply', params);
}

export function recompareReview(params?: {
  stale_branch_id?: string;
  allowed_ranges?: import('./types').JsonTimeRange[];
  ruleset_path?: string;
  master_wav_path?: string;
  node_budget?: number;
}): Promise<import('./types').SolveReviewResponse> {
  return postJson('/api/review/recompare', params ?? {});
}

export function runU10ReviewE2e(params?: {
  work_root?: string;
  out_dir?: string;
}): Promise<unknown> {
  return postJson('/api/u10/run_e2e', params ?? {});
}

export async function exportU10HumanCheckPackage(params: {
  items: PendingHumanCheckItem[];
  notes?: string;
  filename?: string;
}): Promise<{
  ok: boolean;
  json_path: string;
  markdown_path: string;
  overall_status: string;
}> {
  return postJson('/api/u10/export_human_check', params);
}
