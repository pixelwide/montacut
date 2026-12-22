#!/usr/bin/env node
// Preview responsiveness measurement runner for Montacut.
// Drives the real desktop headless server over HTTP/WebSocket against real MV media.
// Metrics: playback drop rate, playback start latency, scrub p95, integrated PNG
// preview throughput/latency, and playback stutter immediately after a split.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

function parseArgs(argv) {
  const opts = {
    project: '.build-cache/preview-responsiveness/long_clip_120.project.json',
    mediaRoot: path.resolve(process.env.HOME, 'cb-work/mv-test-media'),
    binary: path.resolve('.build-cache/cargo-target/release/montacut_desktop'),
    distDir: path.resolve(process.env.HOME, 'montacut-publish/dist/web'),
    out: '.build-cache/preview-responsiveness/result.json',
    ffmpeg: '/opt/homebrew/bin/ffmpeg',
    ffprobe: '/opt/homebrew/bin/ffprobe',
    surface: 'detached',
    playbackStart: 3600,
    playbackFrames: 3600,
    scrubCount: 60,
    integratedStart: 3600,
    integratedFrames: 300,
    integratedPngFrames: 20,
    splitFrame: 5400,
    splitPlayFrames: 300,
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
    else if (a === '--scrub-count') opts.scrubCount = Number.parseInt(next(), 10);
    else if (a === '--integrated-start') opts.integratedStart = Number.parseInt(next(), 10);
    else if (a === '--integrated-frames') opts.integratedFrames = Number.parseInt(next(), 10);
    else if (a === '--integrated-png-frames') opts.integratedPngFrames = Number.parseInt(next(), 10);
    else if (a === '--split-frame') opts.splitFrame = Number.parseInt(next(), 10);
    else if (a === '--split-play-frames') opts.splitPlayFrames = Number.parseInt(next(), 10);
    else throw new Error(`unknown arg: ${a}`);
  }
  return opts;
}

const opts = parseArgs(process.argv);
const outPath = opts.out;
const runDir = path.dirname(outPath);
fs.mkdirSync(runDir, { recursive: true });
const cacheDir = path.join(runDir, 'cache');
const outDir = path.join(runDir, 'out');
for (const d of [cacheDir, outDir]) {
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
    if (m) {
      baseUrl = m[1].replace(/\/+$/, '');
      return;
    }
    if (server.exitCode !== null) throw new Error(`server exited ${server.exitCode}: ${text}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server ready timeout: ${fs.readFileSync(logPath, 'utf8')}`);
}

async function postJson(urlPath, body, timeoutMs = 0) {
  const t0 = performance.now();
  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(baseUrl + urlPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
      signal: controller.signal,
    });
    const text = await res.text();
    const wallMs = performance.now() - t0;
    let json = null;
    try { json = JSON.parse(text); } catch { /* keep null */ }
    return { status: res.status, json, text, wallMs };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function getJson(urlPath) {
  const t0 = performance.now();
  const res = await fetch(baseUrl + urlPath);
  const text = await res.text();
  const wallMs = performance.now() - t0;
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep null */ }
  return { status: res.status, json, text, wallMs };
}

async function getPreviewPng(frame, signal) {
  const q = `/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=true&show_timecode=true&show_subtitles=true&branch=`;
  const t0 = performance.now();
  const res = await fetch(baseUrl + q, signal ? { signal } : undefined);
  const buf = await res.arrayBuffer();
  return { status: res.status, bytes: buf.byteLength, wallMs: performance.now() - t0 };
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
  for (const r of rows) if (r.pid === rootPid) total += r.rss_kb;
  for (const r of rows) if (r.ppid === rootPid) total += r.rss_kb;
  return +(total / 1024).toFixed(2);
}

