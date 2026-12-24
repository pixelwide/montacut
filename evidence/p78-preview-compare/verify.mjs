import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const BIN = process.env.MONTACUT_BIN || [
  path.resolve(ROOT, 'desktop', 'target', 'debug', 'montacut_desktop'),
  '/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target/debug/montacut_desktop',
].find((p) => fs.existsSync(p));
if (!BIN) throw new Error('montacut_desktop binary not found');
const FFMPEG = process.env.MONTACUT_FFMPEG_BIN || (fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg');
const FFPROBE = process.env.MONTACUT_FFPROBE_BIN || (fs.existsSync('/opt/homebrew/bin/ffprobe') ? '/opt/homebrew/bin/ffprobe' : 'ffprobe');
const CHROME = process.env.MONTACUT_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = path.join(ROOT, 'dist/web');
const RUN = path.join(OUT, 'run');
const MEDIA = path.join(RUN, 'media');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const relHome = (p) => (p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : p);

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['media/src', 'cache', 'out', 'store', 'chrome']) fs.mkdirSync(path.join(RUN, d), { recursive: true });

// ── synthetic material: 3s red clip + sine audio, with a strong color effect on the clip ──
const videoFile = path.join(MEDIA, 'src', 'red.mp4');
execFileSync(FFMPEG, [
  '-y', '-v', 'error',
  '-f', 'lavfi', '-i', 'color=c=0xB43C3C:s=320x180:r=30:d=3',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '128k', '-shortest', videoFile,
]);
const audioFile = path.join(MEDIA, 'src', 'master.wav');
execFileSync(FFMPEG, [
  '-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
  '-ac', '1', '-c:a', 'pcm_s16le', audioFile,
]);
const rt = (num, timebase = 30) => ({ num, timebase, rate_den: 1 });
const rng = (s, e) => ({ start: rt(s), end: rt(e) });
const baseClip = (id, trackId, assetId, start, end) => ({
  clip_id: id, track_id: trackId, asset_id: assetId, role_hint: null, sub_role_hint: null,
  src_range: rng(0, end - start), tl_range: rng(start, end),
  speed: { num: 1, den: 1 }, speed_approved: false, freeze_pad_frames: 0, freeze_pad_approved: false,
  enabled: true,
  transform: {
    x_micro: 0, y_micro: 0, scale_x_micro: 1000000, scale_y_micro: 1000000,
    crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
    opacity_micro: 1000000, keyframes: [],
  },
  audio_link: {
    linked_audio_clip_id: null, gain_milli_db: 0, muted: false,
    l_cut_offset: rt(0), audio_tail_range: null,
  },
  sync_parent: { parent_clip_id: null, offset: rt(0) },
  transition_in: null, transition_out: null, speed_ramp: null,
  origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
});
const videoClip = {
  ...baseClip('clp_red', 'trk_v1', 'ast_red', 0, 90),
  effects: [{
    id: 'fx-bright', kind: 'video', type: 'color', enabled: true, bypass: false,
    params: { brightness: '0.35' },
  }],
};
const audioClip = baseClip('clp_master', 'trk_a1', 'ast_master', 0, 90);
const project = {
  schema_version: 'montacut-ir/0.2.1', project_id: 'proj_p78_preview_compare', current_rev: 0, audit_seq: 0,
  active_branch_id: null,
  assets: [
    {
      asset_id: 'ast_red', rel_path: 'src/red.mp4', content_sha256: sha256File(videoFile),
      media_kind: 'video', role: 'drama', sub_role: null, source_part_id: null,
      pool_status: 'active_valid', quarantine_reason: null, stream_timebase: 30,
      source_start: rt(0), duration: rt(90), embedded_audio_present: true,
      proxy_map_ref: null, status: 'online', rights_note: 'synthetic',
    },
    {
      asset_id: 'ast_master', rel_path: 'src/master.wav', content_sha256: sha256File(audioFile),
      media_kind: 'audio', role: 'master_audio', sub_role: null, source_part_id: null,
      pool_status: 'active_valid', quarantine_reason: null, stream_timebase: 30,
      source_start: rt(0), duration: rt(90), embedded_audio_present: true,
      proxy_map_ref: null, status: 'online', rights_note: 'synthetic',
    },
  ],
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_p78', name: 'p78 preview compare evidence', kind: 'mv', width: 320, height: 180,
      aspect_ratio: '16:9', fps: { num: 30, den: 1 }, audio_sample_rate: 48000, color_space: 'bt709',
      target_duration: rt(90), origin_binding: null, template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: true },
    },
    tracks: [
      { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, solo: false, export_enabled: true },
      { track_id: 'trk_a1', kind: 'audio_master', order: 1, magnetic_mode: false, muted: false, solo: false, export_enabled: true },
    ],
    clips: [videoClip, audioClip],
    subtitles: [],
    markers: { beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [], dialogue_segments: [], dialogue_pauses: [], reversal_points: [] },
  },
  lock_table: [], cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};
