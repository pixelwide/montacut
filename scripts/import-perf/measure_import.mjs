#!/usr/bin/env node
// Import performance measurement runner for Montacut.
// Drives the real desktop headless server over HTTP and measures import wall time,
// background proxy/waveform completion, immediate timeline placement, and the
// equivalent per-stage component costs (copy/hash/probe/packets).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
}
const repo = path.resolve(arg('--repo', process.cwd()));
const binary = path.resolve(
  arg('--binary', path.join(repo, 'desktop', 'target', 'release', 'montacut_desktop'))
);
const mediaSource = path.resolve(
  arg('--media-source', path.resolve(process.env.HOME, 'cb-work/mv-test-media'))
);
const outPath = path.resolve(arg('--out', '.build-cache/import-perf/result.json'));
const tag = arg('--tag', 'run');
const ffmpeg = arg('--ffmpeg', '/opt/homebrew/bin/ffmpeg');
const ffprobe = arg('--ffprobe', '/opt/homebrew/bin/ffprobe');
const skipComponents = args.includes('--skip-components');

const runDir = path.dirname(outPath);
fs.mkdirSync(runDir, { recursive: true });

const clipDir = path.join(mediaSource, 'clips', 'part-167');
const allClips = fs
  .readdirSync(clipDir)
  .filter((n) => n.endsWith('.mp4'))
  .sort((a, b) => a.localeCompare(b, 'ko'))
  .map((n) => path.join(clipDir, n));
if (allClips.length !== 30) throw new Error(`expected 30 test clips, got ${allClips.length}`);
const masterWav = path.join(mediaSource, 'master.wav');

function rt(num, timebase, rateDen = 1) {
  return { num, timebase, rate_den: rateDen };
}
function rng(s, e, timebase, rateDen = 1) {
  return { start: rt(s, timebase, rateDen), end: rt(e, timebase, rateDen) };
}
function buildEmptyTimelineProject() {
  return {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'proj_import_perf',
    current_rev: 0,
    audit_seq: 0,
    active_branch_id: null,
    assets: [],
    segment_tags: [],
    timeline: {
      sequence: {
        sequence_id: 'seq_import_perf_30f',
        name: 'Import Perf',
        kind: 'mv',
        width: 320,
        height: 180,
        aspect_ratio: '16:9',
        fps: { num: 30, den: 1 },
        audio_sample_rate: 48000,
        color_space: 'BT.709_SDR',
        target_duration: rt(900, 30),
        origin_binding: null,
        template_version: null,
        output_policy: {
          allowed_audio_roles: ['master_audio', 'bgm', 'dialogue', 'sfx'],
          embedded_audio_allowed: false,
        },
      },
      tracks: [
        {
          track_id: 'trk_v1',
          kind: 'video_primary',
          order: 0,
          magnetic_mode: false,
          muted: false,
          export_enabled: true,
        },
        {
          track_id: 'trk_a_master',
          kind: 'audio_master',
          order: 1,
          magnetic_mode: false,
          muted: false,
          export_enabled: true,
        },
      ],
      clips: [],
      subtitles: [],
      markers: {
        beat_grid_status: 'MISSING',
        beats: [],
        song_sections: [],
        vocal_sync_anchors: [],
        dialogue_segments: [],
        dialogue_pauses: [],
        reversal_points: [],
      },
    },
    lock_table: [],
    cumulative_protected_set: {
      as_of_rev: 0,
      protected_lock_id_set: [],
      entries: [],
    },
  };
}

