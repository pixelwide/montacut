import type { AlignPlan } from './audioAlign';
import {
  clampPreviewSplitRatio,
  normalizePreviewSplit,
  normalizePreviewSplitMode,
  previewSplitQuery,
  type PreviewSplitSettings,
} from './previewSplit';
import type {
  AssetPreviewInfo,
  EffectLayer,
  BootstrapResp,
  EditOutcomeResp,
  FourStateHashes,
  ImpactPlan,
  JsonMediaAsset,
  JsonProject,
  PendingHumanCheckItem,
  PreRenderStatusDto,
  ProxySettingsDto,
  ProxyStatusResp,
  SessionViewState,
} from './types';

async function postJson<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? '{}' : JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`${url} (${res.status}): ${txt}`);
  }
  return (await res.json()) as T;
}

export function buildPreviewPngUrl(params: {
  timelineFrame: number;
  showSafeArea?: boolean;
  showTimecode?: boolean;
  showSubtitles?: boolean;
  branch?: string | null;
  selQuery?: string;
  maxWidth?: number;
  maxHeight?: number;
  /** Project identity + revision; changing it forces an immediate frame refetch. */
  revision?: string | number | null;
  /** 미리보기 전/후 비교 분할(미리보기 전용, MP4 출력과 무관). */
  split?: PreviewSplitSettings;
  /** PT01 타이틀 레이어 합성 포함 여부(기본 true). UI 실시간 편집 미리보기에서는 false. */
  includeTitlePlate?: boolean;
}): string {
  const sel = params.selQuery ? `&sel=${encodeURIComponent(params.selQuery)}` : '';
  const size =
    (params.maxWidth && params.maxWidth > 0
      ? `&max_width=${Math.round(params.maxWidth)}`
      : '') +
    (params.maxHeight && params.maxHeight > 0
      ? `&max_height=${Math.round(params.maxHeight)}`
      : '');
  const rev =
    params.revision !== undefined && params.revision !== null && String(params.revision).length > 0
      ? `&rev=${encodeURIComponent(String(params.revision))}`
      : '';
  const split = params.split ? previewSplitQuery(params.split) : '';
  const includeTitlePlate = params.includeTitlePlate === undefined ? '' : `&include_title_plate=${params.includeTitlePlate}`;
  return `/api/preview/frame.png?timeline_frame=${Math.round(params.timelineFrame)}&show_safe_area=${params.showSafeArea ?? false}&show_timecode=${params.showTimecode ?? false}&show_subtitles=${params.showSubtitles ?? false}&branch=${encodeURIComponent(params.branch ?? '')}${sel}${size}${rev}${split}${includeTitlePlate}`;
}


// --- Montacut W1 workflow (생성→검수→편집 통합) ---
export interface WorkflowStateDto {
  version: number;
  kind: string;
  projectId?: string | null;
  stage: 'brief' | 'slate' | 'edit' | 'deliver';
  maxRegenerations: number;
  settings: Record<string, unknown>;
  cuts: Array<Record<string, unknown>>;
  queue: Array<Record<string, unknown>>;
  finalize: { done: boolean; by: string | null };
  deliver: { done: boolean; by: string | null; manifest?: unknown };
}

export interface WorkflowActionResp {
  ok: boolean;
  state: WorkflowStateDto;
  counts?: Record<string, unknown>;
  timelineSlots?: Array<Record<string, unknown>>;
  handoff?: Record<string, unknown>;
}

export async function fetchWorkflowState(): Promise<WorkflowActionResp> {
  const res = await fetch('/api/workflow/state', { cache: 'no-store' });
  if (!res.ok) throw new Error(`/api/workflow/state (${res.status}): ${await res.text()}`);
  return (await res.json()) as WorkflowActionResp;
}

export function postWorkflowAction(action: Record<string, unknown>): Promise<WorkflowActionResp> {
  return postJson<WorkflowActionResp>('/api/workflow/action', action);
}

