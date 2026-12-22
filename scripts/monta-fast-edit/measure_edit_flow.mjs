#!/usr/bin/env node
// Measures the core Montacut edit flow against the real headless desktop host.
// Usage: node scripts/monta-fast-edit/measure_edit_flow.mjs --project <json> --media-root <dir> --binary <bin> --dist-dir <dir> --out <json>
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

function parseArgs(argv) {
  const opts = {
    project: '',
    mediaRoot: path.resolve(process.env.HOME, 'cb-work/mv-test-media'),
    binary: path.resolve(process.env.HOME, 'montacut-cargo-target/release/montacut_desktop'),
    distDir: path.resolve('dist/web'),
    out: '.build-cache/monta-fast-edit/edit-flow.json',
    ffmpeg: '/opt/homebrew/bin/ffmpeg',
    ffprobe: '/opt/homebrew/bin/ffprobe',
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
    else throw new Error(`unknown arg: ${a}`);
  }
  if (!opts.project) throw new Error('--project is required');
  return opts;
}

const opts = parseArgs(process.argv);
const runDir = path.dirname(opts.out);
fs.mkdirSync(runDir, { recursive: true });
const cacheDir = path.join(runDir, 'cache');
const outDir = path.join(runDir, 'out');
for (const d of [cacheDir, outDir]) {
  if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true });
}
// Make a sparse copy of the fixture so trim/delete are measured on the
// editable gap-sparse timeline path (the 120-clip fixture is fully gapless).
const sourceProject = JSON.parse(fs.readFileSync(opts.project, 'utf8'));
const v1Clips = sourceProject.timeline.clips
  .filter((c) => c.track_id === 'trk_v1')
  .sort((a, b) => a.tl_range.start.num - b.tl_range.start.num);
