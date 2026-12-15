import type {
  BootstrapResponse,
  PoolAssetEntry,
  ProjectViewData,
  WaveformData,
} from './types';

let globalEpoch = 1;

export function nextEpoch(): number {
  globalEpoch += 1;
  return globalEpoch;
}

export function currentEpoch(): number {
  return globalEpoch;
}

export async function fetchBootstrap(): Promise<BootstrapResponse> {
  const r = await fetch('/api/bootstrap');
  if (!r.ok) throw new Error(`bootstrap ${r.status}`);
  return r.json();
}

export async function loadProject(load: 'L-TL400' | 'L-TL500'): Promise<ProjectViewData> {
  const r = await fetch('/api/load_project', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ load }),
  });
  if (!r.ok) throw new Error(`load_project ${r.status}`);
  return r.json();
}

export async function loadWaveform(assetId: string, lod: number): Promise<WaveformData> {
  const r = await fetch(
    `/api/waveform?asset_id=${encodeURIComponent(assetId)}&lod=${encodeURIComponent(String(lod))}`,
  );
  if (!r.ok) throw new Error(`waveform ${assetId} lod ${lod}: ${r.status}`);
  return r.json();
}

export async function fetchPool500Catalog(): Promise<PoolAssetEntry[]> {
  const r = await fetch('/api/pool500/catalog');
  if (!r.ok) throw new Error(`pool500 catalog ${r.status}`);
  return r.json();
}

export async function switchPool500Asset(assetId: string, frame = 0) {
  const r = await fetch('/api/pool500/switch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ asset_id: assetId, frame }),
  });
  if (!r.ok) throw new Error(`pool500 switch ${r.status}`);
  return r.json() as Promise<{
    asset_id: string;
    decode_ms: number;
    present_ms: number;
    media_url: string;
  }>;
}

export async function sendSessionIntent(req: {
  epoch: number;
  action: 'next_cut' | 'prev_cut' | 'step' | 'seek_frame' | 'select_clips' | 'set_focus';
  delta?: number;
  frame?: number;
  clip_ids?: string[];
  focus?: boolean;
}) {
  const r = await fetch('/api/session/intent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (!r.ok) throw new Error(`session/intent ${r.status}`);
  return r.json() as Promise<{
    stale_rejected: boolean;
    epoch: number;
    engine_core_ms: number;
    playhead_frame: number;
    selected_clip_ids: string[];
    timeline_focus: boolean;
  }>;
}

export async function sendSessionEdit(req: {
  epoch: number;
  op: 'split' | 'trim' | 'roll' | 'undo' | 'try_locked_trim';
  clip_id?: string;
  right_clip_id?: string;
  frame?: number;
}) {
  const r = await fetch('/api/session/edit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (!r.ok) throw new Error(`session/edit ${r.status}`);
  return r.json() as Promise<{
    ok: boolean;
    stale_rejected: boolean;
    lock_conflict: boolean;
    error: string | null;
    engine_core_ms: number;
    playhead_frame: number;
    clip_count: number;
    target_clip_start: number | null;
    target_clip_duration: number | null;
    selected_clip_ids: string[];
  }>;
}

export async function detachedPresentFrame(frame: number, epoch: number, sequential = false) {
  const r = await fetch('/api/detached/present_frame', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ frame, epoch, sequential }),
  });
  if (!r.ok) throw new Error(`detached/present_frame ${r.status}`);
  return r.json() as Promise<{
    stale_rejected: boolean;
    frame: number;
    epoch: number;
    decode_ms: number;
    surface_present_ms: number;
  }>;
}

export async function detachedPlaybackControl(req: {
  action: 'start' | 'stop';
  load_id?: string;
  scenario_id?: string;
  cache_state?: string;
  run_idx?: number;
  start_frame?: number;
  duration_frames?: number;
}) {
  const r = await fetch('/api/detached/playback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (!r.ok) throw new Error(`detached/playback ${r.status}`);
  return r.json();
}

export async function detachedParityCapture(index: number) {
  const r = await fetch('/api/detached/parity', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ index }),
  });
  if (!r.ok) throw new Error(`detached/parity ${r.status}`);
  return r.json() as Promise<{
    index: number;
    timeline_frame: number;
    saved_path: string;
    decode_ms: number;
    surface_present_ms: number;
  }>;
}

export async function saveScreenshot(filename: string, pngBase64?: string) {
  const r = await fetch('/api/screenshot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename, png_base64: pngBase64 ?? null }),
  });
  if (!r.ok) throw new Error(`screenshot ${r.status}`);
  return r.json();
}

export async function callHostWindow(req: {
  action: 'resize' | 'fullscreen' | 'scale_probe' | 'reopen_embedded' | 'restore' | 'focus';
  width?: number;
  height?: number;
}) {
  const r = await fetch('/api/host_window', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (!r.ok) throw new Error(`host_window ${r.status}`);
  return r.json() as Promise<{
    ok: boolean;
    width: number;
    height: number;
    scale_factor: number;
    fullscreen: boolean;
    focus_ok: boolean;
    layout_drift_px: number;
    reopen_ms: number | null;
    detail: string;
  }>;
}

export async function controlBgLoad(action: 'start' | 'stop') {
  const r = await fetch('/api/sc07_bgload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  });
  if (!r.ok) throw new Error(`sc07_bgload ${r.status}`);
  return r.json() as Promise<{ running: boolean; iterations: number }>;
}

export async function fetchSysMetrics() {
  const r = await fetch('/api/sys_metrics');
  if (!r.ok) return { rss_mb: 0, cpu_pct: 0 };
  return r.json() as Promise<{ rss_mb: number; cpu_pct: number }>;
}

export async function sendHeartbeat(status?: string) {
  try {
    await fetch('/api/heartbeat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: status ?? null }),
    });
  } catch {
    // non-fatal
  }
}

export async function fetchDetachedPlaybackStatus(): Promise<{ running: boolean }> {
  try {
    const r = await fetch('/api/detached/playback_status');
    if (!r.ok) return { running: true };
    return r.json();
  } catch {
    return { running: true };
  }
}

export async function notifyAutorunDone() {
  await fetch('/api/autorun_done', { method: 'POST' });
}

export function openDetachedSocket(onMessage: (data: Record<string, unknown>) => void): WebSocket {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws/detached`);
  ws.onmessage = (ev) => {
    try {
      onMessage(JSON.parse(String(ev.data)));
    } catch {
      // ignore malformed frame
    }
  };
  return ws;
}
