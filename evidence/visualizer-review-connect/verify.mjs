import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const BIN = process.env.MONTACUT_BIN || path.join(ROOT, 'desktop/target/debug/montacut_desktop');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const RUN = path.join(OUT, 'run');
const MEDIA = path.join(ROOT, 'evidence/monta-visualizer/run/media');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['cache', 'out', 'store', 'chrome']) fs.mkdirSync(path.join(RUN, d), { recursive: true });
const project = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/monta-visualizer/run/project.json'), 'utf8'));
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
      env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}` },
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
    method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}: ${text}`);
  return json;
}
class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id) { const p = this.pending.get(msg.id); if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); } }
    };
  }
  async send(method, params = {}) {
    await this.ready; const id = ++this.id;
    return await new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
}

const report = { generatedAt: new Date().toISOString(), binary: path.relative(ROOT, BIN), binarySha256: sha256File(BIN), distIndexSha256: sha256File(path.join(ROOT, 'dist/web/index.html')), checks: {} };
let server = await startServer();
let chrome;
try {
  const base = server.base;
  const evalJs = async (cdp, expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const launchChrome = async () => {
    const port = 9860 + Math.floor(Math.random() * 60);
    chrome = spawn(CHROME, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
      `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(RUN, 'chrome')}`,
      '--window-size=1480,920', base + '/',
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let cdp;
    for (let i = 0; i < 120; i++) {
      try {
        const list = await (await fetch(`http://localhost:${port}/json/list`)).json();
        const page = list.find((t) => t.type === 'page' && t.url.startsWith('http'));
        if (page) { cdp = new CDP(page.webSocketDebuggerUrl); break; }
      } catch {}
      await sleep(150);
    }
    if (!cdp) throw new Error('chrome CDP unavailable');
    await cdp.send('Runtime.enable'); await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: base + '/' });
    return cdp;
  };
  const wait = async (cdp, expr, ms = 30000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await evalJs(cdp, expr)) return true; await sleep(150); }
    const dbg = await evalJs(cdp, `({ href: location.href, text: document.body?.innerText?.slice(0, 500) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const jsClick = async (cdp, sel) => {
    const ok = await evalJs(cdp, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
    if (!ok) throw new Error('missing ' + sel);
    await sleep(350);
  };

  // ── API: SetUserMarkers commit/undo/redo/save ──
  const boot0 = await api(base, 'GET', '/api/bootstrap');
  const markers = [
    { marker_id: 'marker-1', kind: 'point', start_frame: 30, end_frame: 30, name: '훅', color: 'blue', source: 'user' },
    { marker_id: 'marker-2', kind: 'range', start_frame: 60, end_frame: 84, name: '댄스', color: 'pink', source: 'user' },
  ];
  const setResp = await api(base, 'POST', '/api/session/edit', { SetUserMarkers: { markers } });
  report.checks.apiSetUserMarkers = Boolean(setResp.outcome?.Committed) && setResp.project.marker_layer.markers.length === 2;
  const undoResp = await api(base, 'POST', '/api/session/undo', {});
  report.checks.apiUndoUserMarkers = undoResp.project.marker_layer.markers.length === 0;
  const redoResp = await api(base, 'POST', '/api/session/redo', {});
  report.checks.apiRedoUserMarkers = redoResp.project.marker_layer.markers.length === 2;
  const crop = { left_micro: 125000, top_micro: 0, right_micro: 125000, bottom_micro: 0 };
  const t0 = redoResp.project.timeline.clips[0].transform;
  const cropResp = await api(base, 'POST', '/api/session/edit', { SetClipTransform: { clip_id: 'clp_stage', transform: { ...t0, crop } } });
  report.checks.apiSetClipCrop = Boolean(cropResp.outcome?.Committed) && cropResp.project.timeline.clips[0].transform.crop.left_micro === 125000;
  const saveResp = await api(base, 'POST', '/api/project/save', {});
  report.checks.apiSave = Boolean(saveResp.ok);

  // ── Browser UI: timeline marker + safe-area overlay + crop panel ──
  let cdp = await launchChrome();
  await wait(cdp, `Boolean(document.querySelector('[data-testid="language-option-ko"], [data-testid="aspect-popup-trigger"]'))`);
  if (await evalJs(cdp, `Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) await jsClick(cdp, '[data-testid="language-option-ko"]');
  await wait(cdp, `Boolean(document.querySelector('[data-testid="preview-frame-img-a"], [data-testid="preview-frame-img-b"]'))`);
  await wait(cdp, `Boolean(document.querySelector('[data-testid="user-marker-marker-1"]'))`);
  report.checks.uiTimelineUserMarkers = await evalJs(cdp, `document.querySelectorAll('[data-testid^="user-marker-marker-"]').length >= 2`);
  report.checks.uiSafeAreaOverlay = await evalJs(cdp, `Boolean(document.querySelector('[data-testid="safe-area-guide-overlay"]'))`);
  const beforeLayers = await evalJs(cdp, `document.querySelector('[data-testid="safe-area-guide-overlay"]')?.getAttribute('data-visible-layers') || ''`);
  await jsClick(cdp, '[data-testid="safe-area-layer-center"]');
  await sleep(250);
  const afterLayers = await evalJs(cdp, `document.querySelector('[data-testid="safe-area-guide-overlay"]')?.getAttribute('data-visible-layers') || ''`);
  report.checks.uiSafeAreaToggle = !beforeLayers.includes('center') && afterLayers.includes('center');
  report.checks.uiSafeAreaPersistedKey = await evalJs(cdp, `Boolean(localStorage.getItem('montacut-preview-safe-area-guide'))`);
  await jsClick(cdp, '[data-testid="inspector-tab-marker"]');
  await wait(cdp, `Boolean(document.querySelector('[data-testid="user-markers-panel"]'))`);
  const markerPanel = await evalJs(cdp, `({ rows: document.querySelectorAll('[data-testid^="user-marker-row-"]').length, chapters: document.querySelector('[data-testid="user-chapters-text"]')?.textContent || '' })`);
  report.checks.uiMarkerPanel = markerPanel.rows >= 2 && (markerPanel.chapters.includes('훅') || markerPanel.chapters.includes('댄스'));
  await jsClick(cdp, '[data-testid="user-marker-add-point"]');
  await sleep(500);
  const afterAdd = await evalJs(cdp, `document.querySelectorAll('[data-testid^="user-marker-marker-"]').length`);
  report.checks.uiAddMarkerFromPanel = afterAdd >= 3;
  // select clip and open clip tab for crop panel
  await jsClick(cdp, '[data-testid="clip-body-clp_stage"]');
  await jsClick(cdp, '[data-testid="inspector-tab-clip"]');
  await wait(cdp, `Boolean(document.querySelector('[data-testid="clip-crop-panel"]'))`);
  const cropTextBefore = await evalJs(cdp, `document.querySelector('[data-testid="clip-crop-pixels"]')?.textContent || ''`);
  await jsClick(cdp, '[data-testid="clip-crop-aspect-1x1"]');
  await sleep(500);
  const cropTextAfter = await evalJs(cdp, `document.querySelector('[data-testid="clip-crop-pixels"]')?.textContent || ''`);
  report.checks.uiCropPanel = cropTextBefore.includes('480×360') && cropTextAfter.includes('360×360');
  await jsClick(cdp, '[data-testid="toolbar-save-btn"]');
  await sleep(500);

  // ── Same-origin reload: UI state (localStorage) + project state survive ──
  await cdp.send('Page.reload');
  await wait(cdp, `Boolean(document.querySelector('[data-testid="user-marker-marker-1"]'))`, 30000);
  report.checks.uiReloadMarkers = await evalJs(cdp, `document.querySelectorAll('[data-testid^="user-marker-marker-"]').length === 3`);
  report.checks.uiReloadSafeArea = await evalJs(cdp, `(document.querySelector('[data-testid="safe-area-guide-overlay"]')?.getAttribute('data-visible-layers') || '').includes('center')`);
  await jsClick(cdp, '[data-testid="clip-body-clp_stage"]');
  await jsClick(cdp, '[data-testid="inspector-tab-clip"]');
  await wait(cdp, `Boolean(document.querySelector('[data-testid="clip-crop-panel"]'))`);
  report.checks.uiReloadCropPanel = (await evalJs(cdp, `document.querySelector('[data-testid="clip-crop-pixels"]')?.textContent || ''`)).includes('360×360');

  // ── Restart server (same store): project markers/crop survive process restart ──
  server.child.kill('SIGTERM');
  await sleep(500);
  server = await startServer();
  const base2 = server.base;
  const boot1 = await api(base2, 'GET', '/api/bootstrap');
  report.checks.persistMarkers = boot1.project.marker_layer.markers.length === 3;
  report.checks.persistCrop = boot1.project.timeline.clips[0].transform.crop.left_micro === 218750;
  await cdp.send('Page.navigate', { url: base2 + '/' });
  await wait(cdp, `Boolean(document.querySelector('[data-testid="language-option-ko"], [data-testid="user-marker-marker-1"]'))`, 30000);
  if (await evalJs(cdp, `Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) await jsClick(cdp, '[data-testid="language-option-ko"]');
  await wait(cdp, `Boolean(document.querySelector('[data-testid="user-marker-marker-1"]'))`, 30000);
  report.checks.restartReopenMarkers = await evalJs(cdp, `document.querySelectorAll('[data-testid^="user-marker-marker-"]').length === 3`);

  report.allPass = Object.values(report.checks).every(Boolean);
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  try { chrome?.kill('SIGTERM'); } catch {}
  try { server?.child?.kill('SIGTERM'); } catch {}
}
