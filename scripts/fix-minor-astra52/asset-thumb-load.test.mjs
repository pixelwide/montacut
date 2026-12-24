import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function findRepoRoot() {
  const candidates = [
    process.env.MONTACUT_REPO,
    path.resolve(HERE, '..', '..'),
    path.resolve(HERE, '..'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'desktop', 'Cargo.toml'))) return c;
  }
  throw new Error('montacut repo root not found (set MONTACUT_REPO)');
}

const REPO = findRepoRoot();
const DESKTOP_BIN =
  process.env.MONTACUT_DESKTOP_BIN ||
  path.join(REPO, 'desktop', 'target', 'debug', 'montacut_desktop');
const DIST_DIR = process.env.MONTACUT_DIST_DIR || path.join(REPO, 'dist', 'web');
const CHROME =
  process.env.MONTACUT_CHROME_BIN ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SAMPLE_MP4 = path.join(REPO, 'evidence/audio-detach/media/src/top_red_440.mp4');
const IMPORT_MP4 = path.join(REPO, 'evidence/audio-detach/media/src/top_red_440.mp4');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(tmp, baseEnv) {
  const args = [
    '--headless-server',
    '--project', path.join(tmp, 'project.json'),
    '--store-dir', path.join(tmp, 'store'),
    '--media-root', path.join(tmp, 'media'),
    '--cache-dir', path.join(tmp, 'cache'),
    '--out-dir', path.join(tmp, 'out'),
    '--dist-dir', DIST_DIR,
    '--surface', 'embedded',
  ];
  const child = spawn(DESKTOP_BIN, args, {
    cwd: REPO,
    env: baseEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => (logs += d));
  child.stderr.on('data', (d) => (logs += d));
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server timeout\n${logs}`)), 30000);
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); }
    };
    child.stdout.on('data', check);
    child.stderr.on('data', check);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exit ${code}\n${logs}`));
    });
  });
  return { child, ready, getLogs: () => logs };
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
    this.ws.onmessage = (msg) => {
      const data = JSON.parse(msg.data);
      if (!data.id) return;
      const p = this.pending.get(data.id);
      if (!p) return;
      this.pending.delete(data.id);
      data.error ? p.reject(new Error(JSON.stringify(data.error))) : p.resolve(data.result);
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

async function openChrome(tmp, base, port) {
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(tmp, 'chrome-profile')}`, '--window-size=1480,920', base + '/',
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
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}",
  });
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1480, height: 920, deviceScaleFactor: 1, mobile: false,
  });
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
      await sleep(150);
    }
    throw new Error('wait timeout: ' + expr);
  };
  return { chrome, cdp, evalJs, wait };
}

function writeProject(tmp, sampleSha) {
  const asset = (id, relPath) => ({
    asset_id: id,
    rel_path: relPath,
    content_sha256: sampleSha,
    media_kind: 'video',
    role: 'other',
    sub_role: null,
    source_part_id: 'minor-fix',
    pool_status: 'active_valid',
    quarantine_reason: null,
    stream_timebase: 24,
    source_start: { num: 0, timebase: 24, rate_den: 1 },
    duration: { num: 150, timebase: 24, rate_den: 1 },
    embedded_audio_present: true,
    proxy_map_ref: null,
    status: 'online',
    rights_note: 'synthetic-minor-fix',
  });
  const assets = [];
  for (let i = 0; i < 26; i += 1) assets.push(asset(`ast_many_${String(i).padStart(2, '0')}`, 'src/sample.mp4'));
  const project = {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'proj_minor_thumb_test',
    current_rev: 0,
    audit_seq: 0,
    active_branch_id: null,
    assets,
    segment_tags: [],
    timeline: {
      sequence: {
        sequence_id: 'seq_minor_thumb_24f',
        name: 'Minor Thumbnail Test',
        kind: 'mv',
        width: 320,
        height: 180,
        aspect_ratio: '16:9',
        fps: { num: 24, den: 1 },
        audio_sample_rate: 48000,
        color_space: 'BT.709_SDR',
        target_duration: { num: 150, timebase: 24, rate_den: 1 },
        origin_binding: null,
        template_version: null,
        output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: false },
      },
      tracks: [
        {
          track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false,
          muted: false, export_enabled: true,
        },
      ],
      clips: [],
      subtitles: [],
      markers: {
        beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [],
        dialogue_segments: [], dialogue_pauses: [], reversal_points: [],
      },
    },
    lock_table: [],
    cumulative_protected_set: {
      as_of_rev: 0, protected_lock_id_set: [], entries: [],
    },
  };
  fs.writeFileSync(path.join(tmp, 'project.json'), JSON.stringify(project));
}

const canRun =
  fs.existsSync(DESKTOP_BIN) &&
  fs.existsSync(CHROME) &&
  fs.existsSync(SAMPLE_MP4) &&
  fs.existsSync(path.join(DIST_DIR, 'index.html'));

test('newly imported asset card thumbnail loads and reports complete even when offscreen', { skip: !canRun }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'montacut-thumb-load-'));
  for (const d of ['media/src', 'cache', 'out', 'store', 'import-src']) {
    fs.mkdirSync(path.join(tmp, d), { recursive: true });
  }
  fs.copyFileSync(SAMPLE_MP4, path.join(tmp, 'media/src/sample.mp4'));
  fs.copyFileSync(IMPORT_MP4, path.join(tmp, 'import-src/drop-single.mp4'));
  const sampleSha = crypto.createHash('sha256').update(fs.readFileSync(SAMPLE_MP4)).digest('hex');
  writeProject(tmp, sampleSha);

  const env = {
    ...process.env,
    PATH: `/opt/homebrew/bin:${process.env.PATH}`,
    MONTACUT_RUNTIME_CACHE: path.join(tmp, 'runtime-cache'),
    MONTACUT_U05_CACHE: path.join(tmp, 'u05-cache'),
  };
  const server = startServer(tmp, env);
  let chrome;
  t.after(async () => {
    try { chrome?.chrome.kill('SIGTERM'); } catch {}
    try { server.child.kill('SIGTERM'); } catch {}
    await sleep(400);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const base = await server.ready;
  const port = 9671 + (process.pid % 200);
  chrome = await openChrome(tmp, base, port);
  const { cdp, evalJs, wait } = chrome;
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  await wait(`document.querySelectorAll('[data-testid="asset-card"]').length === 26`, 20000);

  const importRes = await fetch(`${base}/api/media/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths: [path.join(tmp, 'import-src/drop-single.mp4')] }),
  });
  const importJson = await importRes.json();
  assert.equal(importRes.status, 200, JSON.stringify(importJson));
  assert.equal((importJson.assets ?? []).length, 1);
  const newId = importJson.assets[0].asset_id;

  await cdp.send('Page.reload');
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  await wait(`document.querySelectorAll('[data-testid="asset-card"]').length === 27`, 20000);

  const readCard = async () => await evalJs(`(() => {
    const el = [...document.querySelectorAll('[data-testid="asset-card"]')].find((e) => e.dataset.assetId === ${JSON.stringify(newId)});
    if (!el) return null;
    const i = el.querySelector('img');
    const r = el.getBoundingClientRect();
    return {
      complete: !!(i && i.complete),
      naturalWidth: i ? i.naturalWidth : 0,
      loading: i ? i.getAttribute('loading') : null,
      thumbLoaded: !!(i && i.complete && i.naturalWidth > 0),
      inViewport: r.top >= 0 && r.bottom <= window.innerHeight,
      offscreen: r.bottom <= 0 || r.top >= window.innerHeight,
    };
  })()`);
  const deadline = Date.now() + 10000;
  let card = await readCard();
  while (Date.now() < deadline && card?.thumbLoaded !== true) {
    await sleep(200);
    card = await readCard();
  }
  assert.ok(card, 'new asset card must exist');
  assert.equal(card.inViewport, false, `new asset card must be outside viewport: ${JSON.stringify(card)}`);
  assert.equal(card.offscreen, true, `new asset card must be fully offscreen: ${JSON.stringify(card)}`);
  assert.equal(card.thumbLoaded, true, `thumbnail must load: ${JSON.stringify(card)}`);
  assert.ok(card.naturalWidth > 0, `naturalWidth must be > 0: ${JSON.stringify(card)}`);
});
