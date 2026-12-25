// Evidence driver: current bundled app i18n status (ko/en first-run, toggle, aspect popup language).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const ROOT = '/Users/gudossi/montacut-publish';
const OUT = '/Users/gudossi/cb-work/monta-astra67-a1-attribution/evidence/i18n-status';
const FIX = path.join(ROOT, 'evidence/astra60-p95-followup/fixture');
const RUN = path.join(OUT, 'run');
const BUNDLE = path.join(ROOT, 'dist/mac/Montacut.app');
const BIN = path.join(BUNDLE, 'Contents/MacOS/montacut_desktop');
const DIST = path.join(BUNDLE, 'Contents/Resources/dist/web');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['main/media', 'main/store', 'main/cache', 'main/out', 'chrome-i18n']) fs.mkdirSync(path.join(RUN, d), { recursive: true });
fs.cpSync(path.join(FIX, 'media'), path.join(RUN, 'main/media'), { recursive: true });
fs.copyFileSync(path.join(FIX, 'project.json'), path.join(RUN, 'main/project.json'));

const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
  MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  MONTACUT_RUNTIME_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache`,
  MONTACUT_U05_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache/u05`,
};

function startServer() {
  const dir = path.join(RUN, 'main');
  const args = [
    '--headless-server', '--project', path.join(dir, 'project.json'), '--store-dir', path.join(dir, 'store'),
    '--media-root', path.join(dir, 'media'), '--cache-dir', path.join(dir, 'cache'), '--out-dir', path.join(dir, 'out'), '--surface', 'embedded',
  ];
  const proc = spawn(BIN, args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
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
  return { proc, ready };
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
    `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(RUN, 'chrome-i18n')}`, '--window-size=1480,920', base + '/',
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
    throw new Error('wait timeout: ' + expr);
  };
  const clickSelector = async (sel, settle = 250) => {
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 });
    if (settle > 0) await sleep(settle);
  };
  return { chrome, cdp, evalJs, wait, clickSelector };
}

const result = {
  generatedAt: new Date().toISOString(),
  build: { gitCommit: null, binarySha256: sha256(BIN), distIndexSha256: sha256(path.join(DIST, 'index.html')) },
  steps: {},
  findings: {},
};
let server, chrome;
try {
  result.build.gitCommit = (await import('node:child_process')).execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  server = startServer();
  const base = await server.ready;
  chrome = await openChrome(9723, base);
  const { evalJs, wait, clickSelector } = chrome;
  await wait(`!!document.querySelector('[data-testid="language-select-screen"]')`, 30000);
  result.steps.firstRun = await evalJs(`({
    screenVisible: !!document.querySelector('[data-testid="language-select-screen"]'),
    editorVisible: !!document.querySelector('[data-testid="montacut-editor-shell"]'),
    options: [...document.querySelectorAll('.language-option')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim()),
    docLang: document.documentElement.lang,
    stored: localStorage.getItem('montacut.language.v1'),
  })`);
  await clickSelector('[data-testid="language-option-en"]', 400);
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료') || document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('Loaded')`, 30000);
  await wait(`!!document.querySelector('[data-testid="aspect-popup-trigger"]')`, 8000);
  await clickSelector('[data-testid="aspect-popup-trigger"]', 200);
  await wait(`!!document.querySelector('[data-testid="aspect-popup"]')`, 5000);
  result.steps.englishEditor = await evalJs(`({
    stored: localStorage.getItem('montacut.language.v1'),
    docLang: document.documentElement.lang,
    toggleText: document.querySelector('[data-testid="language-toggle-btn"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    statusBanner: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim() ?? null,
    aspectPopupTitle: document.querySelector('[data-testid="aspect-popup"]')?.getAttribute('aria-label') ?? null,
    aspectPopupSubtitle: document.querySelector('[data-testid="aspect-popup-subtitle"]')?.textContent?.trim() ?? null,
    aspectPopupFirstItem: document.querySelector('[data-testid="aspect-popup"] [role="menuitemradio"]')?.textContent?.trim() ?? null,
    aspectPopupHasHangul: /[\\uac00-\\ud7a3]/.test(document.querySelector('[data-testid="aspect-popup"]')?.textContent ?? ''),
    aspectTriggerAria: document.querySelector('[data-testid="aspect-popup-trigger"]')?.getAttribute('aria-label') ?? null,
  })`);
  await clickSelector('[data-testid="aspect-popup-trigger"]', 150);
  await clickSelector('[data-testid="open-export-modal-btn"]', 250);
  await wait(`!!document.querySelector('[data-testid="export-modal"]')`, 10000);
  await sleep(250);
  result.steps.englishExportModal = await evalJs(`({
    title: document.querySelector('[data-testid="export-modal"] h2, [data-testid="export-modal"] h3')?.textContent?.trim() ?? null,
    aspectOptions: [...document.querySelectorAll('[data-testid="export-aspect-select"] option')].map((o) => o.textContent.trim()),
    hasHangul: /[\\uac00-\\ud7a3]/.test(document.querySelector('[data-testid="export-modal"]')?.innerText ?? ''),
  })`);
  await clickSelector('[data-testid="export-modal-footer"] button.ghost-btn', 200);
  await wait(`!document.querySelector('[data-testid="export-modal"]')`, 8000);
  await clickSelector('[data-testid="language-toggle-btn"]', 300);
  result.steps.koreanToggle = await evalJs(`({
    stored: localStorage.getItem('montacut.language.v1'),
    docLang: document.documentElement.lang,
    toggleText: document.querySelector('[data-testid="language-toggle-btn"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
  })`);
  result.findings.appLanguageImplemented = result.steps.firstRun.screenVisible === true && result.steps.englishEditor.stored === 'en' && result.steps.englishEditor.docLang === 'en' && result.steps.koreanToggle.stored === 'ko';
  result.findings.aspectPopupLocalized = result.steps.englishEditor.aspectPopupHasHangul === false;
  result.findings.exportModalEnglish = result.steps.englishExportModal.hasHangul === false;
} catch (e) {
  result.error = String(e?.stack ?? e);
  console.error(e);
} finally {
  try { chrome?.chrome?.kill('SIGTERM'); } catch {}
  try { server?.proc?.kill('SIGTERM'); } catch {}
}
fs.writeFileSync(path.join(OUT, 'i18n-status.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result.findings));
process.exit(result.error ? 1 : 0);
