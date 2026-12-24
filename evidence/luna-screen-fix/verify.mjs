import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const LABEL = process.argv[2] || 'before';
const DIST = process.env.MONTACUT_DIST_DIR || path.join(ROOT, 'dist/web');
const BIN = process.env.MONTACUT_BIN || path.join(os.homedir(), 'monta-target-00c/release/montacut_desktop');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MEDIA = process.env.MONTA_LUNA_MEDIA_ROOT || (fs.existsSync(path.join(OUT, 'media'))
  ? path.join(OUT, 'media')
  : path.join(os.homedir(), 'cb-work/monta-statusbar/evidence/media'));
const RUN = path.join(OUT, `run-${LABEL}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (file) => execFileSync('shasum', ['-a', '256', file], { encoding: 'utf8' }).split(' ')[0];

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['store', 'cache', 'out', 'chrome']) fs.mkdirSync(path.join(RUN, d), { recursive: true });
const projectPath = path.join(RUN, 'project.json');
fs.copyFileSync(path.join(OUT, 'project-main.json'), projectPath);

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(BIN, [
      '--headless-server', '--project', projectPath,
      '--media-root', MEDIA,
      '--store-dir', path.join(RUN, 'store'), '--out-dir', path.join(RUN, 'out'),
      '--cache-dir', path.join(RUN, 'cache'), '--dist-dir', DIST, '--surface', 'embedded',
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

const server = await startServer();
const port = 9600 + Math.floor(Math.random() * 100);
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(RUN, 'chrome')}`,
  '--window-size=1480,920', 'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

const evidence = {
  generatedAt: new Date().toISOString(),
  label: LABEL,
  build: {
    binary: BIN.startsWith(os.homedir()) ? `~${BIN.slice(os.homedir().length)}` : BIN,
    binarySha256: sha256(BIN),
    distIndex: path.relative(ROOT, path.join(DIST, 'index.html')),
    distIndexSha256: sha256(path.join(DIST, 'index.html')),
  },
  steps: {},
  checks: {},
};

try {
  const targets = await waitJson(`http://localhost:${port}/json/list`);
  const page = targets.find((t) => t.type === 'page');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Network.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}",
  });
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
    return false;
  };
  const viewport = async (width, height) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(350);
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, `${LABEL}-${name}.png`), Buffer.from(r.data, 'base64'));
  };
  const click = async (x, y) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await sleep(450);
  };
  const drag = async (x1, y1, x2, y2) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (x1 + x2) / 2, y: (y1 + y2) / 2, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x2, y: y2, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', clickCount: 1 });
    await sleep(600);
  };
  const measure = async () => await evalJs(`(() => {
    const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x:+r.x.toFixed(1), y:+r.y.toFixed(1), w:+r.width.toFixed(1), h:+r.height.toFixed(1), right:+r.right.toFixed(1), bottom:+r.bottom.toFixed(1) }; };
    const txt = (sel) => document.querySelector(sel)?.textContent?.replace(/\\s+/g, ' ').trim() ?? null;
    const body = document.querySelector('[data-testid="inspector-tab-body"]');
    const actions = document.querySelector('[data-testid="range-toolbar"]');
    const imgs = [...document.querySelectorAll('[data-testid="preview-stage"] img')];
    return {
      window: { w: innerWidth, h: innerHeight },
      document: { scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight },
      media: rect('[data-testid="media-bin"]'),
      viewer: rect('[data-testid="viewer-panel"]'),
      inspector: rect('[data-testid="inspector-panel"]'),
      timeline: rect('[data-testid="timeline-panel"]'),
      statusBar: rect('[data-testid="editor-status-bar"]'),
      rangeToolbar: rect('[data-testid="range-toolbar"]'),
      statusBanner: txt('[data-testid="status-banner"]'),
      preview: {
        loaded: imgs.some((i) => i.complete && i.naturalWidth > 0),
        imageCount: imgs.length,
        loading: !!document.querySelector('[data-testid="preview-loading"]'),
        gap: !!document.querySelector('[data-testid="preview-gap"]'),
        gapText: txt('[data-testid="preview-gap"]'),
        error: !!document.querySelector('[data-testid="preview-error"]'),
        errorText: txt('[data-testid="preview-error"]'),
        retryButton: !!document.querySelector('[data-testid="preview-retry-btn"]'),
      },
      inspectorLayout: {
        tabs: rect('[data-testid="inspector-tabs"]'),
        tabLabelsClipped: [...document.querySelectorAll('[data-testid="inspector-tabs"] button span')].some((el) => el.scrollWidth > el.clientWidth + 1),
        bodyClientHeight: body?.clientHeight ?? null,
        bodyScrollHeight: body?.scrollHeight ?? null,
        sourceCard: rect('[data-testid="inspector-source-summary"]'),
        replaceBtn: rect('[data-testid="inspector-replace-btn"]'),
      },
      actions: {
        clientWidth: actions?.clientWidth ?? null,
        scrollWidth: actions?.scrollWidth ?? null,
        clipped: actions ? actions.scrollWidth > actions.clientWidth + 1 : null,
        buttons: actions ? [...actions.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => ({ text: b.textContent.trim(), right: +b.getBoundingClientRect().right.toFixed(1), visible: b.getBoundingClientRect().right <= innerWidth + 0.5 })) : [],
      },
    };
  })()`);

  await viewport(1480, 920);
  await cdp.send('Page.navigate', { url: server.base + '/' });
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 20000);
  await wait(`[...document.querySelectorAll('[data-testid="preview-stage"] img')].some((i) => i.complete && i.naturalWidth > 0) || !!document.querySelector('[data-testid="preview-error"]')`, 15000);
  await sleep(500);
  evidence.steps.initial1480 = await measure();
  await shot('01-1480-initial');

  const clip = evidence.steps.initial1480.timeline ? await evalJs(`(() => { const r = document.querySelector('[data-testid="clip-body-clp_video"]').getBoundingClientRect(); return { x:r.x+r.width/2, y:r.y+r.height/2 }; })()`) : null;
  await click(clip.x, clip.y);
  await wait(`document.querySelector('[data-testid="inspector-panel-clip"]') !== null`, 5000);
  await sleep(350);
  evidence.steps.clipSelected1480 = await measure();
  await shot('02-1480-clip-selected');

  await viewport(900, 700);
  await sleep(500);
  evidence.steps.initial900 = await measure();
  await shot('03-900x700-initial');

  const ruler = await evalJs(`(() => { const r = document.querySelector('.ruler-lane').getBoundingClientRect(); return { x:r.x, y:r.y+r.height/2, w:r.width, h:r.height }; })()`);
  await drag(ruler.x + 24 * 2, ruler.y, ruler.x + 96 * 2, ruler.y);
  await sleep(400);
  evidence.steps.range900 = await measure();
  await shot('04-900x700-range');

  // Initial preview failure + retry wording (after build only has retry/error UI).
  await cdp.send('Network.setBlockedURLs', { urls: ['*preview/frame.png*'] });
  await cdp.send('Page.navigate', { url: server.base + '/?preview-error-check=1' });
  await sleep(500);
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]') && !document.querySelector('[data-testid="boot-skeleton"]')`, 30000);
  await wait(`!!document.querySelector('[data-testid="preview-error"]') || document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('미리보기 로드 실패')`, 12000);
  await sleep(500);
  evidence.steps.previewError900 = await measure();
  await shot('05-900x700-preview-error');
  await cdp.send('Network.setBlockedURLs', { urls: [] });
  const retry = await evalJs(`(() => { const b = document.querySelector('[data-testid="preview-retry-btn"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x:r.x+r.width/2, y:r.y+r.height/2 }; })()`);
  if (retry) {
    await click(retry.x, retry.y);
    await wait(`[...document.querySelectorAll('[data-testid="preview-stage"] img')].some((i) => i.complete && i.naturalWidth > 0)`, 15000);
    await sleep(500);
  }
  evidence.steps.previewRecovered900 = await measure();
  await shot('06-900x700-preview-recovered');

  const s = evidence.steps;
  const sameRow = (a, b) => Boolean(a && b && Math.abs(a.y - b.y) < 2);
  evidence.checks = {
    initialPreviewVisibleAndStatusAccurate: Boolean(s.initial1480.preview.loaded && !s.initial1480.preview.error && s.initial1480.statusBanner?.includes('로드 완료') && s.initial1480.preview.gap && s.initial1480.preview.gapText?.includes('클립 없음')),
    previewLoadingIndicatorResolved: !s.initial1480.preview.loading && !s.initial1480.preview.error,
    inspectorCompactNoScrollAt1480: Boolean(s.clipSelected1480.inspectorLayout.bodyClientHeight >= s.clipSelected1480.inspectorLayout.bodyScrollHeight),
    inspectorSourceCardCompact: Boolean(s.clipSelected1480.inspectorLayout.sourceCard && s.clipSelected1480.inspectorLayout.sourceCard.h < 110 && s.clipSelected1480.inspectorLayout.replaceBtn),
    smallWindowKeepsThreeColumns: Boolean(sameRow(s.initial900.media, s.initial900.viewer) && sameRow(s.initial900.viewer, s.initial900.inspector)),
    smallWindowInspectorTabLabelsFit: Boolean(s.initial900.inspectorLayout.tabLabelsClipped === false),
    smallWindowTimelineInFirstScreen: Boolean(s.initial900.timeline && s.initial900.timeline.bottom <= 700.5 && s.initial900.statusBar && s.initial900.statusBar.bottom <= 700.5),
    smallWindowNoDocumentOverflow: Boolean(s.initial900.document.scrollHeight <= 700.5 && s.initial900.document.scrollWidth <= 900.5),
    smallWindowAllPanelsVisible: Boolean(['media','viewer','inspector','timeline','statusBar'].every((k) => s.initial900[k] && s.initial900[k].w > 0 && s.initial900[k].h > 0 && s.initial900[k].bottom <= 700.5)),
    narrowRangeActionsNotClipped: Boolean(s.range900.actions && !s.range900.actions.clipped && s.range900.actions.buttons.every((b) => b.visible)),
    narrowStatusHeightStable: Boolean(s.initial900.statusBar && s.range900.statusBar && Math.abs(s.initial900.statusBar.h - s.range900.statusBar.h) < 0.5),
    previewErrorShowsMessageAndStatus: Boolean(s.previewError900.preview.error && s.previewError900.preview.retryButton && s.previewError900.statusBanner?.includes('미리보기 로드 실패')),
    previewRetryRecovers: Boolean(s.previewRecovered900.preview.loaded && !s.previewRecovered900.preview.error && s.previewRecovered900.statusBanner?.includes('미리보기 준비됨')),
  };
  fs.writeFileSync(path.join(OUT, `${LABEL}.json`), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ label: LABEL, checks: evidence.checks }, null, 2));
} finally {
  try { chrome.kill('SIGTERM'); } catch {}
  try { server.child.kill('SIGTERM'); } catch {}
  await sleep(400);
}
