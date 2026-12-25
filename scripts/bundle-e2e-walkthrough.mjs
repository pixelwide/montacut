import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..');
const OUT = path.resolve(process.env.MONTACUT_WALKTHROUGH_OUT || path.join(ROOT, 'evidence/bundle-e2e-soak/run'));
const FIX = path.resolve(process.env.MONTACUT_WALKTHROUGH_FIXTURE || path.join(ROOT, 'evidence/astra60-p95-followup/fixture'));
const RUN = path.join(OUT, 'run');
const BUNDLE = process.env.MONTACUT_BUNDLE || path.join(ROOT, 'dist/mac/Montacut.app');
const BIN = path.resolve(process.env.MONTACUT_BIN || path.join(BUNDLE, 'Contents/MacOS/montacut_desktop'));
const DIST = path.resolve(process.env.MONTACUT_DIST_DIR || path.join(BUNDLE, 'Contents/Resources/dist/web'));
const BUNDLE_ONLY = process.env.MONTACUT_SOAK_BUNDLE_ONLY === '1';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const FFPROBE = '/opt/homebrew/bin/ffprobe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const round6 = (n) => Math.round(n * 1e6) / 1e6;
const round4 = (n) => Math.round(n * 1e4) / 1e4;

fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['main/media', 'main/store', 'main/cache', 'main/out', 'main/import-src', 'chrome-main']) {
  fs.mkdirSync(path.join(RUN, d), { recursive: true });
}
fs.cpSync(path.join(FIX, 'media'), path.join(RUN, 'main/media'), { recursive: true });
fs.copyFileSync(path.join(FIX, 'project.json'), path.join(RUN, 'main/project.json'));
fs.copyFileSync(path.join(FIX, 'import-src/drop-single.mp4'), path.join(RUN, 'main/import-src/drop-single.mp4'));

function writeClickWav(file, seconds, bpm) {
  const sr = 44100;
  const total = Math.round(seconds * sr);
  const samples = new Float32Array(total);
  const period = 60 / bpm;
  for (let k = 0; k * period < seconds; k += 1) {
    const t0 = k * period;
    const amp = k % 4 === 0 ? 0.85 : 0.35;
    const start = Math.round(t0 * sr);
    const len = Math.round(0.04 * sr);
    for (let i = 0; i < len && start + i < total; i += 1) {
      const t = i / sr;
      samples[start + i] += amp * Math.exp(-t * 55) * Math.sin(2 * Math.PI * 1100 * t);
    }
  }
  for (let i = 0; i < total; i += 1) {
    const t = i / sr;
    const amp = t < seconds * 0.5 ? 0.04 : 0.22;
    samples[i] += amp * Math.sin(2 * Math.PI * 220 * t);
  }
  const dataLen = total * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataLen, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataLen, 40);
  for (let i = 0; i < total; i += 1) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
}
const clickPath = path.join(RUN, 'main/media/click120.wav');
writeClickWav(clickPath, 8, 120);
const project = JSON.parse(fs.readFileSync(path.join(RUN, 'main/project.json'), 'utf8'));
const masterAsset = project.assets.find((a) => a.asset_id === 'ast_master');
project.assets.push({
  ...masterAsset,
  asset_id: 'ast_beatclick',
  rel_path: 'click120.wav',
  content_sha256: sha256(clickPath),
  role: 'bgm',
  source_part_id: 'beatclick',
  stream_timebase: 44100,
  source_start: { num: 0, timebase: 44100, rate_den: 1 },
  duration: { num: 8 * 44100, timebase: 44100, rate_den: 1 },
  rights_note: 'synthetic 120bpm click low->high energy',
});
fs.writeFileSync(path.join(RUN, 'main/project.json'), JSON.stringify(project, null, 2));

const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: FFMPEG,
  MONTACUT_FFPROBE_BIN: FFPROBE,
  MONTACUT_RUNTIME_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache`,
  MONTACUT_U05_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache/u05`,
};

function startServer(name, extraArgs) {
  const dir = path.join(RUN, name);
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const serverCwd = path.join(dir, 'cwd');
  fs.mkdirSync(serverCwd, { recursive: true });
  const args = [
    '--headless-server', ...extraArgs,
    '--media-root', path.join(dir, 'media'),
    '--cache-dir', path.join(dir, 'cache'),
    '--out-dir', path.join(dir, 'out'),
    ...(BUNDLE_ONLY ? [] : ['--dist-dir', DIST]),
    '--surface', 'embedded',
  ];
  const proc = spawn(BIN, args, { cwd: BUNDLE_ONLY ? serverCwd : ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  proc.stdout.on('data', (d) => (logs += d));
  proc.stderr.on('data', (d) => (logs += d));
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server timeout ${name}\n${logs}`)), 30000);
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); }
    };
    proc.stdout.on('data', check);
    proc.stderr.on('data', check);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code} ${name}\n${logs}`)); });
  });
  return { proc, ready, getLogs: () => logs, dir };
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (!msg.id) return;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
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

async function openChrome(port, base, profileName) {
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(RUN, profileName)}`, '--window-size=1480,920', base + '/',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });
  let page = null;
  for (let i = 0; i < 160; i++) {
    try {
      const list = await (await fetch(`http://localhost:${port}/json/list`)).json();
      page = list.find((t) => t.type === 'page' && t.url.startsWith('http'));
      if (page) break;
    } catch {}
    await sleep(150);
  }
  if (!page) throw new Error('no chrome target');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('DOM.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}" });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: base + '/' });
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expr, ms = 30000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(140);
    }
    const dbg = await evalJs(`({ href: location.href, text: document.body?.innerText?.slice(0, 500) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const waitFor = async (fn, ms, label) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn()) return true;
      await sleep(150);
    }
    throw new Error('waitFor timeout: ' + label);
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  };
  const clickSelector = async (sel, settle = 450) => {
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 });
    if (settle > 0) await sleep(settle);
  };
  const rightClickSelector = async (sel) => {
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + Math.min(r.width/2, 80), y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'right', buttons: 2, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'right', buttons: 0, clickCount: 1 });
    await sleep(350);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`, 30000);
  if (await evalJs(`Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await sleep(300);
  }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  const setFiles = async (selector, files) => {
    const doc = await cdp.send('DOM.getDocument');
    const node = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
    if (!node.nodeId) throw new Error('missing ' + selector);
    await cdp.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files });
  };
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp_red"]'))`, 20000);
  await wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 20000);
  await sleep(500);
  return { chrome, cdp, evalJs, wait, waitFor, shot, clickSelector, rightClickSelector, setFiles };
}