async function runPlayback({ start, frames, integratedClient = false }) {
  const wsUrl = baseUrl.replace(/^http/, 'ws') + '/ws/detached';
  const ticks = [];
  let doneMsg = null;
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('ws open timeout')), 10_000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); }, { once: true });
    ws.addEventListener('error', (e) => { clearTimeout(t); reject(new Error('ws error ' + (e?.message || ''))); }, { once: true });
  });
  const pngFetches = [];
  let activePngController = null;
  ws.addEventListener('message', (ev) => {
    const recv = performance.now();
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg.kind === 'playback_tick') {
        ticks.push({ ...msg, _recv_ms: recv });
        if (integratedClient && msg.playhead_frame !== undefined) {
          // Real browser behavior: a single <img> element changes src per tick and
          // aborts the previous in-flight image request.
          if (activePngController) activePngController.abort();
          const controller = new AbortController();
          activePngController = controller;
          const p = getPreviewPng(msg.playhead_frame, controller.signal)
            .then((r) => pngFetches.push({ frame: msg.playhead_frame, tick_recv_ms: recv, ...r, done_ms: performance.now() }))
            .catch((err) => pngFetches.push({ frame: msg.playhead_frame, tick_recv_ms: recv, aborted: err?.name === 'AbortError', error: String(err) }))
            .finally(() => { if (activePngController === controller) activePngController = null; });
          void p;
        }
      } else if (msg.kind === 'playback_done') doneMsg = msg;
    } catch { /* ignore */ }
  });
  const rssBefore = processTreeRssMb(server.pid);
  const reqT0 = performance.now();
  const playRes = await postJson('/api/detached/playback', {
    action: 'play',
    start_frame: start,
    rate: 1.0,
    duration_frames: frames,
  });
  if (playRes.status !== 200 || !playRes.json?.ok) {
    ws.close();
    throw new Error(`playback start failed: ${playRes.status} ${playRes.text.slice(0, 300)}`);
  }
  const postDone = performance.now();
  const maxWaitMs = Math.ceil((frames / 30) * 1000) + 30_000;
  const deadline = Date.now() + maxWaitMs;
  let peakRss = rssBefore;
  const rssTimer = setInterval(() => {
    try { peakRss = Math.max(peakRss, processTreeRssMb(server.pid)); } catch { /* ignore */ }
  }, 1000);
  while (!doneMsg && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  clearInterval(rssTimer);
  // allow in-flight PNG fetches to settle briefly
  if (integratedClient) await new Promise((r) => setTimeout(r, 1500));
  const rssAfter = processTreeRssMb(server.pid);
  try { ws.close(); } catch { /* ignore */ }

  const steady = ticks.filter((t) => t.seq > 10);
  const warm = ticks.filter((t) => t.seq <= 10);
  let skippedFrames = 0;
  let lateDrops = 0;
  let cutBoundaryDrops = 0;
  let underrunFrames = 0;
  const drift = [];
  const renderMs = [];
  const decodeMs = [];
  const intervals = [];
  const cutStallSamples = [];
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
      if (t.cut_boundary || prev.cut_boundary) cutStallSamples.push(dt);
    }
  }
  const first = steady[0]?.playhead_frame ?? start;
  const last = steady[steady.length - 1]?.playhead_frame ?? first;
  const expectedSteady = Math.max(0, last - first + 1);
  const droppedFrames = skippedFrames + lateDrops;
  const dropPct = expectedSteady > 0 ? (droppedFrames / expectedSteady) * 100 : 0;
  const firstTick = ticks[0];
  const startLatencyMs = firstTick ? +(firstTick._recv_ms - reqT0).toFixed(3) : null;
  const postLatencyMs = +(postDone - reqT0).toFixed(3);
  let integrated = null;
  if (integratedClient) {
    const ok = pngFetches.filter((f) => f.status === 200);
    const aborted = pngFetches.filter((f) => f.aborted);
    const failed = pngFetches.filter((f) => !f.aborted && (f.error || f.status !== 200));
    const wall = ok.map((f) => f.wallMs);
    const ages = ok.map((f) => f.done_ms - f.tick_recv_ms);
    const firstPng = ok.length ? Math.min(...ok.map((f) => f.done_ms)) - reqT0 : null;
    integrated = {
      ticks: ticks.length,
      png_requests: pngFetches.length,
      png_ok: ok.length,
      png_aborted: aborted.length,
      png_errors: failed.length,
      png_latency_ms: summarize(wall),
      png_tick_to_loaded_ms: summarize(ages),
      first_frame_ready_ms: firstPng === null ? null : +firstPng.toFixed(3),
      completed_frames: ok.length,
      effective_fps: ticks.length ? +((ok.length / Math.max(1, last - first + 1)) * 30).toFixed(2) : 0,
      png_bytes_mean: ok.length ? Math.round(ok.reduce((a, f) => a + f.bytes, 0) / ok.length) : 0,
      png_bytes_max: ok.length ? Math.max(...ok.map((f) => f.bytes)) : 0,
    };
  }
  return {
    request: { start_frame: start, duration_frames: frames, surface: opts.surface },
    result: { done: !!doneMsg, status_error: doneMsg?.error ?? null },
    start_latency_ms: {
      request_to_first_tick: startLatencyMs,
      post_response_ms: postLatencyMs,
      request_to_first_png_ready: integrated?.first_frame_ready_ms ?? null,
    },
    ticks: {
      total: ticks.length,
      warmup: warm.length,
      steady: steady.length,
      cut_boundary_ticks: steady.filter((t) => t.cut_boundary).length,
      cut_boundary_drops: cutBoundaryDrops,
      audio_underrun_ticks: underrunFrames,
    },
    playback_span: {
      first_playhead_frame: first,
      last_playhead_frame: last,
      expected_steady_frames: expectedSteady,
      skipped_frames: skippedFrames,
      late_drop_ticks: lateDrops,
      dropped_frames_total: droppedFrames,
      drop_rate_pct: +dropPct.toFixed(3),
    },
    latency_ms: {
      render_ms: summarize(renderMs),
      decode_ms: summarize(decodeMs),
      av_drift_ms: summarize(drift),
      frame_interval_ms: summarize(intervals),
      cut_boundary_interval_ms: summarize(cutStallSamples),
      stalls_over_100ms: stalls,
    },
    integrated,
    rss_mb: { before: rssBefore, after: rssAfter, delta: +(rssAfter - rssBefore).toFixed(2), peak: +peakRss.toFixed(2) },
    raw_ticks: ticks.map(({ _recv_ms, ...t }) => t),
  };
}

