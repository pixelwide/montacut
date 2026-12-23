#!/usr/bin/env node
// Measures overlap playback smoothness on the real desktop headless server.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

function parseArgs(argv) {
  const opts = {
    project: '.build-cache/overlap-perf/project-7.json',
    mediaRoot: path.resolve(process.env.HOME, 'cb-work/mv-test-media'),
    binary: path.resolve('.build-cache/cargo-target/release/montacut_desktop'),
    distDir: path.resolve(process.env.HOME, 'montacut-publish/dist/web'),
    out: '.build-cache/overlap-perf/result.json',
    ffmpeg: '/opt/homebrew/bin/ffmpeg',
    ffprobe: '/opt/homebrew/bin/ffprobe',
    surface: 'detached',
    playbackStart: 30,
    playbackFrames: 300,
    cacheDir: null,
    reuseCache: false,
    waitProxies: false,
    proxyWaitMs: 120000,
    label: '',
    proxySettings: null,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--project') opts.project = path.resolve(next());
    else if (a === '--media-root') opts.mediaRoot = path.resolve(next());
    else if (a === '--binary') opts.binary = path.resolve(next());
    else if (a === '--dist-dir') opts.distDir = path.resolve(next());
    else if (a === '--out') opts.out = path.resolve(next());
    else if (a === '--ffmpeg') opts.ffmpeg = next();
    else if (a === '--ffprobe') opts.ffprobe = next();
    else if (a === '--surface') opts.surface = next();
    else if (a === '--playback-start') opts.playbackStart = Number.parseInt(next(), 10);
    else if (a === '--playback-frames') opts.playbackFrames = Number.parseInt(next(), 10);
    else if (a === '--cache-dir') opts.cacheDir = path.resolve(next());
    else if (a === '--reuse-cache') opts.reuseCache = true;
    else if (a === '--wait-proxies') opts.waitProxies = true;
    else if (a === '--proxy-wait-ms') opts.proxyWaitMs = Number.parseInt(next(), 10);
    else if (a === '--label') opts.label = next();
    else if (a === '--proxy-settings') opts.proxySettings = JSON.parse(next());
    else throw new Error(`unknown arg: ${a}`);
  }
  return opts;
}

const opts = parseArgs(process.argv);
const outPath = opts.out;
const runDir = path.dirname(outPath);
fs.mkdirSync(runDir, { recursive: true });
const cacheDir = opts.cacheDir || path.join(runDir, 'cache');
const outDir = path.join(runDir, 'out');
for (const d of [cacheDir, outDir]) {
  if (d === cacheDir && opts.reuseCache) { fs.mkdirSync(d, { recursive: true }); continue; }
  if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true });
}
const logPath = path.join(runDir, `server-${path.basename(outPath, '.json')}.log`);
const logFd = fs.openSync(logPath, 'w');

const server = spawn(opts.binary, [
  '--headless-server',
  '--project', opts.project,
  '--media-root', opts.mediaRoot,
  '--cache-dir', cacheDir,
  '--out-dir', outDir,
  '--dist-dir', opts.distDir,
  '--surface', opts.surface,
  '--machine-tag', 'mac2',
], {
  env: {
    ...process.env,
    MONTACUT_FFMPEG_BIN: opts.ffmpeg,
    MONTACUT_FFPROBE_BIN: opts.ffprobe,
    RUST_BACKTRACE: '1',
  },
  stdio: ['ignore', logFd, logFd],
});

let baseUrl = null;
async function waitReady() {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const text = fs.readFileSync(logPath, 'utf8');
    const m = text.match(/MONTACUT_HEADLESS_SERVER_READY\s+(http:\/\/[^\s]+)/);
    if (m) { baseUrl = m[1].replace(/\/+$/, ''); return; }
    if (server.exitCode !== null) throw new Error(`server exited ${server.exitCode}: ${text}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server ready timeout: ${fs.readFileSync(logPath, 'utf8')}`);
}
async function postJson(urlPath, body, timeoutMs = 0) {
  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(baseUrl + urlPath, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}), signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    return { status: res.status, json, text };
  } finally { if (timer) clearTimeout(timer); }
}
async function getJson(urlPath) {
  const res = await fetch(baseUrl + urlPath);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, json, text };
}
function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.max(0, Math.ceil(p * sorted.length) - 1);
  return sorted[Math.min(idx, sorted.length - 1)];
}
function summarize(samples) {
  const s = [...samples].sort((a, b) => a - b);
  if (!s.length) return { count: 0, p50_ms: 0, p95_ms: 0, p99_ms: 0, max_ms: 0, mean_ms: 0 };
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    count: s.length,
    p50_ms: +percentile(s, 0.5).toFixed(3),
    p95_ms: +percentile(s, 0.95).toFixed(3),
    p99_ms: +percentile(s, 0.99).toFixed(3),
    max_ms: +s[s.length - 1].toFixed(3),
    mean_ms: +(sum / s.length).toFixed(3),
  };
}
function processTreeRssMb(rootPid) {
  const out = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' });
  const rows = out.trim().split('\n').map((line) => line.trim().split(/\s+/)).filter((p) => p.length >= 3)
    .map((p) => ({ pid: Number(p[0]), ppid: Number(p[1]), rss_kb: Number(p[2]) }));
  let total = 0;
  for (const r of rows) if (r.pid === rootPid || r.ppid === rootPid) total += r.rss_kb;
  return +(total / 1024).toFixed(2);
}