async function apiRaw(base, method, p, body) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text };
}
async function api(base, method, p, body) {
  const r = await apiRaw(base, method, p, body);
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status}: ${r.text.slice(0, 3000)}`);
  return r.json;
}
function parseWav(file) {
  const buf = fs.readFileSync(file);
  let pos = 12, sr = 48000, channels = 2, bits = 16, fmt = 1, data = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    pos += 8;
    if (id === 'fmt ') {
      fmt = buf.readUInt16LE(pos); channels = buf.readUInt16LE(pos + 2);
      sr = buf.readUInt32LE(pos + 4); bits = buf.readUInt16LE(pos + 14);
    } else if (id === 'data') { data = buf.subarray(pos, pos + size); break; }
    pos += size + (size & 1);
  }
  if (!data || fmt !== 1 || bits !== 16) throw new Error('unexpected wav format ' + file);
  const frames = Math.floor(data.length / (channels * 2));
  const mono = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += data.readInt16LE((i * channels + c) * 2) / 32768;
    mono[i] = sum / channels;
  }
  let sq = 0, peak = 0;
  for (const v of mono) { sq += v * v; peak = Math.max(peak, Math.abs(v)); }
  return { sr, channels, frames, mono, rms: Math.sqrt(sq / Math.max(1, frames)), peak };
}
function goertzel(samples, sr, hz) {
  const n = samples.length; if (!n) return 0;
  const k = Math.round((n * hz) / sr);
  const omega = (2 * Math.PI * k) / n;
  const coeff = 2 * Math.cos(omega);
  let s0 = 0, s1 = 0, s2 = 0;
  for (let i = 0; i < n; i++) { s0 = samples[i] + coeff * s1 - s2; s2 = s1; s1 = s0; }
  const real = s1 - s2 * Math.cos(omega), imag = s2 * Math.sin(omega);
  return (Math.sqrt(real * real + imag * imag) * 2) / n;
}
function analyzeWav(file, seconds = 6.0) {
  const wav = parseWav(file);
  const lim = Math.min(wav.frames, Math.floor(wav.sr * seconds));
  return {
    sample_rate: wav.sr, channels: wav.channels, frames: wav.frames,
    rms: +wav.rms.toFixed(8), peak: +wav.peak.toFixed(8),
    amp440: +goertzel(wav.mono.subarray(0, lim), wav.sr, 440).toFixed(8),
    amp880: +goertzel(wav.mono.subarray(0, lim), wav.sr, 880).toFixed(8),
  };
}
function analyzeFrame(mp4File, frame = 10) {
  const raw = execFileSync(FFMPEG, ['-v', 'error', '-i', mp4File, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 8 * 1024 * 1024 });
  const n = Math.max(1, Math.floor(raw.length / 3));
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < n; i++) { r += raw[i * 3]; g += raw[i * 3 + 1]; b += raw[i * 3 + 2]; }
  return { bytes: raw.length, avg_rgb: [Math.round(r / n), Math.round(g / n), Math.round(b / n)] };
}
function avgRgbFromImage(file) {
  const buf = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-vf', 'scale=1:1', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [buf[0], buf[1], buf[2]];
}
const diffRgb = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
function decodePcmMono(file, sr = 8000, seconds = 6.25) {
  const buf = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-t', String(seconds), '-vn', '-ac', '1', '-ar', String(sr), '-f', 's16le', '-'], { timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
  return new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 2));
}
function bestLagWindow(ref, out, sr, tSec, durSec, fps, maxLagSamples = 400) {
  const st = Math.round(tSec * sr), en = Math.min(ref.length, out.length, st + Math.round(durSec * sr));
  let best = { lag: 0, corr: -Infinity };
  for (let lag = -maxLagSamples; lag <= maxLagSamples; lag++) {
    let dot = 0, nr = 0, no = 0;
    for (let i = st; i < en; i++) {
      const j = i + lag; if (j < 0 || j >= out.length) continue;
      const a = ref[i] / 32768, b = out[j] / 32768;
      dot += a * b; nr += a * a; no += b * b;
    }
    const corr = dot / Math.sqrt(Math.max(1e-12, nr * no));
    if (corr > best.corr) best = { lag, corr };
  }
  return { tSec, lagSamples: best.lag, lagMs: +(best.lag / sr * 1000).toFixed(2), lagFrames: +(Math.abs(best.lag) / sr * fps).toFixed(4), corr: +best.corr.toFixed(5) };
}
function pngDims(buf) {
  if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not png');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

const RUN_STARTED_AT = Date.now();
let lastStepAt = RUN_STARTED_AT;
const stepTimings = [];
const verification = {
  generatedAt: new Date().toISOString(),
  scope: 'astra59 p65 review real-app walkthrough: UI file import -> playback -> cut/edit -> detach -> sound align (<=1f) -> JSON save/resume x2 -> MP4 export -> external player',
  build: {
    gitCommit: execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    repo: ROOT,
    binary: BIN,
    binarySha256: sha256(BIN),
    distDir: DIST,
    distIndexSha256: sha256(path.join(DIST, 'index.html')),
    bundleOnly: BUNDLE_ONLY,
    bundle: BUNDLE,
    bundleBinaryPath: path.join(BUNDLE, 'Contents/MacOS/montacut_desktop'),
    bundleDistIndexPath: path.join(BUNDLE, 'Contents/Resources/dist/web/index.html'),
    remoteMain: execFileSync('git', ['-C', ROOT, 'ls-remote', 'https://github.com/pixelwide/montacut.git', 'refs/heads/main'], { encoding: 'utf8' }).trim().split(/\s+/)[0],
  },
  steps: {},
  checks: {},
  stepTimings: [],
};

const getBootstrap = async (base) => await (await fetch(`${base}/api/bootstrap`, { cache: 'no-store' })).json();
const trackMap = (boot) => Object.fromEntries(boot.project.timeline.tracks.map((t) => [t.track_id, { kind: t.kind, order: t.order, muted: Boolean(t.muted), solo: Boolean(t.solo), export_enabled: Boolean(t.export_enabled) }]));
const clipMap = (boot) => Object.fromEntries(boot.project.timeline.clips.map((c) => [c.clip_id, {
  track_id: c.track_id, asset_id: c.asset_id, start: c.tl_range.start.num, end: c.tl_range.end.num,
  enabled: c.enabled !== false, muted: Boolean(c.audio_link.muted), linked: c.audio_link.linked_audio_clip_id ?? null,
  gain_milli_db: c.audio_link.gain_milli_db, effects: (c.effects ?? []).map((e) => `${e.kind}:${e.type}`).sort(),
}]));
const markerMap = (boot) => boot.project.timeline.markers.beats.map((b) => ({ id: b.beat_id, frame: b.time.num, kind: b.kind, is_downbeat: b.is_downbeat ?? null, source: b.source ?? null, human_verified: Boolean(b.human_verified) }));
const sequenceMap = (boot) => ({
  width: boot.project.timeline.sequence.width, height: boot.project.timeline.sequence.height,
  aspect: boot.project.timeline.sequence.aspect_ratio, fps: boot.project.timeline.sequence.fps,
});
const snapshot = async (base, name) => {
  const boot = await getBootstrap(base);
  const s = {
    rev: boot.project.current_rev, stateHash: boot.hashes?.state_hash,
    can_undo: boot.can_undo, can_redo: boot.can_redo,
    playhead: boot.view_state?.playhead?.num ?? null,
    assets: boot.project.assets.length, tracks: trackMap(boot), clips: clipMap(boot),
    markers: markerMap(boot), sequence: sequenceMap(boot),
    selected_clip_ids: [...(boot.view_state?.selected_clip_ids ?? [])],
  };
  verification.steps[name] = s;
  return s;
};
const capturePreview = async (base, frame, name) => {
  const res = await fetch(`${base}/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=false&show_timecode=false&show_subtitles=false`);
  if (!res.ok) throw new Error(`preview ${frame}: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const file = path.join(OUT, name);
  fs.writeFileSync(file, buf);
  const dims = pngDims(buf);
  return { file: name, dims, rgb: avgRgbFromImage(file) };
};
const previewAudio = async (base) => {
  await api(base, 'POST', '/api/detached/playback', { action: 'play', start_frame: 0 });
  await sleep(450);
  const st = await api(base, 'GET', '/api/detached/playback_status');
  await api(base, 'POST', '/api/detached/playback', { action: 'stop' });
  await sleep(120);
  return { running: st.running, backend: st.audio?.backend, using_hardware: st.audio?.using_hardware, pcm_rms: round6(st.audio?.pcm_rms ?? 0), pcm_peak: round6(st.audio?.pcm_peak ?? 0), output_rms: round6(st.audio?.output_rms ?? 0) };
};
const renderDirect = async (base, name, outRoot = path.join(RUN, 'main/out/renders')) => {
  const outDir = path.join(outRoot, name);
  const resp = await api(base, 'POST', '/api/render/local', { out_dir: outDir, preset: 'veryfast', compare_mode: 'sw-bitexact', dual_verify: false, verify_replay: false, compare_preview: false });
  if (!resp.ok) throw new Error(`render ${name} failed: ${resp.error || JSON.stringify(resp.diagnostics)}`);
  const video = analyzeFrame(resp.run_a_mp4, 10);
  const audio = analyzeWav(resp.run_a_wav);
  const step = { ok: resp.ok, nb_frames: resp.nb_frames, wav_sample_count: resp.wav_sample_count, mp4: resp.run_a_mp4, wav: resp.run_a_wav, mp4_sha256: resp.mp4_sha256, wav_sha256: resp.wav_sha256, video, audio };
  verification.steps[`render_${name}`] = step;
  return step;
};
const setTracks = async (base, operations) => await api(base, 'POST', '/api/tracks/control', { operations });
const check = (name, ok, detail) => {
  const now = Date.now();
  stepTimings.push({
    step: name,
    ok: Boolean(ok),
    durationMs: now - lastStepAt,
    atMs: now - RUN_STARTED_AT,
  });
  lastStepAt = now;
  verification.checks[name] = Boolean(ok);
  if (detail !== undefined) verification.steps[`check_${name}`] = detail;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
};

