// Montacut W4 — screening output preset lock, loudness (ebur128), precheck panel,
// API/MCP/recipe output + report lookup, actual MP4 ffprobe/ebur128/external playback.
// Synthetic wedding sample only; no real customer data / MV production files.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  syntheticWeddingManifest,
  buildWeddingSkeleton,
  WEDDING_OUTPUT,
  W4_OUTPUT_PRESET,
  buildWeddingCall,
} from '../../src/modules/montacut-wedding.mjs';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '../..');
const RUN = path.join(OUT, 'run');
const BUNDLE = process.env.MONTACUT_BUNDLE || path.join(ROOT, 'dist/mac/Montacut.app');
const BIN = process.env.MONTACUT_BIN || path.join(BUNDLE, 'Contents/MacOS/montacut_desktop');
const DIST = process.env.MONTACUT_DIST_DIR || path.join(BUNDLE, 'Contents/Resources/dist/web');
const CHROME = process.env.MONTACUT_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const FFPROBE = '/opt/homebrew/bin/ffprobe';
const VIEW_W = 1920;
const VIEW_H = 1080;
const FPS = 24;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const relHome = (p) => (p && p.startsWith(process.env.HOME) ? '~' + p.slice(process.env.HOME.length) : p);
const pageErrors = [];
const checkErrors = [];

try { execFileSync('pkill', ['-f', RUN], { stdio: 'ignore' }); } catch {}
await sleep(300);
fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['main/media', 'main/store', 'main/cache', 'main/out', 'main/cwd', 'chrome-main', 'chrome-resume', 'frames']) {
  fs.mkdirSync(path.join(RUN, d), { recursive: true });
}