async function startServer(root) {
  const cacheDir = path.join(root, 'cache');
  const outDir = path.join(root, 'out');
  const mediaRoot = path.join(root, 'media');
  for (const d of [cacheDir, outDir, mediaRoot]) fs.mkdirSync(d, { recursive: true });
  const projectPath = path.join(root, 'project.json');
  fs.writeFileSync(projectPath, JSON.stringify(buildEmptyTimelineProject(), null, 2));
  const logPath = path.join(root, 'server.log');
  const logFd = fs.openSync(logPath, 'w');
  const child = spawn(
    binary,
    [
      '--headless-server',
      '--project', projectPath,
      '--media-root', mediaRoot,
      '--cache-dir', cacheDir,
      '--out-dir', outDir,
      '--dist-dir', path.join(repo, 'dist', 'web'),
      '--surface', 'embedded',
      '--machine-tag', 'mac2',
    ],
    {
      cwd: repo,
      env: {
        ...process.env,
        MONTACUT_FFMPEG_BIN: ffmpeg,
        MONTACUT_FFPROBE_BIN: ffprobe,
        MONTACUT_TRACE_IMPORT: '1',
        RUST_BACKTRACE: '1',
      },
      stdio: ['ignore', logFd, logFd],
    }
  );
  let baseUrl = null;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const text = fs.readFileSync(logPath, 'utf8');
    const m = text.match(/MONTACUT_HEADLESS_SERVER_READY\s+(http:\/\/[^\s]+)/);
    if (m) {
      baseUrl = m[1].replace(/\/+$/, '');
      break;
    }
    if (child.exitCode !== null) throw new Error(`server exited ${child.exitCode}: ${text}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  if (!baseUrl) throw new Error(`server ready timeout: ${fs.readFileSync(logPath, 'utf8')}`);
  return { child, baseUrl, cacheDir, mediaRoot, logPath };
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 2000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function postJson(base, route, body) {
  const t0 = performance.now();
  const res = await fetch(base + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const text = await res.text();
  const wallMs = performance.now() - t0;
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep null */ }
  return { status: res.status, json, text, wallMs };
}

async function getTimed(base, route) {
  const t0 = performance.now();
  const res = await fetch(base + route);
  const buf = await res.arrayBuffer();
  return { status: res.status, bytes: buf.byteLength, wallMs: performance.now() - t0 };
}

function listCacheFiles(cacheDir, sub, suffix) {
  const dir = path.join(cacheDir, sub);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((n) => n.endsWith(suffix)).map((n) => path.join(dir, n));
}

function assetIdsInSidecars(cacheDir, sub, suffix) {
  const ids = new Set();
  for (const p of listCacheFiles(cacheDir, sub, suffix)) {
    try {
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (j.asset_id) ids.add(j.asset_id);
    } catch { /* ignore partial */ }
  }
  return ids;
}

async function waitForBackground(cacheDir, assetIds, timeoutMs = 60_000) {
  const t0 = performance.now();
  const needProxies = assetIds.video;
  const needWaveforms = assetIds.audioOrEmbedded;
  let proxyDoneMs = null;
  let waveformDoneMs = null;
  while (performance.now() - t0 < timeoutMs) {
    const proxies = assetIdsInSidecars(cacheDir, 'proxies', '.proxy_map.json');
    const waves = assetIdsInSidecars(cacheDir, 'waveforms', '.wfidx.json');
    const pOk = needProxies.every((id) => proxies.has(id));
    const wOk = needWaveforms.every((id) => waves.has(id));
    if (pOk && proxyDoneMs === null) proxyDoneMs = performance.now() - t0;
    if (wOk && waveformDoneMs === null) waveformDoneMs = performance.now() - t0;
    if (pOk && wOk) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  return {
    proxy_done_ms: proxyDoneMs === null ? null : +proxyDoneMs.toFixed(1),
    waveform_done_ms: waveformDoneMs === null ? null : +waveformDoneMs.toFixed(1),
  };
}

async function runCase(name, paths, { placement = false, waveformImmediate = false } = {}) {
  const root = path.join(runDir, `${tag}-${name}`);
  if (fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });
  const { child, baseUrl, cacheDir, logPath } = await startServer(root);
  try {
    const imp = await postJson(baseUrl, '/api/media/import', { paths });
    if (imp.status !== 200 || !imp.json?.ok) {
      throw new Error(`${name} import failed ${imp.status}: ${imp.text.slice(0, 500)}`);
    }
    const assets = imp.json.assets;
    const ids = {
      video: assets.filter((a) => a.media_kind === 'video').map((a) => a.asset_id),
      audioOrEmbedded: assets
        .filter((a) => a.media_kind === 'audio' || a.embedded_audio_present)
        .map((a) => a.asset_id),
    };
    const out = {
      case: name,
      count: paths.length,
      import_http_ms: +imp.wallMs.toFixed(1),
      assets: assets.length,
      rejected: imp.json.rejected?.length ?? 0,
      first_asset: assets[0]
        ? { asset_id: assets[0].asset_id, rel_path: assets[0].rel_path, media_kind: assets[0].media_kind }
        : null,
    };

    if (waveformImmediate && ids.audioOrEmbedded.length > 0) {
      const aid = ids.audioOrEmbedded[0];
      const wf = await getTimed(
        baseUrl,
        `/api/waveform?asset_id=${encodeURIComponent(aid)}&lod=1024&start_bin=0&count=48`
      );
      out.waveform_immediate_ms = +wf.wallMs.toFixed(1);
      out.waveform_immediate_status = wf.status;
      out.waveform_immediate_bytes = wf.bytes;
    }

    if (placement && ids.video.length > 0) {
      const asset = assets.find((a) => a.media_kind === 'video');
      const fps = imp.json.project.timeline.sequence.fps;
      const durFrames = Math.max(
        1,
        Math.floor(
          (asset.duration.num * asset.duration.rate_den * fps.num) /
            (asset.duration.timebase * fps.den) +
            1e-9
        )
      );
      const place = await postJson(baseUrl, '/api/session/pointer', {
        DropAssetOverwrite: {
          track_id: 'trk_v1',
          target_time: rt(0, fps.num),
          duration: rt(durFrames, fps.num),
          asset_id: asset.asset_id,
          src_range: rng(0, durFrames, fps.num),
          new_clip_id: `clp_import_perf_${name}`,
          role_hint: asset.role || null,
          snap_targets: [],
        },
      });
      out.place_ms = +place.wallMs.toFixed(1);
      out.place_status = place.status;
      out.place_committed = Boolean(place.json?.outcome?.Committed);
      if (!out.place_committed) out.place_outcome = place.json?.outcome;
      const png = await getTimed(
        baseUrl,
        '/api/preview/frame.png?timeline_frame=0&max_width=320&max_height=180'
      );
      out.first_preview_png_ms = +png.wallMs.toFixed(1);
      out.first_preview_png_status = png.status;
      out.first_preview_png_bytes = png.bytes;
    }

    const bgStart = performance.now();
    out.background = await waitForBackground(cacheDir, ids);
    out.background_total_ms = +(performance.now() - bgStart).toFixed(1);
    await stopServer(child);
    const log = fs.readFileSync(logPath, 'utf8');
    out.trace = log
      .split('\n')
      .filter((line) => line.startsWith('[import-trace]') || line.startsWith('[import-api-trace]'))
      .slice(0, 20);
    return out;
  } finally {
    await stopServer(child);
  }
}

function timeSync(fn) {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
}

function sha256File(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(64 * 1024);
  try {
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      h.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

function probeStreams(file) {
  const r = spawnSync(ffprobe, [
    '-v', 'error', '-protocol_whitelist', 'file,pipe',
    '-show_format', '-show_streams', '-of', 'json', file,
  ], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffprobe streams failed: ${r.stderr}`);
}