async function waitForProxies() {
  if (!opts.waitProxies) return null;
  const deadline = Date.now() + opts.proxyWaitMs;
  let last = null;
  while (Date.now() < deadline) {
    const r = await getJson('/api/proxy/status');
    if (r.status === 200 && r.json) {
      last = r.json;
      if (last.summary && last.summary.pending === 0 && last.summary.generating === 0) return last;
    } else {
      // Older baseline binary without proxy status endpoint: wait a little for sidecars.
      const sidecars = fs.existsSync(path.join(cacheDir, 'proxies'))
        ? fs.readdirSync(path.join(cacheDir, 'proxies')).filter((n) => n.endsWith('.proxy_map.json')).length
        : 0;
      last = { summary: { ready: sidecars, pending: 0, generating: 0 }, legacy: true };
      if (sidecars > 0) return last;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return last;
}

async function runPlayback() {
  const wsUrl = baseUrl.replace(/^http/, 'ws') + '/ws/detached';
  const ticks = [];
  let doneMsg = null;
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('ws open timeout')), 10_000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); }, { once: true });
    ws.addEventListener('error', (e) => { clearTimeout(t); reject(new Error('ws error ' + (e?.message || ''))); }, { once: true });
  });
  ws.addEventListener('message', (ev) => {
    const recv = performance.now();
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg.kind === 'playback_tick') ticks.push({ ...msg, _recv_ms: recv });
      else if (msg.kind === 'playback_done') doneMsg = msg;
    } catch { /* ignore */ }
  });
  const rssBefore = processTreeRssMb(server.pid);
  const reqT0 = performance.now();
  const playRes = await postJson('/api/detached/playback', {
    action: 'play', start_frame: opts.playbackStart, rate: 1.0,
    duration_frames: opts.playbackFrames,
  });
  if (playRes.status !== 200 || !playRes.json?.ok) {
    ws.close();
    throw new Error(`playback start failed: ${playRes.status} ${playRes.text.slice(0, 300)}`);
  }
  const maxWaitMs = Math.ceil((opts.playbackFrames / 30) * 1000) + 30_000;
  const deadline = Date.now() + maxWaitMs;
  let peakRss = rssBefore;
  const rssTimer = setInterval(() => {
    try { peakRss = Math.max(peakRss, processTreeRssMb(server.pid)); } catch { /* ignore */ }
  }, 1000);
  while (!doneMsg && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  clearInterval(rssTimer);
  const wallMs = performance.now() - reqT0;
  const rssAfter = processTreeRssMb(server.pid);
  try { ws.close(); } catch { /* ignore */ }

  const steady = ticks.filter((t) => t.seq > 10);
  let skippedFrames = 0;
  let lateDrops = 0;
  let cutBoundaryDrops = 0;
  let underrunFrames = 0;
  const drift = [];
  const renderMs = [];
  const decodeMs = [];
  const intervals = [];
  const stalls = [];
  for (let i = 0; i < steady.length; i++) {
    const t = steady[i];
    const prev = i > 0 ? steady[i - 1] : null;
    const extra = prev ? Math.max(0, t.playhead_frame - prev.playhead_frame - 1) : 0;
    skippedFrames += extra;
    if (t.dropped_frame && extra === 0) lateDrops += 1;
    if (t.cut_boundary && t.dropped_frame) cutBoundaryDrops += 1;
    if (t.audio_underrun) underrunFrames += 1;
    drift.push(t.av_drift_ms);
    renderMs.push(t.render_ms);
    decodeMs.push(t.decode_ms);
    if (prev) {
      const dt = t._recv_ms - prev._recv_ms;
      intervals.push(dt);
      if (dt > 100) stalls.push({ seq: t.seq, frame: t.playhead_frame, dt_ms: +dt.toFixed(3), cut_boundary: t.cut_boundary });
    }
  }
  const first = steady[0]?.playhead_frame ?? opts.playbackStart;
  const last = steady[steady.length - 1]?.playhead_frame ?? first;
  const expectedSteady = Math.max(0, last - first + 1);
  const droppedFrames = skippedFrames + lateDrops;
  const dropPct = expectedSteady > 0 ? (droppedFrames / expectedSteady) * 100 : 0;
  return {
    request: { start_frame: opts.playbackStart, duration_frames: opts.playbackFrames, surface: opts.surface },
    result: { done: !!doneMsg, status_error: doneMsg?.error ?? null, wall_ms: +wallMs.toFixed(1) },
    ticks: {
      total: ticks.length, steady: steady.length,
      cut_boundary_ticks: steady.filter((t) => t.cut_boundary).length,
      cut_boundary_drops: cutBoundaryDrops,
      audio_underrun_ticks: underrunFrames,
    },
    playback_span: {
      first_playhead_frame: first, last_playhead_frame: last,
      expected_steady_frames: expectedSteady, skipped_frames: skippedFrames,
      late_drop_ticks: lateDrops, dropped_frames_total: droppedFrames,
      drop_rate_pct: +dropPct.toFixed(3),
      realtime_speed_ratio: +(expectedSteady / Math.max(1, wallMs / (1000 / 30))).toFixed(3),
    },
    latency_ms: {
      render_ms: summarize(renderMs),
      decode_ms: summarize(decodeMs),
      av_drift_ms: summarize(drift),
      frame_interval_ms: summarize(intervals),
      stalls_over_100ms: stalls,
      stall_over_100ms_count: stalls.length,
    },
    rss_mb: { before: rssBefore, after: rssAfter, delta: +(rssAfter - rssBefore).toFixed(2), peak: +peakRss.toFixed(2) },
    raw_ticks: ticks.map(({ _recv_ms, ...t }) => t),
  };
}

