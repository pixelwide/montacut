// D84 실 Neon 반려 중요 4건 해소 증거 생성 (실제 앱 캡처 + MP4 프레임 대조 + 저장·재개).
// 1) 프리뷰 타이틀 서체(Noto Serif KR) = MP4 프레임 서체 (동일 Rust 렌더 경로/해시)
// 2) 세이프존 가이드(93/90%)·비주얼라이저 오버레이 16:9 영상 경계 안 + 프리뷰 전용/출력 포함 표시
// 3) 기본 위치(하단 0.66)로 얼굴 비차폐 + 대비 스크림 보호 + 구분자 `·` 행말 고아 제거
// 4) 타임라인 타이틀 트랙/구간 표시 + 저장 후 재개 복원
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOME = process.env.HOME;
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.MONTACUT_ROOT || path.resolve(SCRIPT_DIR, '..');
const BIN = process.env.MONTACUT_BIN || path.join(ROOT, 'desktop/target/release/montacut_desktop');
const CHROME = process.env.MONTACUT_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = process.env.MONTACUT_FFMPEG_BIN || '/opt/homebrew/bin/ffmpeg';
const FFPROBE = process.env.MONTACUT_FFPROBE_BIN || '/opt/homebrew/bin/ffprobe';
const D84_SRC = process.env.MONTACUT_D84_SOURCE || `${HOME}/cb-work/monta-astra84-d84/evidence/run-1/run/main`;
const WORK = process.env.MONTACUT_D84_WORK || '/tmp/montacut-d84-ui-fixes';
const OUT = path.join(ROOT, 'evidence', 'd84-ui-fixes');
const RUN = path.join(WORK, 'run');
const MAIN = path.join(RUN, 'main');
const MEDIA = path.join(MAIN, 'media');
const STORE = path.join(MAIN, 'store');
const CACHE = path.join(MAIN, 'cache');
const RENDER_OUT = path.join(MAIN, 'out');
const VIEW_W = 1920, VIEW_H = 1080;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const relHome = (p) => (p && p.startsWith(HOME) ? '~' + p.slice(HOME.length) : p);
const relRoot = (p) => (p && p.startsWith(ROOT) ? path.relative(ROOT, p) : relHome(p));

fs.rmSync(OUT, { recursive: true, force: true });
fs.rmSync(WORK, { recursive: true, force: true });
for (const d of [OUT, MAIN, MEDIA, STORE, CACHE, RENDER_OUT, path.join(RUN, 'chrome-1'), path.join(RUN, 'chrome-2')]) fs.mkdirSync(d, { recursive: true });
if (!fs.existsSync(path.join(D84_SRC, 'project.json'))) throw new Error(`missing D84 source project: ${D84_SRC}`);
fs.copyFileSync(path.join(D84_SRC, 'project.json'), path.join(MAIN, 'project.json'));
for (const f of fs.readdirSync(path.join(D84_SRC, 'media'))) fs.copyFileSync(path.join(D84_SRC, 'media', f), path.join(MEDIA, f));

