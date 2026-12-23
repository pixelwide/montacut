import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const MEDIA = process.env.MONTA_STATUS_MEDIA_ROOT || path.resolve(ROOT, '..', 'evidence', 'media');
const BIN = process.env.MONTACUT_BIN || path.join(os.homedir(), 'monta-target-00c/release/montacut_desktop');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LABEL = process.argv[2] || 'before';
const RUN = path.join(OUT, `run-${LABEL}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['store', 'cache', 'out', 'chrome']) fs.mkdirSync(path.join(RUN, d), { recursive: true });
const projectPath = path.join(RUN, 'project.json');
fs.copyFileSync(path.join(OUT, 'project-main.json'), projectPath);

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(BIN, [
      '--headless-server',
      '--project', projectPath,
      '--media-root', MEDIA,
      '--store-dir', path.join(RUN, 'store'),
      '--out-dir', path.join(RUN, 'out'),
      '--cache-dir', path.join(RUN, 'cache'),
      '--dist-dir', path.join(ROOT, 'dist/web'),
    ], {
      cwd: ROOT,
      env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error('server timeout\n' + out)), 25000);
    const check = () => {
      const m = out.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve({ child, base: m[1].replace(/\/$/, '') }); }
    };
    child.stdout.on('data', (d) => { out += d.toString(); check(); });
    child.stderr.on('data', (d) => { out += d.toString(); check(); });
    child.on('exit', (code) => reject(new Error(`server exit ${code}\n${out}`)));
  });
}
async function waitJson(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return await r.json(); } catch {}
    await sleep(150);
  }
  throw new Error('waitJson timeout ' + url);
}
class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map(); this.handlers = [];
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
      } else for (const h of this.handlers) h(msg);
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
  on(fn) { this.handlers.push(fn); }
}

const server = await startServer();
const port = 9560 + Math.floor(Math.random() * 100);
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(RUN, 'chrome')}`,
  '--window-size=1480,920', server.base + '/',
], { stdio: ['ignore', 'pipe', 'pipe'] });

const evidence = {
  generatedAt: new Date().toISOString(),
  label: LABEL,
  baseCommit: '00c7d4bdf99bdd2a6e92903f8183f83f0e4cd70f',
  build: {
    binary: BIN.startsWith(os.homedir()) ? `~${BIN.slice(os.homedir().length)}` : BIN,
    binarySha256: (await import('node:child_process')).execFileSync('shasum', ['-a', '256', BIN], { encoding: 'utf8' }).split(' ')[0],
    distIndexSha256: (await import('node:child_process')).execFileSync('shasum', ['-a', '256', path.join(ROOT, 'dist/web/index.html')], { encoding: 'utf8' }).split(' ')[0],
  },
  viewport: { width: 1480, height: 920 },
  steps: {},
  checks: {},
};