let server, chrome;
try {
  server = startServer('main', ['--project', path.join(RUN, 'main/project.json'), '--store-dir', path.join(RUN, 'main/store')]);
  const base = await server.ready;
  chrome = await openChrome(9711, base, 'chrome-main');
  const { evalJs, wait, waitFor, shot, clickSelector, rightClickSelector, cdp, setFiles } = chrome;
  await snapshot(base, 'initial');
  await shot('01-initial.png');

  // 1) Import via real UI file input (MediaBin 가져오기 input; Finder drag proxy not used)
  const importBefore = await getBootstrap(base);
  await wait(`!!document.querySelector('[data-testid="media-import-input"]')`, 10000);
  const importPath = path.join(RUN, 'main/import-src/drop-single.mp4');
  const fileInputCount = await evalJs(`(() => {
    const inp = document.querySelector('[data-testid="media-import-input"]');
    const dt = new DataTransfer();
    const f = new File([''], 'drop-single.mp4', { type: 'video/mp4' });
    Object.defineProperty(f, 'path', { value: ${JSON.stringify(importPath)} });
    dt.items.add(f);
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return inp.files.length;
  })()`);
  verification.steps.importInput = { fileInputCount, path: importPath };
  await waitFor(async () => (await getBootstrap(base)).project.assets.length === importBefore.project.assets.length + 1, 15000, 'ui file import');
  await wait(`document.querySelectorAll('[data-testid="asset-card"]').length === ${importBefore.project.assets.length + 1}`, 15000);
  await sleep(350);
  await shot('02-after-import.png');
  const importAfter = await getBootstrap(base);
  const addedAssets = importAfter.project.assets.filter((a) => !importBefore.project.assets.some((b) => b.asset_id === a.asset_id));
  const newCard = await evalJs(`(() => { const el = [...document.querySelectorAll('[data-testid="asset-card"]')].find((e) => (e.dataset.assetId || '').includes('drop-single')); if (!el) return null; const img = el.querySelector('img'); return { id: el.dataset.assetId, text: el.innerText.replace(/\\s+/g, ' ').trim().slice(0, 120), thumbLoaded: Boolean(img && img.complete && img.naturalWidth > 0), naturalWidth: img?.naturalWidth ?? 0 }; })()`);
  verification.steps.import = {
    via: 'ui-file-input',
    beforeAssets: importBefore.project.assets.length, afterAssets: importAfter.project.assets.length,
    addedAssetIds: addedAssets.map((a) => a.asset_id),
    beforeRev: importBefore.project.current_rev, afterRev: importAfter.project.current_rev,
    domAssetCards: await evalJs(`document.querySelectorAll('[data-testid="asset-card"]').length`), newCard,
  };
  check('importAddsAssetAndRev', addedAssets.length === 1 && addedAssets[0].rel_path.includes('drop-single') && importAfter.project.assets.length === importBefore.project.assets.length + 1 && importAfter.project.current_rev === importBefore.project.current_rev + 1 && Boolean(newCard), verification.steps.import);

  // 2) Playback (detached real audio player)
  const play = await previewAudio(base);
  verification.steps.playback = play;
  check('playbackWorks', play.running === true && play.pcm_rms > 0.001 && (play.output_rms > 0.0005 || play.pcm_rms > 0.001), play);

  // 3) Cut via UI split at playhead 30f
  await api(base, 'POST', '/api/session/intent', { seek_frame: 30 });
  await sleep(300);
  await wait(`(() => { const b = document.querySelector('[data-testid="timeline-split-btn"]'); return !!b && !b.disabled; })()`, 8000);
  await clickSelector('[data-testid="timeline-split-btn"]');
  await waitFor(async () => {
    const b = await getBootstrap(base);
    const red = b.project.timeline.clips.find((c) => c.clip_id === 'clp_red');
    const right = b.project.timeline.clips.find((c) => c.track_id === 'trk_v1' && c.tl_range.start.num === 30 && c.clip_id !== 'clp_red');
    return red?.tl_range.end.num === 30 && Boolean(right);
  }, 10000, 'split at 30');
  const cutBoot = await getBootstrap(base);
  const rightClip = cutBoot.project.timeline.clips.find((c) => c.track_id === 'trk_v1' && c.tl_range.start.num === 30 && c.clip_id !== 'clp_red');
  const rightId = rightClip.clip_id;
  const cutSnap = await snapshot(base, 'cut');
  verification.steps.cut = { leftClipId: 'clp_red', rightClipId: rightId, left: cutSnap.clips.clp_red, right: cutSnap.clips[rightId], rev: cutSnap.rev };
  check('cutSplitsAtPlayhead', cutSnap.clips.clp_red.start === 0 && cutSnap.clips.clp_red.end === 30 && cutSnap.clips[rightId]?.start === 30 && cutSnap.clips[rightId]?.end === 150, verification.steps.cut);
  await shot('03-after-cut.png');

  // 4) Detach audio on right clip + Undo/Redo, no duplicate playback
  await setTracks(base, [{ op: 'mute', track_ids: ['trk_a_master', 'trk_a_vocal_guide', 'trk_a_align_probe'] }]);
  await sleep(300);
  const detachBefore = await renderDirect(base, 'detach_before');
  await rightClickSelector(`[data-testid="clip-body-${rightId}"]`);
  await wait(`!!document.querySelector('[data-testid="timeline-detach-audio-menu-item"]')`, 5000);
  const menuUi = await evalJs(`(() => [...document.querySelectorAll('[data-testid="timeline-context-menu"] [role="menuitem"]')].map((b) => ({ testid: b.dataset.testid, text: b.textContent.trim(), disabled: b.disabled })))()`);
  await shot('04-detach-menu.png');
  await clickSelector('[data-testid="timeline-detach-audio-menu-item"]');
  await waitFor(async () => { const b = await getBootstrap(base); return b.project.timeline.clips.some((c) => c.clip_id === `clp_audio_${rightId}`); }, 10000, 'detach');
  await sleep(350);
  const detached = await snapshot(base, 'detached');
  const detachedId = `clp_audio_${rightId}`;
  const detachAfter = await renderDirect(base, 'detach_after');
  const ratio440 = detachAfter.audio.amp440 / Math.max(1e-9, detachBefore.audio.amp440);
  const ratioRms = detachAfter.audio.rms / Math.max(1e-9, detachBefore.audio.rms);
  verification.steps.detach = {
    menuItems: menuUi, before: detachBefore.audio, after: detachAfter.audio,
    ratio440: round4(ratio440), ratioRms: round4(ratioRms),
    detachedClipId: detachedId, detachedTrackId: detached.clips[detachedId]?.track_id,
    duplicatePlaybackCount: (ratio440 >= 0.85 && ratio440 <= 1.15 && ratioRms >= 0.85 && ratioRms <= 1.15) ? 0 : 1,
  };
  await shot('05-detached.png');
  check('detachCreatesLinkedAudioAndKeepsSinglePlayback', menuUi.some((m) => m.testid === 'timeline-detach-audio-menu-item' && !m.disabled) && detached.clips[rightId].muted === true && detached.clips[rightId].linked === detachedId && detached.clips[detachedId]?.linked === rightId && detached.clips[detachedId]?.muted === false && detached.tracks[detached.clips[detachedId]?.track_id]?.kind.startsWith('audio_') && verification.steps.detach.duplicatePlaybackCount === 0, verification.steps.detach);
  await clickSelector('[data-testid="undo-btn"]');
  await waitFor(async () => { const b = await getBootstrap(base); return !b.project.timeline.clips.some((c) => c.clip_id === detachedId) && b.project.timeline.clips.find((c) => c.clip_id === rightId).audio_link.muted === false; }, 10000, 'undo detach');
  const undoDetach = await snapshot(base, 'undoDetach');
  await clickSelector('[data-testid="redo-btn"]');
  await waitFor(async () => { const b = await getBootstrap(base); const c = b.project.timeline.clips.find((c) => c.clip_id === rightId); return b.project.timeline.clips.some((c) => c.clip_id === detachedId) && c.audio_link.muted === true && c.audio_link.linked_audio_clip_id === detachedId; }, 10000, 'redo detach');
  const redoDetach = await snapshot(base, 'redoDetach');
  check('detachUndoRedoAtomic', !undoDetach.clips[detachedId] && redoDetach.clips[detachedId]?.linked === rightId, { undo: undoDetach.clips[rightId], redo: redoDetach.clips[rightId] });

  // 5) Sound align via real UI context menu -> modal -> apply
  await rightClickSelector('[data-testid="clip-body-clp_align_probe"]');
  await wait(`!!document.querySelector('[data-testid="timeline-sound-align-menu-item"]')`, 5000);
  await clickSelector('[data-testid="timeline-sound-align-menu-item"]');
  await wait(`!!document.querySelector('[data-testid="audio-align-modal"]')`, 10000);
  await wait(`(() => { const b = document.querySelector('[data-testid="audio-align-apply"]'); return !!b && !b.disabled; })()`, 20000).catch(() => {});
  await sleep(250);
  await shot('06-align-modal.png');
  const alignAnalyze = await api(base, 'POST', '/api/sound_align/analyze', { clip_ids: ['clp_align_probe'], main_track_index: 0 });
  const alignAssignment = (alignAnalyze.plan?.assignments ?? []).find((a) => a.clipId === 'clp_align_probe') ?? null;
  await clickSelector('[data-testid="audio-align-apply"]');
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('사운드 위치 정렬 적용')`, 15000);
  await sleep(350);
  await shot('07-after-align.png');
  const aligned = await snapshot(base, 'aligned');
  const probeAfter = aligned.clips.clp_align_probe;
  const alignErrorFrames = Math.abs(probeAfter.start - 48);
  verification.steps.soundAlign = {
    planAssignment: alignAssignment, unplaced: alignAnalyze.plan?.unplaced ?? [], trackCount: alignAnalyze.plan?.track_count ?? null,
    probeBefore: { start: 60, end: 132 }, probeAfter, expectedStartFrame: 48, errorFrames: alignErrorFrames,
    status: await evalJs(`document.querySelector('[data-testid="status-banner"]')?.textContent?.trim()`),
  };
  check('soundAlignWithinOneFrame', Boolean(alignAssignment && alignAssignment.startFrame === 48 && alignErrorFrames <= 1 && probeAfter.end === 120 && (alignAnalyze.plan?.unplaced ?? []).length === 0), verification.steps.soundAlign);
  // Undo/Redo align
  await clickSelector('[data-testid="undo-btn"]');
  await waitFor(async () => { const b = await getBootstrap(base); return b.project.timeline.clips.find((c) => c.clip_id === 'clp_align_probe').tl_range.start.num === 60; }, 8000, 'undo align');
  const undoAlign = await snapshot(base, 'undoAlign');
  await clickSelector('[data-testid="redo-btn"]');
  await waitFor(async () => { const b = await getBootstrap(base); return b.project.timeline.clips.find((c) => c.clip_id === 'clp_align_probe').tl_range.start.num === 48; }, 8000, 'redo align');
  const redoAlign = await snapshot(base, 'redoAlign');
  check('alignUndoRedo', undoAlign.clips.clp_align_probe.start === 60 && redoAlign.clips.clp_align_probe.start === 48, { undo: undoAlign.clips.clp_align_probe, redo: redoAlign.clips.clp_align_probe });
  // Align output sync: solo align probe track compare WAV to master windows
  await setTracks(base, [
    { op: 'unmute', track_ids: ['trk_a_master', 'trk_a_vocal_guide', 'trk_a_align_probe'] },
    { op: 'unsolo', track_ids: ['trk_v2'] },
    { op: 'solo', track_id: 'trk_a_align_probe' },
  ]);
  await sleep(400);
  const alignOnlyRender = await renderDirect(base, 'align_only');
  const srHi = 8000;
  const refHi = decodePcmMono(path.join(RUN, 'main/media/master.wav'), srHi, 6.25);
  const outHi = decodePcmMono(alignOnlyRender.wav, srHi, 6.25);
  const alignWindows = [
    bestLagWindow(refHi, outHi, srHi, 2.2, 1.0, 24, 400),
    bestLagWindow(refHi, outHi, srHi, 3.2, 1.0, 24, 400),
    bestLagWindow(refHi, outHi, srHi, 3.9, 1.0, 24, 400),
  ];
  const alignOutRms = analyzeWav(alignOnlyRender.wav).rms;
  verification.steps.soundAlign.outputSync = { sampleRate: srHi, windows: alignWindows, maxLagFrames: Math.max(...alignWindows.map((w) => w.lagFrames)), outRms: alignOutRms };
  check('soundAlignOutputSyncWithinOneFrame', alignOutRms > 0.005 && Math.max(...alignWindows.map((w) => w.lagFrames)) <= 1 && alignWindows.every((w) => w.corr > 0.9), verification.steps.soundAlign.outputSync);

  // 6) Beat analysis + marker auto placement + marker edit + energy plan (real UI)
  await setTracks(base, [{ op: 'unsolo', track_ids: ['trk_a_align_probe'] }]);
  await evalJs(`document.querySelector('[data-testid="inspector-tab-marker"]')?.click()`);
  await wait(`!!document.querySelector('[data-testid="beat-edit-panel"]')`, 8000);
  await evalJs(`(() => { const sel = document.querySelector('[data-testid="beat-asset-select"]'); if (!sel) throw new Error('no beat asset select'); sel.value = 'ast_beatclick'; sel.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(250);
  await evalJs(`document.querySelector('[data-testid="beat-analyze-btn"]')?.click()`);
  await wait(`!!document.querySelector('[data-testid="beat-analysis-summary"]')`, 30000);
  await sleep(300);
  const beatAnalyzeUi = await evalJs(`(() => {
    const txt = (sel) => document.querySelector(sel)?.textContent?.replace(/\\s+/g, ' ').trim() ?? null;
    return {
      summary: txt('[data-testid="beat-analysis-summary"]'),
      status: txt('[data-testid="beat-edit-status"]'),
      energyBars: document.querySelectorAll('[data-testid="beat-energy-curve"] .energy-bar').length,
      asset: document.querySelector('[data-testid="beat-asset-select"]')?.value,
    };
  })()`);
  await shot('08-beat-analyze.png');
  await evalJs(`document.querySelector('[data-testid="beat-apply-markers-btn"]')?.click()`);
  await wait(`(document.querySelector('[data-testid="beat-edit-status"]')?.textContent || '').includes('자동 배치')`, 30000);
  await wait(`document.querySelectorAll('button[data-testid^="beat-marker-"]').length > 0`, 15000);
  await sleep(500);
  const beatMarkersUi = await evalJs(`(() => {
    const txt = (sel) => document.querySelector(sel)?.textContent?.replace(/\\s+/g, ' ').trim() ?? null;
    const pins = [...document.querySelectorAll('button[data-testid^="beat-marker-"]')];
    return {
      markerSummary: txt('[data-testid="beat-marker-summary"]'), legend: txt('[data-testid="beat-legend"]'),
      markerCount: pins.length,
      downbeatPins: pins.filter((p) => p.dataset.beatStrength === 'downbeat').length,
      weakPins: pins.filter((p) => p.dataset.beatStrength === 'weak').length,
      autoPins: pins.filter((p) => p.classList.contains('auto')).length,
      status: txt('[data-testid="beat-edit-status"]'),
    };
  })()`);
  await shot('09-beat-markers.png');
  // Edit first marker: select pin, toggle downbeat, save
  const revBeforeMarkerEdit = (await getBootstrap(base)).project.current_rev;
  const firstBeatId = (await getBootstrap(base)).project.timeline.markers.beats[0]?.beat_id;
  await evalJs(`document.querySelector('[data-testid="beat-marker-${firstBeatId}"]')?.click()`);
  await wait(`!!document.querySelector('[data-testid="beat-downbeat-checkbox"]')`, 8000);
  const beforeDownbeat = await evalJs(`document.querySelector('[data-testid="beat-downbeat-checkbox"]')?.checked`);
  await evalJs(`(() => { const cb = document.querySelector('[data-testid="beat-downbeat-checkbox"]'); if (cb.checked === cb.disabled) return; cb.click(); })()`);
  await sleep(150);
  await evalJs(`(() => { const btns = [...document.querySelectorAll('[data-testid="inspector-panel-marker"] button')]; const b = btns.find((x) => x.textContent.includes('마커 저장/이동')); if (!b) throw new Error('no marker save button'); b.click(); })()`);
  await waitFor(async () => (await getBootstrap(base)).project.current_rev === revBeforeMarkerEdit + 1, 8000, 'marker edit rev');
  const bootAfterMarkerEdit = await getBootstrap(base);
  const editedBeat = bootAfterMarkerEdit.project.timeline.markers.beats.find((b) => b.beat_id === firstBeatId);
  verification.steps.beatMarkers = { ...beatMarkersUi, editedBeatId: firstBeatId, beforeDownbeat, editedBeat: { is_downbeat: editedBeat?.is_downbeat, source: editedBeat?.source, human_verified: editedBeat?.human_verified, time: editedBeat?.time?.num }, rev: bootAfterMarkerEdit.project.current_rev };
  await shot('10-beat-marker-edited.png');
  // Energy plan at 0% vs 100%
  const setEnergy = async (val) => {
    await evalJs(`(() => { const el = document.querySelector('[data-testid="beat-energy-strength"]'); el.value = '${val}'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(180);
  };
  const readPlan = async () => await evalJs(`(() => {
    const txt = (sel) => document.querySelector(sel)?.textContent?.replace(/\\s+/g, ' ').trim() ?? null;
    return { summary: txt('[data-testid="beat-plan-summary"]'), status: txt('[data-testid="beat-edit-status"]') };
  })()`);
  await setEnergy(0);
  await evalJs(`document.querySelector('[data-testid="beat-plan-btn"]')?.click()`);
  await wait(`!!document.querySelector('[data-testid="beat-plan-summary"]')`, 30000);
  await sleep(300);
  const planZero = await readPlan();
  await setEnergy(100);
  await evalJs(`document.querySelector('[data-testid="beat-plan-btn"]')?.click()`);
  await sleep(800);
  await wait(`!!document.querySelector('[data-testid="beat-plan-summary"]')`, 30000);
  await sleep(300);
  const planStrong = await readPlan();
  const apiPlanStrong = await api(base, 'POST', '/api/beat/plan', { asset_id: 'ast_beatclick', plan_options: { beat_sync: true, energy_strength: 1.0, min_clip_sec: 0.5, max_clip_sec: 6, base_clip_sec: 3.25, max_cuts: 500 } });
  const apiPlanZero = await api(base, 'POST', '/api/beat/plan', { asset_id: 'ast_beatclick', plan_options: { beat_sync: true, energy_strength: 0.0, min_clip_sec: 0.5, max_clip_sec: 6, base_clip_sec: 3.25, max_cuts: 500 } });
  const highCuts = (apiPlanStrong.plan?.cuts ?? []).filter((c) => c.reason === 'energy_high').length;
  const lowCuts = (apiPlanStrong.plan?.cuts ?? []).filter((c) => c.reason === 'energy_low' || c.reason === 'low').length;
  verification.steps.beatEnergy = {
    planZero, planStrong,
    apiZero: { totalCuts: apiPlanZero.plan?.total_cuts, avg: apiPlanZero.plan?.avg_cut_sec, min: apiPlanZero.plan?.min_cut_sec, max: apiPlanZero.plan?.max_cut_sec, reasons: [...new Set((apiPlanZero.plan?.cuts ?? []).map((c) => c.reason))] },
    apiStrong: { totalCuts: apiPlanStrong.plan?.total_cuts, avg: apiPlanStrong.plan?.avg_cut_sec, min: apiPlanStrong.plan?.min_cut_sec, max: apiPlanStrong.plan?.max_cut_sec, highCuts, lowCuts, cutFrames: (apiPlanStrong.plan?.cuts ?? []).map((c) => c.frame), reasons: (apiPlanStrong.plan?.cuts ?? []).map((c) => c.reason) },
  };
  await shot('11-beat-energy-plan.png');
  const beatOk = Boolean(
    beatAnalyzeUi.summary && beatAnalyzeUi.energyBars > 0 &&
    /12[0-1]\.\d+ BPM|119\.\d+ BPM|120\.\d+ BPM/.test(beatAnalyzeUi.summary) &&
    beatMarkersUi.markerCount > 0 && beatMarkersUi.downbeatPins > 0 && beatMarkersUi.weakPins > 0 &&
    beatMarkersUi.downbeatPins + beatMarkersUi.weakPins === beatMarkersUi.markerCount &&
    editedBeat && editedBeat.is_downbeat === !beforeDownbeat && editedBeat.source === 'manual' && editedBeat.human_verified === true
  );
  check('beatMarkersDisplayAndEdit', beatOk, { beatAnalyzeUi, beatMarkersUi, edited: verification.steps.beatMarkers.editedBeat });
  const energyOk = Boolean(
    planZero.summary && planStrong.summary && planZero.summary !== planStrong.summary &&
    apiPlanStrong.plan?.energy_strength === 1 && apiPlanStrong.plan?.total_cuts > 0 &&
    (highCuts + lowCuts) > 0 &&
    (highCuts > lowCuts || apiPlanStrong.plan?.avg_cut_sec !== apiPlanZero.plan?.avg_cut_sec || JSON.stringify(apiPlanStrong.plan?.cuts?.map((c) => c.frame)) !== JSON.stringify(apiPlanZero.plan?.cuts?.map((c) => c.frame)))
  );
  check('energyPlanAdjustsCuts', energyOk, verification.steps.beatEnergy);

  // 7) Multi-mouse settings + real edit overlay
  await clickSelector('[data-testid="more-menu-btn"]', 250);
  await wait(`!!document.querySelector('[data-testid="multi-mouse-settings"]')`, 5000);
  const mmSettings = await evalJs(`(() => {
    const q = (id) => document.querySelector('[data-testid="' + id + '"]');
    return {
      present: !!q('multi-mouse-settings'), enabled: q('multi-mouse-enabled-toggle')?.checked ?? null,
      ai: q('multi-mouse-ai-toggle')?.checked ?? null, batch: q('multi-mouse-batch-toggle')?.checked ?? null,
      speed: q('multi-mouse-speed')?.value ?? null, cursor_count: q('multi-mouse-cursor-count')?.value ?? null,
      stored: localStorage.getItem('montacut-multi-mouse-settings'),
    };
  })()`);
  await shot('12-multi-mouse-settings.png');
  await clickSelector('[data-testid="more-menu-btn"]', 150);
  await clickSelector('[data-testid="clip-body-clp_blue"]', 300);
  await waitFor(async () => {
    const b = await getBootstrap(base);
    return (b.view_state?.selected_clip_ids ?? []).includes('clp_blue');
  }, 8000, 'select clp_blue');
  await clickSelector('[data-testid="inspector-tab-effects"]', 300);
  await wait(`!!document.querySelector('[data-testid="effect-stack-add"]')`, 8000);
  await clickSelector('[data-testid="effect-stack-add"]', 350);
  const revBeforeMM = (await getBootstrap(base)).project.current_rev;
  await clickSelector('[data-testid="effect-stack-apply-all"]', 70);
  await sleep(70);
  const mmOverlay = await evalJs(`(() => {
    const o = document.querySelector('[data-testid="multi-mouse-overlay"]');
    if (!o) return { present: false };
    return {
      present: true,
      cursors: o.getAttribute('data-cursor-count'),
      actions: o.getAttribute('data-action-count'),
      category: o.getAttribute('data-category'),
      cursor_nodes: document.querySelectorAll('[data-testid^="multi-mouse-cursor-"]').length,
      action_nodes: [...document.querySelectorAll('[data-testid^="multi-mouse-action-"]')].map((e) => ({ kind: e.getAttribute('data-kind'), clip: e.getAttribute('data-clip-id') })),
    };
  })()`);
  await shot('13-multi-mouse-overlay.png');
  await waitFor(async () => (await getBootstrap(base)).project.current_rev === revBeforeMM + 1, 10000, 'multi-mouse effect rev');
  await sleep(800);
  const mmCleared = !(await evalJs(`!!document.querySelector('[data-testid="multi-mouse-overlay"]')`));
  const bootAfterMM = await getBootstrap(base);
  const mmEffects = Object.fromEntries(bootAfterMM.project.timeline.clips.map((c) => [c.clip_id, (c.effects ?? []).map((e) => `${e.kind}:${e.type}`)]));
  verification.steps.multiMouse = { settings: mmSettings, overlay: mmOverlay, cleared: mmCleared, revBefore: revBeforeMM, revAfter: bootAfterMM.project.current_rev, effects: mmEffects };
  check('multiMouseDisplayAndEdit', mmSettings.present && mmSettings.enabled === true && mmOverlay.present === true && Number(mmOverlay.cursors) >= 1 && mmOverlay.cursor_nodes === Number(mmOverlay.cursors) && mmOverlay.action_nodes?.length >= 2 && mmOverlay.action_nodes.every((a) => a.kind === 'effect' && a.clip) && mmCleared && bootAfterMM.project.current_rev === revBeforeMM + 1, verification.steps.multiMouse);

  // 8) Aspect ratio popup -> 9:16 (real UI)
  await wait(`!!document.querySelector('[data-testid="aspect-popup-trigger"]')`, 8000);
  await clickSelector('[data-testid="aspect-popup-trigger"]', 250);
  await wait(`!!document.querySelector('[data-testid="aspect-popup"]')`, 5000);
  const aspectPopup = await evalJs(`({
    items: [...document.querySelectorAll('[data-testid="aspect-popup"] [role="menuitemradio"]')].map((el) => ({ id: el.getAttribute('data-aspect-id'), checked: el.getAttribute('aria-checked'), text: el.textContent.trim() })),
    subtitle: document.querySelector('[data-testid="aspect-popup-subtitle"]')?.textContent,
    previewRatio: getComputedStyle(document.querySelector('[data-testid="aspect-popup-preview-frame"]')).aspectRatio,
  })`);
  await shot('14-aspect-popup.png');
  await clickSelector('[data-testid="aspect-popup-item-9-16"]', 300);
  await waitFor(async () => {
    const b = await getBootstrap(base);
    const s = b.project.timeline.sequence;
    return s.aspect_ratio === '9:16' && s.width === 180 && s.height === 320;
  }, 10000, 'aspect 9:16');
  await wait(`(() => {
    const slot = document.querySelector('.preview-layers')?.getAttribute('data-active-slot');
    const img = document.querySelector('[data-testid="preview-frame-img-' + slot + '"]');
    return img && img.complete && img.naturalWidth > 0 && Math.abs(img.naturalWidth / img.naturalHeight - 180 / 320) < 0.02 && img.getAttribute('data-frame-aspect') === '9:16';
  })()`, 15000);
  await sleep(300);
  const aspectBoot = await getBootstrap(base);
  const aspectPreview = await capturePreview(base, 10, '15-aspect-preview-180x320.png');
  const aspectUi = await evalJs(`(() => {
    const slot = document.querySelector('.preview-layers')?.getAttribute('data-active-slot');
    const img = document.querySelector('[data-testid="preview-frame-img-' + slot + '"]');
    const stage = document.querySelector('[data-testid="preview-stage"]');
    return {
      activeSlot: slot, badge: document.querySelector('.spec-badges .badge.strong')?.textContent?.trim(),
      stageAspect: stage?.getAttribute('data-project-aspect'), stageWidth: stage?.getAttribute('data-project-width'), stageHeight: stage?.getAttribute('data-project-height'),
      imgNatural: img ? { w: img.naturalWidth, h: img.naturalHeight, frameAspect: img.getAttribute('data-frame-aspect') } : null,
    };
  })()`);
  await shot('16-aspect-editor-9-16.png');
  verification.steps.aspect = { popup: aspectPopup, sequence: sequenceMap(aspectBoot), preview: aspectPreview, ui: aspectUi };
  check('aspectPopupDisplayAndEdit', aspectPopup.items.length === 6 && aspectPopup.items.some((i) => i.id === '9:16') && aspectBoot.project.timeline.sequence.aspect_ratio === '9:16' && aspectBoot.project.timeline.sequence.width === 180 && aspectBoot.project.timeline.sequence.height === 320 && aspectPreview.dims.width === 180 && aspectPreview.dims.height === 320 && aspectUi.imgNatural && Math.abs(aspectUi.imgNatural.w / aspectUi.imgNatural.h - 180 / 320) < 0.02 && aspectUi.imgNatural.frameAspect === '9:16', verification.steps.aspect);

  // 9) Final track state + playhead 42, pre-save render & preview
  await setTracks(base, [
    { op: 'unmute', track_ids: ['trk_v1', 'trk_v2', 'trk_a_master', 'trk_a_vocal_guide', 'trk_a_align_probe', detached.tracks[detachedId]?.track_id].filter(Boolean) },
    { op: 'unsolo', track_ids: ['trk_v1', 'trk_v2', 'trk_a_master', 'trk_a_vocal_guide', 'trk_a_align_probe', detached.tracks[detachedId]?.track_id].filter(Boolean) },
    { op: 'mute', track_ids: ['trk_a_vocal_guide', 'trk_a_align_probe'] },
  ]);
  await api(base, 'POST', '/api/session/intent', { seek_frame: 42 });
  await sleep(700);
  const previewBeforeSave1 = await capturePreview(base, 10, '17-presave1-preview.png');
  const preSave1 = await snapshot(base, 'preSave1');
  const preSave1Render = await renderDirect(base, 'presave1');
  await clickSelector('[data-testid="toolbar-save-btn"]', 200);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('저장 완료')`, 15000);
  await sleep(300);
  await shot('18-saved1.png');
  const save1Api = await api(base, 'POST', '/api/project/save', {});
  const snapshot1 = JSON.parse(fs.readFileSync(save1Api.snapshot_path, 'utf8'));
  const saved1 = await snapshot(base, 'saved1');
  verification.steps.save1 = {
    saveResp: save1Api, snapshotPath: save1Api.snapshot_path,
    snapshotJsonHasProject: Boolean(snapshot1.session?.project?.timeline?.clips?.length),
    snapshotMarkerCount: snapshot1.session?.project?.timeline?.markers?.beats?.length ?? 0,
    snapshotAspect: snapshot1.session?.project?.timeline?.sequence?.aspect_ratio ?? null,
    savedRev: saved1.rev, savedStateHash: saved1.stateHash, savedPlayhead: saved1.playhead,
  };
  check('savePersistsState', saved1.rev === preSave1.rev && saved1.stateHash === preSave1.stateHash && saved1.playhead === 42 && saved1.sequence.aspect === '9:16' && saved1.clips.clp_align_probe.start === 48 && saved1.clips[detachedId]?.linked === rightId && saved1.markers.length >= 10 && saved1.clips.clp_blue.effects.length > 0, verification.steps.save1);
} finally {
  try { chrome?.chrome.kill('SIGTERM'); } catch {}
  try { server?.proc.kill('SIGTERM'); } catch {}
  await sleep(700);
}

// 10) JSON save/resume cycle 1 (fresh process from saved store)
for (const d of ['resume1/media', 'resume1/store', 'resume1/cache', 'resume1/out']) fs.mkdirSync(path.join(RUN, d), { recursive: true });
fs.cpSync(path.join(RUN, 'main/media'), path.join(RUN, 'resume1/media'), { recursive: true });
fs.cpSync(path.join(RUN, 'main/store'), path.join(RUN, 'resume1/store'), { recursive: true });
let rs1, rc1;
try {
  rs1 = startServer('resume1', ['--store-dir', path.join(RUN, 'resume1/store')]);
  const rbase = await rs1.ready;
  rc1 = await openChrome(9712, rbase, 'chrome-resume1');
  await rc1.shot('19-resumed1.png');
  const resumed1 = await snapshot(rbase, 'resumed1');
  const previewAfterResume1 = await capturePreview(rbase, 10, '20-resumed1-preview.png');
  const postResume1Render = await renderDirect(rbase, 'postresume1', path.join(RUN, 'resume1/out/renders'));
  const saved1 = verification.steps.saved1;
  const cmp1 = {
    revEqual: saved1.rev === resumed1.rev,
    stateHashEqual: saved1.stateHash === resumed1.stateHash,
    playheadEqual: saved1.playhead === resumed1.playhead && resumed1.playhead === 42,
    tracksEqual: JSON.stringify(saved1.tracks) === JSON.stringify(resumed1.tracks),
    clipsEqual: JSON.stringify(saved1.clips) === JSON.stringify(resumed1.clips),
    markersEqual: JSON.stringify(saved1.markers) === JSON.stringify(resumed1.markers),
    sequenceEqual: JSON.stringify(saved1.sequence) === JSON.stringify(resumed1.sequence),
    assetsEqual: saved1.assets === resumed1.assets,
    previewFrameRgb: { preSave: verification.steps.render_presave1.video.avg_rgb, resumed: postResume1Render.video.avg_rgb, diff: diffRgb(verification.steps.render_presave1.video.avg_rgb, postResume1Render.video.avg_rgb) },
    postResumeMp4Sha: postResume1Render.mp4_sha256,
    preSaveMp4Sha: verification.steps.render_presave1.mp4_sha256,
    restoredMarkers: resumed1.markers.length,
    restoredManualMarker: resumed1.markers.some((m) => m.source === 'manual'),
    restoredAspect: resumed1.sequence.aspect,
    restoredAlignStart: resumed1.clips.clp_align_probe?.start,
    restoredDetach: resumed1.clips[`clp_audio_${verification.steps.cut.rightClipId}`]?.linked === verification.steps.cut.rightClipId,
    restoredMultiMouseEffects: resumed1.clips.clp_blue.effects,
  };
  cmp1.renderShaEqual = cmp1.postResumeMp4Sha === cmp1.preSaveMp4Sha;
  verification.steps.resume1Compare = cmp1;
  check('jsonSaveResumeCycle1', cmp1.revEqual && cmp1.stateHashEqual && cmp1.playheadEqual && cmp1.tracksEqual && cmp1.clipsEqual && cmp1.markersEqual && cmp1.sequenceEqual && cmp1.assetsEqual && cmp1.previewFrameRgb.diff === 0 && cmp1.renderShaEqual && cmp1.restoredManualMarker && cmp1.restoredAspect === '9:16' && cmp1.restoredAlignStart === 48 && cmp1.restoredDetach, cmp1);

  // 11) JSON save/resume cycle 2: add manual marker at 42f on resumed server, save, restart fresh
  await api(rbase, 'POST', '/api/session/intent', { seek_frame: 42 });
  await sleep(250);
  await rc1.evalJs(`document.querySelector('[data-testid="inspector-tab-marker"]')?.click()`);
  await rc1.wait(`!!document.querySelector('[data-testid="inspector-panel-marker"]')`, 8000);
  const markersBeforeManual = (await getBootstrap(rbase)).project.timeline.markers.beats.length;
  await rc1.evalJs(`(() => { const btns = [...document.querySelectorAll('[data-testid="inspector-panel-marker"] button')]; const b = btns.find((x) => x.textContent.includes('현재 헤드 마커')); if (!b) throw new Error('no add marker btn'); b.click(); })()`);
  await rc1.waitFor(async () => (await getBootstrap(rbase)).project.timeline.markers.beats.length === markersBeforeManual + 1, 8000, 'manual marker add');
  await sleep(250);
  const preSave2 = await snapshot(rbase, 'preSave2');
  const preSave2Render = await renderDirect(rbase, 'presave2', path.join(RUN, 'resume1/out/renders'));
  await rc1.clickSelector('[data-testid="toolbar-save-btn"]', 200);
  await rc1.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('저장 완료')`, 15000);
  await sleep(300);
  await rc1.shot('21-saved2.png');
  const save2Api = await api(rbase, 'POST', '/api/project/save', {});
  const snapshot2 = JSON.parse(fs.readFileSync(save2Api.snapshot_path, 'utf8'));
  const saved2 = await snapshot(rbase, 'saved2');
  verification.steps.save2 = {
    saveResp: save2Api, snapshotPath: save2Api.snapshot_path,
    snapshotJsonHasProject: Boolean(snapshot2.session?.project?.timeline?.clips?.length),
    snapshotMarkerCount: snapshot2.session?.project?.timeline?.markers?.beats?.length ?? 0,
    snapshotAspect: snapshot2.session?.project?.timeline?.sequence?.aspect_ratio ?? null,
    manualMarkerAdded: saved2.markers.length === markersBeforeManual + 1,
    manualMarkerAt42: saved2.markers.some((m) => m.frame === 42 && m.source === 'manual'),
  };
  check('jsonSaveCycle2Snapshot', saved2.rev === preSave2.rev && saved2.stateHash === preSave2.stateHash && verification.steps.save2.snapshotJsonHasProject && verification.steps.save2.manualMarkerAdded && verification.steps.save2.manualMarkerAt42 && verification.steps.save2.snapshotAspect === '9:16', verification.steps.save2);
  rc1.chrome.kill('SIGTERM');
  rs1.proc.kill('SIGTERM');
  await sleep(500);
} finally {
  try { rc1?.chrome.kill('SIGTERM'); } catch {}
  try { rs1?.proc.kill('SIGTERM'); } catch {}
  await sleep(400);
}

for (const d of ['resume2/media', 'resume2/store', 'resume2/cache', 'resume2/out']) fs.mkdirSync(path.join(RUN, d), { recursive: true });
fs.cpSync(path.join(RUN, 'resume1/media'), path.join(RUN, 'resume2/media'), { recursive: true });
fs.cpSync(path.join(RUN, 'resume1/store'), path.join(RUN, 'resume2/store'), { recursive: true });
let rs2, rc2;
try {
  rs2 = startServer('resume2', ['--store-dir', path.join(RUN, 'resume2/store')]);
  const rbase = await rs2.ready;
  rc2 = await openChrome(9713, rbase, 'chrome-resume2');
  await rc2.shot('22-resumed2.png');
  const resumed2 = await snapshot(rbase, 'resumed2');
  const previewAfterResume2 = await capturePreview(rbase, 10, '23-resumed2-preview.png');
  const postResume2Render = await renderDirect(rbase, 'postresume2', path.join(RUN, 'resume2/out/renders'));
  const saved2 = verification.steps.saved2;
  const cmp2 = {
    revEqual: saved2.rev === resumed2.rev,
    stateHashEqual: saved2.stateHash === resumed2.stateHash,
    playheadEqual: saved2.playhead === resumed2.playhead && resumed2.playhead === 42,
    tracksEqual: JSON.stringify(saved2.tracks) === JSON.stringify(resumed2.tracks),
    clipsEqual: JSON.stringify(saved2.clips) === JSON.stringify(resumed2.clips),
    markersEqual: JSON.stringify(saved2.markers) === JSON.stringify(resumed2.markers),
    sequenceEqual: JSON.stringify(saved2.sequence) === JSON.stringify(resumed2.sequence),
    assetsEqual: saved2.assets === resumed2.assets,
    previewFrameRgb: { preSave: verification.steps.render_presave2.video.avg_rgb, resumed: postResume2Render.video.avg_rgb, diff: diffRgb(verification.steps.render_presave2.video.avg_rgb, postResume2Render.video.avg_rgb) },
    postResumeMp4Sha: postResume2Render.mp4_sha256,
    preSaveMp4Sha: verification.steps.render_presave2.mp4_sha256,
    restoredMarkers: resumed2.markers.length,
    restoredManualMarkerAt42: resumed2.markers.some((m) => m.frame === 42 && m.source === 'manual'),
    restoredAspect: resumed2.sequence.aspect,
    restoredAlignStart: resumed2.clips.clp_align_probe?.start,
    restoredDetach: resumed2.clips[`clp_audio_${verification.steps.cut.rightClipId}`]?.linked === verification.steps.cut.rightClipId,
    restoredMultiMouseEffects: resumed2.clips.clp_blue.effects,
  };
  cmp2.renderShaEqual = cmp2.postResumeMp4Sha === cmp2.preSaveMp4Sha;
  verification.steps.resume2Compare = cmp2;
  check('jsonSaveResumeCycle2', cmp2.revEqual && cmp2.stateHashEqual && cmp2.playheadEqual && cmp2.tracksEqual && cmp2.clipsEqual && cmp2.markersEqual && cmp2.sequenceEqual && cmp2.assetsEqual && cmp2.previewFrameRgb.diff === 0 && cmp2.renderShaEqual && cmp2.restoredManualMarkerAt42 && cmp2.restoredAspect === '9:16' && cmp2.restoredAlignStart === 48 && cmp2.restoredDetach, cmp2);

  // 12) Final MP4 export via real UI export modal after resume (aspect 9:16 -> 180x320)
  await rc2.clickSelector('[data-testid="open-export-modal-btn"]', 300);
  await rc2.wait(`!!document.querySelector('[data-testid="export-modal"]')`, 10000);
  await sleep(400);
  const exportDefaults = await rc2.evalJs(`({
    summary: document.querySelector('[data-testid="export-settings-summary"]')?.textContent?.replace(/\\s+/g, ' ').trim(),
    aspect: document.querySelector('[data-testid="export-aspect-select"]')?.value,
    base: document.querySelector('[data-testid="export-base-select"]')?.value,
    fps: document.querySelector('[data-testid="export-fps-select"]')?.value,
    aspectOptions: [...document.querySelectorAll('[data-testid="export-aspect-select"] option')].map((o) => o.value),
  })`);
  await rc2.shot('24-export-modal.png');
  const setField = async (selector, value) => {
    await rc2.evalJs(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('missing ' + ${JSON.stringify(selector)}); el.value = ${JSON.stringify(String(value))}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(150);
  };
  const finalOutDir = path.join(RUN, 'resume2/out/renders/final');
  fs.mkdirSync(finalOutDir, { recursive: true });
  await setField('[data-testid="export-modal-body"] input[type="text"]', finalOutDir);
  await setField('[data-testid="export-settings"] input[type="number"]', '8');
  await rc2.evalJs(`(() => { const sel = document.querySelectorAll('[data-testid="export-advanced-qa"] select')[1]; if (sel) { sel.value = 'veryfast'; sel.dispatchEvent(new Event('change', { bubbles: true })); } })()`);
  await sleep(250);
  const t0 = Date.now();
  await rc2.clickSelector('[data-testid="run-local-render-btn"]', 100);
  await rc2.wait(`!!document.querySelector('[data-testid="export-result-card"]')`, 180000);
  const exportWallMs = Date.now() - t0;
  await sleep(500);
  await rc2.shot('25-export-result.png');
  const exportUi = await rc2.evalJs(`(() => {
    const card = document.querySelector('[data-testid="export-result-card"]');
    const modal = document.querySelector('[data-testid="export-modal"]');
    return {
      state: modal?.getAttribute('data-render-state'),
      outputPath: document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim(),
      checkRows: [...document.querySelectorAll('[data-testid="export-check-summary"] .check-row')].map((r) => r.getAttribute('data-check-key') + ':' + r.getAttribute('data-check-status')),
      resultText: card?.innerText?.replace(/\\s+/g, ' ').trim().slice(0, 500),
    };
  })()`);
  let outPath = exportUi.outputPath;
  if (!outPath || !fs.existsSync(outPath)) {
    const found = execFileSync('find', [finalOutDir, '-name', '*.mp4'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
    if (found.length) outPath = found[0];
  }
  const out = { path: outPath, exists: !!(outPath && fs.existsSync(outPath)), exportWallMs, exportUi, defaults: exportDefaults };
  if (out.exists) {
    out.size = fs.statSync(outPath).size;
    out.sha256 = sha256(outPath);
    const probe = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath], { encoding: 'utf8', timeout: 30000 }));
    out.ffprobe = probe;
    const v = probe.streams.find((s) => s.codec_type === 'video');
    const a = probe.streams.find((s) => s.codec_type === 'audio');
    out.summary = {
      format: probe.format?.format_name, width: v?.width, height: v?.height, fps: v?.r_frame_rate, nb_frames: v?.nb_frames,
      duration: probe.format?.duration, video_codec: v?.codec_name, video_start: v?.start_time, video_duration: v?.duration,
      audio_codec: a?.codec_name, audio_rate: a?.sample_rate, audio_channels: a?.channels, audio_start: a?.start_time, audio_duration: a?.duration,
    };
    const runCmd = (cmd, args, timeout = 60000, extraEnv = {}) => {
      try { const o = execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...extraEnv } }); return { ok: true, status: 0, out: o }; }
      catch (e) { return { ok: false, status: e.status ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }; }
    };
    out.decode = runCmd(FFMPEG, ['-v', 'error', '-i', outPath, '-f', 'null', '-']);
    out.afplay = runCmd('/usr/bin/afplay', ['-t', '1', outPath], 15000);
    out.ffplayAudio = runCmd('/opt/homebrew/bin/ffplay', ['-autoexit', '-nodisp', '-loglevel', 'info', '-t', '1', outPath], 20000);
    out.ffplayVideoAudio = runCmd('/opt/homebrew/bin/ffplay', ['-autoexit', '-loglevel', 'info', '-t', '1', outPath], 20000, { SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy' });
    out.frames = [];
    for (const t of [0.5, 2.0, 4.0]) {
      const f = path.join(OUT, `final-frame-${String(t).replace('.', '_')}s.png`);
      const r = runCmd(FFMPEG, ['-y', '-v', 'error', '-ss', String(t), '-i', outPath, '-frames:v', '1', f], 30000);
      out.frames.push({ t, ok: r.ok, file: path.basename(f), avgRgb: r.ok ? avgRgbFromImage(f) : null });
    }
    const pcm = decodePcmMono(outPath, 8000, 6.25);
    let sq = 0, peak = 0;
    for (const s of pcm) { const x = s / 32768; sq += x * x; peak = Math.max(peak, Math.abs(x)); }
    out.audioPcm = { samples: pcm.length, rms: +Math.sqrt(sq / Math.max(1, pcm.length)).toFixed(6), peak: +peak.toFixed(6), amp440: +goertzel(Float64Array.from(pcm, (v) => v / 32768), 8000, 440).toFixed(6), amp880: +goertzel(Float64Array.from(pcm, (v) => v / 32768), 8000, 880).toFixed(6) };
    fs.mkdirSync(path.join(OUT, 'output'), { recursive: true });
    const copyPath = path.join(OUT, 'output', 'astra56_final.mp4');
    fs.copyFileSync(outPath, copyPath);
    out.evidenceCopy = copyPath;
    out.evidenceCopySha256 = sha256(copyPath);
  }
  verification.steps.finalExport = out;
  const exportPlay = await rc2.evalJs(`(() => { const b = document.querySelector('[data-testid="export-result-play-btn"]'); if (!b) return { clicked: false }; b.click(); return { clicked: true }; })()`);
  await sleep(400);
  const playFeedback = await rc2.evalJs(`document.querySelector('[data-testid="export-action-feedback"]')?.textContent?.trim() ?? null`);
  verification.steps.exportPlay = { ...exportPlay, feedback: playFeedback };
  const finalOk = Boolean(
    out.exists && out.summary?.video_codec === 'h264' && out.summary?.audio_codec === 'aac' &&
    out.summary?.width === 180 && out.summary?.height === 320 &&
    exportDefaults.aspect === '9:16' && exportDefaults.summary?.includes('180×320') &&
    out.decode?.ok && out.afplay?.ok && out.ffplayAudio?.ok && out.ffplayVideoAudio?.ok &&
    out.frames.every((f) => f.ok && f.avgRgb && Math.max(...f.avgRgb) > 20) &&
    out.audioPcm && out.audioPcm.rms > 0.005 && (out.audioPcm.amp440 > 0.005 || out.audioPcm.amp880 > 0.005)
  );
  check('finalMp4ExportAndExternalPlayer', finalOk, { summary: out.summary, defaults: exportDefaults, frames: out.frames, audioPcm: out.audioPcm, decode: out.decode?.ok, afplay: out.afplay?.ok, ffplayAudio: out.ffplayAudio?.ok, ffplayVideoAudio: out.ffplayVideoAudio?.ok });

  // 13) Project JSON file open via real UI dialog (save raw project JSON, reopen, compare)
  await rc2.clickSelector('[data-testid="export-modal-footer"] button.ghost-btn', 250);
  await rc2.wait(`!document.querySelector('[data-testid="export-modal"]')`, 8000);
  const bootBeforeJsonOpen = await getBootstrap(rbase);
  const rawProjectPath = path.join(RUN, 'resume2/project-json-roundtrip.json');
  fs.writeFileSync(rawProjectPath, JSON.stringify(bootBeforeJsonOpen.project, null, 2));
  await rc2.clickSelector('[data-testid="file-menu-btn"]', 200);
  await rc2.wait(`!!document.querySelector('[data-testid="file-menu-open"]')`, 5000);
  await rc2.clickSelector('[data-testid="file-menu-open"]', 300);
  await rc2.wait(`!!document.querySelector('[data-testid="project-open-dialog"]')`, 8000);
  await rc2.evalJs(`(() => { const el = document.querySelector('[data-testid="project-open-path-input"]'); if (!el) throw new Error('no path input'); el.value = ${JSON.stringify(rawProjectPath)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(200);
  await rc2.clickSelector('[data-testid="project-open-path-btn"]', 300);
  await rc2.waitFor(async () => {
    const txt = await rc2.evalJs(`document.querySelector('[data-testid="project-open-result"]')?.textContent ?? ''`);
    if (txt.includes('프로젝트 JSON을 열었습니다')) return true;
    const err = await rc2.evalJs(`document.querySelector('[data-testid="project-open-error"]')?.textContent ?? ''`);
    if (err) throw new Error('project open error: ' + err);
    return false;
  }, 15000, 'project json open');
  await rc2.shot('26-json-open-result.png');
  const bootAfterJsonOpen = await getBootstrap(rbase);
  const jsonOpenCompare = {
    clipsEqual: JSON.stringify(clipMap(bootBeforeJsonOpen)) === JSON.stringify(clipMap(bootAfterJsonOpen)),
    tracksEqual: JSON.stringify(trackMap(bootBeforeJsonOpen)) === JSON.stringify(trackMap(bootAfterJsonOpen)),
    markersEqual: JSON.stringify(markerMap(bootBeforeJsonOpen)) === JSON.stringify(markerMap(bootAfterJsonOpen)),
    sequenceEqual: JSON.stringify(sequenceMap(bootBeforeJsonOpen)) === JSON.stringify(sequenceMap(bootAfterJsonOpen)),
    assetsEqual: bootBeforeJsonOpen.project.assets.length === bootAfterJsonOpen.project.assets.length,
    resultTitle: await rc2.evalJs(`document.querySelector('[data-testid="project-open-result"]')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 120) ?? null`),
  };
  verification.steps.jsonProjectOpen = jsonOpenCompare;
  check('jsonProjectFileOpenRestores', jsonOpenCompare.clipsEqual && jsonOpenCompare.tracksEqual && jsonOpenCompare.markersEqual && jsonOpenCompare.sequenceEqual && jsonOpenCompare.assetsEqual && Boolean(jsonOpenCompare.resultTitle?.includes('프로젝트 JSON을 열었습니다')), jsonOpenCompare);

  verification.steps.resume2Log = rs2.getLogs().slice(-3000);
} finally {
  try { rc2?.chrome.kill('SIGTERM'); } catch {}
  try { rs2?.proc.kill('SIGTERM'); } catch {}
  await sleep(500);
}

const checks = verification.checks;
const passed = Object.values(checks).filter(Boolean).length;
const total = Object.keys(checks).length;
verification.summary = { passed, total, allPass: passed === total };
verification.stepTimings = stepTimings;
verification.totalDurationMs = Date.now() - RUN_STARTED_AT;
fs.writeFileSync(path.join(OUT, 'verification.json'), JSON.stringify(verification, null, 2));
console.log(JSON.stringify({
  passed, total, allPass: passed === total, checks,
  summary: {
    alignErrorFrames: verification.steps.soundAlign?.errorFrames,
    alignOutputLagFrames: verification.steps.soundAlign?.outputSync?.maxLagFrames,
    finalMp4: verification.steps.finalExport?.path,
    finalMp4Sha: verification.steps.finalExport?.sha256,
    finalSummary: verification.steps.finalExport?.summary,
  },
}, null, 2));
process.exit(passed === total ? 0 : 1);
