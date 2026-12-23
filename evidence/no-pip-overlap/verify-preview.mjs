import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const label = process.argv[2] || 'before';
const binary = path.resolve(process.argv[3] || '');
const project = path.join(OUT, 'project-7.json');
const mediaRoot = path.resolve(process.env.HOME, 'cb-work/mv-test-media');
const distDir = process.env.MONTACUT_DIST_DIR || path.join(ROOT, 'dist/web');
const runDir = path.join(OUT, `run-preview-${label}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

fs.rmSync(runDir, { recursive: true, force: true });
for (const d of ['cache', 'out', 'chrome']) fs.mkdirSync(path.join(runDir, d), { recursive: true });
const logPath = path.join(runDir, 'server.log');
const logFd = fs.openSync(logPath, 'w');
const server = spawn(binary, [
  '--headless-server', '--project', project, '--media-root', mediaRoot,
  '--cache-dir', path.join(runDir, 'cache'), '--out-dir', path.join(runDir, 'out'),
  '--dist-dir', distDir, '--surface', 'embedded', '--machine-tag', 'mac2',
], {
  env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}` },
  stdio: ['ignore', logFd, logFd],
});

async function waitReady() {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const text = fs.readFileSync(logPath, 'utf8');
    const m = text.match(/MONTACUT_HEADLESS_SERVER_READY\s+(http:\/\/[^\s]+)/);
    if (m) return m[1].replace(/\/+$/, '');
    if (server.exitCode !== null) throw new Error(`server exit ${server.exitCode}: ${text}`);
    await sleep(100);
  }
  throw new Error('server ready timeout');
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

const evidence = {
  label,
  binary: binary.startsWith(process.env.HOME || '') ? `~${binary.slice((process.env.HOME || '').length)}` : binary,
  binarySha256: sha256(fs.readFileSync(binary)),
  project: path.basename(project),
  generatedAt: new Date().toISOString(),
  frames: {},
  ui: {},
};
let chrome = null;
try {
  const base = await waitReady();
  for (const frame of [0, 30]) {
    const res = await fetch(`${base}/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=false&show_timecode=false&show_subtitles=false`);
    if (!res.ok) throw new Error(`preview frame ${frame}: ${res.status} ${await res.text()}`);
    const png = Buffer.from(await res.arrayBuffer());
    const file = `${label}-preview-frame${frame}.png`;
    fs.writeFileSync(path.join(OUT, file), png);
    const present = await (await fetch(`${base}/api/detached/present_frame`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeline_frame: frame, use_cache: false }),
    })).json();
    evidence.frames[`frame${frame}`] = {
      file,
      bytes: png.length,
      sha256: sha256(png),
      width: png.readUInt32BE(16),
      height: png.readUInt32BE(20),
      decode_ms: present.decode_ms,
      cache_hit: present.cache_hit,
    };
  }

  const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (fs.existsSync(chromePath)) {
    const port = 9700 + Math.floor(Math.random() * 100);
    chrome = spawn(chromePath, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
      `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(runDir, 'chrome')}`,
      '--window-size=1480,920', `${base}/`,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let targets = null;
    for (let i = 0; i < 80; i++) {
      try {
        const r = await fetch(`http://localhost:${port}/json/list`);
        if (r.ok) { targets = await r.json(); if (targets.some((t) => t.type === 'page')) break; }
      } catch {}
      await sleep(200);
    }
    if (targets) {
      const page = targets.find((t) => t.type === 'page');
      const cdp = new CDP(page.webSocketDebuggerUrl);
      await cdp.send('Runtime.enable');
      await cdp.send('Page.enable');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Page.navigate', { url: `${base}/` });
      const evalJs = async (expression) => {
        const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
        return r.result.value;
      };
      const wait = async (expr, ms = 30000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < ms) {
          if (await evalJs(expr)) return true;
          await sleep(200);
        }
        return false;
      };
      await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`);
      if (await evalJs(`!!document.querySelector('[data-testid="language-option-ko"]')`)) {
        await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
        await sleep(400);
      }
      const loaded = await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]') && document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`);
      await sleep(1500);
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const uiFile = `${label}-editor-ui.png`;
      fs.writeFileSync(path.join(OUT, uiFile), Buffer.from(shot.data, 'base64'));
      evidence.ui = {
        loaded,
        file: uiFile,
        bytes: Buffer.from(shot.data, 'base64').length,
        banner: await evalJs(`document.querySelector('[data-testid="status-banner"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null`),
        trackRows: await evalJs(`document.querySelectorAll('.tl-row[data-track-id]').length`),
      };
    }
  }
  fs.writeFileSync(path.join(OUT, `${label}-preview.json`), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  try { chrome?.kill('SIGTERM'); } catch {}
  try { server.kill('SIGTERM'); } catch {}
  await sleep(400);
  try { fs.closeSync(logFd); } catch {}
}