const manifest = syntheticWeddingManifest();
const skeleton = buildWeddingSkeleton();
function hslToHex(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const to = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}
const sampleFiles = {};
const assets = [];
const clips = [];
const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/astra60-p95-followup/fixture/project.json'), 'utf8'));
const baseClip = fixture.timeline.clips[0];
const baseVideoAsset = fixture.assets.find((a) => a.media_kind === 'video');
const baseAudioAsset = fixture.assets.find((a) => a.media_kind === 'audio');
const rt = (num, timebase = FPS) => ({ num, timebase, rate_den: 1 });
const rng = (s, e, timebase = FPS) => ({ start: rt(s, timebase), end: rt(e, timebase) });
const runFfmpeg = (args) => execFileSync(FFMPEG, ['-y', '-v', 'error', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
function gradientSource(labelIdx, durationSec, fps) {
  const h = (labelIdx * 47 + 15) % 360;
  const c0 = hslToHex(h, 0.50, 0.34).replace('#', '0x');
  const c1 = hslToHex((h + 55) % 360, 0.46, 0.26).replace('#', '0x');
  const c2 = hslToHex((h + 115) % 360, 0.52, 0.44).replace('#', '0x');
  const x0 = 120 + (labelIdx % 5) * 210;
  const y0 = 110 + (labelIdx % 4) * 180;
  const x1 = 1800 - (labelIdx % 4) * 190;
  const y1 = 970 - (labelIdx % 5) * 120;
  const rate = fps ? `:r=${fps}` : '';
  return `gradients=s=1920x1080${rate}:c0=${c0}:c1=${c1}:c2=${c2}:x0=${x0}:y0=${y0}:x1=${x1}:y1=${y1}:d=${durationSec}`;
}
function makeStill(file, labelIdx) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  runFfmpeg(['-f', 'lavfi', '-i', gradientSource(labelIdx, 1, 0), '-frames:v', '1', '-q:v', '3', file]);
}
function makeVideo(file, labelIdx) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  runFfmpeg(['-f', 'lavfi', '-i', gradientSource(labelIdx, 7, FPS), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file]);
}
function pushVisualAsset(slot, fileRel, kind) {
  const full = path.join(RUN, 'main/media', fileRel);
  const isVideo = kind === 'video';
  const assetId = slot.kind === 'card' ? `wed_card_${slot.slotId}` : manifest.media.find((m) => m.slotId === slot.slotId).assetId;
  assets.push({
    ...baseVideoAsset,
    asset_id: assetId,
    rel_path: fileRel,
    content_sha256: sha256(full),
    media_kind: isVideo ? 'video' : 'image',
    role: 'drama',
    sub_role: null,
    source_part_id: 'wedding-w4-synthetic',
    stream_timebase: FPS,
    source_start: rt(0),
    duration: rt(isVideo ? 168 : 180),
    embedded_audio_present: false,
    rights_note: 'synthetic-wedding-w4-no-customer-data',
  });
  return assetId;
}
const grainLayer = {
  id: 'fx-w4-grain', kind: 'video', type: 'grain', enabled: true, bypass: false,
  params: { strength: 0.3 },
};
let idx = 0;
for (const slot of skeleton.slots) {
  if (slot.kind === 'card') {
    const fileRel = `cards/${slot.slotId}_${slot.role}.jpg`;
    const full = path.join(RUN, 'main/media', fileRel);
    makeStill(full, idx);
    sampleFiles[slot.slotId] = fileRel;
    const assetId = pushVisualAsset(slot, fileRel, 'photo');
    clips.push({
      ...baseClip,
      clip_id: `clp_${slot.slotId}`,
      track_id: 'trk_v1',
      asset_id: assetId,
      role_hint: 'drama',
      sub_role_hint: null,
      src_range: rng(0, slot.durationFrames),
      tl_range: rng(slot.startFrame, slot.endFrame),
      audio_link: { ...baseClip.audio_link, linked_audio_clip_id: null, gain_milli_db: 0, muted: true },
      effects: [grainLayer],
      origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
    });
  } else {
    const item = manifest.media.find((m) => m.slotId === slot.slotId);
    const full = path.join(RUN, 'main/media', item.file);
    if (item.kind === 'video') makeVideo(full, idx);
    else makeStill(full, idx);
    sampleFiles[slot.slotId] = item.file;
    const assetId = pushVisualAsset(slot, item.file, item.kind);
    clips.push({
      ...baseClip,
      clip_id: `clp_${slot.slotId}`,
      track_id: 'trk_v1',
      asset_id: assetId,
      role_hint: 'drama',
      sub_role_hint: null,
      src_range: rng(0, slot.durationFrames),
      tl_range: rng(slot.startFrame, slot.endFrame),
      audio_link: { ...baseClip.audio_link, linked_audio_clip_id: null, gain_milli_db: 0, muted: true },
      effects: [grainLayer],
      origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
    });
  }
  idx += 1;
}
const masterRel = 'audio/wedding_master.wav';
const masterFull = path.join(RUN, 'main/media', masterRel);
fs.mkdirSync(path.dirname(masterFull), { recursive: true });
runFfmpeg([
  '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=48000:duration=${WEDDING_OUTPUT.totalSeconds}`,
  '-af', 'volume=0.12', '-ac', '2', '-c:a', 'pcm_s16le', masterFull,
]);
assets.push({
  ...baseAudioAsset,
  asset_id: 'wed_audio_master',
  rel_path: masterRel,
  content_sha256: sha256(masterFull),
  media_kind: 'audio',
  role: 'master_audio',
  sub_role: null,
  source_part_id: 'wedding-w4-synthetic-master',
  stream_timebase: 48000,
  source_start: rt(0, 48000),
  duration: { num: WEDDING_OUTPUT.totalSeconds * 48000, timebase: 48000, rate_den: 1 },
  embedded_audio_present: false,
  rights_note: 'synthetic-wedding-w4-no-customer-data',
});
clips.push({
  ...baseClip,
  clip_id: 'clp_master',
  track_id: 'trk_a_master',
  asset_id: 'wed_audio_master',
  role_hint: 'master_audio',
  sub_role_hint: null,
  src_range: rng(0, WEDDING_OUTPUT.totalFrames),
  tl_range: rng(0, WEDDING_OUTPUT.totalFrames),
  audio_link: { ...baseClip.audio_link, linked_audio_clip_id: null, gain_milli_db: 0, muted: false },
  effects: [],
  origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
});
const project = {
  schema_version: 'montacut-ir/0.2.1',
  project_id: 'proj_wedding_w4_synthetic',
  current_rev: 0,
  audit_seq: 0,
  active_branch_id: null,
  assets,
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_wedding_w4_synthetic',
      name: 'Wedding W4 Screening Output Sample 141s',
      kind: 'mv',
      width: 1920,
      height: 1080,
      aspect_ratio: '16:9',
      fps: { num: FPS, den: 1 },
      audio_sample_rate: 48000,
      color_space: 'BT.709_SDR',
      target_duration: rt(WEDDING_OUTPUT.totalFrames),
      origin_binding: null,
      template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio', 'drama', 'bgm'], embedded_audio_allowed: false },
    },
    tracks: [
      { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, export_enabled: true, solo: false },
      { track_id: 'trk_a_master', kind: 'audio_master', order: 1, magnetic_mode: false, muted: false, export_enabled: true, solo: false },
    ],
    clips,
    subtitles: [],
    markers: { beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [], dialogue_segments: [], dialogue_pauses: [], reversal_points: [] },
  },
  lock_table: [],
  cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};
fs.writeFileSync(path.join(RUN, 'main/project.json'), JSON.stringify(project, null, 2));

