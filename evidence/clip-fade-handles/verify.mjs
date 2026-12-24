import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const BIN = process.env.MONTACUT_BIN || path.join(os.homedir(), 'monta-target-clip-fade-handles/release/montacut_desktop');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const FFPROBE = '/opt/homebrew/bin/ffprobe';
const RUN = path.join(OUT, 'run');
const MEDIA = path.join(RUN, 'media');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const relHome = (p) => (p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : p);
const round3 = (v) => Math.round(v * 1000) / 1000;
const round4 = (v) => Math.round(v * 10000) / 10000;

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['media/src', 'cache', 'out', 'store', 'chrome', 'frames/preview-before', 'frames/preview-fade', 'frames/mp4-fade']) {
  fs.mkdirSync(path.join(RUN, d), { recursive: true });
}
fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });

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
const FRAMES_PER_CLIP = 60;
const clipSpecs = [
  ['clp1', 'clip1_red_440.mp4', '0xB43C3C', 440],
  ['clp2', 'clip2_green_660.mp4', '0x3CB43C', 660],
  ['clp3', 'clip3_blue_880.mp4', '0x3C3CB4', 880],
];
const files = clipSpecs.map(([, file, color, freq]) => makeClip(file, color, freq, FRAMES_PER_CLIP));
const totalFrames = FRAMES_PER_CLIP * clipSpecs.length;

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
  stream_timebase: 30, source_start: rt(0, 30), duration: rt(FRAMES_PER_CLIP, 30),
  embedded_audio_present: true, proxy_map_ref: null, status: 'online', rights_note: 'synthetic',
});
const clips = clipSpecs.map(([id], i) => ({
  clip_id: id, track_id: 'trk_v1', asset_id: `ast_${id}`, role_hint: 'drama', sub_role_hint: null,
  src_range: rng(0, FRAMES_PER_CLIP, 30),
  tl_range: rng(i * FRAMES_PER_CLIP, (i + 1) * FRAMES_PER_CLIP, 30),
  speed: { num: 1, den: 1 }, speed_approved: false, freeze_pad_frames: 0, freeze_pad_approved: false,
  enabled: true, transform: identityTransform(),
  audio_link: { linked_audio_clip_id: null, gain_milli_db: 0, muted: false, l_cut_offset: rt(0, 30), audio_tail_range: null },
  sync_parent: { parent_clip_id: null, offset: rt(0, 30) },
  transition_in: null, transition_out: null, speed_ramp: null,
  origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
}));
const project = {
  schema_version: 'montacut-ir/0.2.1', project_id: 'proj_clip_fade_handles', current_rev: 0, audit_seq: 0,
  active_branch_id: null,
  assets: clipSpecs.map(([id, file], i) => asset(`ast_${id}`, `src/${file}`, files[i])),
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_clip_fade_handles', name: 'Clip fade handles verification fixture', kind: 'mv', width: 320, height: 180,
      aspect_ratio: '16:9', fps: { num: 30, den: 1 }, audio_sample_rate: 48000, color_space: 'bt709',
      target_duration: rt(totalFrames, 30), origin_binding: null, template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: true },
    },
    tracks: [
      { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, export_enabled: true },
    ],
    clips,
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
fs.writeFileSync(projectPath, JSON.stringify(project));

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