function probePackets(file) {
  const r = spawnSync(ffprobe, [
    '-v', 'error', '-protocol_whitelist', 'file,pipe',
    '-select_streams', '0', '-show_entries', 'packet=pts,dts,duration,flags',
    '-of', 'json', file,
  ], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffprobe packets failed: ${r.stderr}`);
}

function measureComponents(files, label) {
  const compDir = path.join(runDir, `${tag}-components-${label}`);
  if (fs.existsSync(compDir)) fs.rmSync(compDir, { recursive: true, force: true });
  fs.mkdirSync(compDir, { recursive: true });
  const copied = files.map((f) => path.join(compDir, path.basename(f)));
  const copyMs = timeSync(() => {
    for (let i = 0; i < files.length; i++) fs.copyFileSync(files[i], copied[i]);
  });
  const hashMs = timeSync(() => {
    for (const f of copied) sha256File(f);
  });
  const streamsMs = timeSync(() => {
    for (const f of copied) probeStreams(f);
  });
  const packetsMs = timeSync(() => {
    for (const f of copied) probePackets(f);
  });
  return {
    files: files.length,
    copy_ms: +copyMs.toFixed(1),
    sha256_ms: +hashMs.toFixed(1),
    ffprobe_streams_ms: +streamsMs.toFixed(1),
    ffprobe_packets_ms: +packetsMs.toFixed(1),
    sum_ms: +(copyMs + hashMs + streamsMs + packetsMs).toFixed(1),
  };
}

const result = {
  tag,
  timestamp: new Date().toISOString(),
  binary,
  repo,
  media_source: mediaSource,
  cases: {},
  components: {},
};

result.cases.single_clip = await runCase('single_clip', [allClips[0]], {
  placement: true,
});
result.cases.multi_30_clips = await runCase('multi_30_clips', allClips, {
  placement: true,
});
result.cases.master_wav = await runCase('master_wav', [masterWav], {
  waveformImmediate: true,
});

if (!skipComponents) {
  result.components.single_clip = measureComponents([allClips[0]], 'single');
  result.components.multi_30_clips = measureComponents(allClips, 'multi30');
  result.components.master_wav = measureComponents([masterWav], 'wav');
}

fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