const checks = [];
const check = (id, ok, detail) => {
  checks.push({ id, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`);
  if (!ok) process.exitCode = 1;
};
const report = {
  schema: 'montacut-d84-ui-fixes/0.2.0',
  sourceBaseCommit: '7f045f71fd4f2fbd46925fa221ca9ce1fc4b8feb',
  sourceCommit: spawnSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(),
  generatedAt: new Date().toISOString(),
  scope: 'D84 실 Neon 반려 중요 4건 해소 (프리뷰=MP4 타이틀 서체, 가이드/비주얼라이저 경계, 얼굴 비차폐+대비+구분자, 타임라인 타이틀 트랙/재개)',
  root: relHome(ROOT),
  bin: relRoot(BIN),
  binSha256: sha256File(BIN),
  distIndexSha256: sha256File(path.join(ROOT, 'dist/web/index.html')),
  fontFileSha256: sha256File(path.join(ROOT, 'assets/fonts/NotoSerifKR-Medium.ttf')),
  checks,
  steps: {},
};

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${res.status}):\n${res.stderr || res.stdout}`);
  return res;
}
function rawRgb(file, w, h) {
  return spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 128 * 1024 * 1024 }).stdout;
}
function rawRgba(file, w, h) {
  return spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 128 * 1024 * 1024 }).stdout;
}
function ssim(a, b, crop) {
  const filter = crop
    ? `[0:v]crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}[a];[1:v]crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}[b];[a][b]ssim`
    : '[0:v][1:v]ssim';
  const res = spawnSync(FFMPEG, ['-v', 'info', '-i', a, '-i', b, '-lavfi', filter, '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const m = (res.stderr || '').match(/SSIM.*All:([0-9.]+)/);
  return m ? Number(m[1]) : null;
}
function startServer(tag) {
  const cacheDir = path.join(CACHE, tag);
  fs.mkdirSync(cacheDir, { recursive: true });
  const args = ['--headless-server', '--project', path.join(MAIN, 'project.json'), '--media-root', MEDIA, '--cache-dir', cacheDir, '--out-dir', RENDER_OUT, '--store-dir', STORE, '--surface', 'embedded'];
  const env = { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH}`, MONTACUT_FFMPEG_BIN: FFMPEG, MONTACUT_FFPROBE_BIN: FFPROBE, MONTACUT_WEDDING_FONT_DIR: path.join(ROOT, 'assets/fonts'), MONTACUT_FONT_DIR: path.join(ROOT, 'assets/fonts') };
  const proc = spawn(BIN, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  proc.stdout.on('data', (d) => { logs += d; });
  proc.stderr.on('data', (d) => { logs += d; });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server timeout ${tag}\n${logs}`)), 60000);
    const checkReady = () => { const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/); if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); } };
    proc.stdout.on('data', checkReady); proc.stderr.on('data', checkReady);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code} ${tag}\n${logs}`)); });
  });
  const stop = async () => { if (proc.exitCode !== null) return; const exited = new Promise((r) => proc.once('exit', r)); proc.kill('SIGTERM'); await Promise.race([exited, sleep(3000)]); if (proc.exitCode === null) proc.kill('SIGKILL'); };
  return { proc, ready, stop };
}
async function api(base, method, route, body) {
  const res = await fetch(base + route, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map(); }
  async open() { await new Promise((res, rej) => { this.ws.addEventListener('open', res); this.ws.addEventListener('error', rej); }); this.ws.addEventListener('message', (ev) => { const msg = JSON.parse(ev.data); if (msg.id && this.pending.has(msg.id)) { const p = this.pending.get(msg.id); this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); } }); }
  send(method, params = {}) { const id = ++this.id; return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); }); }
}
async function openChrome(port, base, profileName) {
  const profileDir = path.join(RUN, profileName);
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, '--window-size=1920,1080', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore'] });
  let page = null;
  for (let i = 0; i < 80; i += 1) {
    await sleep(250);
    try { const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); page = list.find((t) => t.type === 'page'); if (page) break; } catch {}
  }
  if (!page) throw new Error('no chrome target');
  const cdp = new CDP(page.webSocketDebuggerUrl); await cdp.open();
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}" });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: base + '/' });
  const evalJs = async (expression) => { const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
  const wait = async (expr, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await evalJs(expr)) return true; await sleep(140); } throw new Error('wait timeout: ' + expr); };
  const waitFor = async (fn, ms, label) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(150); } throw new Error('waitFor timeout: ' + label); };
  const shot = async (name) => { const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); const buf = Buffer.from(r.data, 'base64'); fs.writeFileSync(path.join(OUT, name), buf); return buf; };
  const clickSelector = async (sel, settle = 350) => {
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 });
    if (settle > 0) await sleep(settle);
  };
  const setInputValue = async (sel, value) => { await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype; const set = Object.getOwnPropertyDescriptor(proto, 'value').set; set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`); await sleep(120); };
  const pressKey = async (code, key, modifiers = 0, vk = 0) => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(40);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(120);
  };
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp_v1"]'))`, 20000);
  await sleep(500);
  return { chrome, cdp, evalJs, wait, waitFor, shot, clickSelector, setInputValue, pressKey, close: () => chrome.kill('SIGTERM') };
}

const server1 = startServer('main');
let base = await server1.ready;
let chrome = await openChrome(9941, base, 'chrome-1');
let { evalJs, wait, waitFor, shot, clickSelector, setInputValue, pressKey } = chrome;