async function stopPlayback() {
  await postJson('/api/detached/playback', { action: 'stop' });
  await new Promise((r) => setTimeout(r, 150));
}

async function runScrub() {
  const samples = [];
  const decodeSamples = [];
  const cacheHits = [];
  const totalFrames = 23400;
  for (let i = 0; i < opts.scrubCount; i++) {
    const frame = 17 + Math.floor(((i * 7919) % (totalFrames - 40)));
    const res = await postJson('/api/detached/present_frame', {
      timeline_frame: frame,
      epoch: i + 1,
      use_cache: true,
    });
    if (res.status !== 200 || !res.json?.ok) {
      throw new Error(`scrub failed at ${frame}: ${res.status} ${res.text.slice(0, 200)}`);
    }
    samples.push(res.wallMs);
    decodeSamples.push(res.json.decode_ms);
    cacheHits.push(!!res.json.cache_hit);
  }
  return {
    count: samples.length,
    total_ms: summarize(samples),
    decode_ms: summarize(decodeSamples),
    cache_hits: cacheHits.filter(Boolean).length,
  };
}

async function runIntegratedPngProbe() {
  const frames = [];
  const samples = [];
  const bytes = [];
  for (let i = 0; i < opts.integratedPngFrames; i++) {
    const frame = opts.integratedStart + i * 7;
    const res = await getPreviewPng(frame);
    frames.push(frame);
    samples.push(res.wallMs);
    bytes.push(res.bytes);
    if (res.status !== 200) throw new Error(`integrated png failed at ${frame}: ${res.status}`);
  }
  return {
    count: samples.length,
    latency_ms: summarize(samples),
    bytes_mean: Math.round(bytes.reduce((a, b) => a + b, 0) / Math.max(1, bytes.length)),
    frames,
  };
}

async function runSplitPlayback() {
  // Seek playhead to split frame and perform the same keyboard SplitAtPlayhead
  // command the Cmd+B / split button path uses, then immediately play.
  await postJson('/api/session/intent', { seek_frame: opts.splitFrame });
  const boot = await getJson('/api/bootstrap');
  const project = boot.json?.project;
  if (!project) throw new Error('bootstrap missing project for split');
  const target = project.timeline.clips
    .filter((c) => c.track_id === 'trk_v1')
    .find((c) => c.tl_range.start.num < opts.splitFrame && c.tl_range.end.num > opts.splitFrame);
  if (!target) throw new Error(`no clip at split frame ${opts.splitFrame}`);
  const t0 = performance.now();
  const split = await postJson('/api/session/keyboard', {
    SplitAtPlayhead: {
      track_id: 'trk_v1',
      clip_id: target.clip_id,
      left_clip_id: target.clip_id,
      right_clip_id: `clp_resp_split_r_${Date.now().toString(36)}`,
    },
  });
  const splitMs = performance.now() - t0;
  const committed = !!split.json?.outcome?.Committed;
  const result = await runPlayback({ start: opts.splitFrame, frames: opts.splitPlayFrames });
  return {
    split_frame: opts.splitFrame,
    split_http_ms: +splitMs.toFixed(3),
    split_status: split.status,
    split_committed: committed,
    split_diagnostic: split.json?.outcome?.Rejected?.diagnostics?.[0]?.diagnostic?.primary_code ?? null,
    playback: result,
  };
}

