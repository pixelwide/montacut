import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const BIN = process.env.MONTACUT_BIN || path.join(os.homedir(), 'monta-target-overlap-fade/release/montacut_desktop');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const FFPROBE = '/opt/homebrew/bin/ffprobe';
const RUN = path.join(OUT, 'run');
const MEDIA = path.join(RUN, 'media');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const relHome = (p) => (p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : p);
const round3 = (v) => Math.round(v * 1000) / 1000;

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['media/src', 'cache', 'out', 'store', 'chrome', 'frames/preview-before', 'frames/preview-after', 'frames/mp4-before', 'frames/mp4-after']) {
  fs.mkdirSync(path.join(RUN, d), { recursive: true });
}
for (const sub of ['frames', 'screens']) fs.mkdirSync(path.join(OUT, sub), { recursive: true });

function makeClip(file, color, freq, frames) {
  const out = path.join(MEDIA, 'src', file);
  const seconds = frames / 30;
  execFileSync(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=30:d=${seconds}`,
    '-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=48000:duration=${seconds}`,
    '-af', 'volume=0.4',
    '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out,
  ]);
  return out;
}
const CLIP_FRAMES = 60;
const redFile = makeClip('red_440.mp4', '0xB43C3C', 440, CLIP_FRAMES);
const blueFile = makeClip('blue_880.mp4', '0x3C3CB4', 880, CLIP_FRAMES);
const TOTAL = 105;

const rt = (num, timebase, rate_den = 1) => ({ num, timebase, rate_den });
const rng = (s, e, timebase) => ({ start: rt(s, timebase), end: rt(e, timebase) });
const identityTransform = () => ({
  x_micro: 0, y_micro: 0, scale_x_micro: 1000000, scale_y_micro: 1000000,
  crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
  opacity_micro: 1000000, keyframes: [],
});
const asset = (id, rel, abs) => ({
  asset_id: id, rel_path: rel, content_sha256: sha256File(abs), media_kind: 'video', role: 'drama',
  sub_role: null, source_part_id: null, pool_status: 'active_valid', quarantine_reason: null,
  stream_timebase: 30, source_start: rt(0, 30), duration: rt(CLIP_FRAMES, 30),
  embedded_audio_present: true, proxy_map_ref: null, status: 'online', rights_note: 'synthetic',
});
const clip = (id, track, assetId, start, end) => ({
  clip_id: id, track_id: track, asset_id: assetId, role_hint: 'drama', sub_role_hint: null,
  src_range: rng(0, end - start, 30), tl_range: rng(start, end, 30),
  speed: { num: 1, den: 1 }, speed_approved: false, freeze_pad_frames: 0, freeze_pad_approved: false,
  enabled: true, transform: identityTransform(),
  audio_link: { linked_audio_clip_id: null, gain_milli_db: 0, muted: false, l_cut_offset: rt(0, 30), audio_tail_range: null },
  sync_parent: { parent_clip_id: null, offset: rt(0, 30) },
  transition_in: null, transition_out: null, speed_ramp: null,
  origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
});
// Before: red [0,60), blue [60,120) adjacent (no overlap). Target duration 105 clips blue at end.
const project = {
  schema_version: 'montacut-ir/0.2.1', project_id: 'proj_overlap_fade_evidence', current_rev: 0, audit_seq: 0,
  active_branch_id: null,
  assets: [
    asset('ast_red', 'src/red_440.mp4', redFile),
    asset('ast_blue', 'src/blue_880.mp4', blueFile),
  ],
  segment_tags: [],
  timeline: {
    overlap_mode: false,
    sequence: {
      sequence_id: 'seq_overlap_fade_evidence', name: 'Overlap fade evidence', kind: 'mv', width: 320, height: 180,
      aspect_ratio: '16:9', fps: { num: 30, den: 1 }, audio_sample_rate: 48000, color_space: 'bt709',
      target_duration: rt(TOTAL, 30), origin_binding: null, template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: true },
    },
    tracks: [
      { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, solo: false, export_enabled: true },
    ],
    clips: [
      clip('clp_red', 'trk_v1', 'ast_red', 0, 60),
      clip('clp_blue', 'trk_v1', 'ast_blue', 60, 105),
    ],
    subtitles: [],
    markers: {
      beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [],
      dialogue_segments: [], dialogue_pauses: [], reversal_points: [],
    },
  },
  lock_table: [],
  cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};