// 1) Create title via real UI with long Korean names (defaults: lower 0.66, scrim, Noto Serif KR).
await clickSelector('[data-testid="media-bin-tab-text"]', 300);
await wait(`!!document.querySelector('[data-testid="titleplate-library"]')`, 10000);
await clickSelector('[data-testid="titleplate-create-btn"]', 500);
await wait(`!!document.querySelector('[data-testid="titleplate-groom"]')`, 15000);
const longGroom = '가나다라마바사아자차카타파하 김민준';
const longBride = '아주길고긴이름을가진신부님';
const titleDate = '2027-05-22';
await setInputValue('[data-testid="titleplate-groom"]', longGroom);
await setInputValue('[data-testid="titleplate-bride"]', longBride);
await setInputValue('[data-testid="titleplate-date"]', titleDate);
await sleep(250);
await clickSelector('[data-testid="titleplate-update-btn"]', 700);
await waitFor(async () => {
  const st = (await api(base, 'GET', '/api/titleplate/state')).json;
  const p = st?.state?.plates?.[0];
  return st?.layerEnabled === true && p?.fields?.groomName === longGroom && p?.fields?.brideName === longBride && p?.fields?.date === titleDate;
}, 15000, 'title apply');
const plateState = (await api(base, 'GET', '/api/titleplate/state')).json;
const plate = plateState.state.plates[0];

// 2) Seek frame 24 by clicking the timeline lane using the clip-body scale.
const totalFrames = (await api(base, 'GET', '/api/bootstrap')).json?.project?.timeline?.sequence?.target_duration?.num ?? 480;
async function seekToFrame(frame) {
  const geom = await evalJs(`(() => { const c = document.querySelector('[data-testid="clip-body-clp_v1"]')?.getBoundingClientRect(); const e = document.querySelector('[data-testid="timeline-energy-ribbon"]')?.getBoundingClientRect(); if (!c || !e) return null; return { clipX: c.x, clipW: c.width, y: e.y + e.height / 2 }; })()`);
  if (!geom) throw new Error('timeline geometry missing');
  const x = geom.clipX + (frame / 120) * geom.clipW;
  await chrome.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y: geom.y, button: 'left', buttons: 1, clickCount: 1 });
  await chrome.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y: geom.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(1600);
}
await seekToFrame(24);
await wait(`document.querySelector('.badge.tc')?.textContent?.includes('F:00024')`, 8000);
// ensure visualizer overlay is on (default on) and analysis ready
if (!(await evalJs(`!!document.querySelector('[data-testid="visualizer-overlay"]')`))) {
  await clickSelector('[data-testid="preview-overlay-visualizer"]', 500);
}
await waitFor(async () => await evalJs(`document.querySelector('[data-testid="titleplate-badge-contrast"]')?.getAttribute('data-contrast-measured') === 'true'`), 12000, 'measured contrast badge');
await sleep(500);