const projectPath = path.join(RUN, 'project.json');
fs.writeFileSync(projectPath, JSON.stringify(project, null, 2));
const projectShaBefore = sha256File(projectPath);

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(BIN, [
      '--headless-server', '--project', projectPath, '--media-root', MEDIA,
      '--cache-dir', path.join(RUN, 'cache'), '--out-dir', path.join(RUN, 'out'),
      '--store-dir', path.join(RUN, 'store'), '--dist-dir', DIST, '--surface', 'embedded',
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
async function apiRaw(base, method, p, body) {
  const res = await fetch(`${base}${p}`, {
    method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text };
}
async function api(base, method, p, body) {
  const r = await apiRaw(base, method, p, body);
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status}: ${r.text.slice(0, 2000)}`);
  return r.json;
}
function decodeRgb(file) {
  const buf = fs.readFileSync(file);
  if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not png ' + file);
  const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20);
  const raw = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 32 * 1024 * 1024 });
  return { width, height, raw };
}
function pixel(img, x, y) {
  const i = (y * img.width + x) * 3;
  return [img.raw[i], img.raw[i + 1], img.raw[i + 2]];
}
const isAmber = ([r, g, b]) => r >= 210 && g >= 130 && g <= 195 && b >= 20 && b <= 105;
function amberColumns(img, y) {
  const cols = [];
  for (let x = 0; x < img.width; x++) if (isAmber(pixel(img, x, y))) cols.push(x);
  return cols;
}
function amberRows(img, x) {
  const rows = [];
  for (let y = 0; y < img.height; y++) if (isAmber(pixel(img, x, y))) rows.push(y);
  return rows;
}
const colorDiff = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
async function fetchPng(base, urlPath, name) {
  const res = await fetch(base + urlPath);
  if (!res.ok) throw new Error(`preview fetch ${urlPath} -> ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const file = path.join(OUT, name);
  fs.writeFileSync(file, buf);
  const img = decodeRgb(file);
  return { file: name, width: img.width, height: img.height, img };
}
function analyzeSplit(img, mode) {
  const beforePx = mode === 'top_bottom'
    ? pixel(img, Math.round(img.width * 0.5), Math.round(img.height * 0.2))
    : pixel(img, Math.round(img.width * 0.2), Math.round(img.height * 0.5));
  const afterPx = mode === 'top_bottom'
    ? pixel(img, Math.round(img.width * 0.5), Math.round(img.height * 0.8))
    : pixel(img, Math.round(img.width * 0.8), Math.round(img.height * 0.5));
  const cols = mode === 'left_right' ? amberColumns(img, Math.round(img.height * 0.5)) : [];
  const rows = mode === 'top_bottom' ? amberRows(img, Math.round(img.width * 0.5)) : [];
  const span = mode === 'top_bottom' ? img.height : img.width;
  const positions = mode === 'top_bottom' ? rows : cols;
  const center = positions.length ? (positions[0] + positions[positions.length - 1]) / 2 : null;
  return {
    beforePx, afterPx, beforeAfterDiff: colorDiff(beforePx, afterPx),
    dividerPixels: positions,
    dividerCenterPct: center === null ? null : Math.round((center / span) * 1000) / 10,
  };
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
async function openChrome(port, base) {
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(RUN, 'chrome')}`, '--window-size=1480,920', base + '/',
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
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`, 30000);
  if (await evalJs(`Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await sleep(300);
  }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  await wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 20000);
  await sleep(400);
  return { chrome, cdp, evalJs, wait, shot, clickSelector };
}

async function domSplitAlignment(evalJs) {
  return await evalJs(`(() => {
    const overlay = document.querySelector('[data-testid="preview-split-overlay"]');
    const divider = document.querySelector('[data-testid="preview-split-divider"]');
    const img = document.querySelector('[data-testid="preview-stage"] img.layer-active') || document.querySelector('[data-testid="preview-stage"] img');
    if (!overlay || !divider || !img) return null;
    const o = overlay.getBoundingClientRect();
    const d = divider.getBoundingClientRect();
    const r = img.getBoundingClientRect();
    const nr = img.naturalWidth / Math.max(1, img.naturalHeight);
    const contentW = Math.min(r.width, r.height * nr);
    const contentH = contentW / nr;
    const contentLeft = r.x + (r.width - contentW) / 2;
    const contentTop = r.y + (r.height - contentH) / 2;
    const mode = overlay.dataset.mode;
    const ratio = Number(overlay.dataset.ratio);
    const dividerCenter = mode === 'left_right' ? d.x + d.width / 2 : d.y + d.height / 2;
    const overlayStart = mode === 'left_right' ? o.x : o.y;
    const overlaySpan = mode === 'left_right' ? o.width : o.height;
    const contentStart = mode === 'left_right' ? contentLeft : contentTop;
    const contentSpan = mode === 'left_right' ? contentW : contentH;
    return {
      mode, ratio,
      overlay: { x: o.x, y: o.y, width: o.width, height: o.height },
      content: { x: contentLeft, y: contentTop, width: contentW, height: contentH },
      overlayMatchesContentPx: Math.max(Math.abs(o.x - contentLeft), Math.abs(o.y - contentTop), Math.abs(o.width - contentW), Math.abs(o.height - contentH)),
      dividerRatioFromOverlay: (dividerCenter - overlayStart) / Math.max(1, overlaySpan),
      dividerRatioFromContent: (dividerCenter - contentStart) / Math.max(1, contentSpan),
    };
  })()`);
}

const report = {
  generatedAt: new Date().toISOString(),
  scope: 'p78 전후비교 미리보기 기존 구현 실앱 연결·합성 실증 (2분할/PIP/3분할 구현 아님)',
  build: {
    gitCommit: execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    binary: relHome(BIN), binarySha256: sha256File(BIN),
    distIndexSha256: sha256File(path.join(DIST, 'index.html')),
  },
  checks: {},
  evidence: {},
};
const check = (name, pass, detail) => {
  report.checks[name] = { pass: Boolean(pass), detail };
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}`);
  if (!pass) throw new Error(`check failed: ${name} ${JSON.stringify(detail)}`);
};

let server, chrome;
try {
  server = await startServer();
  const base = server.base;
  const framePath = '/api/preview/frame.png?timeline_frame=15&show_safe_area=false&show_timecode=false&show_subtitles=false';

  // 1) API + server render: off baseline, stored state, explicit query override.
  const apiOff = await fetchPng(base, framePath, 'render-api-off.png');
  const offAnalysis = {
    centerPx: pixel(apiOff.img, Math.round(apiOff.width / 2), Math.round(apiOff.height / 2)),
    amberCols: amberColumns(apiOff.img, Math.round(apiOff.height / 2)),
    width: apiOff.width, height: apiOff.height,
  };
  const state0 = await api(base, 'GET', '/api/preview/split');
  const setLR = await api(base, 'POST', '/api/preview/split', { mode: 'left_right', ratio: 0.35 });
  const apiStored = await fetchPng(base, framePath, 'render-api-stored-lr-35.png');
  const storedAnalysis = analyzeSplit(apiStored.img, 'left_right');
  const setTB = await api(base, 'POST', '/api/preview/split', { mode: 'top_bottom', ratio: 0.4 });
  const apiTB = await fetchPng(base, framePath, 'render-api-stored-tb-40.png');
  const tbAnalysis = analyzeSplit(apiTB.img, 'top_bottom');
  const setOff = await api(base, 'POST', '/api/preview/split', { enabled: false });
  report.evidence.api = {
    state0, setLR, setTB, setOff,
    off: offAnalysis, storedLeftRight: storedAnalysis, storedTopBottom: tbAnalysis,
  };
  check('api_preview_split_state_roundtrip',
    state0.ok === true && state0.split_mode === 'off' && state0.preview_only === true &&
    setLR.split_mode === 'left_right' && Math.abs(setLR.split_ratio - 0.35) < 1e-4 && setLR.preview_only === true &&
    setTB.split_mode === 'top_bottom' && Math.abs(setTB.split_ratio - 0.4) < 1e-4 &&
    setOff.split_mode === 'off' && setOff.preview_only === true,
    { state0, setLR, setTB, setOff });
  check('api_render_before_after_split_left_right',
    storedAnalysis.beforeAfterDiff >= 30 &&
    storedAnalysis.dividerPixels.length >= 2 &&
    Math.abs(storedAnalysis.dividerCenterPct - 35) <= 1.5,
    storedAnalysis);
  check('api_render_before_after_split_top_bottom',
    tbAnalysis.beforeAfterDiff >= 30 &&
    tbAnalysis.dividerPixels.length >= 2 &&
    Math.abs(tbAnalysis.dividerCenterPct - 40) <= 1.5,
    tbAnalysis);
  check('api_render_off_has_no_divider_line',
    offAnalysis.amberCols.length === 0 && offAnalysis.width > 0 && offAnalysis.height > 0,
    offAnalysis);

  // 2) Real app UI: toggle -> left/right render -> direction switch -> drag -> shortcut -> menu.
  chrome = await openChrome(9721, base);
  const { evalJs, wait, shot, clickSelector, cdp } = chrome;
  const initial = {
    toggleExists: await evalJs(`!!document.querySelector('[data-testid="preview-split-toggle"]')`),
    stageMode: await evalJs(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode`),
    overlayExists: await evalJs(`!!document.querySelector('[data-testid="preview-split-overlay"]')`),
  };
  await shot('01-ui-initial-off.png');

  await clickSelector('[data-testid="preview-split-toggle"]');
  await wait(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode === 'left_right'`, 10000);
  await wait(`document.querySelector('[data-testid="preview-split-overlay"]')?.dataset.mode === 'left_right'`, 10000);
  await wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img.layer-active') || document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.src.includes('split_mode=left_right') && i.complete && i.naturalWidth > 0); })()`, 15000);
  await sleep(350);
  const lrUi = {
    togglePressed: await evalJs(`document.querySelector('[data-testid="preview-split-toggle"]')?.getAttribute('aria-pressed')`),
    stageMode: await evalJs(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode`),
    stageRatio: await evalJs(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitRatio`),
    overlayLabels: await evalJs(`[...document.querySelectorAll('[data-testid="preview-split-overlay"] .split-label')].map((e) => e.textContent.trim())`),
    status: await evalJs(`document.querySelector('[data-testid="status-banner"]')?.textContent?.trim()`),
    imgSrc: await evalJs(`(document.querySelector('[data-testid="preview-stage"] img.layer-active') || document.querySelector('[data-testid="preview-stage"] img'))?.getAttribute('src')`),
    localStorage: await evalJs(`localStorage.getItem('montacut-preview-split')`),
  };
  await shot('02-ui-split-left-right.png');
  const lrRender = await fetchPng(base, lrUi.imgSrc, '03-ui-left-right-render.png');
  const lrAnalysis = analyzeSplit(lrRender.img, 'left_right');
  const lrAlign = await domSplitAlignment(evalJs);
  report.evidence.ui = { initial, leftRight: { ...lrUi, render: lrAnalysis, domAlignment: lrAlign } };
  check('ui_toggle_connects_to_preview_render',
    initial.toggleExists && initial.stageMode === 'off' && !initial.overlayExists &&
    lrUi.togglePressed === 'true' && lrUi.stageMode === 'left_right' &&
    lrUi.overlayLabels.includes('적용 전') && lrUi.overlayLabels.includes('적용 후') &&
    lrUi.imgSrc.includes('split_mode=left_right') && lrUi.imgSrc.includes('split_ratio=0.5') &&
    lrUi.localStorage.includes('"mode":"left_right"') &&
    lrAnalysis.beforeAfterDiff >= 30 && Math.abs(lrAnalysis.dividerCenterPct - 50) <= 1.5 &&
    lrAlign.overlayMatchesContentPx <= 2 && Math.abs(lrAlign.dividerRatioFromContent - 0.5) <= 0.02,
    { initial, lrUi, lrAnalysis, lrAlign });

  // direction switch -> top_bottom
  await clickSelector('[data-testid="preview-split-mode-top_bottom"]');
  await wait(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode === 'top_bottom'`, 10000);
  await wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img.layer-active') || document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.src.includes('split_mode=top_bottom') && i.complete && i.naturalWidth > 0); })()`, 15000);
  await sleep(350);
  const tbUi = {
    stageMode: await evalJs(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode`),
    stageRatio: await evalJs(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitRatio`),
    imgSrc: await evalJs(`(document.querySelector('[data-testid="preview-stage"] img.layer-active') || document.querySelector('[data-testid="preview-stage"] img'))?.getAttribute('src')`),
    activeModeBtn: await evalJs(`document.querySelector('[data-testid="preview-split-mode-top_bottom"]')?.getAttribute('aria-pressed')`),
  };
  await shot('04-ui-split-top-bottom.png');
  const tbRender = await fetchPng(base, tbUi.imgSrc, '05-ui-top-bottom-render.png');
  const tbUiAnalysis = analyzeSplit(tbRender.img, 'top_bottom');
  const tbAlign = await domSplitAlignment(evalJs);
  report.evidence.ui.topBottom = { ...tbUi, render: tbUiAnalysis, domAlignment: tbAlign };
  check('ui_direction_switch_top_bottom',
    tbUi.stageMode === 'top_bottom' && tbUi.activeModeBtn === 'true' &&
    tbUi.imgSrc.includes('split_mode=top_bottom') &&
    tbUiAnalysis.beforeAfterDiff >= 30 && Math.abs(tbUiAnalysis.dividerCenterPct - 50) <= 1.5 &&
    tbAlign.overlayMatchesContentPx <= 2 && Math.abs(tbAlign.dividerRatioFromContent - 0.5) <= 0.02,
    { tbUi, tbUiAnalysis, tbAlign });

  // drag divider on preview overlay to ~30% horizontally (switch back to left_right first)
  await clickSelector('[data-testid="preview-split-mode-left_right"]');
  await wait(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode === 'left_right'`, 10000);
  await sleep(300);
  const dragInfo = await evalJs(`(() => {
    const div = document.querySelector('[data-testid="preview-split-divider"]');
    const overlay = document.querySelector('[data-testid="preview-split-overlay"]');
    const dr = div.getBoundingClientRect();
    const or = overlay.getBoundingClientRect();
    return { fromX: dr.x + dr.width / 2, fromY: dr.y + dr.height / 2, targetX: or.x + or.width * 0.3, targetY: or.y + or.height / 2, box: { x: or.x, y: or.y, width: or.width, height: or.height } };
  })()`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragInfo.fromX, y: dragInfo.fromY, button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 6; i++) {
    const x = dragInfo.fromX + ((dragInfo.targetX - dragInfo.fromX) * i) / 6;
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: dragInfo.targetY, button: 'left', buttons: 1 });
    await sleep(40);
  }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragInfo.targetX, y: dragInfo.targetY, button: 'left', buttons: 0, clickCount: 1 });
  await wait(`Math.abs(Number(document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitRatio) - 0.3) < 0.04`, 10000);
  await wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img.layer-active') || document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 10000);
  await sleep(350);
  const dragUi = {
    dragInfo,
    stageMode: await evalJs(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode`),
    stageRatio: await evalJs(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitRatio`),
    imgSrc: await evalJs(`(document.querySelector('[data-testid="preview-stage"] img.layer-active') || document.querySelector('[data-testid="preview-stage"] img'))?.getAttribute('src')`),
    localStorage: await evalJs(`localStorage.getItem('montacut-preview-split')`),
  };
  await shot('06-ui-split-dragged.png');
  const dragRender = await fetchPng(base, dragUi.imgSrc, '07-ui-dragged-render.png');
  const dragAnalysis = analyzeSplit(dragRender.img, 'left_right');
  const dragAlign = await domSplitAlignment(evalJs);
  report.evidence.ui.dragged = { ...dragUi, render: dragAnalysis, domAlignment: dragAlign };
  check('ui_drag_divider_updates_ratio_and_render',
    Math.abs(Number(dragUi.stageRatio) - 0.3) < 0.04 &&
    dragUi.imgSrc.includes(`split_ratio=${dragUi.stageRatio}`) &&
    dragAnalysis.beforeAfterDiff >= 30 &&
    Math.abs(dragAnalysis.dividerCenterPct - Number(dragUi.stageRatio) * 100) <= 1.5 &&
    dragAlign.overlayMatchesContentPx <= 2 &&
    Math.abs(dragAlign.dividerRatioFromContent - Number(dragUi.stageRatio)) <= 0.02,
    { dragUi, dragAnalysis, dragAlign });

  // keyboard shortcut Shift+\ toggles off, then on
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '|', code: 'Backslash', windowsVirtualKeyCode: 220, modifiers: 8 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '|', code: 'Backslash', windowsVirtualKeyCode: 220, modifiers: 8 });
  await wait(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode === 'off'`, 10000);
  const afterShortcutOff = {
    stageMode: await evalJs(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode`),
    overlayExists: await evalJs(`!!document.querySelector('[data-testid="preview-split-overlay"]')`),
    togglePressed: await evalJs(`document.querySelector('[data-testid="preview-split-toggle"]')?.getAttribute('aria-pressed')`),
  };
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '|', code: 'Backslash', windowsVirtualKeyCode: 220, modifiers: 8 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '|', code: 'Backslash', windowsVirtualKeyCode: 220, modifiers: 8 });
  await wait(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode === 'left_right'`, 10000);
  const afterShortcutOn = {
    stageMode: await evalJs(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode`),
    overlayExists: await evalJs(`!!document.querySelector('[data-testid="preview-split-overlay"]')`),
    togglePressed: await evalJs(`document.querySelector('[data-testid="preview-split-toggle"]')?.getAttribute('aria-pressed')`),
  };
  report.evidence.ui.shortcut = { off: afterShortcutOff, on: afterShortcutOn };
  check('ui_shortcut_shift_backslash_toggles_split',
    afterShortcutOff.stageMode === 'off' && !afterShortcutOff.overlayExists && afterShortcutOff.togglePressed === 'false' &&
    afterShortcutOn.stageMode === 'left_right' && afterShortcutOn.overlayExists && afterShortcutOn.togglePressed === 'true',
    report.evidence.ui.shortcut);

  // menu entry toggles off
  await clickSelector('[data-testid="more-menu-btn"]');
  await wait(`!!document.querySelector('[data-testid="more-menu-preview-split"]')`, 5000);
  const menuLabel = await evalJs(`document.querySelector('[data-testid="more-menu-preview-split"]')?.textContent?.trim()`);
  await clickSelector('[data-testid="more-menu-preview-split"]');
  await wait(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode === 'off'`, 10000);
  const afterMenu = {
    menuLabel,
    stageMode: await evalJs(`document.querySelector('[data-testid="preview-stage"]')?.dataset.previewSplitMode`),
    overlayExists: await evalJs(`!!document.querySelector('[data-testid="preview-split-overlay"]')`),
  };
  report.evidence.ui.menu = afterMenu;
  check('ui_menu_entry_toggles_split',
    afterMenu.menuLabel.includes('전후 비교 분할') && afterMenu.stageMode === 'off' && !afterMenu.overlayExists,
    afterMenu);
  await shot('08-ui-final-off.png');

  // 3) Exposure status: API yes; MCP tool bridge currently only montacut.auto_edit.
  const mcpSplit = await apiRaw(base, 'POST', '/api/mcp/tools/call', { name: 'montacut.preview_split', arguments: {} });
  report.evidence.exposure = {
    api: { endpoint: 'GET/POST /api/preview/split', connected: true },
    previewQuery: { params: 'split_mode, split_ratio on /api/preview/frame.png', connected: true },
    mcp: {
      tool: 'montacut.preview_split',
      status: mcpSplit.status,
      code: mcpSplit.json?.code ?? null,
      exposed: mcpSplit.ok,
    },
    recipe: { autoeditField: null, note: 'p65 auto-edit recipe schema has no preview split field; /api/preview/split is callable by automation/recipe directly' },
  };
  check('mcp_exposure_status_recorded',
    mcpSplit.status === 400 && mcpSplit.json?.code === 'AUTO_EDIT_TRANSPORT_UNSUPPORTED',
    report.evidence.exposure.mcp);

  // 4) Preview-only: project file/rev untouched by split changes, and MP4 render is uniform after-effect (no divider).
  const boot = await api(base, 'GET', '/api/bootstrap');
  const render = await api(base, 'POST', '/api/render/local', {
    out_dir: path.join(RUN, 'out', 'p78-render'), preset: 'veryfast',
    compare_mode: 'sw-bitexact', dual_verify: false, verify_replay: false, compare_preview: false,
  });
  const mp4 = render.run_a_mp4;
  const mp4Frame = path.join(RUN, 'out', 'mp4-frame10.png');
  execFileSync(FFMPEG, ['-y', '-v', 'error', '-i', mp4, '-vf', 'select=eq(n\\,10)', '-frames:v', '1', mp4Frame]);
  const mp4Img = decodeRgb(mp4Frame);
  const mp4Left = pixel(mp4Img, Math.round(mp4Img.width * 0.2), Math.round(mp4Img.height * 0.5));
  const mp4Right = pixel(mp4Img, Math.round(mp4Img.width * 0.8), Math.round(mp4Img.height * 0.5));
  const mp4Amber = amberColumns(mp4Img, Math.round(mp4Img.height * 0.5));
  const projectShaAfter = sha256File(projectPath);
  report.evidence.previewOnly = {
    projectRevBefore: 0, projectRevAfter: boot.project.current_rev,
    projectShaBefore, projectShaAfter, projectShaUnchanged: projectShaBefore === projectShaAfter,
    mp4: { path: relHome(mp4), nb_frames: render.nb_frames, leftPx: mp4Left, rightPx: mp4Right, uniformDiff: colorDiff(mp4Left, mp4Right), amberCols: mp4Amber },
  };
  check('preview_only_no_project_mutation_and_mp4_unaffected',
    boot.project.current_rev === 0 && projectShaBefore === projectShaAfter &&
    colorDiff(mp4Left, mp4Right) <= 6 && mp4Amber.length === 0 && mp4Left[1] > 100,
    report.evidence.previewOnly);

  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(report, null, 2));
  console.log(`ALL PASS (${Object.keys(report.checks).length}/${Object.keys(report.checks).length})`);
} finally {
  try { chrome?.chrome?.kill('SIGTERM'); } catch {}
  try { server?.child?.kill('SIGTERM'); } catch {}
  await sleep(250);
}