try {
  await waitReady();
  const boot = await getJson('/api/bootstrap');
  if (boot.status !== 200) throw new Error(`bootstrap failed ${boot.status}`);

  // 0) Isolated PNG preview endpoint probe before any playback warms the LRU.
  const integratedPng = await runIntegratedPngProbe();

  // 1) Prior-comparable detached API playback (120s window) + scrub p95.
  const playback = await runPlayback({ start: opts.playbackStart, frames: opts.playbackFrames });
  await stopPlayback();
  const scrub = await runScrub();

  // 2) Integrated default preview emulation: browser fetches PNG per playback tick.
  const integratedPlayback = await runPlayback({
    start: opts.integratedStart,
    frames: opts.integratedFrames,
    integratedClient: true,
  });
  await stopPlayback();

  // 3) Split then immediately play: measures post-split stutter.
  const splitPlayback = await runSplitPlayback();
  await stopPlayback();

  const evidence = {
    generated_at: new Date().toISOString(),
    machine: {
      os: execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(),
      cpu: execFileSync('sysctl', ['-n', 'machdep.cpu.brand_string'], { encoding: 'utf8' }).trim(),
      mem_gb: Math.round(Number(execFileSync('sysctl', ['-n', 'hw.memsize'], { encoding: 'utf8' }).trim()) / (1024 ** 3)),
      node: process.version,
      ffmpeg: execFileSync(opts.ffmpeg, ['-version'], { encoding: 'utf8' }).split('\n')[0].trim(),
      binary: path.basename(opts.binary),
      binary_sha256: crypto.createHash('sha256').update(fs.readFileSync(opts.binary)).digest('hex'),
    },
    specimen: {
      project: path.basename(opts.project),
      video_clips: boot.json?.project?.timeline?.clips?.filter((c) => c.track_id === 'trk_v1').length ?? null,
      total_clips: boot.json?.project?.timeline?.clips?.length ?? null,
      total_frames: boot.json?.project?.timeline?.sequence?.target_duration?.num ?? null,
      fps: boot.json?.project?.timeline?.sequence?.fps?.num ?? null,
      width: boot.json?.project?.timeline?.sequence?.width ?? null,
      height: boot.json?.project?.timeline?.sequence?.height ?? null,
      surface_mode: boot.json?.surface_mode ?? null,
    },
    playback,
    scrub,
    integrated_playback: integratedPlayback,
    integrated_png: integratedPng,
    split_playback: splitPlayback,
  };
  fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({
    out: outPath,
    playback: {
      drops: playback.playback_span.dropped_frames_total,
      drop_rate_pct: playback.playback_span.drop_rate_pct,
      cut_boundary_drops: playback.ticks.cut_boundary_drops,
      underruns: playback.ticks.audio_underrun_ticks,
      render_ms: playback.latency_ms.render_ms,
      decode_ms: playback.latency_ms.decode_ms,
      av_drift_ms: playback.latency_ms.av_drift_ms,
      stalls: playback.latency_ms.stalls_over_100ms.length,
      start_latency_ms: playback.start_latency_ms,
    },
    scrub,
    integrated_playback: {
      drops: integratedPlayback.playback_span.dropped_frames_total,
      drop_rate_pct: integratedPlayback.playback_span.drop_rate_pct,
      start_latency_ms: integratedPlayback.start_latency_ms,
      integrated: integratedPlayback.integrated,
      stalls: integratedPlayback.latency_ms.stalls_over_100ms.length,
    },
    integrated_png: integratedPng,
    split_playback: {
      split_http_ms: splitPlayback.split_http_ms,
      split_committed: splitPlayback.split_committed,
      drops: splitPlayback.playback.playback_span.dropped_frames_total,
      drop_rate_pct: splitPlayback.playback.playback_span.drop_rate_pct,
      start_latency_ms: splitPlayback.playback.start_latency_ms,
      render_ms: splitPlayback.playback.latency_ms.render_ms,
      decode_ms: splitPlayback.playback.latency_ms.decode_ms,
      stalls: splitPlayback.playback.latency_ms.stalls_over_100ms.length,
    },
  }, null, 2));
} finally {
  try { server.kill('SIGTERM'); } catch { /* ignore */ }
  await new Promise((r) => { const t = setTimeout(() => { try { server.kill('SIGKILL'); } catch {} r(); }, 2000); server.once('exit', () => { clearTimeout(t); r(); }); });
  fs.closeSync(logFd);
}