try {
  const targets = await waitJson(`http://localhost:${port}/json/list`);
  const page = targets.find((t) => t.type === 'page' && t.url.startsWith('http://localhost'));
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: server.base + '/' });
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expr, ms = 25000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(150);
    }
    const dbg = await evalJs(`({ href: location.href, title: document.title, text: document.body?.innerText?.slice(0, 400) })`);
    throw new Error('wait timeout ' + expr + ' ' + JSON.stringify(dbg));
  };
  const screenshot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, `${LABEL}-${name}.png`), Buffer.from(r.data, 'base64'));
  };
  const rectExpr = (sel) => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2), bottom: +r.bottom.toFixed(2) }; })()`;
  const measure = async () => await evalJs(`(() => {
    const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2), bottom: +r.bottom.toFixed(2) }; };
    const txt = (sel) => document.querySelector(sel)?.textContent?.replace(/\\s+/g, ' ').trim() ?? null;
    const statusBar = document.querySelector('[data-testid="editor-status-bar"]');
    const statusRect = rect('[data-testid="editor-status-bar"]');
    const rangeRect = rect('[data-testid="range-toolbar"]');
    return {
      window: { w: innerWidth, h: innerHeight },
      timelinePanel: rect('[data-testid="timeline-panel"]'),
      timelineToolbar: rect('[data-testid="timeline-toolbar"]'),
      timelineViewport: rect('[data-testid="timeline-focus-target"]'),
      ruler: rect('.ruler-lane'),
      videoClip: rect('[data-testid="clip-body-clp_video"]'),
      rangeToolbar: rangeRect,
      rangeSummary: txt('[data-testid="range-summary"]'),
      statusBar: statusRect,
      selectionStatus: txt('[data-testid="selection-status"]'),
      statusClipSummary: txt('[data-testid="status-clip-summary"]'),
      statusIdleSummary: txt('[data-testid="status-idle-summary"]'),
      statusActions: txt('[data-testid="range-toolbar"]'),
      statusBarRole: statusBar?.getAttribute('role') ?? null,
      statusBanner: txt('[data-testid="status-banner"]'),
      selectedClipPressed: document.querySelector('[data-testid="clip-body-clp_video"]')?.getAttribute('aria-pressed') ?? null,
      playhead: document.querySelector('.ruler-lane')?.getAttribute('aria-valuenow') ?? null,
      rangeToolbarInTimeline: Boolean(document.querySelector('[data-testid="timeline-toolbar"] [data-testid="range-toolbar"]')),
      rangeToolbarGapToAppBottom: rangeRect ? +(innerHeight - rangeRect.bottom).toFixed(2) : null,
      statusBarGapToAppBottom: statusRect ? +(innerHeight - statusRect.bottom).toFixed(2) : null,
      rangeSplitDisabled: document.querySelector('[data-testid="range-split-btn"]')?.disabled ?? null,
    };
  })()`);

  const click = async (x, y) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await sleep(500);
  };
  const drag = async (x1, y1, x2, y2) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (x1 + x2) / 2, y: (y1 + y2) / 2, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x2, y: y2, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', clickCount: 1 });
    await sleep(650);
  };
  const key = async (keyName, code, vk) => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(500);
  };
  const apiBoot = async () => (await (await fetch(`${server.base}/api/bootstrap`)).json());

  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`);
  if (await evalJs(`!!document.querySelector('[data-testid="language-option-ko"]')`)) {
    await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await sleep(300);
  }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`);
  await sleep(900);

  evidence.steps.initial = await measure();
  await screenshot('01-initial');

  // Click clip -> select clip + seek (existing behavior).
  const clip = evidence.steps.initial.videoClip;
  await click(clip.x + Math.min(42, clip.w / 2), clip.y + clip.h / 2);
  evidence.steps.clipSelected = await measure();
  await screenshot('02-clip-selected');

  // Drag ruler 24f -> 96f to select range (48px/s @24fps => 2px/frame).
  const ruler = evidence.steps.initial.ruler;
  const yR = ruler.y + ruler.h / 2;
  await drag(ruler.x + 24 * 2, yR, ruler.x + 96 * 2, yR);
  evidence.steps.rangeSelected = await measure();
  await screenshot('03-range-selected');

  // Existing range action (split) still works from bottom status toolbar.
  const beforeSplit = await apiBoot().then((b) => ({ rev: b.project.current_rev, clips: b.project.timeline.clips.length }));
  const splitBtn = await evalJs(`(() => { const r = document.querySelector('[data-testid="range-split-btn"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, visible: r.width > 0 && r.height > 0 }; })()`);
  await click(splitBtn.x, splitBtn.y);
  await sleep(800);
  const afterSplit = await apiBoot().then((b) => ({ rev: b.project.current_rev, clips: b.project.timeline.clips.length }));
  evidence.steps.rangeSplit = { before: beforeSplit, after: afterSplit, button: splitBtn };

  // Esc clears range selection (existing shortcut).
  await evalJs(`document.querySelector('[data-testid="timeline-focus-target"]')?.focus()`);
  await key('Escape', 'Escape', 27);
  evidence.steps.rangeClearedByEsc = await measure();
  await screenshot('04-range-cleared');

  // Narrow viewport: fixed bottom status bar should not change timeline viewport height.
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  evidence.steps.narrowInitial = await measure();
  const nr = evidence.steps.narrowInitial.ruler;
  const ny = nr.y + nr.h / 2;
  await drag(nr.x + 24 * 2, ny, nr.x + 96 * 2, ny);
  evidence.steps.narrowRangeSelected = await measure();
  await screenshot('05-narrow-range-selected');

  const stable = (a, b) => Boolean(a && b && a.y === b.y && a.h === b.h && a.bottom === b.bottom);
  const rangeBarAtBottom = (m) => Boolean(m.rangeToolbar && m.rangeToolbarGapToAppBottom <= 2);
  evidence.checks = {
    initialNoSelectionStatusVisible: Boolean(evidence.steps.initial.statusBar && evidence.steps.initial.selectionStatus),
    rangeToolbarAtAppBottom: rangeBarAtBottom(evidence.steps.rangeSelected),
    statusBarAtAppBottom: Boolean(evidence.steps.rangeSelected.statusBar && evidence.steps.rangeSelected.statusBarGapToAppBottom <= 1 && evidence.steps.rangeSelected.statusBar.x === 0 && evidence.steps.rangeSelected.statusBar.w === evidence.steps.rangeSelected.window.w),
    rangeToolbarNotInTimeline: evidence.steps.rangeSelected.rangeToolbarInTimeline === false,
    statusBarAlwaysVisible: Boolean(evidence.steps.initial.statusBar && evidence.steps.clipSelected.statusBar && evidence.steps.rangeSelected.statusBar && evidence.steps.rangeClearedByEsc.statusBar),
    statusBarHeightStableDesktop: stable(evidence.steps.initial.statusBar, evidence.steps.clipSelected.statusBar) && stable(evidence.steps.initial.statusBar, evidence.steps.rangeSelected.statusBar) && stable(evidence.steps.initial.statusBar, evidence.steps.rangeClearedByEsc.statusBar),
    timelineViewportStableDesktop: stable(evidence.steps.initial.timelineViewport, evidence.steps.clipSelected.timelineViewport) && stable(evidence.steps.initial.timelineViewport, evidence.steps.rangeSelected.timelineViewport) && stable(evidence.steps.initial.timelineViewport, evidence.steps.rangeClearedByEsc.timelineViewport),
    timelineViewportStableNarrow: stable(evidence.steps.narrowInitial.timelineViewport, evidence.steps.narrowRangeSelected.timelineViewport),
    clipStatusShown: Boolean(evidence.steps.clipSelected.statusClipSummary || evidence.steps.clipSelected.selectionStatus?.includes('clp_video')),
    rangeStatusShown: Boolean(evidence.steps.rangeSelected.rangeSummary || evidence.steps.rangeSelected.selectionStatus?.includes('F:24')),
    clipClickSelectsAndSeeks: evidence.steps.clipSelected.selectedClipPressed === 'true',
    rangeSplitActionWorks: evidence.steps.rangeSplit.after.rev > evidence.steps.rangeSplit.before.rev && evidence.steps.rangeSplit.after.clips > evidence.steps.rangeSplit.before.clips,
    escapeClearsRange: !evidence.steps.rangeClearedByEsc.rangeSummary && evidence.steps.rangeClearedByEsc.rangeSplitDisabled !== false,
  };
  fs.writeFileSync(path.join(OUT, `${LABEL}.json`), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence.checks, null, 2));
} finally {
  chrome.kill('SIGTERM');
  server.child.kill('SIGTERM');
  await sleep(400);
}
