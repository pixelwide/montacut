import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(outDir, '../..');
const cbWork = path.resolve(repoRoot, '..');
const bin = process.env.MONTACUT_DESKTOP_BIN || '/Volumes/montacut-vol/cargo-target/release/montacut_desktop';
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const srcMediaRoot = path.join(cbWork, 'monta-integrated-complete/media');
const srcMainProject = path.join(cbWork, 'monta-integrated-complete/project-main.json');
const runRoot = path.join(outDir, 'run-b03-screencast');
fs.rmSync(runRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
fs.mkdirSync(runRoot, { recursive: true });
const frameDir = path.join(outDir, 'b03-screencast-frames');
fs.rmSync(frameDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
fs.mkdirSync(frameDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
  MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  MONTACUT_RUNTIME_CACHE: '/Volumes/montacut-vol/montacut-runtime-cache-astra41-b03',
  MONTACUT_U05_CACHE: '/Volumes/montacut-vol/u05-cache-astra41-b03',
  CARGO_TARGET_DIR: '/Volumes/montacut-vol/cargo-target',
};
const runCmd = (cmd, args, timeout = 30000) => {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
};
const sha256 = (file) => runCmd('/usr/bin/shasum', ['-a', '256', file]).out.trim().split(/\s+/)[0];

function startServer(name) {
  const dir = path.join(runRoot, name);
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.cpSync(srcMediaRoot, path.join(dir, 'media'), { recursive: true });
  fs.copyFileSync(srcMainProject, path.join(dir, 'project.json'));
  const args = [
    '--headless-server',
    '--project', path.join(dir, 'project.json'),
    '--store-dir', path.join(dir, 'store'),
    '--media-root', path.join(dir, 'media'),
    '--cache-dir', path.join(dir, 'cache'),
    '--out-dir', path.join(dir, 'out'),
    '--dist-dir', path.join(repoRoot, 'dist/web'),
    '--surface', 'embedded',
  ];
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

async function openChrome(port) {
  const chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(runRoot, 'chrome-profile')}`,
    '--window-size=1480,920', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });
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
  const handlers = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      return;
    }
    if (m.method && handlers.has(m.method)) {
      for (const h of handlers.get(m.method)) h(m.params);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const on = (method, handler) => {
    if (!handlers.has(method)) handlers.set(method, []);
    handlers.get(method).push(handler);
  };
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expr, ms = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(100);
    }
    throw new Error(`wait timeout: ${expr}`);
  };
  const clickAt = async (x, y, button = 'left') => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 });
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  return { chrome, send, on, evalJs, wait, clickAt };
}

function imageMeanLuma(file, cropRect) {
  const x = Math.max(0, Math.floor(cropRect.x));
  const y = Math.max(0, Math.floor(cropRect.y));
  const w = Math.max(1, Math.floor(cropRect.width));
  const h = Math.max(1, Math.floor(cropRect.height));
  try {
    const out = execFileSync('/opt/homebrew/bin/ffmpeg', [
      '-v', 'error', '-i', file,
      '-vf', `crop=${w}:${h}:${x}:${y},scale=64:36,format=gray`,
      '-f', 'rawvideo', '-',
    ], { timeout: 15000, maxBuffer: 1024 * 1024 });
    let sum = 0;
    for (const b of out) sum += b;
    return +(sum / out.length).toFixed(2);
  } catch { return null; }
}

async function main() {
  const { proc, ready, getLogs } = startServer('main');
  const base = await ready;
  const c = await openChrome(9611);
  const result = {
    generatedAt: new Date().toISOString(),
    buildCommit: runCmd('git', ['-C', repoRoot, 'rev-parse', 'HEAD']).out.trim(),
    binarySha256: sha256(bin),
    webIndexSha256: sha256(path.join(repoRoot, 'dist/web/index.html')),
    language: 'ko',
    viewport: { width: 1480, height: 920 },
    phases: {},
    frames: [],
  };
  try {
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c.wait(`document.querySelectorAll('[data-testid="asset-card"]').length === 32`, 20000);
    await c.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 20000);
    await sleep(600);
    const previewRect = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="preview-stage"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    // Seek to frame 25 for visible pre-move content.
    const seekPoint = await c.evalJs(`(() => {
      const clipEl = document.querySelector('[data-clip-id="clp_video"]');
      const cr = clipEl.getBoundingClientRect();
      const lane = document.querySelector('.ruler-lane').getBoundingClientRect();
      return { x: cr.x + cr.width * (24 - 12) / (130 - 12), y: lane.y + lane.height / 2 };
    })()`);
    await c.clickAt(seekPoint.x, seekPoint.y, 'left');
    await sleep(450);
    result.phases.beforeStart = Date.now() / 1000;
    result.preMove = await c.evalJs(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return { playhead: document.querySelector('[data-testid="viewer-panel"] .badge.tc')?.textContent?.trim(), src: i?.getAttribute('src'), loaded: !!(i && i.complete && i.naturalWidth > 0) }; })()`);

    // Start screencast continuous frames (~30fps).
    const frames = [];
    let frameIndex = 0;
    c.on('Page.screencastFrame', async (p) => {
      const idx = frameIndex++;
      const file = path.join(frameDir, `frame-${String(idx).padStart(5, '0')}.jpg`);
      fs.writeFileSync(file, Buffer.from(p.data, 'base64'));
      frames.push({ idx, file, timestamp: p.metadata?.timestamp ?? null, receivedAt: Date.now() / 1000 });
      await c.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {});
    });
    await c.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: 1480, maxHeight: 920, everyNthFrame: 2 });
    await sleep(500);

    // Real drag move clp_video 12f -> 0f.
    result.phases.dragStart = Date.now() / 1000;
    const clipRect = await c.evalJs(`(() => {
      const r = document.querySelector('[data-clip-id="clp_video"]').getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    })()`);
    const sx = clipRect.x + Math.min(120, clipRect.w / 2);
    const sy = clipRect.y + clipRect.h / 2;
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 6; i++) {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sx - (24 * i) / 6, y: sy, button: 'left', buttons: 1 });
      await sleep(30);
    }
    result.phases.moveRelease = Date.now() / 1000;
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sx - 24, y: sy, button: 'left', buttons: 0, clickCount: 1 });
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 rev=1')`, 10000);
    result.phases.moveCommitted = Date.now() / 1000;
    await sleep(1200);
    result.phases.playClick = Date.now() / 1000;
    const playRect = await c.evalJs(`(() => {
      const el = document.querySelector('[data-testid="viewer-panel"] .transport-btns button.primary');
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await c.clickAt(playRect.x, playRect.y, 'left');
    await sleep(1800);
    result.phases.playEnd = Date.now() / 1000;
    await c.evalJs(`document.querySelector('[data-testid="viewer-panel"] .transport-btns button.primary')?.click()`);
    await sleep(200);
    await c.send('Page.stopScreencast');
    await sleep(300);
    result.phases.captureEnd = Date.now() / 1000;

    // Analyze frames.
    for (const f of frames) {
      f.previewLuma = imageMeanLuma(f.file, previewRect);
      const t = f.timestamp ?? f.receivedAt;
      if (t < result.phases.moveRelease) f.phase = 'before-move';
      else if (t < result.phases.playClick) f.phase = 'after-move';
      else f.phase = 'playback';
    }
    result.frames = frames.map((f) => ({
      idx: f.idx,
      file: path.relative(repoRoot, f.file),
      timestamp: f.timestamp,
      phase: f.phase,
      previewLuma: f.previewLuma,
      black: f.previewLuma !== null && f.previewLuma < 20,
    }));
    result.summary = {
      totalFrames: result.frames.length,
      phases: {},
      blackFrameCount: result.frames.filter((f) => f.black).length,
      minPreviewLuma: Math.min(...result.frames.map((f) => f.previewLuma ?? 999)),
    };
    for (const phase of ['before-move', 'after-move', 'playback']) {
      const arr = result.frames.filter((f) => f.phase === phase);
      const black = arr.filter((f) => f.black);
      result.summary.phases[phase] = {
        frames: arr.length,
        blackFrames: black.length,
        blackIndices: black.slice(0, 30).map((f) => f.idx),
        minLuma: arr.length ? Math.min(...arr.map((f) => f.previewLuma ?? 999)) : null,
        maxLuma: arr.length ? Math.max(...arr.map((f) => f.previewLuma ?? 0)) : null,
        firstLuma: arr[0]?.previewLuma ?? null,
        lastLuma: arr[arr.length - 1]?.previewLuma ?? null,
      };
    }
    // Copy representative frames as named evidence (convert to PNG for readability).
    const pick = (phase, predicate = () => true) => result.frames.find((f) => f.phase === phase && predicate(f)) ?? result.frames.find((f) => f.phase === phase);
    const picks = {
      'b03-cont-before-move': pick('before-move', (f) => !f.black),
      'b03-cont-after-move-first': pick('after-move'),
      'b03-cont-after-move-black': pick('after-move', (f) => f.black),
      'b03-cont-after-move-loaded': pick('after-move', (f) => !f.black),
      'b03-cont-playback-first': pick('playback'),
      'b03-cont-playback-black': pick('playback', (f) => f.black),
      'b03-cont-playback-loaded': pick('playback', (f) => !f.black),
    };
    result.picks = {};
    for (const [name, frame] of Object.entries(picks)) {
      if (!frame) continue;
      const src = path.join(repoRoot, frame.file);
      const dst = path.join(outDir, `${name}.png`);
      const conv = runCmd('/opt/homebrew/bin/ffmpeg', ['-y', '-v', 'error', '-i', src, dst]);
      if (conv.ok) result.picks[name] = path.relative(repoRoot, dst);
    }
    // Encode continuous recording mp4 (~30fps).
    const mp4 = path.join(outDir, 'b03-continuous-recording.mp4');
    const enc = runCmd('/opt/homebrew/bin/ffmpeg', [
      '-y', '-v', 'error', '-framerate', '30',
      '-i', path.join(frameDir, 'frame-%05d.jpg'),
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
    ], 120000);
    if (enc.ok) {
      result.recording = {
        file: path.relative(repoRoot, mp4),
        bytes: fs.statSync(mp4).size,
        sha256: sha256(mp4),
        probe: runCmd('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', mp4]).out,
      };
    }
  } finally {
    c.chrome.kill();
    proc.kill();
    await sleep(300);
    fs.writeFileSync(path.join(outDir, 'b03-screencast-server.log'), getLogs());
  }
  fs.writeFileSync(path.join(outDir, 'b03-screencast.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ summary: result.summary, picks: result.picks, recording: result.recording ? { file: result.recording.file, bytes: result.recording.bytes } : null }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