const dom = await evalJs(`(() => {
  const q = (s) => document.querySelector(s);
  const rect = (s) => { const e = q(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  const inside = (r, c) => r && c && r.x >= c.x - 1 && r.y >= c.y - 1 && r.x + r.w <= c.x + c.w + 1 && r.y + r.h <= c.y + c.h + 1;
  const content = rect('[data-testid="preview-content-rect"]');
  const guide = rect('[data-testid="safe-area-guide-overlay"]');
  const guideRects = [...document.querySelectorAll('[data-testid^="safe-guide-"][data-testid$="-area"]')].map((e) => { const r = e.getBoundingClientRect(); return { id: e.getAttribute('data-testid'), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), inside: inside({ x: r.x, y: r.y, w: r.width, h: r.height }, content) }; });
  const vis = rect('[data-testid="visualizer-overlay"]');
  const overlay = q('[data-testid="titleplate-viewer-overlay"]');
  const overlayRect = rect('[data-testid="titleplate-viewer-overlay"]');
  const segs = [...document.querySelectorAll('[data-testid^="timeline-title-segment-"]')].map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.titleId, start: Number(e.dataset.startFrame), end: Number(e.dataset.endFrame), active: e.dataset.active, rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } }; });
  return {
    badge: q('.badge.tc')?.textContent ?? null,
    content, guide, guideRects,
    guidePreviewOnly: q('[data-testid="safe-area-guide-preview-only"]')?.textContent ?? null,
    guideDataPreviewOnly: q('[data-testid="safe-area-guide-overlay"]')?.getAttribute('data-preview-only') ?? null,
    visualizer: vis,
    visualizerInside: inside(vis, content),
    visualizerBadge: q('[data-testid="visualizer-output-badge"]')?.textContent?.trim() ?? null,
    visualizerBadgeIncluded: q('[data-testid="visualizer-output-badge"]')?.getAttribute('data-included') ?? null,
    overlay: overlayRect,
    overlayInside: inside(overlayRect, content),
    overlayFont: overlay?.dataset.previewFont ?? null,
    overlayFontSha: overlay?.dataset.previewFontSha ?? null,
    titleSafeZone: rect('[data-testid="titleplate-safe-zone-15"]'),
    titleTrack: !!q('[data-testid="timeline-title-track"]'),
    titleTrackCount: q('[data-testid="timeline-title-track-count"]')?.textContent?.trim() ?? null,
    titleSegments: segs,
    safeBadge: q('[data-testid="titleplate-badge-safe"]')?.textContent?.trim() ?? null,
    contrastBadge: q('[data-testid="titleplate-badge-contrast"]')?.textContent?.trim() ?? null,
    inspectorPos: [...document.querySelectorAll('[data-testid="titleplate-position"] button')].map((b) => ({ id: b.getAttribute('data-testid'), pressed: b.getAttribute('aria-pressed') })),
  };
})()`);
const guideInside = dom.guide && dom.content && dom.guide.x >= dom.content.x - 1 && dom.guide.y >= dom.content.y - 1 && dom.guide.x + dom.guide.w <= dom.content.x + dom.content.w + 1 && dom.guide.y + dom.guide.h <= dom.content.y + dom.content.h + 1;
check('guides-clipped-inside-video-boundary', guideInside && dom.guideRects.length >= 2 && dom.guideRects.every((r) => r.inside) && dom.guideDataPreviewOnly === 'true' && (dom.guidePreviewOnly || '').includes('프리뷰 전용'), { content: dom.content, guide: dom.guide, guideRects: dom.guideRects, guidePreviewOnly: dom.guidePreviewOnly });
check('visualizer-inside-video-boundary-and-marked-preview-only', dom.visualizerInside && dom.visualizerBadgeIncluded === 'false' && (dom.visualizerBadge || '').includes('미리보기 전용'), { content: dom.content, visualizer: dom.visualizer, badge: dom.visualizerBadge, included: dom.visualizerBadgeIncluded });
check('title-overlay-inside-video-boundary-and-noto-serif', dom.overlayInside && dom.overlayFont === 'Noto Serif KR' && dom.overlayFontSha === report.fontFileSha256, { overlay: dom.overlay, font: dom.overlayFont, sha: dom.overlayFontSha });
check('timeline-title-track-and-segment-visible', dom.titleTrack && dom.titleSegments.length === 1 && dom.titleSegments[0].id === plate.id && dom.titleSegments[0].start === Number(plate.animation.startFrame) && dom.titleSegments[0].end === Number(plate.animation.startFrame) + Number(plate.animation.durationFrames) && dom.titleSegments[0].active === 'true', { track: dom.titleTrack, count: dom.titleTrackCount, segments: dom.titleSegments });

const shotBuf = await shot('01-preview-title-guides-visualizer.png');