export async function fetchWorkflowHandoff(): Promise<Record<string, unknown>> {
  const res = await fetch('/api/workflow/handoff', { cache: 'no-store' });
  if (!res.ok) throw new Error(`/api/workflow/handoff (${res.status}): ${await res.text()}`);
  return (await res.json()) as Record<string, unknown>;
}

// --- Montacut W2 wedding M1 recipe (mood lookbook · 141s skeleton · beat markers) ---
export interface WeddingStateDto {
  version: number;
  kind: string;
  projectId?: string | null;
  moodId: string;
  mood: Record<string, unknown>;
  specLock: Record<string, unknown>;
  fineTune: Record<string, number>;
  output: Record<string, unknown>;
  skeleton: Record<string, unknown>;
  slots: Array<Record<string, any>>;
  manifest?: Record<string, unknown> | null;
  audio?: Record<string, unknown> | null;
  fallbackPool: Array<Record<string, unknown>>;
  cards: Record<string, unknown>;
  beatMarkers: Array<Record<string, any>>;
  markerLegend: Array<Record<string, unknown>>;
  lastSnap?: Record<string, unknown> | null;
  w3Version?: number;
  grading?: Record<string, any>;
  typography?: Record<string, any>;
  gradeAppliedClipId?: string | null;
  w4Version?: number;
  w4?: Record<string, any>;
}

export interface WeddingActionResp {
  ok: boolean;
  state: WeddingStateDto;
  summary?: Record<string, unknown>;
  workflowCuts?: Array<Record<string, unknown>>;
  precheck?: Record<string, unknown>;
  w4?: Record<string, unknown>;
  report?: Record<string, unknown> | null;
  output?: Record<string, unknown> | null;
}

export async function fetchWeddingState(): Promise<WeddingActionResp> {
  const res = await fetch('/api/wedding/state', { cache: 'no-store' });
  if (!res.ok) throw new Error(`/api/wedding/state (${res.status}): ${await res.text()}`);
  return (await res.json()) as WeddingActionResp;
}

export function postWeddingAction(action: Record<string, unknown>): Promise<WeddingActionResp> {
  return postJson<WeddingActionResp>('/api/wedding/action', action);
}

// --- PT01 데이터 기반 타이틀 플레이트 (wedding.title.classic.v1) ---
export interface TitlePlateStateResp {
  ok: boolean;
  state: {
    version: number;
    kind: string;
    schema: string;
    activeId: string | null;
    plates: Array<Record<string, any>>;
  };
  templates: Array<Record<string, any>>;
  activeId: string | null;
  activePlate: Record<string, any> | null;
  layerEnabled: boolean;
  featureEnabled: boolean;
}

export async function fetchTitlePlateState(): Promise<TitlePlateStateResp> {
  const res = await fetch('/api/titleplate/state', { cache: 'no-store' });
  if (!res.ok) throw new Error(`/api/titleplate/state (${res.status}): ${await res.text()}`);
  return (await res.json()) as TitlePlateStateResp;
}

export function postTitlePlateAction(action: Record<string, unknown>): Promise<Record<string, any>> {
  return postJson<Record<string, any>>('/api/titleplate/action', action);
}

// --- FX02 standard .cube LUT API (same action/recipe shape as MCP tool `montacut.lut`) ---
export function fetchLutState(): Promise<Record<string, any>> {
  return fetch('/api/lut/state', { cache: 'no-store' }).then(async (res) => {
    if (!res.ok) throw new Error(`/api/lut/state (${res.status}): ${await res.text()}`);
    return (await res.json()) as Record<string, any>;
  });
}

export function postLutAction(action: Record<string, unknown>): Promise<Record<string, any>> {
  return postJson<Record<string, any>>('/api/lut/apply', action);
}

export function postLutRecipe(recipe: Record<string, unknown> | Array<Record<string, unknown>>): Promise<Record<string, any>> {
  return postJson<Record<string, any>>('/api/lut/recipe', recipe);
}

export function runTitlePlateRecipeApi(recipe: Record<string, unknown>): Promise<Record<string, any>> {
  return postJson<Record<string, any>>('/api/titleplate/recipe', recipe);
}