const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: FFMPEG,
  MONTACUT_FFPROBE_BIN: FFPROBE,
  MONTACUT_RUNTIME_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache`,
  MONTACUT_U05_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache/u05`,
};
function startServer() {
  const dir = path.join(RUN, 'main');
  const args = [
    '--headless-server',
    '--project', path.join(dir, 'project.json'),
    '--media-root', path.join(dir, 'media'),
    '--cache-dir', path.join(dir, 'cache'),
    '--out-dir', path.join(dir, 'out'),
    '--store-dir', path.join(dir, 'store'),
    '--surface', 'embedded',
  ];
  const proc = spawn(BIN, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  proc.stdout.on('data', (d) => (logs += d));
  proc.stderr.on('data', (d) => (logs += d));
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server timeout\n${logs}`)), 30000);
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); }
    };
    proc.stdout.on('data', check);
    proc.stderr.on('data', check);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code}\n${logs}`)); });
  });
  return { proc, ready, getLogs: () => logs };
}
class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (!msg.id) {
        if (msg.method === 'Runtime.exceptionThrown') pageErrors.push(msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text);
        return;
      }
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
    `--user-data-dir=${path.join(RUN, profileName)}`, `--window-size=${VIEW_W},${VIEW_H}`, base + '/',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });
  let page = null;
  for (let i = 0; i < 200; i++) {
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
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false });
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
    const dbg = await evalJs(`({ href: location.href, text: document.body?.innerText?.slice(0, 900) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(r.data, 'base64');
    fs.writeFileSync(path.join(OUT, name), buf);
    if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not png ' + name);
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  };
  const clickSelector = async (sel, settle = 450) => {
    await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.scrollIntoView({ block: 'center', inline: 'center' }); return true; })()`);
    await sleep(90);
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 });
    if (settle > 0) await sleep(settle);
  };
  const setInputValue = async (sel, value) => {
    await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype; const set = Object.getOwnPropertyDescriptor(proto, 'value').set; set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await sleep(120);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`, 30000);
  if (await evalJs(`Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await sleep(300);
  }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp_S01"]'))`, 20000);
  await sleep(400);
  return { chrome, cdp, evalJs, wait, shot, clickSelector, setInputValue, close: () => chrome.kill('SIGTERM') };
}

function pngDims(file) {
  const buf = fs.readFileSync(file);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
function avgRgbFromImage(file) {
  const buf = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-vf', 'scale=1:1', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [buf[0], buf[1], buf[2]];
}
function parseEbur128(text) {
  const idx = text.lastIndexOf('Integrated loudness:');
  if (idx < 0) throw new Error('ebur128 summary missing');
  const s = text.slice(idx);
  const grab = (linePrefix, end) => {
    const line = s.split('\n').find((l) => l.trim().startsWith(linePrefix));
    if (!line) return null;
    const rest = line.trim().slice(linePrefix.length);
    const e = rest.indexOf(end);
    return Number(rest.slice(0, e).trim());
  };
  return {
    integratedLufs: grab('I:', 'LUFS'),
    lra: grab('LRA:', 'LU'),
    truePeakDbtp: grab('Peak:', 'dBFS'),
  };
}
function runCmd(cmd, args, timeout = 120000, extraEnv = {}) {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const combined = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  return { ok: r.status === 0, status: r.status ?? -1, out: combined.slice(0, 64 * 1024 * 1024) };
}
function findFiles(dir, name, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) findFiles(full, name, acc);
    else if (entry.name === name) acc.push(full);
  }
  return acc;
}