function renderRequest(base, outDir, effectRecipes) {
  return api(base, 'POST', '/api/render/local', {
    compare_mode: 'sw-bitexact', preset: 'veryfast', out_dir: outDir,
    dual_verify: false, verify_replay: false, compare_preview: false,
    effect_recipes: effectRecipes,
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
function windowRms(samples, startSec, durSec = 0.03, sr = 48000) {
  const start = Math.max(0, Math.round(startSec * sr));
  const end = Math.min(samples.length, Math.round((startSec + durSec) * sr));
  let sum = 0;
  for (let i = start; i < end; i += 1) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}
function windowRmsCentered(samples, centerSec, durSec = 0.02, sr = 48000) {
  return windowRms(samples, centerSec - durSec / 2, durSec, sr);
}
function decodeImageMean(file) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`decodeImageMean failed: ${r.stderr?.toString()}`);
  const buf = r.stdout;
  let sum = 0;
  for (let i = 0; i < buf.length; i += 1) sum += buf[i];
  return sum / Math.max(1, buf.length);
}
function decodeVideoFrameMeans(file) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-an', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 128 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`decodeVideo failed: ${r.stderr?.toString()}`);
  const buf = r.stdout;
  const frameSize = 320 * 180 * 3;
  const count = Math.floor(buf.length / frameSize);
  const means = [];
  for (let f = 0; f < count; f += 1) {
    let sum = 0;
    const off = f * frameSize;
    for (let i = 0; i < frameSize; i += 1) sum += buf[off + i];
    means.push(sum / frameSize);
  }
  return means;
}
function extractVideoFrame(mp4, frameIndex, outFile) {
  execFileSync(FFMPEG, ['-y', '-v', 'error', '-i', mp4, '-vf', `select=eq(n\\,${frameIndex})`, '-frames:v', '1', outFile]);
  return outFile;
}
function linearGain(t, dur, fadeIn, fadeOut) {
  if (fadeIn > 0 && t < fadeIn) return t / fadeIn;
  if (fadeOut > 0 && t > dur - fadeOut) return (dur - t) / fadeOut;
  return 1;
}
function smoothGain(t, dur, fadeIn, fadeOut) {
  const x = linearGain(t, dur, fadeIn, fadeOut);
  return Math.sin((Math.PI / 2) * x);
}
function videoGainLinear(localFrame, total, inFrames, outFrames) {
  let g = 1;
  if (inFrames > 0 && localFrame < inFrames) g *= localFrame / inFrames;
  if (outFrames > 0 && localFrame + outFrames >= total) g *= (total - localFrame) / outFrames;
  return g;
}
function videoGainSmooth(localFrame, total, inFrames, outFrames) {
  const x = videoGainLinear(localFrame, total, inFrames, outFrames);
  return Math.sin((Math.PI / 2) * x);
}
function measureAudioCurve(effFile, baseFile, clipStartSec, times, expectedFn) {
  const eff = decodePcm(effFile);
  const base = decodePcm(baseFile);
  return times.map((localT) => {
    const t = clipStartSec + localT;
    const ratio = windowRmsCentered(eff, t) / Math.max(1e-9, windowRmsCentered(base, t));
    const expected = expectedFn(localT);
    return { localT, measuredGain: round3(ratio), expectedGain: round3(expected), error: round3(Math.abs(ratio - expected)) };
  });
}
function measureVideoCurve({ previewMeans, mp4Means, basePreviewMeans, baseMp4Means, clipOffset, localFrames, expectedFn }) {
  return localFrames.map((lf) => {
    const tf = clipOffset + lf;
    const p = previewMeans[tf] / Math.max(1e-9, basePreviewMeans[tf]);
    const m = mp4Means[tf] / Math.max(1e-9, baseMp4Means[tf]);
    const expected = expectedFn(lf);
    return {
      localFrame: lf,
      timelineFrame: tf,
      previewGain: round3(p),
      mp4Gain: round3(m),
      expectedGain: round3(expected),
      previewError: round3(Math.abs(p - expected)),
      mp4Error: round3(Math.abs(m - expected)),
      previewMp4Diff: round3(Math.abs(p - m)),
    };
  });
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
  const frameList = Array.from({ length: totalFrames }, (_, i) => i);
  const keyPreviewFrames = [0, 3, 7, 15, 30, 45, 52, 59, 60, 63, 67, 75, 90, 105, 112, 119];

  // --- Baseline audio/video ---
  const beforePreviewWav = await fetchPreviewWav(base, path.join(OUT, 'before-preview.wav'));
  const beforeRender = await renderRequest(base, path.join(RUN, 'out', 'before'));
  if (!beforeRender.ok) throw new Error('baseline render failed: ' + JSON.stringify(beforeRender));
  const beforePreviewPcm = decodePcm(beforePreviewWav);
  const beforeExportPcm = decodePcm(beforeRender.run_a_wav);
  const beforePreviewMeans = new Array(totalFrames).fill(0);
  const beforeMp4Means = decodeVideoFrameMeans(beforeRender.run_a_mp4);
  for (const tf of frameList) {
    const file = path.join(RUN, 'frames', 'preview-before', `frame-${String(tf).padStart(3, '0')}.png`);
    await fetchPreviewFrame(base, tf, file);
    beforePreviewMeans[tf] = decodeImageMean(file);
  }
  const baselineRms = {
    previewClip1: round3(windowRms(beforePreviewPcm, 0.75)),
    exportClip1: round3(windowRms(beforeExportPcm, 0.75)),
    previewClip2: round3(windowRms(beforePreviewPcm, 2.75)),
    exportClip2: round3(windowRms(beforeExportPcm, 2.75)),
  };

  // --- UI: before + real corner handle drags ---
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
  const screenshot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  };
  const clickSelector = async (sel) => {
    const rect = await evalJs(cdp, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await sleep(350);
  };
  const jsClick = async (sel) => {
    const ok = await evalJs(cdp, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
    if (!ok) throw new Error('missing ' + sel);
    await sleep(450);
  };
  const dragBy = async (handleSel, clipSel, fraction) => {
    const geom = await evalJs(cdp, `(() => {
      const h = document.querySelector(${JSON.stringify(handleSel)});
      const c = document.querySelector(${JSON.stringify(clipSel)});
      if (!h || !c) return null;
      const hr = h.getBoundingClientRect();
      const cr = c.getBoundingClientRect();
      return { hx: hr.x + hr.width / 2, hy: hr.y + hr.height / 2, cw: cr.width, cx: cr.x };
    })()`);
    if (!geom) throw new Error('missing drag geometry ' + handleSel);
    const dx = geom.cw * fraction;
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: geom.hx, y: geom.hy, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 8; i += 1) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: geom.hx + (dx * i) / 8, y: geom.hy, button: 'left', buttons: 1 });
      await sleep(35);
    }
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: geom.hx + dx, y: geom.hy, button: 'left', clickCount: 1 });
    await sleep(500);
    return { ...geom, dx };
  };
  const waitEffects = async (clipId, predicate) => {
    for (let i = 0; i < 40; i += 1) {
      const st = await api(base, 'GET', '/api/effects/state');
      const stack = st.stacks[clipId] ?? [];
      if (predicate(stack)) return stack;
      await sleep(150);
    }
    return (await api(base, 'GET', '/api/effects/state')).stacks[clipId] ?? [];
  };

  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"], [data-testid="clip-body-clp1"]'))`);
  if (await evalJs(cdp, `Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await jsClick('[data-testid="language-option-ko"]');
  }
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp1"]'))`);
  await clickSelector('[data-testid="clip-body-clp1"]');
  await wait(`Boolean(document.querySelector('[data-testid="fade-handle-in-clp1"]'))`);
  await screenshot('before-ui.png');
  report.uiBefore = await evalJs(cdp, `({
    handles: {
      in: Boolean(document.querySelector('[data-testid="fade-handle-in-clp1"]')),
      out: Boolean(document.querySelector('[data-testid="fade-handle-out-clp1"]'))
    },
    regions: document.querySelectorAll('[data-testid^="clip-fade-"][data-testid*="-region-"]').length
  })`);

  const inDrag = await dragBy('[data-testid="fade-handle-in-clp1"]', '[data-testid="clip-body-clp1"]', 0.25);
  let clp1Stack = await waitEffects('clp1', (stack) => {
    const a = stack.find((l) => l.kind === 'audio' && l.type === 'fade');
    return a && Math.abs(Number(a.params?.fadeInSeconds) - 0.5) < 0.04;
  });
  const outDrag = await dragBy('[data-testid="fade-handle-out-clp1"]', '[data-testid="clip-body-clp1"]', -0.25);
  clp1Stack = await waitEffects('clp1', (stack) => {
    const a = stack.find((l) => l.kind === 'audio' && l.type === 'fade');
    const v = stack.find((l) => l.kind === 'video' && l.type === 'fade');
    return a && v && Math.abs(Number(a.params?.fadeOutSeconds) - 0.5) < 0.04 && Math.abs(Number(v.params?.fadeOutSeconds) - 0.5) < 0.04;
  });
  await screenshot('after-ui-drag.png');
  await jsClick('[data-testid="inspector-tab-audio"]');
  await wait(`Boolean(document.querySelector('[data-testid="audio-fx-video-fade-section"]'))`);
  await screenshot('after-ui-audio-fade.png');
  const audioFadeLayer = clp1Stack.find((l) => l.kind === 'audio' && l.type === 'fade');
  const videoFadeLayer = clp1Stack.find((l) => l.kind === 'video' && l.type === 'fade');
  report.uiAfterDrag = await evalJs(cdp, `({
    inRegion: document.querySelector('[data-testid="clip-fade-in-region-clp1"]')?.getAttribute('data-fade-seconds') ?? null,
    outRegion: document.querySelector('[data-testid="clip-fade-out-region-clp1"]')?.getAttribute('data-fade-seconds') ?? null,
    inAria: document.querySelector('[data-testid="fade-handle-in-clp1"]')?.getAttribute('aria-valuenow') ?? null,
    outAria: document.querySelector('[data-testid="fade-handle-out-clp1"]')?.getAttribute('aria-valuenow') ?? null
  })`);
  report.dragGeometry = { inDrag, outDrag };
  report.checks.uiShowsCornerFadeHandles = report.uiBefore.handles.in === true && report.uiBefore.handles.out === true;
  report.checks.uiDragCreatesAudioAndVideoFadeLayers = Boolean(audioFadeLayer && videoFadeLayer);
  report.checks.uiDragSetsBothSidesHalfSecond = Boolean(
    audioFadeLayer && videoFadeLayer &&
    Math.abs(Number(audioFadeLayer.params.fadeInSeconds) - 0.5) < 0.04 &&
    Math.abs(Number(audioFadeLayer.params.fadeOutSeconds) - 0.5) < 0.04 &&
    Math.abs(Number(videoFadeLayer.params.fadeInSeconds) - 0.5) < 0.04 &&
    Math.abs(Number(videoFadeLayer.params.fadeOutSeconds) - 0.5) < 0.04
  );
  report.checks.uiShowsFadeRegions = Boolean(
    report.uiAfterDrag.inRegion !== null && report.uiAfterDrag.outRegion !== null &&
    Number(report.uiAfterDrag.inRegion) > 0.4 && Number(report.uiAfterDrag.outRegion) > 0.4
  );
  report.checks.uiShowsSeparateVideoFadeControls = Boolean(
    audioFadeLayer && await evalJs(cdp, `Boolean(document.querySelector('[data-testid="audio-video-fade-enabled-${videoFadeLayer?.id}"]'))`)
  );

  // --- Handle fade numeric: preview audio/video vs MP4 ---
  const handlePreviewWav = await fetchPreviewWav(base, path.join(OUT, 'handle-preview.wav'));
  const handleRender = await renderRequest(base, path.join(RUN, 'out', 'handle'));
  if (!handleRender.ok) throw new Error('handle render failed: ' + JSON.stringify(handleRender));
  const audioTimes = [0.0625, 0.125, 0.25, 0.375, 0.75, 1.75, 1.95];
  const audioPreviewCurve = measureAudioCurve(handlePreviewWav, beforePreviewWav, 0, audioTimes, (t) => linearGain(t, 2, 0.5, 0.5));
  const audioExportCurve = measureAudioCurve(handleRender.run_a_wav, beforeRender.run_a_wav, 0, audioTimes, (t) => linearGain(t, 2, 0.5, 0.5));
  const handlePreviewMeans = new Array(totalFrames).fill(0);
  const handleMp4Means = decodeVideoFrameMeans(handleRender.run_a_mp4);
  for (const tf of frameList) {
    const file = path.join(RUN, 'frames', 'preview-fade', `frame-${String(tf).padStart(3, '0')}.png`);
    await fetchPreviewFrame(base, tf, file);
    handlePreviewMeans[tf] = decodeImageMean(file);
  }
  const videoLocalFrames = [0, 3, 7, 15, 30, 45, 52, 59];
  const videoCurve = measureVideoCurve({
    previewMeans: handlePreviewMeans, mp4Means: handleMp4Means,
    basePreviewMeans: beforePreviewMeans, baseMp4Means: beforeMp4Means,
    clipOffset: 0, localFrames: videoLocalFrames,
    expectedFn: (lf) => videoGainLinear(lf, 60, 15, 15),
  });
  report.audio = { baselineRms, handlePreviewCurve: audioPreviewCurve, handleExportCurve: audioExportCurve };
  report.video = { handlePreviewMp4Curve: videoCurve };
  report.checks.audioFadePreviewMatchesLinear = audioPreviewCurve.every((p) => p.error <= 0.08);
  report.checks.audioFadeMp4MatchesLinear = audioExportCurve.every((p) => p.error <= 0.08);
  report.checks.audioFadePreviewMp4Consistent = audioPreviewCurve.every((p, i) => Math.abs(p.measuredGain - audioExportCurve[i].measuredGain) <= 0.1);
  report.checks.audioFadeInRampsUp = audioPreviewCurve.slice(0, 4).every((p, i, a) => i === 0 || p.measuredGain > a[i - 1].measuredGain);
  report.checks.audioFadeOutRampsDown = audioPreviewCurve[5].measuredGain > audioPreviewCurve[6].measuredGain;
  report.checks.videoFadePreviewMatchesLinear = videoCurve.every((p) => p.previewError <= 0.08);
  report.checks.videoFadeMp4MatchesLinear = videoCurve.every((p) => p.mp4Error <= 0.08);
  report.checks.videoFadePreviewMp4Consistent = videoCurve.every((p) => p.previewMp4Diff <= 0.1);
  report.checks.videoFadeStartsBlack = videoCurve[0].previewGain <= 0.03 && videoCurve[0].mp4Gain <= 0.03;
  report.checks.videoFadeRampsUpAndDown = videoCurve[2].previewGain > videoCurve[1].previewGain && videoCurve[6].previewGain > videoCurve[7].previewGain;

  // Frame evidence: preview PNGs + MP4 extracted PNGs for key frames.
  const evidenceFrames = [0, 7, 15, 52, 59];
  for (const lf of evidenceFrames) {
    const tag = String(lf).padStart(3, '0');
    await fetchPreviewFrame(base, lf, path.join(OUT, 'frames', `preview-clp1-frame-${tag}.png`));
    extractVideoFrame(handleRender.run_a_mp4, lf, path.join(OUT, 'frames', `mp4-clp1-frame-${tag}.png`));
  }

  // --- Non-destructive remove + undo/redo ---
  await api(base, 'POST', '/api/effects/set', { clip_id: 'clp1', effects: [] });
  const removedPreviewWav = await fetchPreviewWav(base, path.join(RUN, 'out', 'removed-preview.wav'));
  const removedFrameFile = await fetchPreviewFrame(base, 0, path.join(RUN, 'out', 'removed-frame0.png'));
  const removedRms = windowRms(decodePcm(removedPreviewWav), 0.125, 0.02);
  const removedFrameMean = decodeImageMean(removedFrameFile);
  const baselineRmsPoint = windowRmsCentered(beforePreviewPcm, 0.125, 0.02);
  const undo = await api(base, 'POST', '/api/session/undo', {});
  let state = await api(base, 'GET', '/api/effects/state');
  const undoRestored = (state.stacks.clp1 ?? []).filter((l) => l.type === 'fade').length === 2;
  const redo = await api(base, 'POST', '/api/session/redo', {});
  state = await api(base, 'GET', '/api/effects/state');
  const redoRemoved = (state.stacks.clp1 ?? []).filter((l) => l.type === 'fade').length === 0;
  const undo2 = await api(base, 'POST', '/api/session/undo', {});
  state = await api(base, 'GET', '/api/effects/state');
  const undoRestoredAgain = (state.stacks.clp1 ?? []).filter((l) => l.type === 'fade').length === 2;
  report.checks.removeFadeRestoresAudioAndVideo = Math.abs(removedRms - baselineRmsPoint) <= baselineRmsPoint * 0.05 && Math.abs(removedFrameMean - beforePreviewMeans[0]) <= 2;
  report.checks.undoRedoRestoresFadeLayers = undo.changed === true && undoRestored && redo.changed === true && redoRemoved && undo2.changed === true && undoRestoredAgain;

  // --- Separate audio/video control + save/reopen persistence ---
  await api(base, 'POST', '/api/effects/enable', { clip_id: 'clp1', effect_id: videoFadeLayer.id, enabled: false });
  const videoOffFrame = await fetchPreviewFrame(base, 0, path.join(RUN, 'out', 'video-off-frame0.png'));
  const videoOffMean = decodeImageMean(videoOffFrame);
  const videoOffPreviewWav = await fetchPreviewWav(base, path.join(RUN, 'out', 'video-off-preview.wav'));
  const videoOffAudioRatio = windowRmsCentered(decodePcm(videoOffPreviewWav), 0.125, 0.02) / Math.max(1e-9, baselineRmsPoint);
  await api(base, 'POST', '/api/effects/enable', { clip_id: 'clp1', effect_id: videoFadeLayer.id, enabled: true });
  await api(base, 'POST', '/api/effects/params', {
    clip_id: 'clp1', effect_id: videoFadeLayer.id,
    params: { fadeInSeconds: '0.25', fadeOutSeconds: '0.25', curve: 'linear' },
  });
  const separateFrameFile = await fetchPreviewFrame(base, 7, path.join(RUN, 'out', 'separate-video-frame7.png'));
  const separatePreviewMeans = decodeImageMean(separateFrameFile) / Math.max(1e-9, beforePreviewMeans[7]);
  report.separateControl = { videoOffFrameMean: round3(videoOffMean), baselineFrame0Mean: round3(beforePreviewMeans[0]), videoOffAudioRatio: round3(videoOffAudioRatio), separateVideoFrame7Gain: round3(separatePreviewMeans) };
  report.checks.videoFadeCanBeDisabledSeparately = Math.abs(videoOffMean - beforePreviewMeans[0]) <= 2 && Math.abs(videoOffAudioRatio - 0.25) <= 0.06;
  report.checks.videoFadeCanBeAdjustedSeparately = separatePreviewMeans > 0.7 && separatePreviewMeans < 0.98;
  await api(base, 'POST', '/api/effects/params', {
    clip_id: 'clp1', effect_id: videoFadeLayer.id,
    params: { fadeInSeconds: '0.5', fadeOutSeconds: '0.5', curve: 'linear' },
  });
  const save = await api(base, 'POST', '/api/project/save', {});
  const reopen = await api(base, 'POST', '/api/project/reopen_store', {});
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.saveReopenPersistsFadeLayers = save.ok === true && reopen.ok === true
    && (state.stacks.clp1 ?? []).filter((l) => l.type === 'fade').length === 2;

  // --- Smooth curve (clp2) + final render, preview vs MP4 ---
  await api(base, 'POST', '/api/effects/set', {
    clip_id: 'clp2',
    effects: [
      { id: 'fx-fade-audio', kind: 'audio', type: 'fade', enabled: true, bypass: false,
        params: { fadeInSeconds: '0.5', fadeOutSeconds: '0.5', curve: 'smooth' } },
      { id: 'fx-fade-video', kind: 'video', type: 'fade', enabled: true, bypass: false,
        params: { fadeInSeconds: '0.5', fadeOutSeconds: '0.5', curve: 'smooth' } },
    ],
  });
  const finalRender = await renderRequest(base, path.join(RUN, 'out', 'final'));
  if (!finalRender.ok) throw new Error('final render failed: ' + JSON.stringify(finalRender));
  const finalFrames = Number(execFileSync(FFPROBE, ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', finalRender.run_a_mp4], { encoding: 'utf8' }).trim());
  const finalPreviewWav = await fetchPreviewWav(base, path.join(OUT, 'final-preview.wav'));
  const finalMp4Means = decodeVideoFrameMeans(finalRender.run_a_mp4);
  const finalPreviewMeans = new Array(totalFrames).fill(0);
  for (const tf of [60, 63, 67, 75, 90, 105, 112, 119]) {
    const file = path.join(RUN, 'frames', 'preview-fade', `frame-${String(tf).padStart(3, '0')}.png`);
    await fetchPreviewFrame(base, tf, file);
    finalPreviewMeans[tf] = decodeImageMean(file);
  }
  const smoothAudioPreview = measureAudioCurve(finalPreviewWav, beforePreviewWav, 2, audioTimes, (t) => smoothGain(t, 2, 0.5, 0.5));
  const smoothAudioExport = measureAudioCurve(finalRender.run_a_wav, beforeRender.run_a_wav, 2, audioTimes, (t) => smoothGain(t, 2, 0.5, 0.5));
  const smoothVideoLocalFrames = [0, 3, 7, 15, 30, 45, 52, 59];
  const smoothVideoCurve = measureVideoCurve({
    previewMeans: finalPreviewMeans, mp4Means: finalMp4Means,
    basePreviewMeans: beforePreviewMeans, baseMp4Means: beforeMp4Means,
    clipOffset: 60, localFrames: smoothVideoLocalFrames,
    expectedFn: (lf) => videoGainSmooth(lf, 60, 15, 15),
  });
  report.smooth = {
    audioPreviewCurve: smoothAudioPreview,
    audioExportCurve: smoothAudioExport,
    videoPreviewMp4Curve: smoothVideoCurve,
  };
  report.checks.smoothAudioPreviewMp4Matches = smoothAudioPreview.every((p, i) => p.error <= 0.08 && smoothAudioExport[i].error <= 0.08 && Math.abs(p.measuredGain - smoothAudioExport[i].measuredGain) <= 0.1);
  report.checks.smoothVideoPreviewMp4Matches = smoothVideoCurve.every((p) => p.previewError <= 0.08 && p.mp4Error <= 0.08 && p.previewMp4Diff <= 0.1);
  report.checks.finalMp4RendersAllFrames = finalFrames === totalFrames;

  // Smooth evidence frames for clp2.
  for (const lf of evidenceFrames) {
    const tag = String(lf).padStart(3, '0');
    await fetchPreviewFrame(base, 60 + lf, path.join(OUT, 'frames', `preview-clp2-smooth-frame-${tag}.png`));
    extractVideoFrame(finalRender.run_a_mp4, 60 + lf, path.join(OUT, 'frames', `mp4-clp2-smooth-frame-${tag}.png`));
  }

  // --- AI recipe path: clear project stacks, call fade via effect_recipes ---
  await api(base, 'POST', '/api/effects/clear', { clip_ids: [] });
  const recipeRender = await renderRequest(base, path.join(RUN, 'out', 'recipe'), [
    {
      clipId: 'clp1',
      effectStack: [
        { id: 'fx-recipe-audio-fade', kind: 'audio', type: 'fade', enabled: true, bypass: false,
          params: { fadeInSeconds: '0.5', fadeOutSeconds: '0.5', curve: 'smooth' } },
        { id: 'fx-recipe-video-fade', kind: 'video', type: 'fade', enabled: true, bypass: false,
          params: { fadeInSeconds: '0.5', fadeOutSeconds: '0.5', curve: 'smooth' } },
      ],
    },
  ]);
  if (!recipeRender.ok) throw new Error('recipe render failed: ' + JSON.stringify(recipeRender));
  const recipeAudioCurve = measureAudioCurve(recipeRender.run_a_wav, beforeRender.run_a_wav, 0, [0.125, 0.25, 1.75], (t) => smoothGain(t, 2, 0.5, 0.5));
  const recipeMp4Means = decodeVideoFrameMeans(recipeRender.run_a_mp4);
  const recipeVideoCurve = [3, 7, 15, 52, 59].map((lf) => {
    const measured = recipeMp4Means[lf] / Math.max(1e-9, beforeMp4Means[lf]);
    const expected = videoGainSmooth(lf, 60, 15, 15);
    return { localFrame: lf, mp4Gain: round3(measured), expectedGain: round3(expected), mp4Error: round3(Math.abs(measured - expected)) };
  });
  report.recipe = { audioCurve: recipeAudioCurve, videoMp4Curve: recipeVideoCurve };
  report.checks.aiRecipeAudioFadeMatchesSmooth = recipeAudioCurve.every((p) => p.error <= 0.08);
  report.checks.aiRecipeVideoFadeMatchesSmooth = recipeVideoCurve.every((p) => p.mp4Error <= 0.08);

  // Apply via /api/effects/apply (AI API) then clear again.
  await api(base, 'POST', '/api/effects/apply', {
    clip_id: 'clp1',
    effect: { id: 'fx-api-audio-fade', kind: 'audio', type: 'fade', enabled: true, bypass: false,
      params: { fadeInSeconds: '0.25', fadeOutSeconds: '0.25', curve: 'linear' } },
  });
  await api(base, 'POST', '/api/effects/apply', {
    clip_id: 'clp1',
    effect: { id: 'fx-api-video-fade', kind: 'video', type: 'fade', enabled: true, bypass: false,
      params: { fadeInSeconds: '0.25', fadeOutSeconds: '0.25', curve: 'linear' } },
  });
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.apiApplyCreatesFadeLayers = (state.stacks.clp1 ?? []).some((l) => l.id === 'fx-api-audio-fade')
    && (state.stacks.clp1 ?? []).some((l) => l.id === 'fx-api-video-fade');
  await api(base, 'POST', '/api/effects/clear', { clip_ids: [] });
  const clearedPreviewWav = await fetchPreviewWav(base, path.join(OUT, 'cleared-preview.wav'));
  const clearedFrameFile = await fetchPreviewFrame(base, 0, path.join(RUN, 'out', 'cleared-frame0.png'));
  const clearedRms = windowRmsCentered(decodePcm(clearedPreviewWav), 0.125, 0.02);
  const clearedFrameMean = decodeImageMean(clearedFrameFile);
  report.checks.clearAllRestoresOriginal = Math.abs(clearedRms - baselineRmsPoint) <= baselineRmsPoint * 0.05 && Math.abs(clearedFrameMean - beforePreviewMeans[0]) <= 2;

  // Original clip data untouched.
  const boot = await api(base, 'GET', '/api/bootstrap');
  report.checks.originalClipDataUntouched = JSON.stringify(boot.project.timeline.clips.map((c) => ({
    clip_id: c.clip_id, asset_id: c.asset_id, src_range: c.src_range, tl_range: c.tl_range, transform: c.transform,
  }))) === JSON.stringify(clips.map((c) => ({
    clip_id: c.clip_id, asset_id: c.asset_id, src_range: c.src_range, tl_range: c.tl_range, transform: c.transform,
  })));

  report.render = {
    before: { mp4: path.relative(OUT, beforeRender.run_a_mp4), wav: path.relative(OUT, beforeRender.run_a_wav) },
    handle: { mp4: path.relative(OUT, handleRender.run_a_mp4), wav: path.relative(OUT, handleRender.run_a_wav), mp4_sha256: handleRender.mp4_sha256 },
    final: { mp4: path.relative(OUT, finalRender.run_a_mp4), wav: path.relative(OUT, finalRender.run_a_wav), mp4_sha256: finalRender.mp4_sha256 },
    recipe: { mp4: path.relative(OUT, recipeRender.run_a_mp4), wav: path.relative(OUT, recipeRender.run_a_wav), mp4_sha256: recipeRender.mp4_sha256 },
  };
  report.evidence = {
    beforeUi: 'before-ui.png',
    afterUiDrag: 'after-ui-drag.png',
    afterUiAudioFade: 'after-ui-audio-fade.png',
    beforePreviewWav: 'before-preview.wav',
    handlePreviewWav: 'handle-preview.wav',
    finalPreviewWav: 'final-preview.wav',
    clearedPreviewWav: 'cleared-preview.wav',
    previewFrames: evidenceFrames.map((f) => `frames/preview-clp1-frame-${String(f).padStart(3, '0')}.png`),
    mp4Frames: evidenceFrames.map((f) => `frames/mp4-clp1-frame-${String(f).padStart(3, '0')}.png`),
    smoothPreviewFrames: evidenceFrames.map((f) => `frames/preview-clp2-smooth-frame-${String(f).padStart(3, '0')}.png`),
    smoothMp4Frames: evidenceFrames.map((f) => `frames/mp4-clp2-smooth-frame-${String(f).padStart(3, '0')}.png`),
  };
  report.allChecksPass = Object.values(report.checks).every(Boolean);
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.allChecksPass) process.exitCode = 1;
} finally {
  try { chrome?.kill('SIGTERM'); } catch {}
  try { server.child.kill('SIGTERM'); } catch {}
  await sleep(300);
}