export function titlePlatePreviewUrl(params: {
  frame: number;
  width?: number;
  height?: number;
  revision?: string | number | null;
}): string {
  const w = params.width ? `&width=${Math.round(params.width)}` : '';
  const h = params.height ? `&height=${Math.round(params.height)}` : '';
  const rev = params.revision ? `&rev=${encodeURIComponent(String(params.revision))}` : '';
  return `/api/preview/frame.png?timeline_frame=${Math.round(params.frame)}&show_safe_area=false&show_timecode=false&show_subtitles=false&branch=&max_width=960&max_height=540${w}${h}${rev}`;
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

// --- Astra 순서 02: 작업 열기·저장·재개 화면 연결용 순수 헬퍼 ---

/** 열기/재개 전후 대조에 쓰는 프로젝트 요약 (개정·클립·잠금). */
export interface ProjectSummary {
  name: string;
  projectId: string;
  rev: number;
  clipCount: number;
  lockCount: number;
  dirty: boolean;
}

export function summarizeProject(boot: BootstrapResp): ProjectSummary {
  const p = boot.project;
  return {
    name: p.timeline.sequence.name?.trim() || p.project_id,
    projectId: p.project_id,
    rev: p.current_rev,
    clipCount: p.timeline.clips.length,
    lockCount: p.lock_table.length,
    dirty: boot.dirty,
  };
}

export interface ProjectCompareRow {
  label: string;
  before: string;
  after: string;
  changed: boolean;
}

/** 열기/재개 전후 개정·클립·잠금 대조 행. 같은 프로젝트 재개면 전부 불변이어야 한다. */
export function compareProjectSummaries(
  before: ProjectSummary,
  after: ProjectSummary
): ProjectCompareRow[] {
  const row = (label: string, b: string | number, a: string | number): ProjectCompareRow => ({
    label,
    before: String(b),
    after: String(a),
    changed: String(b) !== String(a),
  });
  return [
    row('프로젝트', before.name, after.name),
    row('개정(rev)', before.rev, after.rev),
    row('클립 수', before.clipCount, after.clipCount),
    row('잠금 수', before.lockCount, after.lockCount),
  ];
}

/** 경로 입력 사전 검증. 통과하면 null, 아니면 사용자에게 보여줄 사유. */
export function validateProjectPathInput(raw: string): string | null {
  const path = raw.trim();
  if (!path) return '프로젝트 JSON 파일 경로를 입력하세요.';
  if (/\.(mp4|mov|mkv|avi|webm|wav|mp3|m4a)$/i.test(path)) {
    return '영상·음원 파일은 열 수 없습니다. 몬타컷 프로젝트 JSON(.json) 경로를 입력하세요.';
  }
  if (!/\.json$/i.test(path)) {
    return '프로젝트 JSON(.json) 파일 경로여야 합니다.';
  }
  return null;
}

export type ProjectOpenErrorKind = 'not_found' | 'corrupt' | 'unsupported_schema' | 'other';

/** 서버 열기 오류를 사용자 사유로 분류한다. 원문은 상세로 함께 보여준다. */
export function classifyProjectOpenError(message: string): {
  kind: ProjectOpenErrorKind;
  headline: string;
} {
  const m = message.toLowerCase();
  if (
    m.includes('project_not_found') ||
    m.includes('no such file') ||
    m.includes('not found') ||
    m.includes('does not exist')
  ) {
    return { kind: 'not_found', headline: '파일을 찾을 수 없습니다. 경로를 확인하세요.' };
  }
  if (m.includes('schema_version_unsupported')) {
    return {
      kind: 'unsupported_schema',
      headline: '지원하지 않는 프로젝트 스키마 버전입니다.',
    };
  }
  if (
    m.includes('project_corrupt') ||
    m.includes('corrupt') ||
    m.includes('validation failed') ||
    m.includes('expected value') ||
    m.includes('trailing characters') ||
    m.includes('eof while parsing') ||
    m.includes('key must be a string')
  ) {
    return {
      kind: 'corrupt',
      headline: '프로젝트 파일이 손상됐거나 몬타컷 프로젝트 JSON이 아닙니다.',
    };
  }
  return { kind: 'other', headline: '프로젝트를 열지 못했습니다.' };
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

/** Track-area range selection recipe API (split/delete/copy/paste/batch/export). */
export function editRange(params: {
  range?: { start_frame?: number; end_frame?: number; start?: number; end?: number };
  start_frame?: number;
  end_frame?: number;
  operations: Array<Record<string, unknown>>;
  clipboard?: import('./types').RangeClipboardClip[] | null;
  paste_at_frame?: number;
  target_track_id?: string;
  multi_mouse?: Record<string, unknown> | null;
}): Promise<import('./types').RangeEditResp> {
  return postJson('/api/range/edit', params);
}

/** Drag-select / multi-selection edit recipe API (select/move/delete/toggle/duplicate). */
export function editSelection(params: {
  operations: Array<Record<string, unknown>>;
  selected_clip_ids?: string[];
  multi_mouse?: Record<string, unknown> | null;
}): Promise<{
  ok: boolean;
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  pre_render_gate: PreRenderStatusDto;
  applied: string[];
  selected_clip_ids: string[];
  new_clip_ids: string[];
  multi_mouse?: import('./types').MultiMousePlanDto | null;
}> {
  return postJson('/api/selection/edit', params);
}

/** Clip audio detach / reattach recipe API (detach/reattach/list). */
export function editAudioDetach(params: {
  operations: Array<Record<string, unknown>>;
  selected_clip_ids?: string[];
  multi_mouse?: Record<string, unknown> | null;
}): Promise<{
  ok: boolean;
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  pre_render_gate: PreRenderStatusDto;
  applied: string[];
  selected_clip_ids: string[];
  new_clip_ids: string[];
  removed_clip_ids: string[];
  pairs: Array<{
    original_clip_id: string;
    audio_clip_id: string;
    original_track_id: string;
    audio_track_id: string;
    aligned: boolean;
  }>;
  multi_mouse?: import('./types').MultiMousePlanDto | null;
}> {
  return postJson('/api/audio/detach', params);
}

/** Track solo/mute control recipe API (mute/unmute/solo/unsolo/toggle/set). */
export function editTrackControls(params: {
  operations: Array<Record<string, unknown>>;
}): Promise<{
  ok: boolean;
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  pre_render_gate: PreRenderStatusDto;
  applied: string[];
  track_output_state: Array<{
    track_id: string;
    kind: string;
    muted: boolean;
    solo: boolean;
    export_enabled: boolean;
    output_active: boolean;
  }>;
}> {
  return postJson('/api/tracks/control', params);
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

export interface ImportMediaReject {
  path: string;
  reason: string;
}

export interface ImportMediaResp {
  ok: boolean;
  assets: JsonMediaAsset[];
  rejected: ImportMediaReject[];
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  pre_render_gate: PreRenderStatusDto;
}

/** Media pool asset preview metadata (resolution/duration/audio + preview/thumbnail URLs). */
export async function fetchAssetPreviewInfo(assetId: string): Promise<AssetPreviewInfo> {
  const qs = new URLSearchParams({ asset_id: assetId });
  const res = await fetch(`/api/media/preview_info?${qs.toString()}`, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`/api/media/preview_info (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as AssetPreviewInfo;
}

/** External file drop/import path (uses the existing ingest + AddAsset command pipeline). */
export function importMediaFiles(paths: string[]): Promise<ImportMediaResp> {
  return postJson('/api/media/import', { paths });
}

/** Native OS file picker (desktop host) feeding the same import pipeline. */
export function importMediaDialog(): Promise<ImportMediaResp> {
  return postJson('/api/media/import_dialog', {});
}

export function relinkAsset(params: {
  asset_id: string;
  candidate_rel_path: string;
  dry_run: boolean;
  /** Explicit opt-in to refresh a stale project JSON hash/stream_timebase from the actual file. */
  accept_hash_mismatch?: boolean;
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

export interface SoundAlignAnalyzeClip {
  clip_id: string;
  envelope: number[];
  locked: boolean;
  current_start_frame: number | null;
  start_bin: number;
  count: number;
}

export interface SoundAlignAnalyzeResp {
  ok: boolean;
  hop_sec: number;
  fps: number;
  sample_rate: number;
  lod: number;
  main_clip_id: string;
  main_track_index: number;
  master_envelope: number[];
  clips: SoundAlignAnalyzeClip[];
  plan: AlignPlan;
}

export function analyzeSoundAlign(params: {
  clip_ids: string[];
  main_track_index?: number;
}): Promise<SoundAlignAnalyzeResp> {
  return postJson('/api/sound_align/analyze', {
    clip_ids: params.clip_ids,
    main_track_index: params.main_track_index ?? 0,
  });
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

export async function controlPlayback(params: {
  action: 'play' | 'pause' | 'stop' | 'toggle';
  start_frame?: number;
  rate?: number;
  duration_frames?: number;
}): Promise<{ ok: boolean }> {
  // Never let a stuck host request freeze the transport UI forever.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    return await postJson('/api/detached/playback', params, controller.signal);
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error('재생 API 응답 시간 초과 (5초)');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function toggleDetachedWindow(visible: boolean): Promise<{
  ok: boolean;
  surface_mode?: string;
  detached_visible: boolean;
  focus_ok: boolean;
  reopen_ms: number | null;
}> {
  return postJson('/api/detached/toggle', { visible });
}

export interface PreviewSplitResp {
  ok: boolean;
  split_mode: string;
  split_ratio: number;
  preview_only: boolean;
}

/** 미리보기 비교 분할의 현재 상태(미리보기 전용). off면 mode='off'. */
export async function fetchPreviewSplitState(): Promise<PreviewSplitResp> {
  const res = await fetch('/api/preview/split', { cache: 'no-store' });
  if (!res.ok) throw new Error(`/api/preview/split (${res.status}): ${await res.text()}`);
  return (await res.json()) as PreviewSplitResp;
}

/**
 * 미리보기 비교 분할 모드 설정 (미리보기 전용 · AI 레시피/자동화용).
 * `mode: 'off'`로 끄고, `ratio`는 분할선 위치(0..1)다. MP4 출력에는 반영되지 않는다.
 * 부분 요청은 생략한 필드를 보내지 않아 서버가 현재 값을 유지하게 한다.
 */
export function setPreviewSplit(split: Partial<PreviewSplitSettings>): Promise<PreviewSplitResp> {
  const body: Record<string, unknown> = {};
  if (split?.mode !== undefined) body.mode = normalizePreviewSplitMode(split.mode);
  if (split?.ratio !== undefined) body.ratio = clampPreviewSplitRatio(split.ratio);
  return postJson('/api/preview/split', body);
}

/** 서버 응답을 프론트 상태 형태로 되돌린다. 분할이 꺼져 있으면 기본 ratio로 되돌린다. */
export function previewSplitFromResp(resp: PreviewSplitResp): PreviewSplitSettings {
  return normalizePreviewSplit({ mode: resp.split_mode, ratio: resp.split_ratio });
}

export function setPreviewSurfaceMode(mode: 'embedded' | 'detached'): Promise<{
  ok: boolean;
  surface_mode?: string;
  detached_visible: boolean;
  focus_ok: boolean;
  reopen_ms: number | null;
}> {
  return postJson('/api/preview/surface', { mode });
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
  error?: string | null;
  detached_visible?: boolean;
  surface_mode?: string;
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

export async function quitApplication(): Promise<{ ok: boolean }> {
  return postJson('/api/quit', {});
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

export async function cancelLocalRender(): Promise<{ ok: boolean; path?: string; message?: string | null }> {
  return postJson('/api/render/cancel', {});
}

export interface RenderActionResp {
  ok: boolean;
  path: string;
  message?: string | null;
}

export async function revealRenderPath(path: string): Promise<RenderActionResp> {
  return postJson('/api/render/reveal', { path });
}

export async function playRenderPath(path: string): Promise<RenderActionResp> {
  return postJson('/api/render/play', { path });
}

export async function selectExportFolder(startDir?: string): Promise<{ ok: boolean; path: string | null }> {
  return postJson('/api/export/select_folder', { start_dir: startDir ?? null });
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
  beat_sync?: boolean;
  energy_strength?: number;
  beat_asset_id?: string;
}): Promise<import('./types').SolveReviewResponse> {
  return postJson('/api/review/solve', params ?? {});
}

/** Analyze the song audio for beats + energy curve (no project mutation). */
export function analyzeBeats(params: {
  asset_id?: string;
  clip_id?: string;
  options?: Record<string, unknown>;
}): Promise<{ ok: boolean; analysis: import('./types').BeatAnalysisResp }> {
  return postJson('/api/beat/analyze', params);
}

/** Preview an energy-aware, beat-synced cut plan (no project mutation). */
export function planBeatCuts(params: {
  asset_id?: string;
  clip_id?: string;
  options?: Record<string, unknown>;
  plan_options?: Record<string, unknown>;
  operations?: Array<Record<string, unknown>>;
}): Promise<{
  ok: boolean;
  analysis: import('./types').BeatAnalysisResp;
  plan: import('./types').BeatCutPlanDto;
}> {
  return postJson('/api/beat/plan', params);
}

/** AI/API beat-edit recipe: analyze, auto-place markers, plan and/or apply cuts. */
export function editBeatRecipe(
  params: Record<string, unknown>,
): Promise<import('./types').BeatEditHttpResp> {
  return postJson('/api/beat/edit', params);
}

/** p63 사운드 비주얼라이저: p62 공유 FFT 분석 요약(선택 오디오 자산). */
export function analyzeVisualizer(
  params: Record<string, unknown>,
): Promise<{ ok: boolean; analysis: import('./types').VisualizerAnalysisResp; text: string }> {
  return postJson('/api/visualizer/analyze', params);
}

/** p63 사운드 비주얼라이저: 투명 배경 WebM 클립 생성(+타임라인 배치). */
export function renderVisualizerClip(
  params: Record<string, unknown>,
): Promise<import('./types').VisualizerRenderResp> {
  return postJson('/api/visualizer/render', params);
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

export async function fetchProxyStatus(): Promise<ProxyStatusResp> {
  const res = await fetch('/api/proxy/status', { cache: 'no-store' });
  if (!res.ok) throw new Error(`/api/proxy/status (${res.status}): ${await res.text()}`);
  return (await res.json()) as ProxyStatusResp;
}

export function saveProxySettings(settings: ProxySettingsDto): Promise<ProxyStatusResp> {
  return postJson<ProxyStatusResp>('/api/proxy/settings', { settings });
}

export function generateProxies(assetIds?: string[]): Promise<ProxyStatusResp> {
  return postJson<ProxyStatusResp>('/api/proxy/generate', assetIds ? { asset_ids: assetIds } : {});
}

export function cleanupProxyCache(all = false): Promise<ProxyStatusResp> {
  return postJson<ProxyStatusResp>('/api/proxy/cleanup', { all });
}

// --- Non-destructive clip effect stack API (video + audio) ---

export interface EffectsStateResp {
  ok: boolean;
  stacks: Record<string, EffectLayer[]>;
  rev: number;
}

export async function fetchEffectsState(): Promise<EffectsStateResp> {
  const res = await fetch('/api/effects/state', { cache: 'no-store' });
  if (!res.ok) throw new Error(`/api/effects/state (${res.status}): ${await res.text()}`);
  return (await res.json()) as EffectsStateResp;
}

export function setClipEffects(clipId: string, effects: EffectLayer[]): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/effects/set', { clip_id: clipId, effects });
}

/**
 * Apply a registered effect preset through the same registry command path
 * the editor UI uses, then persist the compiled layers via the effects API.
 * MCP recipes and saved projects carry the same compiled layers, with the
 * preset identity preserved in each layer's __fx01 metadata.
 */
export function applyEffectPreset(
  registry: { command: (input: Record<string, unknown>) => { command: { SetClipEffects: { effects: EffectLayer[] } } } },
  clipId: string,
  effectId: string,
  currentStack: EffectLayer[],
  parameters?: Record<string, unknown>,
): Promise<import('./types').EditOutcomeResp> {
  const applied = registry.command({
    type: 'effects.apply', clipId, effectId, parameters, currentStack,
  });
  return setClipEffects(clipId, applied.command.SetClipEffects.effects);
}

export function addClipEffect(
  clipId: string,
  effect: EffectLayer,
  index?: number,
): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/effects/apply', { clip_id: clipId, effect, index });
}

export function removeClipEffect(clipId: string, effectId: string): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/effects/remove', { clip_id: clipId, effect_id: effectId });
}

export function moveClipEffect(
  clipId: string,
  effectId: string,
  toIndex: number,
): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/effects/move', { clip_id: clipId, effect_id: effectId, to_index: toIndex });
}

export function setClipEffectEnabled(
  clipId: string,
  effectId: string,
  enabled: boolean,
): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/effects/enable', { clip_id: clipId, effect_id: effectId, enabled });
}

export function setClipEffectParams(
  clipId: string,
  effectId: string,
  params: Record<string, unknown>,
): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/effects/params', { clip_id: clipId, effect_id: effectId, params });
}

export function copyClipEffects(params: {
  source_clip_id: string;
  target_clip_ids?: string[];
  mode?: 'append' | 'replace';
}): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/effects/copy', params);
}

export function pasteClipEffects(params: {
  clipboard: EffectLayer[];
  target_clip_ids?: string[];
  mode?: 'append' | 'replace';
}): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/effects/paste', params);
}

export function removeEffectFromClips(params: {
  effect_id?: string;
  effect_type?: string;
  kind?: EffectLayer['kind'];
  clip_ids?: string[];
}): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/effects/remove_all', params);
}

export function clearClipEffects(clipIds: string[] = []): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/effects/clear', { clip_ids: clipIds });
}

export interface OverlapTransitionDto {
  outgoing_clip_id: string;
  incoming_clip_id: string;
  kind: 'video' | 'audio';
  start_frame: number;
  end_frame: number;
  duration_frames: number;
}

export async function fetchOverlapState(): Promise<{
  ok: boolean;
  overlap_mode: boolean;
  transitions: OverlapTransitionDto[];
  rev: number;
}> {
  const res = await fetch('/api/overlap/state', { cache: 'no-store' });
  if (!res.ok) throw new Error(`/api/overlap/state (${res.status}): ${await res.text()}`);
  return (await res.json()) as {
    ok: boolean;
    overlap_mode: boolean;
    transitions: OverlapTransitionDto[];
    rev: number;
  };
}

export function setOverlapMode(enabled: boolean): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/overlap/mode', { enabled });
}

export function applyOverlapTransitions(clipIds: string[] = []): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/overlap/apply', { clip_ids: clipIds });
}

export function clearOverlapTransitions(clipIds: string[] = []): Promise<import('./types').EditOutcomeResp> {
  return postJson('/api/overlap/clear', { clip_ids: clipIds });
}

// --- Media Bin text clip presets / AI text clip recipe ---
export interface TextClipRecipeEntryInput {
  subtitleId?: string | null;
  text: string;
  startFrame: number;
  endFrame: number;
  preset?: string;
  style?: Partial<import('./types').JsonTextClipStyle>;
}

export interface TextClipRecipeResp {
  ok: boolean;
  applied: string[];
  textClips: Array<{
    subtitleId: string;
    trackId: string;
    startFrame: number;
    endFrame: number;
    text: string;
    style: import('./types').JsonTextClipStyle | null;
  }>;
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  pre_render_gate: PreRenderStatusDto;
}

/** AI/API recipe: add or update text clips in one atomic batch. */
export function applyTextClipRecipe(textClips: TextClipRecipeEntryInput[]): Promise<TextClipRecipeResp> {
  return postJson<TextClipRecipeResp>('/api/text-clips/recipe', { textClips });
}
