import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const BIN = process.env.MONTACUT_BIN || path.join(os.homedir(), 'monta-target-audio-fx/release/montacut_desktop');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const FFPROBE = '/opt/homebrew/bin/ffprobe';
const RUN = path.join(OUT, 'run');
const MEDIA = path.join(RUN, 'media');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const relHome = (p) => (p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : p);

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['media/src', 'cache', 'out', 'store', 'chrome']) fs.mkdirSync(path.join(RUN, d), { recursive: true });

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
const FRAMES_PER_CLIP = 60; // 2 seconds per clip @ 30fps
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
const clips = clipSpecs.map(([id, , , ], i) => ({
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
  schema_version: 'montacut-ir/0.2.1', project_id: 'proj_audio_fx', current_rev: 0, audit_seq: 0,
  active_branch_id: null,
  assets: clipSpecs.map(([id, file, , ], i) => asset(`ast_${id}`, `src/${file}`, files[i])),
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_audio_fx', name: 'Audio FX verification fixture', kind: 'mv', width: 320, height: 180,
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
const db = (v) => 20 * Math.log10(Math.max(1e-9, v));
const round3 = (v) => Math.round(v * 1000) / 1000;

function measureFadeCurve(effectFile, baselineFile, clipStartSec, times, fadeIn, fadeOut) {
  const eff = decodePcm(effectFile);
  const base = decodePcm(baselineFile);
  return times.map((localT) => {
    const t = clipStartSec + localT;
    const ratio = windowRmsCentered(eff, t) / Math.max(1e-9, windowRmsCentered(base, t));
    let expected = 1;
    if (localT < fadeIn) expected = Math.sin((Math.PI / 2) * (localT / fadeIn));
    else if (localT > 2.0 - fadeOut) expected = Math.sin((Math.PI / 2) * ((2.0 - localT) / fadeOut));
    return { localT, measuredGain: round3(ratio), expectedGain: round3(expected), error: round3(Math.abs(ratio - expected)) };
  });
}

function measureVolumeKeyframes(effectFile, baselineFile, clipStartSec, times, keyframes) {
  const eff = decodePcm(effectFile);
  const base = decodePcm(baselineFile);
  const kfDb = (tMs) => {
    if (tMs <= keyframes[0].timeMs) return keyframes[0].db;
    for (let i = 0; i < keyframes.length - 1; i += 1) {
      const a = keyframes[i], b = keyframes[i + 1];
      if (tMs >= a.timeMs && tMs <= b.timeMs) {
        return a.db + ((b.db - a.db) * (tMs - a.timeMs)) / Math.max(1e-9, b.timeMs - a.timeMs);
      }
    }
    return keyframes[keyframes.length - 1].db;
  };
  return times.map((localT) => {
    const t = clipStartSec + localT;
    const measuredDb = db(windowRmsCentered(eff, t) / Math.max(1e-9, windowRmsCentered(base, t)));
    const expectedDb = kfDb(localT * 1000);
    return { localT, measuredDb: round3(measuredDb), expectedDb: round3(expectedDb), errorDb: round3(Math.abs(measuredDb - expectedDb)) };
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

  // --- Baseline audio: preview WAV + MP4/WAV export ---
  const beforePreviewWav = await fetchPreviewWav(base, path.join(OUT, 'before-preview.wav'));
  const beforeRender = await renderRequest(base, path.join(RUN, 'out', 'before'));
  if (!beforeRender.ok) throw new Error('baseline render failed: ' + JSON.stringify(beforeRender));
  const beforePreviewPcm = decodePcm(beforePreviewWav);
  const beforeExportPcm = decodePcm(beforeRender.run_a_wav);
  const baselineRms = {
    previewClip1: round3(windowRms(beforePreviewPcm, 0.75)),
    exportClip1: round3(windowRms(beforeExportPcm, 0.75)),
    previewOverall: round3(windowRms(beforePreviewPcm, 0, 6)),
    exportOverall: round3(windowRms(beforeExportPcm, 0, 6)),
  };

  // --- UI: before screenshot (audio tab empty) ---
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
    const dbg = await evalJs(cdp, `({ href: location.href, title: document.title, text: document.body?.innerText?.slice(0, 600) })`);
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
  const setField = async (sel, value) => {
    await evalJs(cdp, `(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) throw new Error('missing ' + ${JSON.stringify(sel)});
      el.value = ${JSON.stringify(String(value))};
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(450);
  };
  const setUiParam = async (clipId, effectId, key, value, selector) => {
    await setField(selector, value);
    for (let i = 0; i < 30; i += 1) {
      const st = await api(base, 'GET', '/api/effects/state');
      const layer = (st.stacks[clipId] ?? []).find((l) => l.id === effectId);
      const actual = layer?.params?.[key];
      const ok = typeof value === 'number' ? Number(actual) === value : String(actual) === String(value);
      if (ok) return true;
      await sleep(150);
    }
    return false;
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"], [data-testid="clip-body-clp1"]'))`);
  if (await evalJs(cdp, `Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await jsClick('[data-testid="language-option-ko"]');
  }
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp1"]'))`);
  await clickSelector('[data-testid="clip-body-clp1"]');
  await jsClick('[data-testid="inspector-tab-audio"]');
  await wait(`Boolean(document.querySelector('[data-testid="audio-effects-panel"]'))`);
  await screenshot('before-ui.png');
  report.uiBefore = await evalJs(cdp, `({
    activeTab: document.querySelector('[data-testid="inspector-tab-body"]')?.getAttribute('data-active-tab'),
    empty: document.querySelector('[data-testid="audio-fx-empty"]')?.textContent?.trim() ?? null,
    layers: document.querySelectorAll('[data-testid="audio-fx-list"] > li').length
  })`);

  // --- UI: add fade to clp1, adjust params ---
  await setField('[data-testid="audio-fx-type-select"]', 'fade');
  await jsClick('[data-testid="audio-fx-add"]');
  await wait(`Boolean(document.querySelector('[data-testid="audio-fx-layer-fx-fade-1"]'))`);
  const fadeLayerId = 'fx-fade-1';
  const fadeInSet = await setUiParam('clp1', fadeLayerId, 'fadeInSeconds', 0.5, `[data-testid="audio-param-${fadeLayerId}-fadeInSeconds"]`);
  const fadeOutSet = await setUiParam('clp1', fadeLayerId, 'fadeOutSeconds', 0.5, `[data-testid="audio-param-${fadeLayerId}-fadeOutSeconds"]`);
  const fadeCurveSet = await setUiParam('clp1', fadeLayerId, 'curve', 'smooth', `[data-testid="audio-param-${fadeLayerId}-curve"]`);
  await screenshot('after-ui-fade.png');
  let state = await api(base, 'GET', '/api/effects/state');
  const fadeLayer = (state.stacks.clp1 ?? []).find((l) => l.type === 'fade');
  report.checks.uiAddFadeAndParams = Boolean(fadeLayer)
    && fadeInSet && fadeOutSet && fadeCurveSet
    && Number(fadeLayer.params.fadeInSeconds) === 0.5
    && Number(fadeLayer.params.fadeOutSeconds) === 0.5
    && fadeLayer.params.curve === 'smooth';

  // --- Numeric: fade curve preview + MP4 ---
  const fadePreviewWav = await fetchPreviewWav(base, path.join(OUT, 'fade-preview.wav'));
  const fadeRender = await renderRequest(base, path.join(RUN, 'out', 'fade'));
  if (!fadeRender.ok) throw new Error('fade render failed: ' + JSON.stringify(fadeRender));
  const fadeTimes = [0.0625, 0.125, 0.25, 0.375, 0.75, 1.75, 1.95];
  const fadePreviewCurve = measureFadeCurve(fadePreviewWav, beforePreviewWav, 0, fadeTimes, 0.5, 0.5);
  const fadeExportCurve = measureFadeCurve(fadeRender.run_a_wav, beforeRender.run_a_wav, 0, fadeTimes, 0.5, 0.5);
  report.audio = {
    baselineRms,
    fadePreviewCurve,
    fadeExportCurve,
  };
  report.checks.fadeCurvePreviewMatchesSmooth = fadePreviewCurve.every((p) => p.error <= 0.1);
  report.checks.fadeCurveMp4MatchesSmooth = fadeExportCurve.every((p) => p.error <= 0.1);
  report.checks.fadeCurvePreviewMp4Consistent = fadePreviewCurve.every((p, i) => Math.abs(p.measuredGain - fadeExportCurve[i].measuredGain) <= 0.12);
  const fadeInPreview = fadePreviewCurve.slice(0, 4).map((p) => p.measuredGain);
  const fadeInExport = fadeExportCurve.slice(0, 4).map((p) => p.measuredGain);
  report.checks.fadeInRampsUp = fadeInPreview.every((v, i, a) => i === 0 || v > a[i - 1]) && fadeInExport.every((v, i, a) => i === 0 || v > a[i - 1]);
  report.checks.fadeOutRampsDown = fadePreviewCurve[5].measuredGain > fadePreviewCurve[6].measuredGain && fadeExportCurve[5].measuredGain > fadeExportCurve[6].measuredGain;

  // --- UI: select clp2, add volume keyframes, set curve via UI/API, screenshot ---
  await clickSelector('[data-testid="clip-body-clp2"]');
  await jsClick('[data-testid="inspector-tab-audio"]');
  await wait(`Boolean(document.querySelector('[data-testid="audio-effects-panel"]'))`);
  await setField('[data-testid="audio-fx-type-select"]', 'volumeKeyframes');
  await jsClick('[data-testid="audio-fx-add"]');
  await wait(`Boolean(document.querySelector('[data-testid="audio-fx-layer-fx-volumeKeyframes-1"]'))`);
  const volId = 'fx-volumeKeyframes-1';
  const volumeKeyframes = [
    { timeMs: 0, db: 0, easing: 'linear' },
    { timeMs: 1000, db: -12, easing: 'linear' },
    { timeMs: 2000, db: -12, easing: 'linear' },
  ];
  await api(base, 'POST', '/api/effects/params', {
    clip_id: 'clp2', effect_id: volId, params: { keyframes: volumeKeyframes },
  });
  await cdp.send('Page.reload');
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp2"]'))`);
  await clickSelector('[data-testid="clip-body-clp2"]');
  await jsClick('[data-testid="inspector-tab-audio"]');
  await wait(`Boolean(document.querySelector('[data-testid="audio-keyframe-curve-${volId}"]'))`);
  await sleep(300);
  await screenshot('after-ui-volume-keyframes.png');
  report.uiVolume = await evalJs(cdp, `({
    curve: Boolean(document.querySelector('[data-testid="audio-keyframe-curve-${volId}"]')),
    rows: document.querySelectorAll('[data-testid^="audio-keyframe-row-${volId}-"]').length,
    polylinePoints: document.querySelector('[data-testid="audio-keyframe-curve-${volId}"] polyline')?.getAttribute('points')?.split(' ').length ?? 0
  })`);

  // --- Numeric: volume keyframe changes preview + MP4 ---
  const volPreviewWav = await fetchPreviewWav(base, path.join(OUT, 'volume-preview.wav'));
  const volRender = await renderRequest(base, path.join(RUN, 'out', 'volume'));
  if (!volRender.ok) throw new Error('volume render failed: ' + JSON.stringify(volRender));
  const volTimes = [0.25, 0.5, 0.75, 1.25, 1.75];
  const volPreviewCurve = measureVolumeKeyframes(volPreviewWav, beforePreviewWav, 2.0, volTimes, volumeKeyframes);
  const volExportCurve = measureVolumeKeyframes(volRender.run_a_wav, beforeRender.run_a_wav, 2.0, volTimes, volumeKeyframes);
  report.audio.volumePreviewCurve = volPreviewCurve;
  report.audio.volumeExportCurve = volExportCurve;
  report.checks.volumeKeyframesPreviewMatches = volPreviewCurve.every((p) => p.errorDb <= 1.5);
  report.checks.volumeKeyframesMp4Matches = volExportCurve.every((p) => p.errorDb <= 1.5);
  report.checks.volumeKeyframesPreviewMp4Consistent = volPreviewCurve.every((p, i) => Math.abs(p.measuredDb - volExportCurve[i].measuredDb) <= 1.5);
  report.checks.volumeKeyframesDecrease = volPreviewCurve[0].measuredDb > volPreviewCurve[2].measuredDb && volPreviewCurve[2].measuredDb > volPreviewCurve[3].measuredDb;

  // --- API: apply remaining priority effects to clp3 + reorder/toggle/delete/undo/redo ---
  const applyEffect = async (clipId, effect) => api(base, 'POST', '/api/effects/apply', { clip_id: clipId, effect });
  await applyEffect('clp3', {
    id: 'fx-eq-1', kind: 'audio', type: 'eq', enabled: true, bypass: false,
    params: { lowDb: 6, highDb: -3, lowFreqHz: 120, highFreqHz: 8000 },
  });
  await applyEffect('clp3', {
    id: 'fx-nr-1', kind: 'audio', type: 'noiseReduction', enabled: true, bypass: false,
    params: { strength: 0.6 },
  });
  await applyEffect('clp3', {
    id: 'fx-reverb-1', kind: 'audio', type: 'reverb', enabled: true, bypass: false,
    params: { delayMs: 160, decay: 0.35 },
  });
  await applyEffect('clp3', {
    id: 'fx-comp-1', kind: 'audio', type: 'compressor', enabled: true, bypass: false,
    params: { thresholdDb: -18, ratio: 4, attackMs: 20, releaseMs: 250 },
  });
  await applyEffect('clp3', {
    id: 'fx-lim-1', kind: 'audio', type: 'limiter', enabled: true, bypass: false,
    params: { limitDb: -1 },
  });
  await applyEffect('clp3', {
    id: 'fx-pitch-1', kind: 'audio', type: 'pitchSpeed', enabled: true, bypass: false,
    params: { speed: 1.25, pitchSemitones: 2, preservePitch: true },
  });
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.apiAppliesPriorityEffects = JSON.stringify((state.stacks.clp3 ?? []).map((l) => l.type))
    === JSON.stringify(['eq', 'noiseReduction', 'reverb', 'compressor', 'limiter', 'pitchSpeed']);
  report.checks.apiParamsPersisted = (state.stacks.clp3 ?? []).find((l) => l.id === 'fx-eq-1')?.params.lowDb === 6;

  // Reorder fx-pitch-1 to index 0, then back to end.
  await api(base, 'POST', '/api/effects/move', { clip_id: 'clp3', effect_id: 'fx-pitch-1', to_index: 0 });
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.apiReorderEffect = state.stacks.clp3[0].id === 'fx-pitch-1';
  await api(base, 'POST', '/api/effects/move', { clip_id: 'clp3', effect_id: 'fx-pitch-1', to_index: 5 });

  // Toggle + delete + undo/redo.
  await api(base, 'POST', '/api/effects/enable', { clip_id: 'clp3', effect_id: 'fx-nr-1', enabled: false });
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.apiToggleEffect = state.stacks.clp3.find((l) => l.id === 'fx-nr-1')?.enabled === false;
  await api(base, 'POST', '/api/effects/enable', { clip_id: 'clp3', effect_id: 'fx-nr-1', enabled: true });
  await api(base, 'POST', '/api/effects/remove', { clip_id: 'clp3', effect_id: 'fx-reverb-1' });
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.apiRemoveEffect = !(state.stacks.clp3 ?? []).some((l) => l.id === 'fx-reverb-1');
  const undo = await api(base, 'POST', '/api/session/undo', {});
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.undoRestoresEffect = undo.changed === true && (state.stacks.clp3 ?? []).some((l) => l.id === 'fx-reverb-1');
  const redo = await api(base, 'POST', '/api/session/redo', {});
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.redoRemovesEffect = redo.changed === true && !(state.stacks.clp3 ?? []).some((l) => l.id === 'fx-reverb-1');
  // Re-add reverb so the full chain is present for final render/screenshot.
  await applyEffect('clp3', {
    id: 'fx-reverb-2', kind: 'audio', type: 'reverb', enabled: true, bypass: false,
    params: { delayMs: 160, decay: 0.35 },
  });

  // UI screenshot: clp3 full audio effect chain (scroll panel).
  await cdp.send('Page.reload');
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp3"]'))`);
  await clickSelector('[data-testid="clip-body-clp3"]');
  await jsClick('[data-testid="inspector-tab-audio"]');
  await wait(`Boolean(document.querySelector('[data-testid="audio-fx-layer-fx-eq-1"]'))`);
  await evalJs(cdp, `document.querySelector('[data-testid="inspector-tab-body"]')?.scrollTo(0, 0)`);
  await sleep(250);
  await screenshot('after-ui-all-effects.png');
  report.uiAllEffects = await evalJs(cdp, `({
    layers: document.querySelectorAll('[data-testid="audio-fx-list"] > li').length,
    types: [...document.querySelectorAll('[data-testid="audio-fx-list"] > li')].map((el) => el.getAttribute('data-effect-type')),
    filterPlan: document.querySelector('[data-testid="audio-fx-filter-plan"]')?.textContent?.slice(0, 300) ?? ''
  })`);
  await evalJs(cdp, `document.querySelector('[data-testid="inspector-tab-body"]')?.scrollTo(0, 620)`);
  await sleep(250);
  await screenshot('after-ui-all-effects-lower.png');

  // Save + reopen store persistence (all three clips).
  const save = await api(base, 'POST', '/api/project/save', {});
  const reopen = await api(base, 'POST', '/api/project/reopen_store', {});
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.saveReopenPersists = save.ok === true && reopen.ok === true
    && (state.stacks.clp1 ?? []).some((l) => l.type === 'fade')
    && (state.stacks.clp2 ?? []).some((l) => l.type === 'volumeKeyframes')
    && (state.stacks.clp3 ?? []).length === 6;
  const boot = await api(base, 'GET', '/api/bootstrap');
  report.checks.originalClipDataUntouched = JSON.stringify(boot.project.timeline.clips.map((c) => ({
    clip_id: c.clip_id, asset_id: c.asset_id, src_range: c.src_range, tl_range: c.tl_range, transform: c.transform,
  }))) === JSON.stringify(clips.map((c) => ({
    clip_id: c.clip_id, asset_id: c.asset_id, src_range: c.src_range, tl_range: c.tl_range, transform: c.transform,
  })));

  // Final render with full chain (clp1 fade, clp2 volume, clp3 EQ/NR/reverb/comp/limiter/pitch).
  const finalRender = await renderRequest(base, path.join(RUN, 'out', 'final'));
  const finalFrames = finalRender.ok
    ? Number(execFileSync(FFPROBE, ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', finalRender.run_a_mp4], { encoding: 'utf8' }).trim())
    : 0;
  report.checks.finalMp4RendersWithAllAudioEffects = finalRender.ok === true && finalFrames === totalFrames;
  const finalWav = finalRender.run_a_wav;
  const finalPreviewWav = await fetchPreviewWav(base, path.join(OUT, 'final-preview.wav'));
  const finalPreviewPcm = decodePcm(finalPreviewWav);
  const finalExportPcm = decodePcm(finalWav);
  report.checks.finalAudioNonSilent = windowRms(finalPreviewPcm, 0, 6) > 0.01 && windowRms(finalExportPcm, 0, 6) > 0.01;

  // Clear all -> preview audio restored to baseline.
  await api(base, 'POST', '/api/effects/clear', { clip_ids: [] });
  const clearedPreviewWav = await fetchPreviewWav(base, path.join(OUT, 'cleared-preview.wav'));
  const clearedPcm = decodePcm(clearedPreviewWav);
  const clearedRms = round3(windowRms(clearedPcm, 0.75));
  const baselineClip1Rms = round3(windowRms(beforePreviewPcm, 0.75));
  report.audio.clearedPreviewClip1Rms = clearedRms;
  report.checks.clearRestoresPreviewAudio = Math.abs(db(clearedRms) - db(baselineClip1Rms)) <= 0.5;

  // AI render recipe path: after clearing persisted stacks, pass fade via effect_recipes.
  const recipeRender = await renderRequest(base, path.join(RUN, 'out', 'recipe'), [{
    clipId: 'clp1',
    effectStack: [{
      id: 'fx-recipe-fade', kind: 'audio', type: 'fade', enabled: true, bypass: false,
      params: { fadeInSeconds: 0.5, fadeOutSeconds: 0.5, curve: 'smooth' },
    }],
  }]);
  report.checks.aiRecipeRenderOk = recipeRender.ok === true;
  const recipeCurve = measureFadeCurve(recipeRender.run_a_wav, beforeRender.run_a_wav, 0, [0.125, 0.25, 1.75], 0.5, 0.5);
  report.audio.recipeFadeExportCurve = recipeCurve;
  report.checks.aiRecipeFadeMatchesSmooth = recipeCurve.every((p) => p.error <= 0.1);

  // UI screenshot after clear (empty audio panel again).
  await cdp.send('Page.reload');
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp1"]'))`);
  await clickSelector('[data-testid="clip-body-clp1"]');
  await jsClick('[data-testid="inspector-tab-audio"]');
  await wait(`Boolean(document.querySelector('[data-testid="audio-effects-panel"]'))`);
  await screenshot('after-ui-cleared.png');

  report.render = {
    before: { mp4: path.relative(OUT, beforeRender.run_a_mp4), mp4_sha256: beforeRender.mp4_sha256, wav: path.relative(OUT, beforeRender.run_a_wav) },
    fade: { mp4: path.relative(OUT, fadeRender.run_a_mp4), mp4_sha256: fadeRender.mp4_sha256 },
    volume: { mp4: path.relative(OUT, volRender.run_a_mp4), mp4_sha256: volRender.mp4_sha256 },
    final: { mp4: path.relative(OUT, finalRender.run_a_mp4), mp4_sha256: finalRender.mp4_sha256, wav: path.relative(OUT, finalRender.run_a_wav) },
    recipe: { mp4: path.relative(OUT, recipeRender.run_a_mp4), mp4_sha256: recipeRender.mp4_sha256 },
  };
  report.evidence = {
    beforeUi: 'before-ui.png',
    afterUiFade: 'after-ui-fade.png',
    afterUiVolumeKeyframes: 'after-ui-volume-keyframes.png',
    afterUiAllEffects: 'after-ui-all-effects.png',
    afterUiAllEffectsLower: 'after-ui-all-effects-lower.png',
    afterUiCleared: 'after-ui-cleared.png',
    beforePreviewWav: 'before-preview.wav',
    fadePreviewWav: 'fade-preview.wav',
    volumePreviewWav: 'volume-preview.wav',
    finalPreviewWav: 'final-preview.wav',
    clearedPreviewWav: 'cleared-preview.wav',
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