try {
  await waitReady();
  const boot = await getJson('/api/bootstrap');
  if (boot.status !== 200) throw new Error(`bootstrap failed ${boot.status}`);
  let proxySettingsResp = null;
  if (opts.proxySettings) {
    proxySettingsResp = await postJson('/api/proxy/settings', opts.proxySettings);
    if (proxySettingsResp.status !== 200) throw new Error(`proxy settings failed: ${proxySettingsResp.status} ${proxySettingsResp.text.slice(0, 200)}`);
    await new Promise((r) => setTimeout(r, 150));
  }
  const proxyStatus = await waitForProxies();
  const playback = await runPlayback();
  const activeTracks = boot.json?.project?.timeline?.tracks?.filter((t) => t.kind === 'video_primary' || t.kind === 'video_overlay').length ?? null;
  const evidence = {
    generated_at: new Date().toISOString(),
    label: opts.label || path.basename(outPath, '.json'),
    machine: {
      cpu: execFileSync('sysctl', ['-n', 'machdep.cpu.brand_string'], { encoding: 'utf8' }).trim(),
      mem_gb: Math.round(Number(execFileSync('sysctl', ['-n', 'hw.memsize'], { encoding: 'utf8' }).trim()) / (1024 ** 3)),
      ffmpeg: execFileSync(opts.ffmpeg, ['-version'], { encoding: 'utf8' }).split('\n')[0].trim(),
      binary_sha256: crypto.createHash('sha256').update(fs.readFileSync(opts.binary)).digest('hex'),
    },
    specimen: {
      project: path.basename(opts.project),
      video_tracks: activeTracks,
      total_clips: boot.json?.project?.timeline?.clips?.length ?? null,
      total_frames: boot.json?.project?.timeline?.sequence?.target_duration?.num ?? null,
      width: boot.json?.project?.timeline?.sequence?.width ?? null,
      height: boot.json?.project?.timeline?.sequence?.height ?? null,
    },
    proxy_settings_resp: proxySettingsResp?.json ?? null,
    proxy_status: proxyStatus,
    playback,
  };
  fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({
    out: outPath,
    tracks: activeTracks,
    drops: playback.playback_span.dropped_frames_total,
    drop_rate_pct: playback.playback_span.drop_rate_pct,
    frame_interval_p95_ms: playback.latency_ms.frame_interval_ms.p95_ms,
    frame_interval_max_ms: playback.latency_ms.frame_interval_ms.max_ms,
    stalls_over_100ms: playback.latency_ms.stall_over_100ms_count,
    decode_ms: playback.latency_ms.decode_ms,
    render_ms: playback.latency_ms.render_ms,
    speed_ratio: playback.playback_span.realtime_speed_ratio,
  }, null, 2));
} finally {
  try { server.kill('SIGTERM'); } catch { /* ignore */ }
  await new Promise((r) => { const t = setTimeout(() => { try { server.kill('SIGKILL'); } catch {} r(); }, 2000); server.once('exit', () => { clearTimeout(t); r(); }); });
  fs.closeSync(logFd);
}