// 3) Preview API full-res: font binding, box/position, separator, validation, scrim pixels.
const pvResp = (await api(base, 'POST', '/api/titleplate/action', { action: 'preview', id: plate.id, frame: 24, canvas: { width: 1920, height: 1080 }, fps: { num: 24, den: 1 } })).json;
const box = pvResp.box;
const overlayFull = path.join(OUT, 'preview-overlay-1920x1080.png');
fs.writeFileSync(overlayFull, Buffer.from(pvResp.pngBase64, 'base64'));
const overlayPng960 = (await api(base, 'POST', '/api/titleplate/action', { action: 'preview', id: plate.id, frame: 24, canvas: { width: 1920, height: 1080 }, fps: { num: 24, den: 1 }, maxWidth: 960, maxHeight: 540 })).json;
fs.writeFileSync(path.join(OUT, 'preview-overlay-960x540.png'), Buffer.from(overlayPng960.pngBase64, 'base64'));
const pvFont = pvResp.font ?? {};
const fontPathAbs = Boolean(pvFont.path && path.isAbsolute(pvFont.path));
check('preview-title-font-absolute-noto-serif-binding', pvFont.id === 'Noto Serif KR' && fontPathAbs && String(pvFont.path).endsWith('NotoSerifKR-Medium.ttf') && pvFont.sha256 === report.fontFileSha256, { font: { id: pvFont.id, file: path.basename(String(pvFont.path || '')), absolute: fontPathAbs, sha256: pvFont.sha256 }, expectedSha: report.fontFileSha256 });
check('preview-overlay-downscaled-to-preview-resolution', overlayPng960.pngWidth === 960 && overlayPng960.pngHeight === 540, { width: overlayPng960.pngWidth, height: overlayPng960.pngHeight });
const lines = pvResp.lines ?? [];
const noOrphan = lines.every((l) => !String(l).trim().startsWith('·') && !String(l).trim().endsWith('·'));
check('title-separator-no-line-end-orphan', noOrphan && lines.length === 3, { lines });
check('title-default-lower-position-avoids-face-band', Math.abs(Number(plate.style.position.y) - 0.66) < 1e-9 && pvResp.box.y >= 540 && pvResp.box.y + pvResp.box.h <= 900, { position: plate.style.position, box: pvResp.box, faceBandBottomPx: 520 });
const domContrastRatio = Number(await evalJs(`document.querySelector('[data-testid="titleplate-badge-contrast"]')?.getAttribute('data-contrast-ratio') ?? 'NaN'`));
check('title-contrast-scrim-protection-valid', pvResp.validation?.valid === true && Number(plate.style.backdropScrimAlpha) >= 140 && !(pvResp.validation?.warnings ?? []).some((w) => w.code === 'TITLEPLATE_CONTRAST_BACKGROUND_ASSUMED'), { scrimAlpha: plate.style.backdropScrimAlpha, validationContrastRatio: pvResp.validation?.contrastRatio, warnings: pvResp.validation?.warnings ?? [], badges: { safe: dom.safeBadge, contrast: dom.contrastBadge } });
// scrim pixel proof in the transparent overlay RGBA (black rounded plate behind text)
const rgba = rawRgba(overlayFull, 1920, 1080);
let scrimPixels = 0, textPixels = 0;
for (let i = 0; i < rgba.length; i += 4) {
  const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], a = rgba[i + 3];
  if (a >= 100 && a <= 200 && r < 24 && g < 24 && b < 24) scrimPixels += 1;
  if (a > 200 && r > 200 && g > 160) textPixels += 1;
}
check('contrast-scrim-rendered-in-shared-overlay', scrimPixels > 10000 && textPixels > 1000, { scrimPixels, textPixels });