if (v1Clips.length > 10) {
  const dropId = v1Clips[Math.floor(v1Clips.length / 2)].clip_id;
  sourceProject.timeline.clips = sourceProject.timeline.clips.filter((c) => c.clip_id !== dropId);
}
for (const track of sourceProject.timeline.tracks) {
  if (track.track_id === 'trk_v1') track.magnetic_mode = false;
}
const measureProjectPath = path.join(runDir, 'measure.project.json');
fs.writeFileSync(measureProjectPath, JSON.stringify(sourceProject));
const logPath = path.join(runDir, 'server.log');
const logFd = fs.openSync(logPath, 'w');
const server = spawn(opts.binary, [
  '--headless-server',
  '--project', measureProjectPath,
  '--media-root', opts.mediaRoot,
  '--cache-dir', cacheDir,
  '--out-dir', outDir,
  '--dist-dir', opts.distDir,
  '--surface', 'embedded',
  '--machine-tag', 'mac2',
], {
  env: {
    ...process.env,
    MONTACUT_FFMPEG_BIN: opts.ffmpeg,
    MONTACUT_FFPROBE_BIN: opts.ffprobe,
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

async function req(method, urlPath, body) {
  const t0 = performance.now();
  const res = await fetch(baseUrl + urlPath, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const wallMs = performance.now() - t0;
  let json = null;
  try { json = JSON.parse(text); } catch { /* binary/text response */ }
  return { status: res.status, json, text, wallMs, bytes: Buffer.byteLength(text) };
}

function pct(samples, p) {
  if (!samples.length) return 0;
  const s = [...samples].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
}
function summarize(samples) {
  const s = [...samples].sort((a, b) => a - b);
  if (!s.length) return { count: 0, p50_ms: 0, p95_ms: 0, max_ms: 0, mean_ms: 0 };
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return {
    count: s.length,
    p50_ms: +pct(s, 0.5).toFixed(3),
    p95_ms: +pct(s, 0.95).toFixed(3),
    max_ms: +s[s.length - 1].toFixed(3),
    mean_ms: +mean.toFixed(3),
  };
}

const rt = (num, timebase = 30, rate_den = 1) => ({ num, timebase, rate_den });
const range = (s, e, timebase = 30, rate_den = 1) => ({ start: rt(s, timebase, rate_den), end: rt(e, timebase, rate_den) });
const operations = {};
function record(name, res, extra = {}) {
  operations[name] = {
    status: res.status,
    http_wall_ms: +res.wallMs.toFixed(3),
    engine_core_ms: res.json?.engine_core_ms ?? null,
    committed: Boolean(res.json?.outcome?.Committed),
    outcome: res.json?.outcome ? Object.keys(res.json.outcome)[0] : null,
    rejection: res.json?.outcome?.Rejected?.diagnostics?.[0]?.diagnostic?.primary_code ?? null,
    ...extra,
  };
  return res;
}

function clipsOnTrack(project, trackId) {
  return project.timeline.clips
    .filter((c) => c.track_id === trackId)
    .sort((a, b) => a.tl_range.start.num - b.tl_range.start.num);
}

async function main() {
  await waitReady();

  const boot = await req('GET', '/api/bootstrap');
  record('bootstrap', boot);
  let project = boot.json.project;
  const trackId = 'trk_v1';

  // 1) Import: existing MV clip path through the real ingest endpoint.
  const asset0 = project.assets.find((a) => a.media_kind === 'video');
  const mediaPath = path.join(opts.mediaRoot, asset0.rel_path);
  const importCold = await req('POST', '/api/media/import', { paths: [mediaPath] });
  const imported = await req('POST', '/api/media/import', { paths: [mediaPath] });
  record('import', imported, {
    imported_count: imported.json?.assets?.length ?? 0,
    cold_http_wall_ms: +importCold.wallMs.toFixed(3),
  });
  project = imported.json?.project ?? project;

  // 2) Place: overwrite-place the imported asset near the start of V1.
  const placed = await req('POST', '/api/session/pointer', {
    DropAssetOverwrite: {
      track_id: trackId,
      target_time: rt(10),
      duration: rt(20),
      asset_id: asset0.asset_id,
      src_range: range(0, 20),
      new_clip_id: 'clp_measure_drop',
      role_hint: null,
      snap_targets: [],
    },
  });
  record('place', placed);
  project = placed.json?.project ?? project;

  // 3) Split at playhead (Cmd+B path).
  await req('POST', '/api/session/intent', { seek_frame: 100 });
  const splitTarget = clipsOnTrack(project, trackId).find(
    (c) => c.tl_range.start.num < 100 && c.tl_range.end.num > 100
  );
  if (!splitTarget) throw new Error('no split target at frame 100');
  const split = await req('POST', '/api/session/keyboard', {
    SplitAtPlayhead: {
      track_id: trackId,
      clip_id: splitTarget.clip_id,
      left_clip_id: splitTarget.clip_id,
      right_clip_id: 'clp_measure_split_r',
    },
  });
  record('split', split);
  project = split.json?.project ?? project;

  // 4) Trim: shorten right half by 30f, creating a gap for the move test.
  const rightClip = project.timeline.clips.find((c) => c.clip_id === 'clp_measure_split_r');
  if (!rightClip) throw new Error('split right clip missing');
  const trim = await req('POST', '/api/session/keyboard', {
    NudgeTrimEdge: {
      clip_id: rightClip.clip_id,
      edge: 'End',
      delta_frames: -30,
      ripple: false,
    },
  });
  record('trim', trim);
  project = trim.json?.project ?? project;

  // 5) Move: drag the following clip into the gap created by the trim.
  const afterTrim = project.timeline.clips.find((c) => c.clip_id === rightClip.clip_id);
  const ordered = clipsOnTrack(project, trackId);
  const nextClip = ordered.find((c) => c.tl_range.start.num > afterTrim.tl_range.end.num);
  if (!nextClip) throw new Error('no clip after trimmed clip for move test');
  const move = await req('POST', '/api/session/pointer', {
    DragMoveClip: {
      clip_id: nextClip.clip_id,
      target_time: rt(afterTrim.tl_range.end.num),
      snap_targets: [],
    },
  });
  record('move', move);
  project = move.json?.project ?? project;

  // 6) Delete: ripple delete the last V1 clip (Delete key convention; no
  // following clips so the fixed sequence duration invariant stays intact).
  const lastClip = clipsOnTrack(project, trackId).at(-1);
  if (!lastClip) throw new Error('no clip for delete test');
  const deleteClip = await req('POST', '/api/session/keyboard', {
    DeleteSelected: { clip_id: lastClip.clip_id, ripple: true },
  });
  record('delete', deleteClip);
  project = deleteClip.json?.project ?? project;

  // 7) Undo: restore the deleted clip.
  const undo = await req('POST', '/api/session/undo', {});
  record('undo', undo, { changed: Boolean(undo.json?.changed) });

  // 8) Export readiness gate (the modal opens immediately with this response).
  const gate = await req('GET', '/api/pre_render_gate');
  record('export_gate', gate, { gate_ok: Boolean(gate.json?.ok) });

  // Live drag preview update round-trip (60 pointer-move equivalents).
  const dragSamples = [];
  const dragClip = clipsOnTrack(project, trackId)[0];
  for (let i = 0; i < 60; i++) {
    const r = await req('POST', '/api/session/intent', {
      intent: { UpdateDragPreview: { clip_id: dragClip.clip_id, target_time: rt(10 + i) } },
    });
    dragSamples.push(r.wallMs);
  }
  await req('POST', '/api/session/intent', { intent: 'CancelDraft' });

  // Embedded viewer frame fetch during a drag preview (12 distinct frames).
  // One warm-up fetch primes the decoder/cache, then measure steady-state.
  await req('GET', `/api/preview/frame.png?timeline_frame=100&show_safe_area=true&show_timecode=true&show_subtitles=true&branch=`);
  const previewSamples = [];
  let previewBytes = 0;
  for (let i = 0; i < 12; i++) {
    const r = await req('GET', `/api/preview/frame.png?timeline_frame=${100 + i * 5}&show_safe_area=true&show_timecode=true&show_subtitles=true&branch=`);
    previewSamples.push(r.wallMs);
    previewBytes = r.bytes;
  }

  const result = {
    timestamp: new Date().toISOString(),
    project: opts.project,
    measured_project: measureProjectPath,
    media_root: opts.mediaRoot,
    binary: opts.binary,
    dist_dir: opts.distDir,
    operations,
    drag_preview_update: summarize(dragSamples),
    drag_preview_frame_fetch: { ...summarize(previewSamples), last_bytes: previewBytes },
    edit_flow_total_http_ms: +Object.values(operations)
      .filter((o) => !['bootstrap', 'export_gate'].includes(Object.keys(operations).find((k) => operations[k] === o)))
      .reduce((sum, o) => sum + o.http_wall_ms, 0)
      .toFixed(3),
  };
  fs.writeFileSync(opts.out, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}

try {
  await main();
} finally {
  try { await fetch(baseUrl + '/api/quit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch { /* ignore */ }
  try { server.kill('SIGTERM'); } catch { /* ignore */ }
  fs.closeSync(logFd);
}
