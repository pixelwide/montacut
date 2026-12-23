import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(outDir, '../..');
const cbWork = path.resolve(repoRoot, '..');
const bin = process.env.MONTACUT_DESKTOP_BIN || '/Users/gudossi/monta-target-d948/release/montacut_desktop';
const distDir = process.env.MONTACUT_DIST_DIR || path.join(repoRoot, 'dist/web');
const prefix = process.env.EVIDENCE_PREFIX || 'after';
const port = Number(process.env.CHROME_PORT || 9551);
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const srcMediaRoot = path.join(cbWork, 'monta-integrated-complete/media');
const srcMainProject = path.join(cbWork, 'monta-integrated-complete/project-main.json');
const runRoot = path.join(outDir, `run-chrome-${prefix}`);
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
function recordShot(name, note) {
  const file = path.join(outDir, name);
  const stat = fs.existsSync(file) ? fs.statSync(file) : null;
  verification.shots.push({ file: name, bytes: stat?.size ?? 0, sha256: stat ? sha256(file) : null, note, capturedAt: new Date().toISOString() });
}
function startServer() {
  const dir = path.join(runRoot, 'main');
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.cpSync(srcMediaRoot, path.join(dir, 'media'), { recursive: true });
  fs.copyFileSync(srcMainProject, path.join(dir, 'project.json'));
  const args = ['--headless-server', '--project', path.join(dir, 'project.json'), '--store-dir', path.join(dir, 'store'), '--media-root', path.join(dir, 'media'), '--cache-dir', path.join(dir, 'cache'), '--out-dir', path.join(dir, 'out'), '--dist-dir', distDir, '--surface', 'embedded'];
  const proc = spawn(bin, args, { cwd: repoRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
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
    proc.on('exit', (code) => reject(new Error(`server exit ${code}\n${logs}`)));
  });
  return { proc, ready, getLogs: () => logs };
}
async function openChrome(width = 1480, height = 920) {
  const chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(runRoot, 'chrome-profile')}`, `--window-size=${width},${height}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore'] });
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
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const setViewport = async (w, h) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(250);
  };
  const shot = async (name, note) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(outDir, name), Buffer.from(r.data, 'base64'));
    recordShot(name, note);
  };
  const wait = async (expr, ms = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(120);
    }
    throw new Error(`wait timeout: ${expr}`);
  };
  const clickAt = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  };
  const dragAt = async (x1, y1, x2, y2, steps = 6) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= steps; i++) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + ((x2 - x1) * i) / steps, y: y1 + ((y2 - y1) * i) / steps, button: 'left', buttons: 1 });
      await sleep(20);
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 });
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}" });
  await setViewport(width, height);
  return { chrome, send, evalJs, shot, wait, clickAt, dragAt };
}
const stateExpr = `JSON.stringify((() => {
  const line = document.querySelector('.playhead-line');
  const lr = line ? line.getBoundingClientRect() : null;
  const btn = document.querySelector('[data-testid="transport-play-btn"]');
  return {
    playhead: Number(document.querySelector('.ruler-lane')?.getAttribute('aria-valuenow')),
    range: document.querySelector('[data-testid="range-summary"]')?.textContent?.trim() ?? null,
    status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim() ?? null,
    playing: btn?.dataset.playing === 'true',
    line: line ? { widthCss: getComputedStyle(line).width, left: lr.left, width: lr.width } : null,
  };
})())`;
const getState = async (c) => JSON.parse(await c.evalJs(stateExpr));

