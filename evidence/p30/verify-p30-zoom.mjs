import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(outDir, '../..');
const cbWork = path.resolve(repoRoot, '..');
const bin = process.env.MONTACUT_DESKTOP_BIN || '/Volumes/montacut-vol/cargo-target/release/montacut_desktop';
const distDir = process.env.MONTACUT_DIST_DIR || path.join(repoRoot, 'dist/web');
const prefix = process.env.EVIDENCE_PREFIX || 'after';
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const srcMediaRoot = path.join(cbWork, 'monta-integrated-complete/media');
const srcMainProject = path.join(cbWork, 'monta-integrated-complete/project-main.json');
const runRoot = path.join(outDir, `run-${prefix}`);
fs.rmSync(runRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
fs.mkdirSync(runRoot, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fps = 24;
const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
  MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  MONTACUT_RUNTIME_CACHE: '/Volumes/montacut-vol/montacut-runtime-cache-p26',
  MONTACUT_U05_CACHE: '/Volumes/montacut-vol/u05-cache',
  CARGO_TARGET_DIR: '/Volumes/montacut-vol/cargo-target',
};

function runCmd(cmd, args, timeout = 30000, encoding = 'utf8') {
  try {
    const out = execFileSync(cmd, args, { encoding, timeout, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    return { ok: true, status: 0, out };
  } catch (e) {
    return { ok: false, status: e.status ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}
const sha256 = (file) => runCmd('/usr/bin/shasum', ['-a', '256', file]).out.trim().split(/\s+/)[0];
const git = (...args) => runCmd('git', ['-C', repoRoot, ...args]).out.trim();

const verification = {
  generatedAt: new Date().toISOString(),
  phase: prefix,
  baseCommit: git('rev-parse', 'HEAD'),
  branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
  build: {
    binaryPath: bin,
    binarySha256: sha256(bin),
    distDir,
    webIndexSha256: sha256(path.join(distDir, 'index.html')),
  },
  viewport: { width: 1480, height: 920 },
  steps: {},
  shots: [],
};

function recordShot(name, note, viewport) {
  const file = path.join(outDir, name);
  const stat = fs.existsSync(file) ? fs.statSync(file) : null;
  verification.shots.push({
    file: name,
    bytes: stat?.size ?? 0,
    sha256: stat ? sha256(file) : null,
    viewport: viewport ? { width: viewport.width, height: viewport.height } : null,
    note,
    capturedAt: new Date().toISOString(),
  });
}

function startServer(name, extraArgs) {
  const dir = path.join(runRoot, name);
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const args = [
    '--headless-server', ...extraArgs,
    '--media-root', path.join(dir, 'media'),
    '--cache-dir', path.join(dir, 'cache'),
    '--out-dir', path.join(dir, 'out'),
    '--dist-dir', distDir,
    '--surface', 'embedded',
  ];
  const proc = spawn(bin, args, { cwd: repoRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  proc.stdout.on('data', (d) => (logs += d));
  proc.stderr.on('data', (d) => (logs += d));
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server timeout ${name}\n${logs}`)), 30000);
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1].replace(/\/$/, ''));
      }
    };
    proc.stdout.on('data', check);
    proc.stderr.on('data', check);
    proc.on('exit', (code) => reject(new Error(`server exit ${code} ${name}\n${logs}`)));
  });
  return { proc, ready, getLogs: () => logs, dir };
}

async function openChrome(port, runName, width = 1480, height = 920) {
  const chrome = spawn(
    chromePath,
    [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.join(runRoot, runName, 'chrome-profile')}`,
      `--window-size=${width},${height}`, 'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore'] }
  );
  let target = null;
  for (let i = 0; i < 120; i++) {
    try {
      const list = await (await fetch(`http://localhost:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
      if (target) break;
    } catch {}
    await sleep(150);
  }
  if (!target) throw new Error('no chrome target');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expr, opts = {}) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, ...opts });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  let viewport = { width, height };
  const setViewport = async (w, h) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    viewport = { width: w, height: h };
    await sleep(250);
  };
  const shot = async (name, note = '') => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(outDir, name), Buffer.from(r.data, 'base64'));
    recordShot(name, note, viewport);
  };
  const cropShot = async (name, rect, note = '') => {
    const x = Math.max(0, Math.floor(rect.x));
    const y = Math.max(0, Math.floor(rect.y));
    const width = Math.max(1, Math.min(viewport.width - x, Math.ceil(rect.width)));
    const height = Math.max(1, Math.min(viewport.height - y, Math.ceil(rect.height)));
    const r = await send('Page.captureScreenshot', {
      format: 'png',
      clip: { x, y, width, height, scale: 1 },
    });
    fs.writeFileSync(path.join(outDir, name), Buffer.from(r.data, 'base64'));
    recordShot(name, `${note} (crop ${x},${y} ${width}x${height})`, viewport);
  };
  const wait = async (expr, ms = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(120);
    }
    throw new Error(`wait timeout: ${expr}`);
  };
  const clickAt = async (x, y, button = 'left') => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 });
  };
  const clickSelector = async (selector) => {
    const rect = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
    })()`);
    if (!rect) throw new Error(`clickSelector missing ${selector}`);
    await clickAt(rect.x, rect.y, 'left');
    return rect;
  };
  const key = async (code, keyName, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key: keyName, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key: keyName, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(180);
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}" });
  await setViewport(width, height);
  return { chrome, send, evalJs, shot, cropShot, wait, setViewport, clickAt, clickSelector, key, viewport: () => viewport };
}

function prepareMainDir() {
  const dir = path.join(runRoot, 'main');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(srcMediaRoot, path.join(dir, 'media'), { recursive: true });
  fs.copyFileSync(srcMainProject, path.join(dir, 'project.json'));
  return { dir, project: path.join(dir, 'project.json'), store: path.join(dir, 'store'), outRenders: path.join(dir, 'out', 'renders') };
}

function prepareGapDir() {
  const dir = path.join(runRoot, 'gap');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(srcMediaRoot, path.join(dir, 'media'), { recursive: true });
  const project = JSON.parse(fs.readFileSync(srcMainProject, 'utf8'));
  project.project_id = 'proj_gap_verify';
  project.timeline.sequence.sequence_id = 'seq_gap_verify';
  const baseClip = project.timeline.clips.find((c) => c.clip_id === 'clp_video');
  const mkClip = (id, start, end, srcStart, srcEnd) => ({
    ...baseClip,
    clip_id: id,
    tl_range: {
      start: { num: start, timebase: 24, rate_den: 1 },
      end: { num: end, timebase: 24, rate_den: 1 },
    },
    src_range: {
      start: { num: srcStart, timebase: 24, rate_den: 1 },
      end: { num: srcEnd, timebase: 24, rate_den: 1 },
    },
    transition_in: null,
    transition_out: null,
    audio_link: { ...baseClip.audio_link, muted: false },
  });
  project.timeline.clips = [
    mkClip('clp_gap_a', 0, 60, 0, 60),
    mkClip('clp_gap_b', 60, 120, 60, 120),
  ];
  project.timeline.tracks = project.timeline.tracks.filter((t) => t.track_id === 'trk_v1');
  project.timeline.sequence.output_policy = {
    ...project.timeline.sequence.output_policy,
    embedded_audio_allowed: true,
  };
  project.lock_table = [];
  project.cumulative_protected_set = { as_of_rev: 0, entries: [], protected_lock_id_set: [] };
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(project, null, 2));
  return { dir, project: path.join(dir, 'project.json'), store: path.join(dir, 'store'), outRenders: path.join(dir, 'out', 'renders') };
}

const previewStatsExpr = (frame) => `(async () => {
  const img = new Image();
  img.src = '/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=false&show_timecode=false&show_subtitles=false';
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let sum = 0, max = 0, nonBlack = 0;
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(d[i], d[i+1], d[i+2]);
    sum += d[i] + d[i+1] + d[i+2];
    if (v > max) max = v;
    if (v > 2) nonBlack += 1;
  }
  const px = d.length / 4;
  return { width: c.width, height: c.height, avg: +(sum / (px * 3)).toFixed(3), max, nonBlackPixels: nonBlack, totalPixels: px };
})()`;


async function main() {
  const m = prepareMainDir();
  const srv = startServer('zoom', ['--project', m.project, '--store-dir', m.store]);
  const base = await srv.ready;
  const c = await openChrome(9543, 'zoom', 1480, 920);
  try {
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c.wait(`!!document.querySelector('[data-clip-id="clp_video"]')`, 20000);
    await sleep(500);
    const readGeom = async () => c.evalJs(`(() => {
      const vp = document.querySelector('[data-testid="timeline-focus-target"]').getBoundingClientRect();
      const lane = document.querySelector('.tl-row[data-track-id="trk_v1"] .track-lane').getBoundingClientRect();
      const clip = document.querySelector('[data-clip-id="clp_video"]').getBoundingClientRect();
      const bs = document.querySelector('[data-testid="timeline-bottom-space"]').getBoundingClientRect();
      const readout = document.querySelector('[data-testid="timeline-zoom-readout"]')?.textContent?.trim() ?? '';
      const m = readout.match(/([0-9.]+)px\\/s/);
      return {
        pxPerSec: m ? Number(m[1]) : null,
        vp: { x: vp.x, y: vp.y, w: vp.width, h: vp.height },
        lane: { x: lane.x, y: lane.y, w: lane.width, h: lane.height },
        clipLeft: clip.left,
        bs: { x: bs.x, y: bs.y, w: bs.width, h: bs.height },
        readout,
      };
    })()`);
    const getPlayhead = async () => Number(await c.evalJs(`(async () => { const b = await (await fetch('/api/bootstrap')).json(); return b.view_state.playhead.num; })()`));
    const waitPlayhead = async (frame) => c.wait(`document.querySelector('.ruler-lane')?.getAttribute('aria-valuenow') === '${frame}'`, 5000);
    const results = [];
    const clickAtFrame = async (label, target, scrollPx) => {
      const g = await readGeom();
      const x = g.lane.x + (target / fps) * g.pxPerSec - scrollPx;
      const y = g.bs.y + g.bs.h / 2;
      await c.clickAt(x, y, 'left');
      await waitPlayhead(target);
      const ph = await getPlayhead();
      results.push({ label, target, playhead: ph, exact: ph === target, pxPerSec: g.pxPerSec, scrollPx, x: Math.round(x * 100) / 100, readout: g.readout });
    };
    await clickAtFrame('initial-48pxs', 45, 0);
    // Zoom in via toolbar button six times (48 -> 183px/s, enough timeline width to scroll)
    for (let i = 0; i < 6; i += 1) {
      await c.evalJs(`document.querySelector('[aria-label="타임라인 확대"]').click()`);
      await sleep(180);
    }
    const gZoom = await readGeom();
    // derive scrollPx from clip start frame 12 using clip left relative to lane
    const scrollZoom = (12 / fps) * gZoom.pxPerSec - (gZoom.clipLeft - gZoom.lane.x);
    await clickAtFrame('zoomed', 60, scrollZoom);
    // Scroll timeline with wheel (deltaX positive) then click bottom at target using derived scrollPx
    const yWheel = gZoom.vp.y + 120;
    await c.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: gZoom.vp.x + 300, y: yWheel, deltaX: 200, deltaY: 0 });
    await sleep(350);
    const gScroll = await readGeom();
    const scrollAfter = (12 / fps) * gScroll.pxPerSec - (gScroll.clipLeft - gScroll.lane.x);
    const scrollDelta = Math.round((scrollAfter - scrollZoom) * 100) / 100;
    await clickAtFrame('zoomed-scrolled', 75, scrollAfter);
    // Zoom back out via toolbar and click again
    await c.evalJs(`document.querySelector('[aria-label="타임라인 축소"]').click()`);
    await sleep(250);
    const gOut = await readGeom();
    const scrollOut = (12 / fps) * gOut.pxPerSec - (gOut.clipLeft - gOut.lane.x);
    await clickAtFrame('zoom-out', 50, scrollOut);
    verification.steps.zoomScrollBottomSeek = {
      zoomInReadout: gZoom.readout,
      scrollZoom,
      scrollAfter,
      scrollDelta,
      results,
      allExact: results.every((r) => r.exact),
    };
    await c.shot('p30-zoom-scroll-bottom-seek.png', '줌/스크롤 후 하단 빈 영역 클릭 seek 좌표 정확성');
  } finally {
    try { c.chrome.kill('SIGKILL'); } catch {}
    try { srv.proc.kill('SIGKILL'); } catch {}
  }
  fs.writeFileSync(path.join(outDir, 'p30-zoom-server.log'), srv.getLogs());
  fs.writeFileSync(path.join(outDir, 'p30-zoom-verification.json'), JSON.stringify(verification, null, 2));
  console.log(JSON.stringify(verification.steps.zoomScrollBottomSeek, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