const projectPath = path.join(RUN, 'project.json');
fs.writeFileSync(projectPath, JSON.stringify(project, null, 2));

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(BIN, [
      '--headless-server', '--project', projectPath, '--media-root', MEDIA,
      '--cache-dir', path.join(RUN, 'cache'), '--out-dir', path.join(RUN, 'out'),
      '--store-dir', path.join(RUN, 'store'), '--dist-dir', path.join(ROOT, 'dist/web'),
    ], {
      cwd: ROOT,
      env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}`, MONTACUT_FFMPEG_BIN: FFMPEG, MONTACUT_FFPROBE_BIN: FFPROBE },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    const timer = setTimeout(() => reject(new Error('server timeout\n' + log)), 30000);
    const check = () => {
      const m = log.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve({ child, base: m[1].replace(/\/$/, '') }); }
    };
    child.stdout.on('data', (d) => { log += d.toString(); check(); });
    child.stderr.on('data', (d) => { log += d.toString(); check(); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code}\n${log}`)); });
  });
}

async function api(base, method, p, body) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}: ${text}`);
  return json;
}

function renderRequest(base, outDir) {
  return api(base, 'POST', '/api/render/local', {
    compare_mode: 'sw-bitexact', preset: 'veryfast', out_dir: outDir,
    dual_verify: false, verify_replay: false, compare_preview: false,
    export_settings: { format: 'mp4', aspect: '16:9', width: 320, height: 180, fps: 30, bitrate_mbps: 8 },
  });
}

async function fetchPreviewWav(base, file) {
  const res = await fetch(`${base}/api/audio/preview_wav`);
  if (!res.ok) throw new Error(`preview wav: ${res.status} ${await res.text()}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