// 4) Preview frame vs MP4 frame: same Rust path + font + geometry.
const pvFramePath = path.join(OUT, 'preview-frame-024.png');
const baseFramePath = path.join(OUT, 'base-frame-024.png');
const pvFrameRes = await fetch(`${base}/api/preview/frame.png?timeline_frame=24&show_safe_area=false&show_timecode=false&show_subtitles=false&branch=&max_width=1920&max_height=1080&include_title_plate=true`);
fs.writeFileSync(pvFramePath, Buffer.from(await pvFrameRes.arrayBuffer()));
const baseFrameRes = await fetch(`${base}/api/preview/frame.png?timeline_frame=24&show_safe_area=false&show_timecode=false&show_subtitles=false&branch=&max_width=1920&max_height=1080&include_title_plate=false`);
fs.writeFileSync(baseFramePath, Buffer.from(await baseFrameRes.arrayBuffer()));
// Independent actual composite contrast measurement from the base preview frame
// (no title) + the same scrim alpha/color: worst-case over the title box.
const baseRgb = rawRgb(baseFramePath, 1920, 1080);
const textRgb = (() => { const h = String(plate.style.color || '#ffffff').replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; })();
const lumOf = (c) => { const f = (v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const textLum = lumOf(textRgb);
const keep = 1 - Number(plate.style.backdropScrimAlpha) / 255;
let measuredWorst = Infinity, measuredAvg = 0, measuredSamples = 0, measuredWorstBg = null;
for (let y = box.y; y < box.y + box.h; y += 2) {
  for (let x = box.x; x < box.x + box.w; x += 2) {
    const i = (y * 1920 + x) * 3;
    const bg = [Math.round(baseRgb[i] * keep), Math.round(baseRgb[i + 1] * keep), Math.round(baseRgb[i + 2] * keep)];
    const bl = lumOf(bg);
    const ratio = (Math.max(textLum, bl) + 0.05) / (Math.min(textLum, bl) + 0.05);
    measuredSamples += 1;
    measuredAvg += ratio;
    if (ratio < measuredWorst) { measuredWorst = ratio; measuredWorstBg = bg; }
  }
}
measuredWorst = Math.round(measuredWorst * 100) / 100;
measuredAvg = Math.round((measuredAvg / Math.max(1, measuredSamples)) * 100) / 100;
check('actual-composited-contrast-measured-from-base-frame', measuredWorst >= 4.5 && domContrastRatio >= 4.5 && Math.abs(domContrastRatio - measuredWorst) <= 0.6, { measuredWorst, measuredAvg, measuredSamples, measuredWorstBg, domContrastRatio, scrimAlpha: plate.style.backdropScrimAlpha, textColor: plate.style.color, domBadge: dom.contrastBadge });

const renderOutDir = path.join(RENDER_OUT, 'renders', 'd84fix');
fs.mkdirSync(renderOutDir, { recursive: true });
const renderResp = await api(base, 'POST', '/api/titleplate/action', { action: 'render', rangeStartFrame: 0, rangeEndFrame: 48, outDir: renderOutDir, preset: 'veryfast' });
const mp4Path = renderResp.json?.render?.run_a_mp4;
check('short-range-mp4-rendered-for-frame-parity', renderResp.status === 200 && Boolean(mp4Path) && fs.existsSync(mp4Path), { status: renderResp.status, mp4: mp4Path ? relHome(mp4Path) : null });
let sidecar = null;
if (mp4Path && fs.existsSync(mp4Path)) {
  const sidecarPath = mp4Path.replace(/\.mp4$/, '.titleplate.json');
  sidecar = fs.existsSync(sidecarPath) ? JSON.parse(fs.readFileSync(sidecarPath, 'utf8')) : null;
}
const mp4Frame = path.join(OUT, 'mp4-frame-024.png');
if (mp4Path && fs.existsSync(mp4Path)) {
  run(FFMPEG, ['-y', '-v', 'error', '-i', mp4Path, '-vf', 'select=eq(n\\,24)', '-vsync', '0', '-frames:v', '1', mp4Frame]);
}
const sideFrame = sidecar?.overlays?.[0]?.frames?.find((f) => f.frame === 24) ?? null;
check('preview-mp4-identical-rgba-drawlist-hash', Boolean(sideFrame) && sideFrame.rgbaSha256 === pvResp.rgbaSha256 && sideFrame.drawListHash === pvResp.drawListHash, { previewRgba: pvResp.rgbaSha256, mp4SidecarRgba: sideFrame?.rgbaSha256 ?? null, previewDrawList: pvResp.drawListHash, mp4SidecarDrawList: sideFrame?.drawListHash ?? null });
const pad = 40;
const crop = { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), w: Math.min(1920 - Math.max(0, box.x - pad), box.w + pad * 2), h: Math.min(1080 - Math.max(0, box.y - pad), box.h + pad * 2) };
const fullSsim = fs.existsSync(mp4Frame) ? ssim(pvFramePath, mp4Frame) : null;
const titleSsim = fs.existsSync(mp4Frame) ? ssim(pvFramePath, mp4Frame, crop) : null;
check('preview-frame-equals-mp4-frame-title-region', fullSsim !== null && titleSsim !== null && fullSsim >= 0.90 && titleSsim >= 0.94, { fullSsim, titleSsim, crop, box, note: 'H.264 yuv420 veryfast 압축 손실 포함. 동일 프레임 RGBA/DrawList 해시는 별도 검사에서 정확 일치.' });
// Side-by-side visual evidence (preview title crop | MP4 frame title crop).
if (fs.existsSync(mp4Frame)) {
  run(FFMPEG, ['-y', '-v', 'error', '-i', pvFramePath, '-i', mp4Frame, '-filter_complex',
    `[0:v]crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=960:-1[a];[1:v]crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=960:-1[b];[a][b]hstack=inputs=2`, path.join(OUT, '02-preview-vs-mp4-title-crop.png')]);
}
// Zoomed app screenshot title crop to show serif rendering in preview.
const titleShotCrop = { x: Math.max(0, dom.content.x + Math.floor(box.x / 1920 * dom.content.w) - 12), y: Math.max(0, dom.content.y + Math.floor(box.y / 1080 * dom.content.h) - 10), w: Math.min(VIEW_W, Math.floor(box.w / 1920 * dom.content.w) + 24), h: Math.floor(box.h / 1080 * dom.content.h) + 20 };
run(FFMPEG, ['-y', '-v', 'error', '-i', path.join(OUT, '01-preview-title-guides-visualizer.png'), '-vf', `crop=${titleShotCrop.w}:${titleShotCrop.h}:${titleShotCrop.x}:${titleShotCrop.y},scale=iw*3:ih*3:flags=neighbor`, path.join(OUT, '02b-app-preview-title-zoom.png')]);
// Face band clear check (D84 frame 24 couple faces occupy upper band y≈120..500 of 1080p).
const faceBand = { x: 0, y: 100, w: 1920, h: 430 };
const faceOverlap = !(box.y >= faceBand.y + faceBand.h || box.y + box.h <= faceBand.y);
check('title-box-clear-of-face-band', !faceOverlap, { box, faceBand, gapPx: box.y - (faceBand.y + faceBand.h) });

// 5) Save + restart + resume: title track/segment & plate restored, preview font still Noto Serif KR.
await evalJs(`document.activeElement && document.activeElement.blur()`);
const beforeSave = {
  rev: (await api(base, 'GET', '/api/bootstrap')).json?.project?.current_rev,
  stateHash: (await api(base, 'GET', '/api/bootstrap')).json?.hashes?.state_hash,
  title: (await api(base, 'GET', '/api/titleplate/state')).json,
};
await pressKey('KeyS', 's', 4, 83);
const saveResp = await api(base, 'POST', '/api/project/save', {});
await sleep(400);
chrome.close(); await server1.stop(); await sleep(700);
const server2 = startServer('resume');
base = await server2.ready;
chrome = await openChrome(9942, base, 'chrome-2');
({ evalJs, wait, waitFor, shot, clickSelector, setInputValue, pressKey } = chrome);
await wait(`!!document.querySelector('[data-testid="timeline-title-track"]')`, 20000);
await sleep(600);
const resumeDom = await evalJs(`(() => {
  const q = (s) => document.querySelector(s);
  const seg = q('[data-testid^="timeline-title-segment-"]');
  const r = seg?.getBoundingClientRect();
  const content = q('[data-testid="preview-content-rect"]')?.getBoundingClientRect();
  return {
    titleTrack: !!q('[data-testid="timeline-title-track"]'),
    count: q('[data-testid="timeline-title-track-count"]')?.textContent?.trim() ?? null,
    segments: [...document.querySelectorAll('[data-testid^="timeline-title-segment-"]')].map((e) => ({ id: e.dataset.titleId, start: Number(e.dataset.startFrame), end: Number(e.dataset.endFrame), active: e.dataset.active, rect: r ? { x: Math.round(e.getBoundingClientRect().x), y: Math.round(e.getBoundingClientRect().y), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) } : null })),
    content: content ? { x: Math.round(content.x), y: Math.round(content.y), w: Math.round(content.width), h: Math.round(content.height) } : null,
    overlayFont: q('[data-testid="titleplate-viewer-overlay"]')?.dataset.previewFont ?? null,
    badge: q('.badge.tc')?.textContent ?? null,
  };
})()`);
// seek frame 24 after resume to confirm live preview restored
await seekToFrame(24);
await shot('03-resumed-title-timeline.png');
// Click the restored title segment to open the title panel and confirm the live
// overlay still uses the bundled Noto Serif KR binding after resume.
await clickSelector(`[data-testid="timeline-title-segment-${plate.id}"]`, 600);
await seekToFrame(24);
await waitFor(async () => (await evalJs(`document.querySelector('[data-testid="titleplate-viewer-overlay"]')?.dataset.previewFont === 'Noto Serif KR' && document.querySelector('.badge.tc')?.textContent?.includes('F:00024')`)), 15000, 'resume overlay font');
await sleep(900);
const resumeAfterSeek = await evalJs(`(() => ({ overlay: !!document.querySelector('[data-testid="titleplate-viewer-overlay"]'), font: document.querySelector('[data-testid="titleplate-viewer-overlay"]')?.dataset.previewFont ?? null, badge: document.querySelector('.badge.tc')?.textContent ?? null, panel: !!document.querySelector('[data-testid="titleplate-inspector"]') }))()`);
const titleAfter = (await api(base, 'GET', '/api/titleplate/state')).json;
const bootAfter = (await api(base, 'GET', '/api/bootstrap')).json;
const plateAfter = titleAfter?.state?.plates?.[0] ?? null;
check('save-resume-restores-title-track-and-plate', resumeDom.titleTrack && resumeDom.segments.length === 1 && resumeDom.segments[0].id === plate.id && resumeDom.segments[0].start === Number(plate.animation.startFrame) && resumeDom.segments[0].end === Number(plate.animation.startFrame) + Number(plate.animation.durationFrames) && plateAfter?.fields?.groomName === longGroom && plateAfter?.fields?.brideName === longBride && plateAfter?.fields?.date === titleDate && Math.abs(Number(plateAfter?.style?.position?.y) - 0.66) < 1e-9 && Number(plateAfter?.style?.backdropScrimAlpha) >= 64 && titleAfter?.layerEnabled === true && bootAfter?.hashes?.state_hash === beforeSave.stateHash, { before: { rev: beforeSave.rev, stateHash: beforeSave.stateHash, plateId: plate.id, position: plate.style.position, scrimAlpha: plate.style.backdropScrimAlpha }, after: { rev: bootAfter?.project?.current_rev, stateHash: bootAfter?.hashes?.state_hash, titleTrack: resumeDom.titleTrack, segments: resumeDom.segments, plateId: plateAfter?.id, fields: plateAfter?.fields, position: plateAfter?.style?.position, scrimAlpha: plateAfter?.style?.backdropScrimAlpha, layerEnabled: titleAfter?.layerEnabled } });
check('resume-preview-overlay-noto-serif', resumeAfterSeek.overlay && resumeAfterSeek.font === 'Noto Serif KR' && resumeAfterSeek.panel && String(resumeAfterSeek.badge || '').includes('F:00024'), { overlay: resumeAfterSeek.overlay, font: resumeAfterSeek.font, badge: resumeAfterSeek.badge, panel: resumeAfterSeek.panel });
await shot('03b-resumed-title-open.png');

report.steps = {
  title: { plateId: plate.id, fields: plate.fields, position: plate.style.position, scrimAlpha: plate.style.backdropScrimAlpha, font: { id: pvFont.id, file: path.basename(String(pvFont.path || '')), absolute: fontPathAbs, sha256: pvFont.sha256 }, lines, box: pvResp.box, validation: { valid: pvResp.validation?.valid, errors: pvResp.validation?.errors ?? [], warnings: pvResp.validation?.warnings ?? [], contrastRatio: pvResp.validation?.contrastRatio, scrimAlpha: pvResp.validation?.scrimAlpha } },
  dom,
  measuredContrast: { worst: measuredWorst, average: measuredAvg, samples: measuredSamples, worstBackgroundRgb: measuredWorstBg, domBadge: dom.contrastBadge, domRatio: domContrastRatio, scrimAlpha: plate.style.backdropScrimAlpha, textColor: plate.style.color },
  overlayRgba: { scrimPixels, textPixels, png960: { width: overlayPng960.pngWidth, height: overlayPng960.pngHeight } },
  previewVsMp4: { previewRgbaSha256: pvResp.rgbaSha256, previewDrawListHash: pvResp.drawListHash, mp4SidecarRgbaSha256: sideFrame?.rgbaSha256 ?? null, mp4SidecarDrawListHash: sideFrame?.drawListHash ?? null, fullSsim, titleSsim, crop, box, mp4: mp4Path ? relHome(mp4Path) : null },
  faceBand: { band: faceBand, box, gapPx: box.y - (faceBand.y + faceBand.h), overlap: faceOverlap },
  saveResume: { before: { rev: beforeSave.rev, stateHash: beforeSave.stateHash }, saveOk: saveResp.json?.ok === true, after: { rev: bootAfter?.project?.current_rev, stateHash: bootAfter?.hashes?.state_hash, titleTrack: resumeDom.titleTrack, segments: resumeDom.segments, plate: plateAfter ? { id: plateAfter.id, fields: plateAfter.fields, position: plateAfter.style.position, scrimAlpha: plateAfter.style.backdropScrimAlpha } : null, layerEnabled: titleAfter?.layerEnabled }, resumePreview: resumeAfterSeek },
  screenshots: { appPreview: 'evidence/d84-ui-fixes/01-preview-title-guides-visualizer.png', previewVsMp4Crop: 'evidence/d84-ui-fixes/02-preview-vs-mp4-title-crop.png', appPreviewTitleZoom: 'evidence/d84-ui-fixes/02b-app-preview-title-zoom.png', resumedTimeline: 'evidence/d84-ui-fixes/03-resumed-title-timeline.png', resumedTitleOpen: 'evidence/d84-ui-fixes/03b-resumed-title-open.png' },
};
report.summary = { total: checks.length, passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length };
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
console.log(`SUMMARY ${report.summary.passed}/${report.summary.total}`);
chrome.close();
await server2.stop();
process.exit(process.exitCode || 0);