async function main() {
  const srv = startServer();
  const base = await srv.ready;
  const c = await openChrome();
  try {
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c.wait(`!!document.querySelector('[data-clip-id="clp_video"]')`, 20000);
    await sleep(500);
    const geom = await c.evalJs(`(() => {
      const vp = document.querySelector('[data-testid="timeline-focus-target"]').getBoundingClientRect();
      const bs = document.querySelector('[data-testid="timeline-bottom-space"]').getBoundingClientRect();
      const rail = document.querySelector('[data-testid="range-rail-trk_v1"]').getBoundingClientRect();
      const row = document.querySelector('.tl-row[data-track-id="trk_v1"]').getBoundingClientRect();
      const zoomText = document.querySelector('.lod-pill')?.textContent ?? '';
      const m = zoomText.match(/([0-9.]+)px\\/s/);
      const box = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
      return { vp: box(vp), bs: box(bs), rail: box(rail), row: box(row), pxPerSec: m ? Number(m[1]) : 48, header: 190 };
    })()`);
    const xFor = (frame) => geom.vp.x + geom.header + (frame / fps) * geom.pxPerSec;
    const bottomY = geom.bs.y + geom.bs.height / 2;
    const railY = geom.rail.y + geom.rail.height / 2;
    const laneY = geom.row.y + geom.row.height / 2;
    await c.shot(`${prefix}-01-main-loaded.png`, '메인 편집기 로드');

    const clicks = [];
    const clickCases = [
      { name: 'bottom-left-15f', x: xFor(15), y: bottomY, expect: 15 },
      { name: 'bottom-middle-75f', x: xFor(75), y: bottomY, expect: 75 },
      { name: 'bottom-right-145f', x: xFor(145), y: bottomY, expect: 145 },
      { name: 'bottom-screen-right-150f', x: geom.vp.x + 1400, y: bottomY, expect: 150 },
      { name: 'clip-below-rail-55f', x: xFor(55), y: railY, expect: 55 },
      { name: 'bottom-under-clip-55f', x: xFor(55), y: bottomY, expect: 55 },
      { name: 'lane-empty-right-150f', x: xFor(145) + 200, y: laneY, expect: 150 },
    ];
    for (const tc of clickCases) {
      await c.clickAt(tc.x, tc.y);
      await sleep(350);
      const st = await getState(c);
      clicks.push({ ...tc, playhead: st.playhead, range: st.range, exact: st.playhead === tc.expect });
      if (tc.name === 'bottom-left-15f') await c.shot(`${prefix}-02-bottom-left-15f.png`, '하단 왼쪽 클릭 -> 15f');
      if (tc.name === 'bottom-middle-75f') await c.shot(`${prefix}-03-bottom-middle-75f.png`, '하단 가운데 클릭 -> 75f');
      if (tc.name === 'bottom-right-145f') await c.shot(`${prefix}-04-bottom-right-145f.png`, '하단 오른쪽 클릭 -> 145f');
      if (tc.name === 'clip-below-rail-55f') await c.shot(`${prefix}-05-clip-below-55f.png`, '클립 아래 빈 공간(레일) 클릭 -> 55f');
    }
    verification.steps.clickCases = clicks;
    verification.steps.allClicksExact = clicks.every((r) => r.exact && r.range === null);

    // Snap-near click: current playhead 30f, click 33f -> must move to 33f exactly.
    await c.clickAt(xFor(30), bottomY); await sleep(300);
    await c.clickAt(xFor(33), bottomY); await sleep(350);
    const snapNear = await getState(c);
    verification.steps.snapNearClick = { from: 30, target: 33, playhead: snapNear.playhead, range: snapNear.range, exact: snapNear.playhead === 33 };
    await c.shot(`${prefix}-06-snap-near-33f.png`, '현재 플레이헤드 근처 33f 클릭 -> 33f 정확 이동');

    // Small pointer jitter (3px) on bottom click: must still seek, not start range drag.
    await c.clickAt(xFor(75), bottomY); await sleep(300);
    const beforeJitter = await getState(c);
    await c.dragAt(xFor(30), bottomY, xFor(30) + 3, bottomY, 2); await sleep(350);
    const jitter = await getState(c);
    verification.steps.jitterClick = { fromPlayhead: beforeJitter.playhead, target: 30, jitterPx: 3, playhead: jitter.playhead, range: jitter.range, pass: jitter.playhead === 30 && jitter.range === null };
    await c.shot(`${prefix}-07-jitter-3px-seek-30f.png`, '3px 지터 클릭도 구간 선택이 아니라 30f seek');

    // Playing click keeps playback.
    await c.clickAt(xFor(30), bottomY); await sleep(300);
    await c.evalJs(`document.querySelector('[data-testid="transport-play-btn"]').click()`);
    await c.wait(`document.querySelector('[data-testid="transport-play-btn"]')?.dataset.playing === 'true'`, 5000);
    await sleep(200);
    await c.clickAt(xFor(75), bottomY);
    await sleep(350);
    const playingState = await getState(c);
    verification.steps.playingClick = { playing: playingState.playing, playhead: playingState.playhead, range: playingState.range, keptPlaying: playingState.playing === true && playingState.playhead >= 75 };
    await c.shot(`${prefix}-08-playing-click-keeps-play.png`, '재생 중 하단 클릭 -> 75f 이동 후 재생 유지');
    await c.evalJs(`document.querySelector('[data-testid="transport-play-btn"]').click()`);
    await c.wait(`document.querySelector('[data-testid="transport-play-btn"]')?.dataset.playing === 'false'`, 5000);
    await sleep(200);

    // Range drag on bottom still selects range and does not seek.
    await c.clickAt(xFor(30), bottomY); await sleep(300);
    await c.dragAt(xFor(30), bottomY, xFor(60), bottomY, 6); await sleep(350);
    const dragState = await getState(c);
    const rangeStart = await c.evalJs(`document.querySelector('[data-testid="range-start-frame"]')?.textContent?.trim() ?? null`);
    const rangeEnd = await c.evalJs(`document.querySelector('[data-testid="range-end-frame"]')?.textContent?.trim() ?? null`);
    verification.steps.rangeDrag = { playhead: dragState.playhead, rangeStart, rangeEnd, range: dragState.range, pass: dragState.playhead === 30 && rangeStart === 'F:30' && rangeEnd === 'F:60' };
    await c.shot(`${prefix}-09-bottom-drag-range.png`, '하단 드래그 -> 구간 30f~60f 선택, 플레이헤드 30f 유지');

    // Line style measurement at a visible playhead.
    await c.evalJs(`document.querySelector('[data-testid="range-clear-btn"]')?.click()`);
    await sleep(300);
    await c.clickAt(xFor(75), bottomY); await sleep(350);
    const lineState = await getState(c);
    verification.steps.playheadLine = { cssWidth: lineState.line?.widthCss ?? null, rectWidth: lineState.line?.width ?? null, left: lineState.line?.left ?? null, playhead: lineState.playhead };
  } finally {
    try { c.chrome.kill('SIGKILL'); } catch {}
    try { srv.proc.kill('SIGKILL'); } catch {}
  }
  fs.writeFileSync(path.join(outDir, `${prefix}-server.log`), srv.getLogs());
  fs.writeFileSync(path.join(outDir, `${prefix}-verification.json`), JSON.stringify(verification, null, 2));
  console.log(JSON.stringify(verification.steps, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
