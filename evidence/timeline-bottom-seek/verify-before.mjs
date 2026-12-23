import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(outDir, '../..');
const cbWork = path.resolve(repoRoot, '../..');
const bin = process.env.MONTACUT_DESKTOP_BIN || path.join(cbWork, 'monta-integrated-complete/artifact_montacut_desktop');
const distDir = process.env.MONTACUT_DIST_DIR || path.resolve(repoRoot, '../before-repo/dist/web');
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const srcMediaRoot = path.join(cbWork, 'monta-integrated-complete/media');
const srcMainProject = path.join(cbWork, 'monta-integrated-complete/project-main.json');
const runRoot = path.join(outDir, 'run-before');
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
};
const runCmd = (cmd, args, timeout = 30000) => {
  try { return { ok: true, out: execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { ok: false, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }; }
};
const sha256 = (file) => runCmd('/usr/bin/shasum', ['-a', '256', file]).out.trim().split(/\s+/)[0];
const verification = {
  generatedAt: new Date().toISOString(),
  phase: 'before',
  baseCommit: '23ac0f4229e885d2f8bc248959587c3a6a1793ed',
  build: { binaryPath: bin, binarySha256: sha256(bin), distDir, webIndexSha256: sha256(path.join(distDir, 'index.html')) },
  viewport: { width: 1480, height: 920 },
  steps: {},
  shots: [],
};
function recordShot(name, note, viewport) {
  const file = path.join(outDir, name);
  const stat = fs.existsSync(file) ? fs.statSync(file) : null;
  verification.shots.push({ file: name, bytes: stat?.size ?? 0, sha256: stat ? sha256(file) : null, viewport, note, capturedAt: new Date().toISOString() });
}
function startServer(name, extraArgs) {
  const dir = path.join(runRoot, name);
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const args = ['--headless-server', ...extraArgs, '--media-root', path.join(dir, 'media'), '--cache-dir', path.join(dir, 'cache'), '--out-dir', path.join(dir, 'out'), '--dist-dir', distDir, '--surface', 'embedded'];
  const proc = spawn(bin, args, { cwd: repoRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  proc.stdout.on('data', (d) => (logs += d));
  proc.stderr.on('data', (d) => (logs += d));
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server timeout ${name}\n${logs}`)), 30000);
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); }
    };
    proc.stdout.on('data', check);
    proc.stderr.on('data', check);
    proc.on('exit', (code) => reject(new Error(`server exit ${code} ${name}\n${logs}`)));
  });
  return { proc, ready, getLogs: () => logs, dir };
}
async function openChrome(port, runName, width = 1480, height = 920) {
  const chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(runRoot, runName, 'chrome-profile')}`, `--window-size=${width},${height}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });
  let target = null;
  for (let i = 0; i < 120; i++) {
    try { const list = await (await fetch(`http://localhost:${port}/json/list`)).json(); target = list.find((t) => t.type === 'page'); if (target) break; } catch {}
    await sleep(150);
  }
  if (!target) throw new Error('no chrome target');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); }
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const viewport = { width, height };
  const shot = async (name, note = '') => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(outDir, name), Buffer.from(r.data, 'base64'));
    recordShot(name, note, viewport);
  };
  const wait = async (expr, ms = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await evalJs(expr)) return true; await sleep(120); }
    throw new Error(`wait timeout: ${expr}`);
  };
  const clickAt = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  };
  const key = async (code, keyName, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key: keyName, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key: keyName, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(180);
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}" });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  return { chrome, send, evalJs, shot, wait, clickAt, key };
}
function prepareMainDir() {
  const dir = path.join(runRoot, 'main');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(srcMediaRoot, path.join(dir, 'media'), { recursive: true });
  fs.copyFileSync(srcMainProject, path.join(dir, 'project.json'));
  return { project: path.join(dir, 'project.json'), store: path.join(dir, 'store') };
}
function prepareGapDir() {
  const dir = path.join(runRoot, 'gap');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(srcMediaRoot, path.join(dir, 'media'), { recursive: true });
  const project = JSON.parse(fs.readFileSync(srcMainProject, 'utf8'));
  project.project_id = 'proj_gap_before';
  project.timeline.sequence.sequence_id = 'seq_gap_before';
  const baseClip = project.timeline.clips.find((c) => c.clip_id === 'clp_video');
  const mkClip = (id, start, end, srcStart, srcEnd) => ({
    ...baseClip, clip_id: id,
    tl_range: { start: { num: start, timebase: 24, rate_den: 1 }, end: { num: end, timebase: 24, rate_den: 1 } },
    src_range: { start: { num: srcStart, timebase: 24, rate_den: 1 }, end: { num: srcEnd, timebase: 24, rate_den: 1 } },
    transition_in: null, transition_out: null,
    audio_link: { ...baseClip.audio_link, muted: false },
  });
  project.timeline.clips = [mkClip('clp_gap_a', 0, 60, 0, 60), mkClip('clp_gap_b', 60, 120, 60, 120)];
  project.timeline.tracks = project.timeline.tracks.filter((t) => t.track_id === 'trk_v1');
  project.timeline.sequence.output_policy = { ...project.timeline.sequence.output_policy, embedded_audio_allowed: true };
  project.lock_table = [];
  project.cumulative_protected_set = { as_of_rev: 0, entries: [], protected_lock_id_set: [] };
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(project, null, 2));
  return { project: path.join(dir, 'project.json'), store: path.join(dir, 'store') };
}
const previewStatsExpr = (frame) => `(async () => {
  const img = new Image();
  img.src = '/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=false&show_timecode=false&show_subtitles=false';
  await img.decode();
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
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
  const srv = startServer('main', ['--project', m.project, '--store-dir', m.store]);
  const base = await srv.ready;
  const c = await openChrome(9551, 'main');
  try {
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c.wait(`!!document.querySelector('[data-clip-id="clp_video"]')`, 20000);
    await c.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 20000);
    await sleep(600);
    const geom = await c.evalJs(`(() => {
      const vp = document.querySelector('[data-testid="timeline-focus-target"]').getBoundingClientRect();
      const ruler = document.querySelector('.ruler-lane').getBoundingClientRect();
      const rows = [...document.querySelectorAll('.tl-row')];
      const rowsBottom = Math.max(...rows.map((r) => r.getBoundingClientRect().bottom));
      const zoomText = document.querySelector('.lod-pill')?.textContent ?? '';
      const mm = zoomText.match(/([0-9.]+)px\\/s/);
      const box = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
      return { vp: box(vp), ruler: box(ruler), rowsBottom, pxPerSec: mm ? Number(mm[1]) : 48, header: 190, hasBottomSpace: !!document.querySelector('[data-testid="timeline-bottom-space"]') };
    })()`);
    const xFor = (frame) => geom.vp.x + geom.header + (frame / fps) * geom.pxPerSec;
    const getPlayhead = async () => Number(await c.evalJs(`(async () => { const b = await (await fetch('/api/bootstrap')).json(); return b.view_state.playhead.num; })()`));
    await c.clickAt(xFor(30), geom.ruler.y + geom.ruler.height / 2);
    await c.wait(`document.querySelector('.ruler-lane')?.getAttribute('aria-valuenow') === '30'`, 5000);
    const beforeBottomPh = await getPlayhead();
    const bottomY = geom.vp.y + geom.vp.height - 30;
    await c.clickAt(xFor(75), bottomY);
    await sleep(450);
    const afterBottomPh = await getPlayhead();
    await c.shot('before-02-bottom-click-no-seek.png', '수정 전: 트랙 아래 빈 영역 클릭(75f 지점) 후 플레이헤드 30f 그대로');
    verification.steps.bottomSeek = {
      geometry: geom,
      clickY: bottomY,
      clickFrame: 75,
      playheadBefore: beforeBottomPh,
      playheadAfter: afterBottomPh,
      seekWorked: afterBottomPh === 75,
      hasBottomSpaceElement: geom.hasBottomSpace,
    };

    // razor cursor + hover scrub before
    await c.key('KeyB', 'b', 66);
    await c.wait(`document.querySelector('[data-testid="timeline-panel"]')?.getAttribute('data-tool-mode') === 'razor'`, 5000);
    const beforeCursor = await c.evalJs(`(() => {
      const clip = document.querySelector('[data-clip-id="clp_video"]');
      return { clip: clip ? getComputedStyle(clip).cursor : null };
    })()`);
    const clipRect = await c.evalJs(`(() => { const r = document.querySelector('[data-clip-id="clp_video"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xFor(60), y: clipRect.y + clipRect.h / 2, button: 'none', buttons: 0 });
    await sleep(500);
    const beforeHover = await c.evalJs(`(() => {
      const img = document.querySelector('[data-testid="preview-stage"] img');
      const ruler = document.querySelector('.ruler-lane');
      return {
        previewFrame: new URL(img?.src ?? 'http://x/').searchParams.get('timeline_frame'),
        playhead: Number(ruler?.getAttribute('aria-valuenow')),
        badge: document.querySelector('[data-testid="drag-preview-badge"]')?.textContent?.trim() ?? null,
        guidePresent: !!document.querySelector('[data-testid="razor-guide-line"]'),
      };
    })()`);
    await c.shot('before-03-razor-hover-no-scrub.png', '수정 전 면도날 모드: 커서 crosshair, 클립 60f 호버에도 미리보기 30f 유지·가이드 없음');
    verification.steps.razor = { cursor: beforeCursor, hoverAtFrame60: beforeHover };
    await c.key('KeyA', 'a', 65);
  } finally {
    try { c.chrome.kill('SIGKILL'); } catch {}
    try { srv.proc.kill('SIGKILL'); } catch {}
  }
  fs.writeFileSync(path.join(outDir, 'before-main-server.log'), srv.getLogs());

  const g = prepareGapDir();
  const srv2 = startServer('gap', ['--project', g.project, '--store-dir', g.store]);
  const base2 = await srv2.ready;
  const c2 = await openChrome(9552, 'gap');
  try {
    await c2.send('Page.navigate', { url: base2 + '/' });
    await c2.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c2.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c2.wait(`!!document.querySelector('[data-clip-id="clp_gap_a"]') && !!document.querySelector('[data-clip-id="clp_gap_b"]')`, 20000);
    await c2.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 20000);
    await sleep(500);
    const geom2 = await c2.evalJs(`(() => {
      const vp = document.querySelector('[data-testid="timeline-focus-target"]').getBoundingClientRect();
      const zoomText = document.querySelector('.lod-pill')?.textContent ?? '';
      const mm = zoomText.match(/([0-9.]+)px\\/s/);
      const box = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
      return { vp: box(vp), pxPerSec: mm ? Number(mm[1]) : 48, header: 190 };
    })()`);
    const xFor2 = (frame) => geom2.vp.x + geom2.header + (frame / fps) * geom2.pxPerSec;
    const getClip = async (id) => c2.evalJs(`(async () => { const b = await (await fetch('/api/bootstrap')).json(); const c = b.project.timeline.clips.find((x) => x.clip_id === '${id}'); return c ? { start: c.tl_range.start.num, end: c.tl_range.end.num } : null; })()`);
    const initial = { a: await getClip('clp_gap_a'), b: await getClip('clp_gap_b') };
    const tailGapStats = await c2.evalJs(previewStatsExpr(135));
    const tailPng = await fetch(`${base2}/api/preview/frame.png?timeline_frame=135&show_safe_area=false&show_timecode=false&show_subtitles=false`);
    fs.writeFileSync(path.join(outDir, 'before-gap-preview-frame135.png'), Buffer.from(await tailPng.arrayBuffer()));
    const bRect = await c2.evalJs(`(() => { const r = document.querySelector('[data-clip-id="clp_gap_b"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const sx = bRect.x + bRect.w / 2;
    const sy = bRect.y + bRect.h / 2;
    const dx = 30 * (geom2.pxPerSec / fps);
    await c2.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 12; i++) {
      await c2.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sx + (dx * i) / 12, y: sy, button: 'left', buttons: 1 });
      await sleep(30);
    }
    await sleep(120);
    const dragHud = await c2.evalJs(`document.querySelector('[data-testid="timeline-drag-hud"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null`);
    await c2.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sx + dx, y: sy, button: 'left', buttons: 0, clickCount: 1 });
    await c2.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 완료')`, 10000);
    await sleep(300);
    const moved = { a: await getClip('clp_gap_a'), b: await getClip('clp_gap_b') };
    await c2.shot('before-04-gap-move-snaps-back.png', '수정 전: 클립 B를 90f로 이동했지만 연속 트랙 자동 재배치로 60f로 붙어버림');
    verification.steps.gap = {
      initial, dragHud, moved,
      movedExact: moved.a.start === 0 && moved.a.end === 60 && moved.b.start === 90 && moved.b.end === 150,
      tailGapPreviewFrame135: tailGapStats,
      tailGapBlack: tailGapStats.max === 0 && tailGapStats.nonBlackPixels === 0,
    };
  } finally {
    try { c2.chrome.kill('SIGKILL'); } catch {}
    try { srv2.proc.kill('SIGKILL'); } catch {}
  }
  fs.writeFileSync(path.join(outDir, 'before-gap-server.log'), srv2.getLogs());
  fs.writeFileSync(path.join(outDir, 'before-verification.json'), JSON.stringify(verification, null, 2));
  console.log(JSON.stringify(verification.steps, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
