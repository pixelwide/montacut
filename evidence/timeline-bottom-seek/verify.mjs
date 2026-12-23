import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(outDir, '../..');
const cbWork = path.resolve(repoRoot, '../..');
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
  baseCommit: '23ac0f4229e885d2f8bc248959587c3a6a1793ed',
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
  // =========================================================
  // Run A: bottom seek + razor cursor/hover scrub (main project)
  // =========================================================
  const m = prepareMainDir();
  const srv = startServer('main', ['--project', m.project, '--store-dir', m.store]);
  const base = await srv.ready;
  const c = await openChrome(9541, 'main', 1480, 920);
  try {
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c.wait(`!!document.querySelector('[data-clip-id="clp_video"]')`, 20000);
    await c.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 20000);
    await sleep(600);

    const geom = await c.evalJs(`(() => {
      const vp = document.querySelector('[data-testid="timeline-focus-target"]').getBoundingClientRect();
      const bs = document.querySelector('[data-testid="timeline-bottom-space"]').getBoundingClientRect();
      const ruler = document.querySelector('.ruler-lane').getBoundingClientRect();
      const row = document.querySelector('.tl-row[data-track-id="trk_v1"]').getBoundingClientRect();
      const rail = document.querySelector('[data-testid="range-rail-trk_v1"]').getBoundingClientRect();
      const zoomText = document.querySelector('.lod-pill')?.textContent ?? '';
      const m = zoomText.match(/([0-9.]+)px\\/s/);
      const box = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
      return { vp: box(vp), bs: box(bs), ruler: box(ruler), row: box(row), rail: box(rail), pxPerSec: m ? Number(m[1]) : 48, header: 190 };
    })()`);
    const xFor = (frame) => geom.vp.x + geom.header + (frame / fps) * geom.pxPerSec;
    const getPlayhead = async () => Number(await c.evalJs(`(async () => { const b = await (await fetch('/api/bootstrap')).json(); return b.view_state.playhead.num; })()`));
    const waitPlayhead = async (frame) => c.wait(`document.querySelector('.ruler-lane')?.getAttribute('aria-valuenow') === '${frame}'`, 5000);

    await c.shot(`${prefix}-01-main-loaded.png`, '메인 편집기 로드 상태 (수정 후)');

    // ---- 1) bottom empty area click seek ----
    const bottomY = geom.bs.y + geom.bs.height / 2;
    const bottomClicks = [];
    for (const target of [45, 96, 75]) {
      await c.clickAt(xFor(target), bottomY, 'left');
      await waitPlayhead(target);
      const ph = await getPlayhead();
      bottomClicks.push({ target, playhead: ph, exact: ph === target });
    }
    verification.steps.bottomSeekClicks = {
      geometry: {
        viewport: { x: geom.vp.x, y: geom.vp.y, w: geom.vp.width, h: geom.vp.height },
        bottomSpace: { x: geom.bs.x, y: geom.bs.y, w: geom.bs.width, h: geom.bs.height },
        pxPerSec: geom.pxPerSec,
        fps,
      },
      clicks: bottomClicks,
      allExact: bottomClicks.every((r) => r.exact),
    };
    await c.shot(`${prefix}-02-bottom-click-seek-75f.png`, '트랙 아래 빈 영역 클릭 후 플레이헤드 75f 정확 이동');

    // ---- compare ruler / track bottom / bottom space click same target ----
    const compareFrame = 63;
    await c.clickAt(xFor(compareFrame), geom.ruler.y + geom.ruler.height / 2, 'left');
    await waitPlayhead(compareFrame);
    const rulerPh = await getPlayhead();
    await c.clickAt(xFor(compareFrame), geom.rail.y + geom.rail.height / 2, 'left');
    await waitPlayhead(compareFrame);
    const trackBottomPh = await getPlayhead();
    await c.clickAt(xFor(compareFrame), bottomY, 'left');
    await waitPlayhead(compareFrame);
    const bottomPh = await getPlayhead();
    verification.steps.seekPathParity = {
      target: compareFrame,
      ruler: rulerPh,
      trackBottomRail: trackBottomPh,
      bottomSpace: bottomPh,
      allExact: [rulerPh, trackBottomPh, bottomPh].every((v) => v === compareFrame),
    };

    // ---- drag on bottom selects range, does not seek ----
    await c.clickAt(xFor(70), bottomY, 'left');
    await waitPlayhead(70);
    const dragStartX = xFor(30);
    const dragEndX = xFor(60);
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragStartX, y: bottomY, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 6; i++) {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragStartX + ((dragEndX - dragStartX) * i) / 6, y: bottomY, button: 'left', buttons: 1 });
      await sleep(25);
    }
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragEndX, y: bottomY, button: 'left', buttons: 0, clickCount: 1 });
    await c.wait(`!!document.querySelector('[data-testid="range-toolbar"]')`, 5000);
    await sleep(200);
    const afterRangeDrag = {
      playhead: await getPlayhead(),
      rangeStart: await c.evalJs(`document.querySelector('[data-testid="range-start-frame"]')?.textContent?.trim() ?? null`),
      rangeEnd: await c.evalJs(`document.querySelector('[data-testid="range-end-frame"]')?.textContent?.trim() ?? null`),
      rangeToolbar: await c.evalJs(`!!document.querySelector('[data-testid="range-toolbar"]')`),
    };
    await c.shot(`${prefix}-03-bottom-drag-range.png`, '하단 빈 영역 드래그 시 구간 선택(30f~60f) 및 플레이헤드 70f 유지');
    await c.clickSelector('[data-testid="range-clear-btn"]');
    await c.wait(`!document.querySelector('[data-testid="range-toolbar"]')`, 5000);
    verification.steps.bottomDragRange = afterRangeDrag;

    // ---- playing click keeps playback ----
    await c.clickSelector('[data-testid="transport-play-btn"]');
    await c.wait(`document.querySelector('[data-testid="transport-play-btn"]')?.dataset.playing === 'true'`, 5000);
    await sleep(250);
    await c.clickAt(xFor(80), bottomY, 'left');
    await sleep(350);
    const playingState = await c.evalJs(`(async () => {
      const b = await (await fetch('/api/bootstrap')).json();
      const btn = document.querySelector('[data-testid="transport-play-btn"]');
      return { playing: btn?.dataset.playing === 'true', playhead: b.view_state.playhead.num, status: document.querySelector('[data-testid="status-banner"]')?.textContent ?? '' };
    })()`);
    await c.shot(`${prefix}-04-playing-click-keeps-play.png`, '재생 중 하단 클릭: 80f로 이동 후 재생 유지');
    await c.clickSelector('[data-testid="transport-play-btn"]');
    await c.wait(`document.querySelector('[data-testid="transport-play-btn"]')?.dataset.playing === 'false'`, 5000);
    verification.steps.playingClick = { ...playingState, keptPlaying: playingState.playing === true && playingState.playhead >= 80 && !/실패/.test(playingState.status) };

    // ---- 2) razor cursor + hover scrub ----
    await c.clickAt(xFor(30), bottomY, 'left');
    await waitPlayhead(30);
    const originalPlayhead = await getPlayhead();
    await c.key('KeyB', 'b', 66);
    await c.wait(`document.querySelector('[data-testid="timeline-panel"]')?.getAttribute('data-tool-mode') === 'razor'`, 5000);
    const cursorState = await c.evalJs(`(() => {
      const q = (sel) => document.querySelector(sel);
      const cur = (el) => el ? getComputedStyle(el).cursor : null;
      const clip = q('[data-clip-id="clp_video"]');
      const edge = clip?.querySelector('.edge-handle.left');
      const lane = q('.tl-row[data-track-id="trk_v1"] .track-lane');
      const ruler = q('.ruler-lane');
      const rail = q('.range-rail');
      const all = { clip: cur(clip), edge: cur(edge), lane: cur(lane), ruler: cur(ruler), rail: cur(rail) };
      return {
        toolMode: q('[data-testid="timeline-panel"]')?.getAttribute('data-tool-mode'),
        cursors: all,
        allVerticalLine: Object.values(all).every((v) => typeof v === 'string' && v.includes('data:image/svg+xml') && v.includes('col-resize') && v.includes('M12 1v22')),
      };
    })()`);

    const clipRect = await c.evalJs(`(() => { const r = document.querySelector('[data-clip-id="clp_video"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const hoverY = clipRect.y + clipRect.h / 2;
    const hoverFrameState = async (frame) => {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xFor(frame), y: hoverY, button: 'none', buttons: 0 });
      await c.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return i && i.src.includes('timeline_frame=${frame}') && i.complete && i.naturalWidth > 0; })()`, 8000);
      await sleep(120);
      return c.evalJs(`(() => {
        const img = document.querySelector('[data-testid="preview-stage"] img');
        const badge = document.querySelector('[data-testid="drag-preview-badge"]');
        const guide = document.querySelector('[data-testid="razor-guide-line"]');
        const ruler = document.querySelector('.ruler-lane');
        return {
          previewSrc: img?.src ?? '',
          previewFrame: new URL(img?.src ?? 'http://x/').searchParams.get('timeline_frame'),
          badgeText: badge?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
          badgeKind: badge?.dataset.previewKind ?? null,
          guideFrame: guide?.dataset.frame ?? null,
          guideLeft: guide ? Math.round(guide.getBoundingClientRect().left) : null,
          playhead: Number(ruler?.getAttribute('aria-valuenow')),
        };
      })()`);
    };
    const hover60 = await hoverFrameState(60);
    await c.shot(`${prefix}-05-razor-hover-scrub-60f.png`, '면도날 모드: 클립 60f 호버 시 세로 가이드·호버 스크럽 배지·미리보기 60f');
    const hover100 = await hoverFrameState(100);
    await c.shot(`${prefix}-06-razor-hover-scrub-100f.png`, '면도날 모드: 클립 100f로 이동 시 미리보기 100f 스크럽');
    await sleep(550);
    const hoverHeld = await c.evalJs(`(() => {
      const img = document.querySelector('[data-testid="preview-stage"] img');
      const ruler = document.querySelector('.ruler-lane');
      return {
        previewFrame: new URL(img?.src ?? 'http://x/').searchParams.get('timeline_frame'),
        playhead: Number(ruler?.getAttribute('aria-valuenow')),
        badge: document.querySelector('[data-testid="drag-preview-badge"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
      };
    })()`);
    await c.key('KeyA', 'a', 65);
    await c.wait(`document.querySelector('[data-testid="timeline-panel"]')?.getAttribute('data-tool-mode') === 'select'`, 5000);
    await c.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return i && i.src.includes('timeline_frame=${originalPlayhead}'); })()`, 8000);
    await sleep(150);
    const restored = await c.evalJs(`(() => {
      const img = document.querySelector('[data-testid="preview-stage"] img');
      const clip = document.querySelector('[data-clip-id="clp_video"]');
      return {
        previewFrame: new URL(img?.src ?? 'http://x/').searchParams.get('timeline_frame'),
        badgePresent: !!document.querySelector('[data-testid="drag-preview-badge"]'),
        guidePresent: !!document.querySelector('[data-testid="razor-guide-line"]'),
        cursor: clip ? getComputedStyle(clip).cursor : null,
        playhead: Number(document.querySelector('.ruler-lane')?.getAttribute('aria-valuenow')),
      };
    })()`);
    await c.shot(`${prefix}-07-razor-exit-restores-playhead.png`, '선택 모드 복귀(A): 호버 스크럽 해제, 원래 플레이헤드 30f 미리보기 복귀');
    verification.steps.razor = {
      cursor: cursorState,
      hover60,
      hover100,
      hoverHeld,
      restored,
      originalPlayhead,
      pass: cursorState.allVerticalLine
        && hover60.previewFrame === '60' && hover60.badgeKind === 'hover' && hover60.guideFrame === '60' && hover60.playhead === originalPlayhead
        && hover100.previewFrame === '100' && hover100.guideFrame === '100' && hover100.playhead === originalPlayhead
        && hoverHeld.previewFrame === '100' && hoverHeld.playhead === originalPlayhead
        && restored.previewFrame === String(originalPlayhead) && !restored.badgePresent && !restored.guidePresent && restored.cursor === 'grab',
    };
  } finally {
    try { c.chrome.kill('SIGKILL'); } catch {}
    try { srv.proc.kill('SIGKILL'); } catch {}
  }
  fs.writeFileSync(path.join(outDir, `${prefix}-main-server.log`), srv.getLogs());

  // =========================================================
  // Run B: gap move + black preview + save/resume + export
  // =========================================================
  const g = prepareGapDir();
  const srv2 = startServer('gap', ['--project', g.project, '--store-dir', g.store]);
  const base2 = await srv2.ready;
  const c2 = await openChrome(9542, 'gap', 1480, 920);
  try {
    await c2.send('Page.navigate', { url: base2 + '/' });
    await c2.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c2.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c2.wait(`!!document.querySelector('[data-clip-id="clp_gap_a"]') && !!document.querySelector('[data-clip-id="clp_gap_b"]')`, 20000);
    await c2.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 20000);
    await sleep(600);

    const gapGeom = await c2.evalJs(`(() => {
      const vp = document.querySelector('[data-testid="timeline-focus-target"]').getBoundingClientRect();
      const bs = document.querySelector('[data-testid="timeline-bottom-space"]').getBoundingClientRect();
      const zoomText = document.querySelector('.lod-pill')?.textContent ?? '';
      const m = zoomText.match(/([0-9.]+)px\\/s/);
      const box = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
      return { vp: box(vp), bs: box(bs), pxPerSec: m ? Number(m[1]) : 48, header: 190 };
    })()`);
    const xFor2 = (frame) => gapGeom.vp.x + gapGeom.header + (frame / fps) * gapGeom.pxPerSec;
    const getClip = async (id) => c2.evalJs(`(async () => { const b = await (await fetch('/api/bootstrap')).json(); const c = b.project.timeline.clips.find((x) => x.clip_id === '${id}'); return c ? { start: c.tl_range.start.num, end: c.tl_range.end.num } : null; })()`);
    const initialClips = { a: await getClip('clp_gap_a'), b: await getClip('clp_gap_b') };
    await c2.shot(`${prefix}-08-gap-before-contiguous.png`, '이동 전: 클립 A(0-60f) + B(60-120f) 연속 배치');

    // Drag clip B right by 30 frames (60px) -> exact 90..150 with 30f gap [60,90)
    const bRect = await c2.evalJs(`(() => { const r = document.querySelector('[data-clip-id="clp_gap_b"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const sx = bRect.x + bRect.w / 2;
    const sy = bRect.y + bRect.h / 2;
    const dx = 30 * (gapGeom.pxPerSec / fps);
    await c2.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 12; i++) {
      await c2.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sx + (dx * i) / 12, y: sy, button: 'left', buttons: 1 });
      await sleep(30);
    }
    await sleep(120);
    const dragHud = await c2.evalJs(`document.querySelector('[data-testid="timeline-drag-hud"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null`);
    await c2.shot(`${prefix}-09-gap-drag-preview-90f.png`, '클립 B를 90f로 드래그 중 HUD(이동 → 90f)');
    await c2.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sx + dx, y: sy, button: 'left', buttons: 0, clickCount: 1 });
    await c2.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 완료')`, 10000);
    await sleep(350);
    const movedClips = { a: await getClip('clp_gap_a'), b: await getClip('clp_gap_b') };
    await c2.shot(`${prefix}-10-gap-moved-exact-90f.png`, '클립 B 이동 후: A(0-60f), 갭(60-90f), B(90-150f) 위치 그대로 유지');

    // Preview gap black vs clip frames
    await c2.clickAt(xFor2(75), gapGeom.bs.y + gapGeom.bs.height / 2, 'left');
    await c2.wait(`document.querySelector('.ruler-lane')?.getAttribute('aria-valuenow') === '75'`, 5000);
    await c2.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return i && i.src.includes('timeline_frame=75') && i.complete && i.naturalWidth > 0; })()`, 8000);
    await sleep(250);
    const stats75 = await c2.evalJs(previewStatsExpr(75));
    const stats30 = await c2.evalJs(previewStatsExpr(30));
    const stats100 = await c2.evalJs(previewStatsExpr(100));
    const png75 = await fetch(`${base2}/api/preview/frame.png?timeline_frame=75&show_safe_area=false&show_timecode=false&show_subtitles=false`);
    fs.writeFileSync(path.join(outDir, `${prefix}-gap-preview-frame75.png`), Buffer.from(await png75.arrayBuffer()));
    await c2.shot(`${prefix}-11-gap-preview-black-75f.png`, '갭 75f 미리보기: 검은 화면 (A 30f/B 100f는 영상 표시)');

    // Save + resume store + reload
    await c2.clickSelector('[data-testid="toolbar-save-btn"]');
    await c2.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('저장 완료')`, 8000);
    const saveResp = await c2.evalJs(`(async () => (await (await fetch('/api/project/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json()))()`);
    const reopenResp = await c2.evalJs(`(async () => (await (await fetch('/api/project/reopen_store', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json()))()`);
    await c2.send('Page.reload');
    await c2.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c2.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c2.wait(`!!document.querySelector('[data-clip-id="clp_gap_b"]')`, 20000);
    await sleep(600);
    const resumedClips = { a: await getClip('clp_gap_a'), b: await getClip('clp_gap_b') };
    const resumedStats75 = await c2.evalJs(previewStatsExpr(75));
    await c2.shot(`${prefix}-12-gap-resumed-after-save.png`, '저장·저장소 재개·새로고침 후에도 A(0-60f)/갭(60-90f)/B(90-150f) 유지');

    // Export via modal
    await c2.clickSelector('[data-testid="open-export-modal-btn"]');
    await c2.wait(`!!document.querySelector('[data-testid="export-modal"]')`, 10000);
    await sleep(300);
    const setField = async (selector, value) => {
      await c2.evalJs(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        el.value = ${JSON.stringify(String(value))};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await sleep(100);
    };
    const setSelectAt = async (idx, value) => {
      await c2.evalJs(`(() => {
        const el = document.querySelectorAll('[data-testid="export-settings"] select')[${idx}];
        el.value = ${JSON.stringify(String(value))};
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await sleep(100);
    };
    await setSelectAt(0, 'mp4');
    await setSelectAt(1, '16:9');
    await setSelectAt(2, '854');
    await setSelectAt(3, '24');
    await setField('[data-testid="export-settings"] input[type="number"]', '4');
    await c2.evalJs(`(() => { const sel = document.querySelectorAll('[data-testid="export-advanced-qa"] select')[1]; sel.value = 'veryfast'; sel.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(200);
    const t0 = Date.now();
    await c2.evalJs(`document.querySelector('[data-testid="run-local-render-btn"]').click()`);
    await c2.wait(`!!document.querySelector('[data-testid="export-result-card"]')`, 180000);
    const exportMs = Date.now() - t0;
    await sleep(400);
    await c2.shot(`${prefix}-13-gap-export-result.png`, '갭 상태 MP4 출력 성공 결과 카드');
    const outPath = await c2.evalJs(`document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim() ?? null`);

    let exportAnalysis = { outPath, exists: false };
    if (outPath && fs.existsSync(outPath)) {
      const outDirPath = path.dirname(outPath);
      const files = fs.readdirSync(outDirPath).map((f) => ({ name: f, size: fs.statSync(path.join(outDirPath, f)).size }));
      const wavFile = files.filter((f) => f.name.endsWith('.wav')).sort((a, b) => b.size - a.size)[0]?.name ?? null;
      const wavPath = wavFile ? path.join(outDirPath, wavFile) : null;
      const ffprobe = runCmd('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath]);
      let probe = null;
      try { probe = JSON.parse(ffprobe.out); } catch {}
      const v = probe?.streams?.find((s) => s.codec_type === 'video');
      const a = probe?.streams?.find((s) => s.codec_type === 'audio');
      const framePixelStats = (frame) => {
        const r = runCmd('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-i', outPath, '-vf', `select=eq(n\\,${frame}),scale=32:32:flags=area`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], 60000, 'buffer');
        if (!r.ok) return { ok: false, err: String(r.out).slice(0, 200) };
        const buf = Buffer.isBuffer(r.out) ? r.out : Buffer.from(r.out);
        let sum = 0, max = 0;
        for (const b of buf) { sum += b; if (b > max) max = b; }
        return { ok: true, bytes: buf.length, avg: +(sum / Math.max(1, buf.length)).toFixed(3), max };
      };
      const wavGapStats = (() => {
        if (!wavPath || !fs.existsSync(wavPath)) return { ok: false, reason: 'wav not found' };
        const buf = fs.readFileSync(wavPath);
        const sr = 48000, ch = 2, bytesPerSample = 2;
        const dataStart = buf.indexOf(Buffer.from('data')) + 8;
        const sampleOffset = (frame) => dataStart + frame * (sr / fps) * ch * bytesPerSample;
        const analyze = (startFrame, endFrame) => {
          const start = sampleOffset(startFrame);
          const end = Math.min(buf.length, sampleOffset(endFrame));
          let max = 0, sum = 0, count = 0;
          for (let i = start; i + 1 < end; i += 2) {
            const v = Math.abs(buf.readInt16LE(i));
            if (v > max) max = v;
            sum += v; count += 1;
          }
          return { startFrame, endFrame, maxAbsSample: max, avgAbsSample: +(sum / Math.max(1, count)).toFixed(3), samples: count };
        };
        return { ok: true, wavPath, wavSize: buf.length, dataStart, gap: analyze(60, 90), clipA: analyze(10, 50), clipB: analyze(95, 140) };
      })();
      const mp4GapAudio = (() => {
        const r = runCmd('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-ss', String(60 / fps + 0.02), '-t', String(30 / fps - 0.04), '-i', outPath, '-vn', '-f', 's16le', '-ac', '1', '-ar', '48000', '-'], 60000, 'buffer');
        if (!r.ok) return { ok: false };
        const buf = Buffer.isBuffer(r.out) ? r.out : Buffer.from(r.out);
        let max = 0, sum = 0, count = 0;
        for (let i = 0; i + 1 < buf.length; i += 2) {
          const v = Math.abs(buf.readInt16LE(i));
          if (v > max) max = v;
          sum += v; count += 1;
        }
        return { ok: true, maxAbsSample: max, avgAbsSample: +(sum / Math.max(1, count)).toFixed(3), samples: count };
      })();
      exportAnalysis = {
        outPath,
        exists: true,
        size: fs.statSync(outPath).size,
        sha256: sha256(outPath),
        ffprobeOk: ffprobe.ok,
        width: v?.width, height: v?.height, fps: v?.r_frame_rate, nb_frames: v?.nb_frames,
        audioCodec: a?.codec_name, audioRate: a?.sample_rate, audioChannels: a?.channels,
        decode: runCmd('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-i', outPath, '-f', 'null', '-'], 60000).ok,
        frames: { f30: framePixelStats(30), f75_gap: framePixelStats(75), f100: framePixelStats(100) },
        wav: wavGapStats,
        mp4GapAudio,
        files,
        wallMs: exportMs,
      };
    }

    verification.steps.gap = {
      initialClips,
      movedClips,
      dragHud,
      moveExact: movedClips.a.start === 0 && movedClips.a.end === 60 && movedClips.b.start === 90 && movedClips.b.end === 150,
      preview: { f30: stats30, f75_gap: stats75, f100: stats100 },
      previewGapBlack: stats75.max === 0 && stats75.nonBlackPixels === 0 && stats30.nonBlackPixels > 0 && stats100.nonBlackPixels > 0,
      saveResp,
      reopenResp,
      resumedClips,
      resumeExact: resumedClips.a.start === 0 && resumedClips.b.start === 90 && resumedClips.b.end === 150,
      resumedPreviewGapBlack: resumedStats75.max === 0 && resumedStats75.nonBlackPixels === 0,
      export: exportAnalysis,
    };
  } finally {
    try { c2.chrome.kill('SIGKILL'); } catch {}
    try { srv2.proc.kill('SIGKILL'); } catch {}
  }
  fs.writeFileSync(path.join(outDir, `${prefix}-gap-server.log`), srv2.getLogs());

  fs.writeFileSync(path.join(outDir, `${prefix}-verification.json`), JSON.stringify(verification, null, 2));
  console.log(JSON.stringify(verification.steps, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
