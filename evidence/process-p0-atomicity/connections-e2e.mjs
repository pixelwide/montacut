import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const BIN = process.env.MONTACUT_BIN || path.join(ROOT, 'desktop/target/debug/montacut_desktop');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const RUN = path.join(OUT, 'connections-run');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['media', 'cache', 'out', 'store', 'chrome']) fs.mkdirSync(path.join(RUN, d), { recursive: true });
fs.cpSync(path.join(ROOT, 'evidence/monta-visualizer/run/media'), path.join(RUN, 'media'), { recursive: true });
const projectPath = path.join(RUN, 'project.json');
fs.copyFileSync(path.join(ROOT, 'evidence/monta-visualizer/run/project.json'), projectPath);

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(BIN, [
      '--headless-server', '--project', projectPath, '--media-root', path.join(RUN, 'media'),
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

const report = {
  generatedAt: new Date().toISOString(),
  binary: path.relative(ROOT, BIN), binarySha256: sha256File(BIN),
  distIndexSha256: sha256File(path.join(ROOT, 'dist/web/index.html')),
  checks: {}, evidence: {},
};
let server = await startServer();
let chrome;
try {
  let base = server.base;
  const evalJs = async (cdp, expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const launchChrome = async (targetBase) => {
    const port = 9880 + Math.floor(Math.random() * 60);
    chrome = spawn(CHROME, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
      `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(RUN, 'chrome')}`,
      '--window-size=1480,920', targetBase + '/',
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
    await cdp.send('Page.navigate', { url: targetBase + '/' });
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
  const waitEditor = async (cdp) => {
    await wait(cdp, `Boolean(document.querySelector('[data-testid="language-option-ko"], [data-testid="aspect-popup-trigger"]'))`);
    if (await evalJs(cdp, `Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) await jsClick(cdp, '[data-testid="language-option-ko"]');
    await wait(cdp, `Boolean(document.querySelector('[data-testid="preview-frame-img-a"], [data-testid="preview-frame-img-b"]'))`);
  };

  // Seed two user markers through the canonical command API.
  const markers = [
    { marker_id: 'marker-1', kind: 'point', start_frame: 30, end_frame: 30, name: '훅', color: 'blue', source: 'user' },
    { marker_id: 'marker-2', kind: 'range', start_frame: 60, end_frame: 84, name: '댄스', color: 'pink', source: 'user' },
  ];
  const seeded = await api(base, 'POST', '/api/session/edit', { SetUserMarkers: { markers } });
  report.checks.apiSeedUserMarkers = Boolean(seeded.outcome?.Committed) && seeded.project.marker_layer.markers.length === 2;

  const cdp = await launchChrome(base);
  await waitEditor(cdp);

  // ── 1) Marker connection: screen panel + timeline pins + save/reopen ──
  await wait(cdp, `document.querySelectorAll('[data-testid^="user-marker-marker-"]').length >= 2`);
  report.checks.uiTimelineMarkers = (await evalJs(cdp, `document.querySelectorAll('[data-testid^="user-marker-marker-"]').length`)) >= 2;
  await jsClick(cdp, '[data-testid="inspector-tab-marker"]');
  await wait(cdp, `Boolean(document.querySelector('[data-testid="user-markers-panel"]'))`);
  const panelBefore = await evalJs(cdp, `({
    rows: document.querySelectorAll('[data-testid^="user-marker-row-"]').length,
    chapters: document.querySelector('[data-testid="user-chapters-text"]')?.textContent || '',
  })`);
  await jsClick(cdp, '[data-testid="user-marker-add-point"]');
  await wait(cdp, `fetch('/api/bootstrap').then(r=>r.json()).then(b=>b.project.marker_layer.markers.length===3)`);
  report.checks.uiMarkerPanelAndAdd = panelBefore.rows >= 2 && /훅|댄스/.test(panelBefore.chapters)
    && (await evalJs(cdp, `document.querySelectorAll('[data-testid^="user-marker-marker-"]').length`)) >= 3;

  // ── 2) FFT visualizer connection: live screen + timeline ribbon + clip creation ──
  await wait(cdp, `Boolean(document.querySelector('[data-testid="visualizer-overlay"]'))`, 30000);
  await sleep(500);
  const vis = await evalJs(cdp, `(() => {
    const c = document.querySelector('[data-testid="visualizer-overlay"]');
    const ctx = c?.getContext('2d');
    let pixels = 0;
    if (ctx) {
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 10) pixels++;
    }
    return {
      present: Boolean(c), style: c?.getAttribute('data-style'), canvasPixels: pixels,
      ribbon: Boolean(document.querySelector('[data-testid="timeline-energy-ribbon"]')),
      ribbonBars: document.querySelectorAll('.vis-energy-bar').length,
      ribbonBeats: document.querySelectorAll('.vis-beat-tick').length,
    };
  })()`);
  report.checks.fftVisualizerScreenAndTimeline = vis.present && vis.canvasPixels > 40
    && vis.ribbon && vis.ribbonBars > 10 && vis.ribbonBeats > 0;
  await jsClick(cdp, '[data-testid="visualizer-style-radial"]');
  await wait(cdp, `document.querySelector('[data-testid="visualizer-overlay"]')?.getAttribute('data-style') === 'radial'`);
  await jsClick(cdp, '[data-testid="visualizer-style-bars"]');
  await jsClick(cdp, '[data-testid="visualizer-render-btn"]');
  await wait(cdp, `(document.querySelector('[data-testid="visualizer-render-status"]')?.textContent || '').includes('클립 생성 완료')`, 60000);
  const afterVis = await api(base, 'GET', '/api/bootstrap');
  const visClip = afterVis.project.timeline.clips.find((c) => c.clip_id.startsWith('clp_vis_'));
  const visTrack = afterVis.project.timeline.tracks.find((t) => t.track_id === visClip?.track_id);
  report.checks.fftVisualizerCreatesTimelineClip = Boolean(visClip && visTrack?.kind === 'video_overlay')
    && (await evalJs(cdp, `Boolean(document.querySelector('[data-clip-id^="clp_vis_"]'))`));

  // ── 3) Aspect ratio connection: popup screen + preview + save/reopen ──
  await jsClick(cdp, '[data-testid="aspect-popup-trigger"]');
  await wait(cdp, `Boolean(document.querySelector('[data-testid="aspect-popup"]'))`);
  const aspectItems = await evalJs(cdp, `document.querySelectorAll('[data-testid="aspect-popup"] [role="menuitemradio"]').length`);
  await jsClick(cdp, '[data-testid="aspect-popup-item-9-16"]');
  await wait(cdp, `fetch('/api/bootstrap').then(r=>r.json()).then(b=>b.project.timeline.sequence.aspect_ratio==='9:16' && b.project.timeline.sequence.width===360 && b.project.timeline.sequence.height===640)`);
  await wait(cdp, `(() => {
    const slot = document.querySelector('.preview-layers')?.getAttribute('data-active-slot');
    const img = document.querySelector('[data-testid="preview-frame-img-' + slot + '"]');
    return img && img.complete && img.naturalWidth > 0
      && Math.abs(img.naturalWidth / img.naturalHeight - 360 / 640) < 0.02
      && img.getAttribute('data-frame-aspect') === '9:16';
  })()`);
  const aspectUi = await evalJs(cdp, `(() => {
    const stage = document.querySelector('[data-testid="preview-stage"]');
    return {
      stageAspect: stage?.getAttribute('data-project-aspect'),
      stageWidth: stage?.getAttribute('data-project-width'),
      stageHeight: stage?.getAttribute('data-project-height'),
      localStorageVisualizer: Boolean(localStorage.getItem('montacut-sound-visualizer')),
    };
  })()`);
  report.checks.aspectPopupAndPreview = aspectItems === 6 && aspectUi.stageAspect === '9:16'
    && aspectUi.stageWidth === '360' && aspectUi.stageHeight === '640'
    && aspectUi.localStorageVisualizer;

  // ── Save / reopen in-process ──
  await jsClick(cdp, '[data-testid="toolbar-save-btn"]');
  await wait(cdp, `(document.querySelector('[data-testid="status-banner"]')?.textContent || '').includes('저장 완료')`, 15000);
  const saveResp = await api(base, 'POST', '/api/project/save', {});
  const beforeReopen = await api(base, 'GET', '/api/bootstrap');
  const reopen = await api(base, 'POST', '/api/project/reopen_store', {});
  const afterReopen = await api(base, 'GET', '/api/bootstrap');
  const reopenState = {
    saveOk: Boolean(saveResp.ok), reopenOk: Boolean(reopen.ok),
    markers: afterReopen.project.marker_layer.markers.length,
    visualizerClip: afterReopen.project.timeline.clips.some((c) => c.clip_id.startsWith('clp_vis_')),
    aspect: afterReopen.project.timeline.sequence.aspect_ratio,
    width: afterReopen.project.timeline.sequence.width,
    height: afterReopen.project.timeline.sequence.height,
    hashSame: beforeReopen.hashes.state_hash === afterReopen.hashes.state_hash,
    stateHash: afterReopen.hashes.state_hash,
  };
  report.checks.saveReopenKeepsAllThree = reopenState.saveOk && reopenState.reopenOk
    && reopenState.markers === 3 && reopenState.visualizerClip
    && reopenState.aspect === '9:16' && reopenState.width === 360 && reopenState.height === 640
    && reopenState.hashSame;
  report.evidence.reopenState = reopenState;

  // ── Restart server with same store; screen/timeline/save all survive ──
  server.child.kill('SIGTERM');
  await sleep(500);
  server = await startServer();
  base = server.base;
  const bootRestart = await api(base, 'GET', '/api/bootstrap');
  report.evidence.restart = {
    markers: bootRestart.project.marker_layer.markers.length,
    visualizerClip: bootRestart.project.timeline.clips.some((c) => c.clip_id.startsWith('clp_vis_')),
    aspect: bootRestart.project.timeline.sequence.aspect_ratio,
    width: bootRestart.project.timeline.sequence.width,
    height: bootRestart.project.timeline.sequence.height,
    hashSame: bootRestart.hashes.state_hash === afterReopen.hashes.state_hash,
  };
  await cdp.send('Page.navigate', { url: base + '/' });
  await waitEditor(cdp);
  await wait(cdp, `document.querySelectorAll('[data-testid^="user-marker-marker-"]').length >= 3`, 30000);
  await wait(cdp, `Boolean(document.querySelector('[data-testid="visualizer-overlay"]'))`, 30000);
  const restartUi = await evalJs(cdp, `({
    markerPins: document.querySelectorAll('[data-testid^="user-marker-marker-"]').length,
    visualizer: Boolean(document.querySelector('[data-testid="visualizer-overlay"]')),
    ribbon: Boolean(document.querySelector('[data-testid="timeline-energy-ribbon"]')),
    aspect: document.querySelector('[data-testid="preview-stage"]')?.getAttribute('data-project-aspect'),
  })`);
  report.evidence.restartUi = restartUi;
  report.checks.restartUiTimelineAndSave = report.evidence.restart.markers === 3
    && report.evidence.restart.visualizerClip && report.evidence.restart.aspect === '9:16'
    && report.evidence.restart.hashSame && restartUi.markerPins >= 3
    && restartUi.visualizer && restartUi.ribbon && restartUi.aspect === '9:16';

  report.evidence.before = { markers: 2, aspect: '16:9', visualizer: vis };
  report.allPass = Object.values(report.checks).every(Boolean);
  fs.writeFileSync(path.join(OUT, 'connections-e2e.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.allPass) process.exitCode = 1;
} finally {
  try { chrome?.kill('SIGTERM'); } catch {}
  try { server?.child?.kill('SIGTERM'); } catch {}
}