const verification = {
  generatedAt: new Date().toISOString(),
  unit: 'wedding-w4',
  scope: 'wedding screening output preset lock, ebur128 loudness, precheck panel, blocked-output reason, API/MCP/recipe output/report, actual MP4 ffprobe+ebur128+external playback',
  syntheticOnly: true,
  customerDataUsed: false,
  viewport: { width: VIEW_W, height: VIEW_H },
  build: {
    gitCommit: execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    bundle: relHome(BUNDLE),
    binary: relHome(BIN),
    binarySha256: sha256(BIN),
    distIndexSha256: sha256(path.join(DIST, 'index.html')),
  },
  checks: [],
  steps: {},
  screenshots: [],
};
const checks = [];
const check = (id, ok, detail) => {
  checks.push({ id, ok: Boolean(ok), detail });
  if (!ok) checkErrors.push(`check failed: ${id} ${JSON.stringify(detail)}`);
};
const apiJson = async (base, p, body) => {
  const res = await fetch(base + p, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
};

let server = startServer();
let base = await server.ready;
const port = Number(new URL(base).port) + 1;
let chrome = await openChrome(port, base, 'chrome-main');
let { evalJs, wait, shot, clickSelector, setInputValue } = chrome;

async function refreshWeddingBoard() {
  await clickSelector('[data-testid="wedding-board-close"]', 180);
  await clickSelector('[data-testid="wedding-board-toggle"]', 650);
  await wait(`!!document.querySelector('[data-testid="wedding-board"]')`, 10000);
}
async function clickEnabled(sel, settle = 450) {
  await wait(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); return !!el && !el.disabled; })()`, 15000);
  await clickSelector(sel, settle);
}

try {
  // 1. Create synthetic wedding project + beats + 8 subtitles + approve all 26 cuts.
  await clickSelector('[data-testid="wedding-board-toggle"]', 650);
  await wait(`!!document.querySelector('[data-testid="wedding-board"]')`, 10000);
  await clickEnabled('[data-testid="wedding-create-btn"]', 900);
  await wait(`document.querySelector('[data-testid="wedding-board"]')?.getAttribute('data-project') === 'wedding-synthetic-w2'`, 15000);
  await wait(`document.querySelectorAll('[data-testid^="wedding-slot-"][data-assigned="true"]').length === 24`, 15000);
  await clickEnabled('[data-testid="wedding-beats-btn"]', 700);

  // Subtitle 1 via UI, remaining 7 via API so counter is target 8.
  await clickEnabled('[data-testid="wedding-subtitle-edit-toggle"]', 450);
  await setInputValue('[data-testid="wedding-subtitle-input"]', '우리, 결혼합니다');
  await clickEnabled('[data-testid="wedding-subtitle-add"]', 450);
  for (let i = 2; i <= 8; i += 1) {
    const r = await apiJson(base, '/api/wedding/action', { action: 'add_subtitle', id: `s${i}`, text: `자막 ${i}`, slotId: 'S02' });
    if (r.status !== 200) throw new Error(`add_subtitle ${i}: ${r.text}`);
  }
  // Approve all 26 cuts as human.
  const slotIds = skeleton.slots.map((s) => s.slotId);
  for (const id of slotIds) {
    let r = await apiJson(base, '/api/workflow/action', { action: 'request_generation', slotId: id });
    if (r.status !== 200) throw new Error(`request_generation ${id}: ${r.text}`);
    const slot = skeleton.slots.find((s) => s.slotId === id);
    const file = sampleFiles[id] ?? (slot.kind === 'card' ? sampleFiles[id] : slot.slotId);
    r = await apiJson(base, '/api/workflow/action', { action: 'complete_generation', slotId: id, file, thumbnail: null });
    if (r.status !== 200) throw new Error(`complete_generation ${id}: ${r.text}`);
    r = await apiJson(base, '/api/workflow/action', { action: 'approve_cut', slotId: id, actor: 'human' });
    if (r.status !== 200) throw new Error(`approve_cut ${id}: ${r.text}`);
  }
  const wfApproved = (await apiJson(base, '/api/workflow/state')).json;
  check('all-26-cuts-approved', wfApproved.state.cuts.length === 26 && wfApproved.state.cuts.every((c) => c.state === 'approved'), wfApproved.counts);
  await refreshWeddingBoard();
  await wait(`!!document.querySelector('[data-testid="wedding-w4"]')`, 10000);

  // 2. Preset lock attributes + precheck blocked before loudness + API 409 reason.
  const presetUi = await evalJs(`(() => {
    const w = document.querySelector('[data-testid="wedding-w4"]');
    const d = (k) => w?.getAttribute('data-' + k);
    return {
      locked: d('preset-locked'), profile: d('video-profile'), level: d('video-level'),
      width: d('video-width'), height: d('video-height'), fps: d('fps'),
      rateControl: d('rate-control'), passes: d('passes'), bitrateMbps: d('bitrate-mbps'),
      audioCodec: d('audio-codec'), audioSampleRate: d('audio-sample-rate'), audioBitrateKbps: d('audio-bitrate-kbps'),
      faststart: d('faststart'), pending: document.querySelector('[data-testid="wedding-w4-pending"]')?.textContent?.trim(),
    };
  })()`);
  const presetOk = presetUi.locked === 'true' && presetUi.profile === 'High' && presetUi.level === '4.2'
    && presetUi.width === '1920' && presetUi.height === '1080' && presetUi.fps === '24'
    && presetUi.rateControl === 'VBR' && presetUi.passes === '2' && presetUi.bitrateMbps === '18'
    && presetUi.audioCodec === 'aac' && presetUi.audioSampleRate === '48000' && presetUi.audioBitrateKbps === '320'
    && presetUi.faststart === 'true' && presetUi.pending?.includes('PENDING_OWNER_VISUAL_APPROVAL');
  check('preset-locked-ui-attrs', presetOk, presetUi);

  const preBefore = await evalJs(`(() => {
    const s = document.querySelector('[data-testid="wedding-precheck-summary"]');
    const row = (id) => document.querySelector('[data-testid="wedding-precheck-' + id + '"]')?.getAttribute('data-status');
    return {
      summary: s?.textContent?.trim(), pass: s?.getAttribute('data-pass'), passed: s?.getAttribute('data-passed'), total: s?.getAttribute('data-total'),
      cuts: row('cuts'), blackLeader: row('blackLeader'), safeZone: row('safeZone'), subtitleCounter: row('subtitleCounter'), loudness: row('loudness'),
      reasons: document.querySelector('[data-testid="wedding-precheck-reasons"]')?.textContent?.trim(),
      outputDisabled: document.querySelector('[data-testid="wedding-output-btn"]')?.disabled,
    };
  })()`);
  check('precheck-blocked-before-loudness-with-reason',
    preBefore.pass === 'false' && preBefore.cuts === 'pass' && preBefore.blackLeader === 'pass' && preBefore.safeZone === 'pass'
    && preBefore.subtitleCounter === 'pass' && preBefore.loudness === 'fail' && preBefore.outputDisabled === true
    && preBefore.reasons?.includes('라우드니스'),
    preBefore);
  const blockedResp = await apiJson(base, '/api/wedding/output', {});
  check('api-output-blocked-409-reason',
    blockedResp.status === 409 && blockedResp.json?.ok === false && blockedResp.json?.blocked === true
    && blockedResp.json?.code === 'WEDDING_OUTPUT_PRECHECK_FAILED'
    && (blockedResp.json?.message ?? '').includes('라우드니스'),
    { status: blockedResp.status, code: blockedResp.json?.code, message: blockedResp.json?.message, precheck: blockedResp.json?.precheck?.reasons });

  // 3. Measure/normalize loudness via real UI button -> precheck passes 5/5.
  await clickEnabled('[data-testid="wedding-loudness-btn"]', 500);
  await wait(`document.querySelector('[data-testid="wedding-loudness-report"]')?.getAttribute('data-pass') === 'true'`, 180000);
  await wait(`document.querySelector('[data-testid="wedding-precheck-summary"]')?.getAttribute('data-pass') === 'true'`, 30000);
  const loudUi = await evalJs(`(() => {
    const l = document.querySelector('[data-testid="wedding-loudness-report"]');
    const s = document.querySelector('[data-testid="wedding-precheck-summary"]');
    return {
      pass: l?.getAttribute('data-pass'), integrated: Number(l?.getAttribute('data-integrated')), truePeak: Number(l?.getAttribute('data-true-peak')),
      summary: s?.textContent?.trim(), passed: s?.getAttribute('data-passed'), total: s?.getAttribute('data-total'),
      outputDisabled: document.querySelector('[data-testid="wedding-output-btn"]')?.disabled,
      checks: ['cuts','blackLeader','safeZone','subtitleCounter','loudness'].map((id) => document.querySelector('[data-testid="wedding-precheck-' + id + '"]')?.getAttribute('data-status')),
    };
  })()`);
  check('loudness-normalized-and-precheck-5-of-5',
    loudUi.pass === 'true' && Math.abs(loudUi.integrated + 14) <= 1.0 && loudUi.truePeak <= -1.0
    && loudUi.passed === '5' && loudUi.total === '5' && loudUi.outputDisabled === false
    && loudUi.checks.every((s) => s === 'pass'),
    loudUi);
  const loudState = (await apiJson(base, '/api/wedding/state')).json;
  check('loudness-ebur128-report-persisted-in-state',
    loudState.state.w4?.loudness?.pass === true && loudState.state.w4?.loudness?.source === 'ebur128'
    && Math.abs(loudState.state.w4.loudness.integratedLufs + 14) <= 1.0
    && loudState.state.w4.loudness.truePeakDbtp <= -1.0
    && typeof loudState.state.w4.loudness.ebur128Report === 'string'
    && loudState.state.w4.loudness.ebur128Report.includes('Integrated loudness:'),
    { integratedLufs: loudState.state.w4?.loudness?.integratedLufs, truePeakDbtp: loudState.state.w4?.loudness?.truePeakDbtp, normalizedWav: relHome(loudState.state.w4?.loudness?.normalizedWav) });

  // C09 precheck panel screenshot.
  await evalJs(`document.querySelector('[data-testid="wedding-w4"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(350);
  const c09dims = await shot('C09-precheck-panel.png');
  verification.screenshots.push({ id: 'C09', file: 'C09-precheck-panel.png', dims: c09dims, purpose: 'W4 출력 프리셋 잠금 + 프리체크 5/5 통과 + 라우드니스 ebur128 리포트' });
  verification.steps.precheck = { presetUi, preBefore, loudUi, blockedResp: { status: blockedResp.status, code: blockedResp.json?.code, message: blockedResp.json?.message } };

  // 4. Run W4 output via real UI button.
  const renderT0 = Date.now();
  await clickEnabled('[data-testid="wedding-output-btn"]', 100);
  await wait(`document.querySelector('[data-testid="wedding-output-report"]')?.getAttribute('data-pass') === 'true'`, 900000);
  const uiRenderMs = Date.now() - renderT0;
  const reportResp = (await apiJson(base, '/api/wedding/output/report')).json;
  const report = reportResp.report;
  check('ui-output-report-pass-and-persisted',
    report?.pass === true && reportResp.state?.w4?.report?.pass === true
    && report?.ffprobe?.video?.codec === 'h264' && report?.ffprobe?.video?.profile === 'High'
    && report?.ffprobe?.video?.level === 42 && report?.faststart === true,
    { pass: report?.pass, outputPath: relHome(report?.outputPath), reportPath: relHome(report?.reportPath), uiRenderMs });

  // MCP report lookup + recipe report lookup (and recipe run_output execution).
  const mcpLookup = await apiJson(base, '/api/mcp/tools/call', { name: 'montacut.wedding', arguments: { action: 'get_output_report' } });
  check('mcp-get-output-report',
    mcpLookup.status === 200 && mcpLookup.json?.ok === true && mcpLookup.json?.report?.pass === true
    && mcpLookup.json?.report?.sha256 === report.sha256,
    { status: mcpLookup.status, pass: mcpLookup.json?.report?.pass, sha: mcpLookup.json?.report?.sha256 });
  const recipeCall = buildWeddingCall('recipe', { action: 'get_output_report' });
  const recipeLookup = await apiJson(base, '/api/wedding/action', recipeCall.payload);
  check('recipe-get-output-report',
    recipeLookup.status === 200 && recipeLookup.json?.report?.pass === true && recipeLookup.json?.report?.sha256 === report.sha256,
    { status: recipeLookup.status, pass: recipeLookup.json?.report?.pass });
  const recipeRunCall = buildWeddingCall('recipe', { action: 'run_output' });
  const recipeRunT0 = Date.now();
  const recipeRun = await apiJson(base, '/api/wedding/action', recipeRunCall.payload);
  const recipeRunMs = Date.now() - recipeRunT0;
  check('recipe-run-output',
    recipeRun.status === 200 && recipeRun.json?.ok === true && recipeRun.json?.state?.w4?.report?.pass === true,
    { status: recipeRun.status, pass: recipeRun.json?.state?.w4?.report?.pass, elapsedMs: recipeRunMs });
  const finalReport = (await apiJson(base, '/api/wedding/output/report')).json.report;
  const finalOutputPath = finalReport.outputPath;
  verification.steps.recipeRunOutput = { status: recipeRun.status, elapsedMs: recipeRunMs, pass: recipeRun.json?.state?.w4?.report?.pass };

  // 5. Independent ffprobe / ebur128 / faststart / black leader / external playback.
  const outEvDir = path.join(OUT, 'output');
  fs.mkdirSync(outEvDir, { recursive: true });
  const mp4Copy = path.join(outEvDir, 'wedding_w4_final.mp4');
  fs.copyFileSync(finalOutputPath, mp4Copy);
  const out = {
    path: relHome(finalOutputPath),
    evidenceCopy: path.relative(ROOT, mp4Copy),
    exists: fs.existsSync(finalOutputPath),
    bytes: fs.statSync(mp4Copy).size,
    sha256: sha256(mp4Copy),
    uiRenderMs,
  };
  const probe = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', mp4Copy], { encoding: 'utf8', timeout: 30000 }));
  const v = probe.streams.find((s) => s.codec_type === 'video');
  const a = probe.streams.find((s) => s.codec_type === 'audio');
  out.summary = {
    format: probe.format?.format_name, width: v?.width, height: v?.height, fps: v?.r_frame_rate,
    nb_frames: v?.nb_frames, duration: probe.format?.duration, video_codec: v?.codec_name,
    profile: v?.profile, level: v?.level, video_bitrate: Number(v?.bit_rate), pix_fmt: v?.pix_fmt,
    audio_codec: a?.codec_name, audio_rate: a?.sample_rate, audio_channels: a?.channels, audio_bitrate: Number(a?.bit_rate),
    audio_duration: a?.duration,
  };
  const head = Buffer.alloc(8 * 1024 * 1024);
  const fd = fs.openSync(mp4Copy, 'r');
  const n = fs.readSync(fd, head, 0, head.length, 0);
  fs.closeSync(fd);
  const headBuf = head.subarray(0, n);
  const moovPos = headBuf.indexOf('moov');
  const mdatPos = headBuf.indexOf('mdat');
  out.faststart = moovPos >= 0 && mdatPos >= 0 && moovPos < mdatPos;
  out.moovPos = moovPos;
  out.mdatPos = mdatPos;
  const eburRun = runCmd(FFMPEG, ['-hide_banner', '-nostats', '-i', mp4Copy, '-filter_complex', 'ebur128=peak=true', '-f', 'null', '-'], 300000);
  fs.writeFileSync(path.join(outEvDir, 'ebur128.log'), eburRun.out);
  out.ebur128 = parseEbur128(eburRun.out);
  out.ebur128.pass = Math.abs(out.ebur128.integratedLufs + 14) <= 1.0 && out.ebur128.truePeakDbtp <= -1.0;

  out.decode = runCmd(FFMPEG, ['-v', 'error', '-i', mp4Copy, '-f', 'null', '-'], 600000);
  out.afplay = runCmd('/usr/bin/afplay', ['-t', '1', mp4Copy], 30000);
  out.ffplayAudio = runCmd('/opt/homebrew/bin/ffplay', ['-autoexit', '-nodisp', '-loglevel', 'info', '-t', '1', mp4Copy], 30000);
  out.ffplayVideoAudio = runCmd('/opt/homebrew/bin/ffplay', ['-autoexit', '-loglevel', 'info', '-t', '1', mp4Copy], 30000, { SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy' });
  const qlDir = path.join(RUN, 'quicklook');
  fs.mkdirSync(qlDir, { recursive: true });
  out.quicklook = runCmd('/usr/bin/qlmanage', ['-t', '-s', '640', '-o', qlDir, mp4Copy], 60000);
  const qlFiles = fs.existsSync(qlDir) ? fs.readdirSync(qlDir).filter((f) => f.endsWith('.png')) : [];
  out.quicklookThumbnail = qlFiles.length > 0;

  out.frames = [];
  for (const t of [1, 5, 70, 136, 140]) {
    const f = path.join(RUN, 'frames', `wedding-w4-frame-${t}s.png`);
    const r = runCmd(FFMPEG, ['-y', '-v', 'error', '-ss', String(t), '-i', mp4Copy, '-frames:v', '1', f], 60000);
    out.frames.push({ t, ok: r.ok, dims: r.ok ? pngDims(f) : null, avgRgb: r.ok ? avgRgbFromImage(f) : null, absPath: f });
  }
  // C10 output stills: 3 frames (5s / 70s / 136s).
  const stills = [];
  for (const [i, t] of [5, 70, 136].entries()) {
    const src = out.frames.find((f) => f.t === t);
    const dst = path.join(OUT, `C10-output-still-${i + 1}.png`);
    fs.copyFileSync(src.absPath, dst);
    stills.push({ file: path.basename(dst), t, dims: pngDims(dst), avgRgb: avgRgbFromImage(dst) });
  }
  verification.screenshots.push({ id: 'C10', files: stills, purpose: '실제 출력 MP4에서 추출한 출력 스틸 3장 (5s/70s/136s)' });
  for (const f of out.frames) delete f.absPath;

  // Copy server-generated report artifacts to evidence (path-normalized copy too).
  fs.copyFileSync(finalReport.reportPath, path.join(outEvDir, 'wedding_w4_output_report.json'));
  if (finalReport.ebur128ReportPath && fs.existsSync(finalReport.ebur128ReportPath)) {
    fs.copyFileSync(finalReport.ebur128ReportPath, path.join(outEvDir, 'wedding_w4_ebur128.txt'));
  }

  const contentFrames = out.frames.filter((f) => [5, 70, 136].includes(f.t));
  const leaderFrames = out.frames.filter((f) => [1, 140].includes(f.t));
  const outputOk = Boolean(
    out.exists && out.summary.video_codec === 'h264' && out.summary.profile === 'High' && Number(out.summary.level) === 42
    && out.summary.width === 1920 && out.summary.height === 1080 && out.summary.fps === '24/1'
    && Number(out.summary.nb_frames) === 3384 && Math.abs(Number(out.summary.duration) - 141) < 0.1
    && Math.abs(out.summary.video_bitrate / 1e6 - 18) <= 4
    && out.summary.audio_codec === 'aac' && Number(out.summary.audio_rate) === 48000 && Number(out.summary.audio_channels) === 2
    && Math.abs(out.summary.audio_bitrate / 1000 - 320) <= 30
    && out.faststart && out.ebur128.pass
    && out.decode.ok && out.afplay.ok && out.ffplayAudio.ok && out.ffplayVideoAudio.ok && out.quicklookThumbnail
    && out.frames.every((f) => f.ok && f.dims?.width === 1920 && f.dims?.height === 1080)
    && contentFrames.every((f) => Math.max(...f.avgRgb) > 12)
    && leaderFrames.every((f) => Math.max(...f.avgRgb) < 8)
    && stills.length === 3
  );
  check('final-mp4-ffprobe-ebur128-external-playback', outputOk, {
    summary: out.summary, faststart: out.faststart, moovPos: out.moovPos, mdatPos: out.mdatPos,
    ebur128: out.ebur128, decode: out.decode.ok, afplay: out.afplay.ok,
    ffplayAudio: out.ffplayAudio.ok, ffplayVideoAudio: out.ffplayVideoAudio.ok,
    quicklookThumbnail: out.quicklookThumbnail, sha256: out.sha256, bytes: out.bytes,
    frames: out.frames.map((f) => ({ t: f.t, dims: f.dims, avgRgb: f.avgRgb })), stills,
  });
  verification.steps.output = out;
  verification.steps.outputReport = {
    pass: finalReport.pass, outputPath: relHome(finalReport.outputPath),
    reportPath: relHome(finalReport.reportPath), sha256: finalReport.sha256,
    encode: finalReport.encode, checks: finalReport.checks,
  };

  // 6. Save + restart + resume persistence (W4 preset/loudness/report).
  await clickSelector('[data-testid="wedding-board-close"]', 180);
  await clickSelector('[data-testid="toolbar-save-btn"]', 250);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('저장 완료')`, 15000);
  const saveResp = (await apiJson(base, '/api/project/save', {})).json;
  const weddingSidecars = findFiles(path.join(RUN, 'main'), 'wedding_state.json');
  const workflowSidecars = findFiles(path.join(RUN, 'main'), 'workflow_state.json');
  const persistedDir = path.join(OUT, 'persisted');
  fs.rmSync(persistedDir, { recursive: true, force: true });
  fs.mkdirSync(persistedDir, { recursive: true });
  if (weddingSidecars[0]) fs.copyFileSync(weddingSidecars[0], path.join(persistedDir, 'wedding_state.json'));
  if (workflowSidecars[0]) fs.copyFileSync(workflowSidecars[0], path.join(persistedDir, 'workflow_state.json'));

  chrome.close();
  server.proc.kill('SIGTERM');
  await sleep(900);
  server = startServer();
  base = await server.ready;
  chrome = await openChrome(port + 1, base, 'chrome-resume');
  ({ evalJs, wait, shot, clickSelector, setInputValue } = chrome);
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  await clickSelector('[data-testid="wedding-board-toggle"]', 650);
  await wait(`!!document.querySelector('[data-testid="wedding-w4"]')`, 10000);
  await wait(`document.querySelector('[data-testid="wedding-output-report"]')?.getAttribute('data-pass') === 'true'`, 15000);
  const resumedUi = await evalJs(`(() => ({
    precheck: document.querySelector('[data-testid="wedding-precheck-summary"]')?.getAttribute('data-pass'),
    loudness: document.querySelector('[data-testid="wedding-loudness-report"]')?.getAttribute('data-pass'),
    report: document.querySelector('[data-testid="wedding-output-report"]')?.getAttribute('data-pass'),
    preset: document.querySelector('[data-testid="wedding-w4"]')?.getAttribute('data-video-profile') + '@' + document.querySelector('[data-testid="wedding-w4"]')?.getAttribute('data-video-level'),
    timeline: document.querySelector('[data-testid="wedding-w4-timeline"]')?.getAttribute('data-output-passed'),
  }))()`);
  const afterReport = (await apiJson(base, '/api/wedding/output/report')).json;
  check('save-restart-resume-w4-state-and-report',
    Boolean(saveResp.ok) && weddingSidecars.length >= 1 && workflowSidecars.length >= 1
    && resumedUi.precheck === 'true' && resumedUi.loudness === 'true' && resumedUi.report === 'true'
    && resumedUi.preset === 'High@4.2' && resumedUi.timeline === 'true'
    && afterReport.report?.pass === true && afterReport.report?.sha256 === finalReport.sha256,
    { saveOk: saveResp.ok, resumedUi, reportPass: afterReport.report?.pass, persisted: fs.readdirSync(persistedDir).sort() });
  await evalJs(`document.querySelector('[data-testid="wedding-w4"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(350);
  const c11dims = await shot('C11-resumed-output-report.png');
  verification.screenshots.push({ id: 'C11', file: 'C11-resumed-output-report.png', dims: c11dims, purpose: '저장·서버 재시작·재개 후 W4 프리셋/프리체크/출력 리포트 유지' });
  verification.steps.saveResume = { saveResp: { ok: saveResp.ok, snapshot_path: saveResp.snapshot_path ? relHome(saveResp.snapshot_path) : null }, resumedUi, persisted: fs.readdirSync(persistedDir).sort() };

  const passed = checks.filter((c) => c.ok).length;
  verification.checks = checks;
  verification.summary = {
    passed, total: checks.length, allPass: passed === checks.length,
    failedChecks: checkErrors,
    finalMp4: out.evidenceCopy, finalMp4Sha: out.sha256, finalMp4Bytes: out.bytes,
    summary: out.summary, ebur128: out.ebur128, faststart: out.faststart,
    uiRenderMs, recipeRunMs, syntheticOnly: true, customerDataUsed: false,
  };
  verification.pageErrors = pageErrors;
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(verification, null, 2));
  console.log(JSON.stringify({ ok: verification.summary.allPass, passed, total: checks.length, finalMp4Sha: out.sha256, bytes: out.bytes, uiRenderMs, recipeRunMs, failedChecks: checkErrors }, null, 2));
  process.exit(verification.summary.allPass ? 0 : 1);
} catch (err) {
  verification.checks = checks;
  verification.summary = { passed: checks.filter((c) => c.ok).length, total: checks.length, allPass: false, error: String(err?.stack || err), failedChecks: checkErrors };
  verification.pageErrors = pageErrors;
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(verification, null, 2));
  console.error(err?.stack || err);
  console.error('PARTIAL_CHECKS', JSON.stringify(checks, null, 2));
  process.exit(1);
} finally {
  try { chrome.close(); } catch {}
  try { server.proc.kill('SIGTERM'); } catch {}
  try { execFileSync('pkill', ['-f', RUN], { stdio: 'ignore' }); } catch {}
}