async function fetchPreviewFrame(base, timelineFrame, file) {
  const url = `${base}/api/preview/frame.png?timeline_frame=${timelineFrame}&show_safe_area=false&show_timecode=false&show_subtitles=false&branch=`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`preview frame ${timelineFrame}: ${res.status} ${await res.text()}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

function decodePcm(file) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-vn', '-f', 'f32le', '-ac', '1', '-ar', '48000', '-'], { maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`decodePcm failed: ${r.stderr?.toString()}`);
  const buf = r.stdout;
  return new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4));
}
function goertzelAmp(samples, startSample, length, freq, sr = 48000) {
  const n = Math.min(length, samples.length - startSample);
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i += 1) {
    const w = 2 * Math.PI * freq * i / sr;
    const s = samples[startSample + i];
    re += s * Math.cos(w);
    im += s * Math.sin(w);
  }
  return (2 * Math.hypot(re, im)) / Math.max(1, n);
}
function overlapAudioMetrics(file) {
  const pcm = decodePcm(file);
  const window = 0.12;
  const n = Math.round(window * 48000);
  const at = (sec) => {
    const start = Math.max(0, Math.round((sec - window / 2) * 48000));
    return {
      sec,
      amp440: round3(goertzelAmp(pcm, start, n, 440)),
      amp880: round3(goertzelAmp(pcm, start, n, 880)),
    };
  };
  return [1.40, 1.52, 1.75, 1.97, 2.10].map(at);
}
function decodeImageMeanRgb(file) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`decodeImageMeanRgb failed: ${r.stderr?.toString()}`);
  const buf = r.stdout;
  let rr = 0; let gg = 0; let bb = 0; const n = Math.floor(buf.length / 3);
  for (let i = 0; i < n; i += 1) { rr += buf[i * 3]; gg += buf[i * 3 + 1]; bb += buf[i * 3 + 2]; }
  return [round3(rr / n), round3(gg / n), round3(bb / n)];
}
function decodeVideoFrameMeans(file) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-an', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 128 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`decodeVideo failed: ${r.stderr?.toString()}`);
  const buf = r.stdout;
  const frameSize = 320 * 180 * 3;
  const count = Math.floor(buf.length / frameSize);
  const means = [];
  for (let f = 0; f < count; f += 1) {
    let rr = 0; let gg = 0; let bb = 0;
    const off = f * frameSize;
    for (let i = 0; i < frameSize; i += 3) {
      rr += buf[off + i]; gg += buf[off + i + 1]; bb += buf[off + i + 2];
    }
    const n = frameSize / 3;
    means.push([round3(rr / n), round3(gg / n), round3(bb / n)]);
  }
  return means;
}
function extractVideoFrame(mp4, frameIndex, outFile) {
  execFileSync(FFMPEG, ['-y', '-v', 'error', '-i', mp4, '-vf', `select=eq(n\\,${frameIndex})`, '-frames:v', '1', outFile]);
  return outFile;
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
      }
    };
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return await new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  binary: relHome(BIN),
  binarySha256: sha256File(BIN),
  distIndexSha256: sha256File(path.join(ROOT, 'dist/web/index.html')),
  checks: {},
  evidence: {},
};
const server = await startServer();
let chrome;
try {
  const base = server.base;
  const evalJs = async (cdp, expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };

  // --- BEFORE (overlap mode OFF, adjacent clips) ---
  const beforePreviewWav = await fetchPreviewWav(base, path.join(OUT, 'before-preview.wav'));
  const beforeRender = await renderRequest(base, path.join(RUN, 'out', 'before'));
  if (!beforeRender.ok) throw new Error('before render failed: ' + JSON.stringify(beforeRender));
  const beforeMp4Means = decodeVideoFrameMeans(beforeRender.run_a_mp4);
  const beforePreviewMeans = {};
  for (const tf of [0, 44, 45, 52, 59, 60, 104]) {
    const file = path.join(RUN, 'frames', 'preview-before', `frame-${String(tf).padStart(3, '0')}.png`);
    await fetchPreviewFrame(base, tf, file);
    beforePreviewMeans[tf] = decodeImageMeanRgb(file);
  }
  report.evidence.before = {
    previewMeans: beforePreviewMeans,
    mp4Means: { 0: beforeMp4Means[0], 44: beforeMp4Means[44], 45: beforeMp4Means[45], 52: beforeMp4Means[52], 59: beforeMp4Means[59], 60: beforeMp4Means[60], 104: beforeMp4Means[104] },
    audio: overlapAudioMetrics(beforePreviewWav),
  };
  report.checks.beforeTopmostOnly = beforePreviewMeans[52][0] > 180 && beforePreviewMeans[52][2] < 80;

  // --- UI before + click overlap mode toggle + real drag to overlap ---
  const port = 9800 + Math.floor(Math.random() * 100);
  chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(RUN, 'chrome')}`,
    '--window-size=1480,920', base + '/',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let cdp;
  for (let i = 0; i < 100; i++) {
    try {
      const list = await (await fetch(`http://localhost:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.url.startsWith('http'));
      if (page) { cdp = new CDP(page.webSocketDebuggerUrl); break; }
    } catch {}
    await sleep(150);
  }
  if (!cdp) throw new Error('chrome CDP unavailable');
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: base + '/' });
  const wait = async (expr, ms = 25000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(cdp, expr)) return true;
      await sleep(150);
    }
    const dbg = await evalJs(cdp, `({ href: location.href, title: document.title, text: document.body?.innerText?.slice(0, 800) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const screenshot = async (relPath) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, relPath), Buffer.from(r.data, 'base64'));
  };
  const jsClick = async (sel) => {
    const ok = await evalJs(cdp, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
    if (!ok) throw new Error('missing ' + sel);
    await sleep(500);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"], [data-testid="clip-body-clp_red"]'))`);
  if (await evalJs(cdp, `Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await jsClick('[data-testid="language-option-ko"]');
  }
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp_blue"]'))`);
  await wait(`Boolean(document.querySelector('[data-testid="timeline-overlap-mode-toggle"]'))`);
  await screenshot('screens/before-ui.png');
  report.evidence.uiBefore = await evalJs(cdp, `({
    toggle: Boolean(document.querySelector('[data-testid="timeline-overlap-mode-toggle"]')),
    pressed: document.querySelector('[data-testid="timeline-overlap-mode-toggle"]')?.getAttribute('aria-pressed'),
    redBox: (() => { const r = document.querySelector('[data-testid="clip-body-clp_red"]')?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; })(),
    blueBox: (() => { const r = document.querySelector('[data-testid="clip-body-clp_blue"]')?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; })()
  })`);

  await jsClick('[data-testid="timeline-overlap-mode-toggle"]');
  await wait(`fetch('/api/overlap/state').then(r=>r.json()).then(s=>s.overlap_mode===true)`);
  // Drag blue left by 25% of its 45-frame width => 11 frames? clip width 45f; use 15/45 = 1/3 => 15 frames.
  const dragGeom = await evalJs(cdp, `(() => {
    const el = document.querySelector('[data-testid="clip-body-clp_blue"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width };
  })()`);
  if (!dragGeom) throw new Error('blue clip geometry missing');
  const dx = -dragGeom.w * (15 / 45);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragGeom.x, y: dragGeom.y, button: 'left', clickCount: 1 });
  for (let i = 1; i <= 10; i += 1) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragGeom.x + (dx * i) / 10, y: dragGeom.y, button: 'left', buttons: 1 });
    await sleep(30);
  }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragGeom.x + dx, y: dragGeom.y, button: 'left', clickCount: 1 });
  await sleep(900);
  let overlapState = null;
  for (let i = 0; i < 40; i += 1) {
    overlapState = await api(base, 'GET', '/api/overlap/state');
    if (overlapState.transitions?.some((t) => t.kind === 'video' && t.start_frame === 45 && t.end_frame === 60)) break;
    await sleep(150);
  }
  if (!overlapState.transitions?.some((t) => t.kind === 'video' && t.start_frame === 45 && t.end_frame === 60)) {
    throw new Error('UI drag did not create 45-60 overlap transition: ' + JSON.stringify(overlapState));
  }
  const afterBoot = await api(base, 'GET', '/api/bootstrap');
  const blueClip = afterBoot.project.timeline.clips.find((c) => c.clip_id === 'clp_blue');
  report.evidence.uiAfter = {
    dragDxPx: round3(dx),
    blueStartFrame: blueClip.tl_range.start.num,
    overlapMode: afterBoot.project.timeline.overlap_mode,
    overlapState,
    togglePressed: await evalJs(cdp, `document.querySelector('[data-testid="timeline-overlap-mode-toggle"]')?.getAttribute('aria-pressed')`),
  };
  await screenshot('screens/after-ui.png');

  // --- AFTER (overlap mode ON, 15f = 0.5s crossfade) ---
  const afterPreviewWav = await fetchPreviewWav(base, path.join(OUT, 'after-preview.wav'));
  const afterRender = await renderRequest(base, path.join(RUN, 'out', 'after'));
  if (!afterRender.ok) throw new Error('after render failed: ' + JSON.stringify(afterRender));
  const afterMp4Means = decodeVideoFrameMeans(afterRender.run_a_mp4);
  const afterPreviewMeans = {};
  for (const tf of [0, 44, 45, 52, 59, 60, 104]) {
    const file = path.join(RUN, 'frames', 'preview-after', `frame-${String(tf).padStart(3, '0')}.png`);
    await fetchPreviewFrame(base, tf, file);
    afterPreviewMeans[tf] = decodeImageMeanRgb(file);
    if ([45, 52, 59].includes(tf)) {
      fs.copyFileSync(file, path.join(OUT, 'frames', `preview-frame-${String(tf).padStart(3, '0')}.png`));
    }
    if ([45, 52, 59, 60].includes(tf)) {
      const mp4Frame = path.join(OUT, 'frames', `mp4-frame-${String(tf).padStart(3, '0')}.png`);
      extractVideoFrame(afterRender.run_a_mp4, tf, mp4Frame);
    }
  }
  fs.copyFileSync(path.join(RUN, 'frames', 'preview-before', 'frame-052.png'), path.join(OUT, 'frames', 'before-preview-frame-052.png'));
  fs.copyFileSync(path.join(RUN, 'frames', 'preview-after', 'frame-052.png'), path.join(OUT, 'frames', 'after-preview-frame-052.png'));

  const afterAudioPreview = overlapAudioMetrics(afterPreviewWav);
  const afterAudioExport = overlapAudioMetrics(afterRender.run_a_wav);
  report.evidence.after = {
    previewMeans: afterPreviewMeans,
    mp4Means: { 0: afterMp4Means[0], 44: afterMp4Means[44], 45: afterMp4Means[45], 52: afterMp4Means[52], 59: afterMp4Means[59], 60: afterMp4Means[60], 104: afterMp4Means[104] },
    audioPreview: afterAudioPreview,
    audioExport: afterAudioExport,
    overlapState,
  };
  const pm = afterPreviewMeans;
  const mm = afterMp4Means;
  report.checks.previewCrossDissolve =
    pm[44][0] > 180 && pm[44][2] < 80 &&
    pm[52][0] > 90 && pm[52][0] < 180 && pm[52][2] > 80 && pm[52][2] < 180 &&
    pm[59][2] > 180 && pm[59][0] < 90 &&
    pm[60][2] > 180 && pm[60][0] < 90;
  report.checks.mp4CrossDissolve =
    mm[44][0] > 160 && mm[44][2] < 90 &&
    mm[52][0] > 90 && mm[52][0] < 180 && mm[52][2] > 80 && mm[52][2] < 180 &&
    mm[59][2] > 160 && mm[59][0] < 100 &&
    mm[60][2] > 160 && mm[60][0] < 100;
  report.checks.previewMp4Aligned =
    Math.abs(pm[52][0] - mm[52][0]) < 25 && Math.abs(pm[52][2] - mm[52][2]) < 25;
  // Audio crossfade: at 1.75s (mid overlap) both frequencies present at ~half;
  // at 1.40s only red (440), at 2.10s only blue (880).
  const ap = afterAudioPreview;
  const ae = afterAudioExport;
  report.checks.audioCrossfade =
    ap[0].amp440 > 0.035 && ap[0].amp880 < 0.008 &&
    ap[2].amp440 > 0.018 && ap[2].amp880 > 0.018 &&
    ap[4].amp440 < 0.008 && ap[4].amp880 > 0.035 &&
    ae[0].amp440 > 0.035 && ae[0].amp880 < 0.008 &&
    ae[2].amp440 > 0.018 && ae[2].amp880 > 0.018 &&
    ae[4].amp440 < 0.008 && ae[4].amp880 > 0.035;

  // --- Mode OFF restores legacy topmost behavior; layers preserved (non-destructive) ---
  const offResp = await api(base, 'POST', '/api/overlap/mode', { enabled: false });
  if (!offResp.outcome?.Committed) throw new Error('mode off failed');
  const offPreviewFile = path.join(RUN, 'frames', 'preview-after', 'frame-052-off.png');
  await fetchPreviewFrame(base, 52, offPreviewFile);
  const offMean = decodeImageMeanRgb(offPreviewFile);
  const offBlue = offResp.project.timeline.clips.find((c) => c.clip_id === 'clp_blue');
  const offLayersPreserved = offBlue.effects.filter((l) => l.params?.overlapCrossfade === true).length;
  report.evidence.modeOff = {
    frame52Mean: offMean,
    overlapMode: offResp.project.timeline.overlap_mode,
    layersPreserved: offLayersPreserved,
    disabled: offBlue.effects.filter((l) => l.params?.overlapCrossfade === true).every((l) => l.enabled === false),
  };
  report.checks.modeOffTopmost = offMean[0] > 180 && offMean[2] < 80 && offLayersPreserved >= 2;
  await screenshot('screens/after-ui-mode-off.png');

  // --- API: re-enable, shorten transition via effects/params (0.25s = 8f), then restore ---
  const onResp = await api(base, 'POST', '/api/overlap/mode', { enabled: true });
  const blueOn = onResp.project.timeline.clips.find((c) => c.clip_id === 'clp_blue');
  const inLayer = blueOn.effects.find((l) => l.kind === 'video' && l.params?.overlapCrossfade === true && l.params?.overlapRole === 'in');
  const redOn = onResp.project.timeline.clips.find((c) => c.clip_id === 'clp_red');
  const outLayer = redOn.effects.find((l) => l.kind === 'video' && l.params?.overlapCrossfade === true && l.params?.overlapRole === 'out');
  // SetClipEffectParams replaces the whole params map, so keep the overlap
  // metadata keys while shortening only the fade length.
  await api(base, 'POST', '/api/effects/params', {
    clip_id: 'clp_red', effect_id: outLayer.id,
    params: { ...outLayer.params, fadeOutSeconds: '0.25' },
  });
  await api(base, 'POST', '/api/effects/params', {
    clip_id: 'clp_blue', effect_id: inLayer.id,
    params: { ...inLayer.params, fadeInSeconds: '0.25' },
  });
  const shortened = await api(base, 'GET', '/api/overlap/state');
  const shortVideo = shortened.transitions.find((t) => t.kind === 'video');
  report.evidence.apiShorten = { transition: shortVideo };
  report.checks.apiShorten = Boolean(shortVideo && shortVideo.duration_frames === 8);
  // Restore full 0.5s overlap length.
  await api(base, 'POST', '/api/effects/params', {
    clip_id: 'clp_red', effect_id: outLayer.id,
    params: { ...outLayer.params, fadeOutSeconds: '0.5' },
  });
  await api(base, 'POST', '/api/effects/params', {
    clip_id: 'clp_blue', effect_id: inLayer.id,
    params: { ...inLayer.params, fadeInSeconds: '0.5' },
  });
  const restored = await api(base, 'GET', '/api/overlap/state');
  report.checks.apiRestore = restored.transitions.some((t) => t.kind === 'video' && t.start_frame === 45 && t.end_frame === 60);

  report.checks.all = Object.entries(report.checks).every(([, v]) => v === true);
} finally {
  try { chrome?.kill('SIGTERM'); } catch {}
  try { server.child.kill('SIGTERM'); } catch {}
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
if (!report.checks.all) process.exit(1);
