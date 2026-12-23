import { spawn, spawnSync, execFileSync } from 'node:child_process';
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
const srcEmptyProject = path.join(cbWork, 'monta-integrated-complete/project-import.json');
const runRoot = path.join(outDir, 'run');
fs.rmSync(runRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
fs.mkdirSync(runRoot, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
  MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  MONTACUT_RUNTIME_CACHE: '/Volumes/montacut-vol/montacut-runtime-cache-astra41',
  MONTACUT_U05_CACHE: '/Volumes/montacut-vol/u05-cache-astra41',
  CARGO_TARGET_DIR: '/Volumes/montacut-vol/cargo-target',
};

function runCmd(cmd, args, timeout = 30000) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, status: 0, out };
  } catch (e) {
    return { ok: false, status: e.status ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const sha256 = (file) => runCmd('/usr/bin/shasum', ['-a', '256', file]).out.trim().split(/\s+/)[0];
function runCmdMerged(cmd, args, timeout = 30000) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout });
  return { ok: r.status === 0, status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}
function imageMeanLuma(file, cropRect = null) {
  const args = ['-v', 'error', '-i', file];
  if (cropRect) {
    const x = Math.max(0, Math.floor(cropRect.x));
    const y = Math.max(0, Math.floor(cropRect.y));
    const w = Math.max(1, Math.floor(cropRect.width));
    const h = Math.max(1, Math.floor(cropRect.height));
    args.push('-vf', `crop=${w}:${h}:${x}:${y},scale=64:36,format=gray`);
  } else {
    args.push('-vf', 'scale=64:36,format=gray');
  }
  args.push('-f', 'rawvideo', '-');
  try {
    const out = execFileSync('/opt/homebrew/bin/ffmpeg', args, { timeout: 15000, maxBuffer: 1024 * 1024 });
    let sum = 0;
    for (const b of out) sum += b;
    return +(sum / out.length).toFixed(2);
  } catch (e) {
    return null;
  }
}
const commit = runCmd('git', ['-C', repoRoot, 'rev-parse', 'HEAD']).out.trim();
const binarySha = sha256(bin);
const webIndexSha = sha256(path.join(repoRoot, 'dist/web/index.html'));

const verification = {
  generatedAt: new Date().toISOString(),
  baseCommit: 'f1cf3952d4e688fc80e7bf4f8652d372fe4ca49b',
  build: {
    gitCommit: commit,
    binaryPath: bin,
    binarySha256: binarySha,
    webIndexSha256: webIndexSha,
  },
  language: { default: 'ko', note: 'f1cf395 기준본은 언어 선택 통합(c224644a) 이전이므로 UI/문서 언어는 한국어(ko) 고정' },
  defaultViewport: { width: 1480, height: 920 },
  steps: {},
  shots: [],
};

let activeChrome = null;
function recordShot(name, note, viewport) {
  const file = path.join(outDir, name);
  const stat = fs.existsSync(file) ? fs.statSync(file) : null;
  verification.shots.push({
    file: name,
    path: path.relative(repoRoot, file),
    bytes: stat?.size ?? 0,
    sha256: stat ? sha256(file) : null,
    viewport: viewport ? { width: viewport.width, height: viewport.height } : null,
    language: 'ko',
    buildCommit: commit,
    binarySha256: binarySha,
    webIndexSha256: webIndexSha,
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
    '--dist-dir', path.join(repoRoot, 'dist/web'),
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
  const rightClickSelector = async (selector) => {
    const rect = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + Math.min(r.width / 2, 120), y: r.y + r.height / 2 };
    })()`);
    if (!rect) throw new Error(`rightClickSelector missing ${selector}`);
    await clickAt(rect.x, rect.y, 'right');
    return rect;
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await setViewport(width, height);
  const handle = { chrome, send, on, evalJs, shot, cropShot, wait, setViewport, clickAt, clickSelector, rightClickSelector, viewport: () => viewport };
  activeChrome = handle;
  return handle;
}

const previewStatsExpr = `(() => {
  const img = document.querySelector('[data-testid="preview-stage"] img');
  let meanLuma = null;
  let lumaError = null;
  if (img && img.complete && img.naturalWidth > 0) {
    try {
      const cvs = document.createElement('canvas');
      cvs.width = 64; cvs.height = 36;
      const ctx = cvs.getContext('2d');
      ctx.drawImage(img, 0, 0, cvs.width, cvs.height);
      const d = ctx.getImageData(0, 0, cvs.width, cvs.height).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      meanLuma = +(sum / (d.length / 4)).toFixed(2);
    } catch (e) { lumaError = String(e); }
  }
  return {
    at: Date.now(),
    previewSrc: img?.getAttribute('src') ?? null,
    previewLoaded: !!(img && img.complete && img.naturalWidth > 0),
    previewMeanLuma: meanLuma,
    lumaError,
    status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim() ?? null,
    playhead: document.querySelector('[data-testid="viewer-panel"] .badge.tc')?.textContent?.trim() ?? null,
    playing: document.querySelector('[data-testid="viewer-panel"] .transport-btns button.primary')?.getAttribute('data-playing') ?? null,
    clipCount: document.querySelectorAll('[data-clip-id]').length,
  };
})()`;

function prepareMainDir() {
  const dir = path.join(runRoot, 'main');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(srcMediaRoot, path.join(dir, 'media'), { recursive: true });
  fs.copyFileSync(srcMainProject, path.join(dir, 'project.json'));
  return {
    dir,
    project: path.join(dir, 'project.json'),
    store: path.join(dir, 'store'),
    outRenders: path.join(dir, 'out', 'renders'),
  };
}

function prepareEmptyDir() {
  const dir = path.join(runRoot, 'empty');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(srcMediaRoot, path.join(dir, 'media'), { recursive: true });
  fs.copyFileSync(srcEmptyProject, path.join(dir, 'project.json'));
  return { dir, project: path.join(dir, 'project.json') };
}

async function mainScene() {
  const m = prepareMainDir();
  const { proc, ready, getLogs } = startServer('main', ['--project', m.project, '--store-dir', m.store]);
  const base = await ready;
  const c = await openChrome(9601, 'main', 1480, 920);
  try {
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c.wait(`document.querySelectorAll('[data-testid="asset-card"]').length === 32`, 20000);
    await c.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 20000);
    await sleep(700);
    await c.shot('b00-main-initial-1480x920.png', '초기 메인 편집기 (1480x920, ko)');
    verification.steps.initial = await c.evalJs(`(async () => {
      const boot = await (await fetch('/api/bootstrap')).json();
      return {
        docLang: document.documentElement.lang,
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        rev: boot.project.current_rev,
        assets: boot.project.assets.length,
        clips: boot.project.timeline.clips.length,
        stateHash: boot.hashes?.state_hash,
      };
    })()`);

    // ---------------- B-03 이동 후 프리뷰 블랙아웃 (연속 프레임) ----------------
    const b03 = { before: [], move: [], playback: [] };
    const previewRectB03 = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="preview-stage"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    // Seek to frame 24 so the pre-move frame shows actual clip content (clip starts at 12f).
    const seekPoint = await c.evalJs(`(() => {
      const clipEl = document.querySelector('[data-clip-id="clp_video"]');
      const cr = clipEl.getBoundingClientRect();
      const lane = document.querySelector('.ruler-lane').getBoundingClientRect();
      return { x: cr.x + cr.width * (24 - 12) / (130 - 12), y: lane.y + lane.height / 2 };
    })()`);
    await c.clickAt(seekPoint.x, seekPoint.y, 'left');
    await sleep(400);
    for (let i = 0; i < 3; i++) {
      const name = `b03-01-before-move-${String(i).padStart(2, '0')}.png`;
      await c.shot(name, `B-03 이동 전 연속 프레임 ${i + 1}/3 (프레임 24)`, previewRectB03);
      const st = await c.evalJs(previewStatsExpr);
      st.screenshotPreviewLuma = imageMeanLuma(path.join(outDir, name), previewRectB03);
      b03.before.push(st);
      await sleep(120);
    }
    const revBeforeMove = await c.evalJs(`(async () => (await (await fetch('/api/bootstrap')).json()).project.current_rev)()`);
    const revAfterMove = revBeforeMove + 1;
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
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sx - 24, y: sy, button: 'left', buttons: 0, clickCount: 1 });
    // Capture consecutive frames from immediately after release through preview reload.
    for (let i = 0; i < 12; i++) {
      const name = `b03-02-after-move-${String(i).padStart(2, '0')}.png`;
      await c.shot(name, `B-03 이동 직후 연속 프레임 ${i + 1}/12`, previewRectB03);
      const st = await c.evalJs(previewStatsExpr);
      st.screenshotPreviewLuma = imageMeanLuma(path.join(outDir, name), previewRectB03);
      b03.move.push(st);
      await sleep(100);
    }
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 rev=${revAfterMove}')`, 10000);
    await c.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.getAttribute('src')?.includes('rev=') && i.getAttribute('src')?.includes('%3A${revAfterMove}') && i.complete && i.naturalWidth > 0); })()`, 10000);
    // Playback resume after move.
    const playRect = await c.evalJs(`(() => {
      const el = document.querySelector('[data-testid="viewer-panel"] .transport-btns button.primary');
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await c.clickAt(playRect.x, playRect.y, 'left');
    for (let i = 0; i < 7; i++) {
      await sleep(140);
      const name = `b03-03-play-resume-${String(i).padStart(2, '0')}.png`;
      await c.shot(name, `B-03 이동 후 재생 재개 연속 프레임 ${i + 1}/7`, previewRectB03);
      const st = await c.evalJs(previewStatsExpr);
      st.screenshotPreviewLuma = imageMeanLuma(path.join(outDir, name), previewRectB03);
      b03.playback.push(st);
    }
    await c.evalJs(`document.querySelector('[data-testid="viewer-panel"] .transport-btns button.primary')?.click()`);
    await sleep(250);
    b03.revBeforeMove = revBeforeMove;
    b03.revAfterMove = revAfterMove;
    b03.clipLeftAfterMove = await c.evalJs(`document.querySelector('[data-clip-id="clp_video"]')?.style.left ?? null`);
    b03.allScreensNonBlack = [...b03.before, ...b03.move, ...b03.playback].every((f) => f.screenshotPreviewLuma !== null && f.screenshotPreviewLuma > 20);
    b03.allMoveFramesDomLoaded = b03.move.every((f) => f.previewLoaded && f.previewMeanLuma !== null && f.previewMeanLuma > 20);
    b03.minScreenshotLuma = Math.min(...[...b03.before, ...b03.move, ...b03.playback].map((f) => f.screenshotPreviewLuma ?? 0));
    b03.minDomLuma = Math.min(...[...b03.before, ...b03.move, ...b03.playback].map((f) => f.previewMeanLuma ?? 0));
    b03.playbackAdvanced = b03.playback.length > 1 && b03.playback[0].playhead !== b03.playback[b03.playback.length - 1].playhead;
    verification.steps.b03 = b03;

    // ---------------- B-02 교체 버튼 충돌 + 실제 클릭 결과 ----------------
    await c.evalJs(`document.querySelector('[data-testid="source-asset-select"]').value = 'ast_v_01'; document.querySelector('[data-testid="source-asset-select"]').dispatchEvent(new Event('change', { bubbles: true }))`);
    await sleep(300);
    const area = await c.evalJs(`(() => {
      const mb = document.querySelector('[data-testid="media-bin"]').getBoundingClientRect();
      const rh = document.querySelector('[data-testid="range-hint"]').getBoundingClientRect();
      const si = document.querySelector('[data-testid="media-bin"] .source-inspector').getBoundingClientRect();
      const inv = document.querySelector('[data-testid="inspector-replace-btn"]')?.getBoundingClientRect();
      return {
        mediaBin: { x: mb.x, y: mb.y, width: mb.width, height: mb.height, bottom: mb.bottom },
        rangeHint: { x: rh.x, y: rh.y, width: rh.width, height: rh.height },
        sourceInspector: { x: si.x, y: si.y, width: si.width, height: si.height, bottom: si.bottom },
        inspectorBtn: inv ? { x: inv.x, y: inv.y, width: inv.width, height: inv.height } : null,
      };
    })()`);
    await c.shot('b02-01-replace-area-full-1480x920.png', 'B-02 교체 버튼 주변 전체 영역 (전체 화면)');
    await c.cropShot('b02-02-timeline-range-hint-crop.png', { x: area.rangeHint.x - 80, y: area.rangeHint.y - 60, width: area.rangeHint.width + 160, height: area.rangeHint.height + 140 }, 'B-02 타임라인 안내 문구/교체 충돌 영역');
    await c.cropShot('b02-03-source-inspector-crop.png', { x: area.sourceInspector.x - 8, y: area.sourceInspector.y - 8, width: area.sourceInspector.width + 16, height: area.sourceInspector.height + 24 }, 'B-02 소스 인스펙터 교체 버튼 영역');
    await c.cropShot('b02-03b-inspector-replace-crop.png', area.inspectorBtn ? { x: area.inspectorBtn.x - 40, y: area.inspectorBtn.y - 30, width: area.inspectorBtn.width + 80, height: area.inspectorBtn.height + 60 } : area.sourceInspector, 'B-02 인스펙터 교체 버튼 영역');
    verification.steps.b02 = await c.evalJs(`(() => {
      const mb = document.querySelector('[data-testid="media-bin"]')?.getBoundingClientRect();
      const si = document.querySelector('[data-testid="media-bin"] .source-inspector')?.getBoundingClientRect();
      const rh = document.querySelector('[data-testid="range-hint"]')?.getBoundingClientRect();
      const mid = rh ? document.elementFromPoint(rh.left + rh.width / 2, rh.top + rh.height / 2) : null;
      const inv = document.querySelector('[data-testid="inspector-replace-btn"]');
      return {
        floatingReplaceButton: !!document.querySelector('[data-testid="replace-selected-btn"]'),
        sourceContained: !!(mb && si && si.bottom <= mb.bottom + 1),
        rangeHintTopElement: mid ? { tag: mid.tagName, testid: mid.getAttribute('data-testid'), text: (mid.textContent || '').trim().slice(0, 80) } : null,
        inspectorReplaceBtnPresent: !!inv,
        inspectorReplaceBtnDisabled: inv?.disabled ?? null,
        inspectorReplaceBtnText: inv?.textContent?.trim() ?? null,
      };
    })()`);

    // Real right-click context menu on clp_video -> real click replace item.
    await c.rightClickSelector('[data-clip-id="clp_video"]');
    await c.wait(`!!document.querySelector('[data-testid="timeline-replace-menu-item"]')`, 5000);
    await sleep(200);
    await c.shot('b02-04-context-menu-open-1480x920.png', 'B-02 클립 우클릭 컨텍스트 메뉴 (교체 항목)');
    const revAfterContextReplace = revAfterMove + 1;
    await c.clickSelector('[data-testid="timeline-replace-menu-item"]');
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 rev=${revAfterContextReplace}')`, 10000);
    await sleep(400);
    await c.shot('b02-05-after-context-replace-click-1480x920.png', 'B-02 컨텍스트 메뉴 교체 실제 클릭 결과');
    verification.steps.b02.contextReplace = await c.evalJs(`(async () => {
      const boot = await (await fetch('/api/bootstrap')).json();
      const replaced = boot.project.timeline.clips.find((cl) => cl.asset_id === 'ast_v_01');
      const clip = replaced ? document.querySelector('[data-clip-id="' + replaced.clip_id + '"]') : null;
      return {
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        rev: boot.project.current_rev,
        replacedClipId: replaced?.clip_id ?? null,
        clipAssetId: replaced?.asset_id ?? null,
        clipAsset: clip?.innerText?.replace(/\\s+/g, ' ').trim().slice(0, 120) ?? null,
        previewLoaded: (() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })(),
      };
    })()`);
    const replacedClipId = verification.steps.b02.contextReplace.replacedClipId;

    // Inspector replace button real click back to ast_v_00.
    // After context replace the new clip is not auto-selected, so select it with a real click first.
    await c.clickSelector('[data-clip-id="' + replacedClipId + '"]');
    await sleep(250);
    await c.evalJs(`document.querySelector('[data-testid="source-asset-select"]').value = 'ast_v_00'; document.querySelector('[data-testid="source-asset-select"]').dispatchEvent(new Event('change', { bubbles: true }))`);
    await sleep(300);
    verification.steps.b02.inspectorBeforeClick = await c.evalJs(`(() => ({
      inspectorBtnDisabled: document.querySelector('[data-testid="inspector-replace-btn"]')?.disabled ?? null,
      selectedClipText: document.querySelector('[data-testid="inspector-panel"]')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 140) ?? null,
    }))()`);
    await c.clickSelector('[data-testid="inspector-replace-btn"]');
    const revAfterInspectorReplace = revAfterContextReplace + 1;
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 rev=${revAfterInspectorReplace}')`, 10000);
    await sleep(400);
    await c.shot('b02-06-after-inspector-replace-click-1480x920.png', 'B-02 인스펙터 교체 버튼 실제 클릭 결과');
    verification.steps.b02.inspectorReplace = await c.evalJs(`(async () => {
      const boot = await (await fetch('/api/bootstrap')).json();
      const replaced = boot.project.timeline.clips.find((cl) => cl.asset_id === 'ast_v_00');
      const clip = replaced ? document.querySelector('[data-clip-id="' + replaced.clip_id + '"]') : null;
      return {
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        rev: boot.project.current_rev,
        replacedClipId: replaced?.clip_id ?? null,
        clipAssetId: replaced?.asset_id ?? null,
        clipAsset: clip?.innerText?.replace(/\\s+/g, ' ').trim().slice(0, 120) ?? null,
        previewLoaded: (() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })(),
      };
    })()`);

    // ---------------- B-05 normal project output state ----------------
    await c.shot('b05-01-normal-output-state-1480x920.png', 'B-05 정상 프로젝트 출력 버튼/배지 상태');
    const headerRect = await c.evalJs(`(() => { const r = document.querySelector('.topbar')?.getBoundingClientRect() || document.querySelector('.brand-group')?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`);
    if (headerRect) await c.cropShot('b05-01b-normal-header-crop.png', headerRect, 'B-05 정상 프로젝트 헤더/출력 버튼 영역');
    verification.steps.b05 = { normal: await c.evalJs(`(() => {
      const outBtn = document.querySelector('[data-testid="open-export-modal-btn"]');
      return {
        headerEmptyPill: !!document.querySelector('[data-testid="export-empty-pill"]'),
        headerEmptyPillText: document.querySelector('[data-testid="export-empty-pill"]')?.textContent?.trim() ?? null,
        headerOkPillText: document.querySelector('.pill.ok')?.textContent?.trim() ?? null,
        headerBlockedBtn: !!document.querySelector('[data-testid="export-blocked-btn"]'),
        outputBtnText: outBtn?.textContent?.trim() ?? null,
        outputBtnDisabled: outBtn?.disabled ?? null,
        inspectorGate: document.querySelector('[data-testid="pre-render-gate"]')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 120) ?? null,
        clips: document.querySelectorAll('[data-clip-id]').length,
      };
    })()`) };

    // ---------------- B-04 출력 모달 (전체/최소 창/진행·완료·오류) ----------------
    await c.clickSelector('[data-testid="open-export-modal-btn"]');
    await c.wait(`!!document.querySelector('[data-testid="export-modal"]')`, 10000);
    await sleep(350);
    await c.shot('b04-01-modal-idle-1480x920.png', 'B-04 출력 모달 전체 (1480x920, idle)');
    const modalRect = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="export-modal"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await c.cropShot('b04-01b-modal-idle-crop.png', modalRect, 'B-04 출력 모달 크롭 (idle)');
    verification.steps.b04 = { idle1480: await c.evalJs(`(() => {
      const modal = document.querySelector('[data-testid="export-modal"]');
      const body = document.querySelector('[data-testid="export-modal-body"]');
      const footer = document.querySelector('[data-testid="export-modal-footer"]');
      const qa = document.querySelector('[data-testid="export-advanced-qa"]');
      const mr = modal.getBoundingClientRect();
      const br = body.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      return {
        viewport: { w: innerWidth, h: innerHeight },
        modalRect: { x: Math.round(mr.x), y: Math.round(mr.y), w: Math.round(mr.width), h: Math.round(mr.height), bottom: Math.round(mr.bottom) },
        withinViewport: mr.x >= 0 && mr.y >= 0 && mr.right <= innerWidth && mr.bottom <= innerHeight,
        bodyRect: { h: Math.round(br.height), scrollH: body.scrollHeight, clientH: body.clientHeight },
        footerRect: { y: Math.round(fr.y), h: Math.round(fr.height), bottom: Math.round(fr.bottom) },
        advancedQaOpenByDefault: qa?.open ?? null,
        qaHeight: qa ? Math.round(qa.getBoundingClientRect().height) : null,
        stateBadge: document.querySelector('[data-testid="export-state-badge"]')?.textContent?.trim(),
        state: modal?.getAttribute('data-render-state'),
        fpsValue: document.querySelector('[data-testid="export-fps-select"]')?.value,
        settingsSummary: document.querySelector('[data-testid="export-settings-summary"]')?.textContent?.replace(/\\s+/g, ' ').trim(),
      };
    })()`) };
    await c.evalJs(`document.querySelector('[data-testid="export-advanced-qa"] summary')?.click()`);
    await sleep(200);
    await c.shot('b04-02-modal-qa-expanded-1480x920.png', 'B-04 고급 QA 펼친 상태');
    await c.evalJs(`document.querySelector('[data-testid="export-advanced-qa"] summary')?.click()`);
    await sleep(150);

    const setField = async (selector, value) => {
      await c.evalJs(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('missing ' + ${JSON.stringify(selector)});
        el.value = ${JSON.stringify(String(value))};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await sleep(120);
    };
    const setSelectAt = async (idx, value) => {
      await c.evalJs(`(() => {
        const el = document.querySelectorAll('[data-testid="export-settings"] select')[${idx}];
        el.value = ${JSON.stringify(String(value))};
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await sleep(120);
    };
    const outInputSel = '[data-testid="export-modal-body"] input[type="text"]';
    // Error screen via invalid out dir.
    await setField(outInputSel, '/tmp/montacut-astra41-not-allowed-out');
    await c.clickSelector('[data-testid="run-local-render-btn"]');
    await c.wait(`!!document.querySelector('[data-testid="export-failure-card"]')`, 20000);
    await sleep(250);
    await c.shot('b04-03-error-1480x920.png', 'B-04 출력 오류 화면');
    verification.steps.b04.error = await c.evalJs(`(() => ({
      state: document.querySelector('[data-testid="export-modal"]')?.getAttribute('data-render-state'),
      badge: document.querySelector('[data-testid="export-state-badge"]')?.textContent?.trim(),
      cardText: document.querySelector('[data-testid="export-failure-card"]')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 260),
      retryBtn: document.querySelector('[data-testid="export-retry-btn"]')?.textContent?.trim(),
    }))()`);

    // Valid out dir -> retry -> capture running -> wait success.
    await setField(outInputSel, m.outRenders);
    await setSelectAt(0, 'mp4');
    await setSelectAt(1, '9:16');
    await setSelectAt(2, '1280');
    await setSelectAt(3, '24');
    await setField('[data-testid="export-settings"] input[type="number"]', '8');
    await c.evalJs(`(() => {
      const sel = document.querySelectorAll('[data-testid="export-advanced-qa"] select')[1];
      if (sel) { sel.value = 'veryfast'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    })()`);
    await sleep(200);
    const t0 = Date.now();
    await c.clickSelector('[data-testid="export-retry-btn"]');
    await c.wait(`!!document.querySelector('[data-testid="export-progress"]')`, 5000);
    await sleep(120);
    await c.shot('b04-04-running-1480x920.png', 'B-04 출력 진행 중 화면');
    verification.steps.b04.running = await c.evalJs(`(() => ({
      state: document.querySelector('[data-testid="export-modal"]')?.getAttribute('data-render-state'),
      badge: document.querySelector('[data-testid="export-state-badge"]')?.textContent?.trim(),
      progressText: document.querySelector('[data-testid="export-progress"]')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 220),
      cancelBtn: document.querySelector('[data-testid="export-cancel-btn"]')?.textContent?.trim(),
    }))()`);
    await c.wait(`!!document.querySelector('[data-testid="export-result-card"]')`, 180000);
    const elapsed = Date.now() - t0;
    await sleep(350);
    await c.shot('b04-05-success-1480x920.png', 'B-04 출력 완료/결과 화면 (1480x920)');
    const resultRect = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="export-result-card"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await c.cropShot('b04-05b-result-crop-1480x920.png', resultRect, 'B-04 결과 카드 크롭 (1480x920)');
    verification.steps.b04.success1480 = await c.evalJs(`(() => {
      const card = document.querySelector('[data-testid="export-result-card"]');
      const modal = document.querySelector('[data-testid="export-modal"]');
      const body = document.querySelector('[data-testid="export-modal-body"]');
      const footer = document.querySelector('[data-testid="export-modal-footer"]');
      const cr = card.getBoundingClientRect();
      const mr = modal.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      const qa = document.querySelector('[data-testid="export-result-qa-details"]');
      const btn = (id) => {
        const el = document.querySelector('[data-testid="' + id + '"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { text: el.textContent.trim(), visible: r.width > 0 && r.height > 0, inViewport: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth };
      };
      return {
        state: modal.getAttribute('data-render-state'),
        title: card.querySelector('.result-title')?.textContent?.trim(),
        outputPath: document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim(),
        resultCardInViewport: cr.top >= 0 && cr.bottom <= innerHeight,
        resultCardBottomVsFooter: Math.round(cr.bottom) + ' <= ' + Math.round(fr.top),
        modalInViewport: mr.top >= 0 && mr.bottom <= innerHeight,
        bodyScrollable: body.scrollHeight > body.clientHeight + 1,
        bodyMetrics: { scrollH: body.scrollHeight, clientH: body.clientHeight, scrollTop: body.scrollTop, cardTop: Math.round(cr.top), cardBottom: Math.round(cr.bottom), footerTop: Math.round(fr.top) },
        qaClosedByDefault: qa ? !qa.open : null,
        qaVisibleHeight: qa ? Math.round(qa.getBoundingClientRect().height) : null,
        buttons: { play: btn('export-result-play-btn'), reveal: btn('export-result-reveal-btn'), copy: btn('export-result-copy-btn') },
        checkRows: [...document.querySelectorAll('[data-testid="export-check-summary"] .check-row')].map((r) => r.getAttribute('data-check-key') + ':' + r.getAttribute('data-check-status')),
      };
    })()`);
    verification.steps.b04.success1480.wallMs = elapsed;
    await c.evalJs(`document.querySelector('[data-testid="export-result-qa-details"] summary')?.click()`);
    await sleep(200);
    await c.shot('b04-06-success-qa-expanded-1480x920.png', 'B-04 결과 QA 상세 펼침');
    await c.evalJs(`document.querySelector('[data-testid="export-result-qa-details"] summary')?.click()`);
    await sleep(150);

    // Minimum supported window size (900x700, p13/p20 레이아웃 회귀 기준) — success state.
    await c.setViewport(900, 700);
    await sleep(350);
    await c.shot('b04-07-success-min-900x700.png', 'B-04 출력 완료 화면 @ 최소 지원 창 크기 900x700');
    verification.steps.b04.success900 = await c.evalJs(`(() => {
      const card = document.querySelector('[data-testid="export-result-card"]');
      const modal = document.querySelector('[data-testid="export-modal"]');
      const body = document.querySelector('[data-testid="export-modal-body"]');
      const footer = document.querySelector('[data-testid="export-modal-footer"]');
      const cr = card.getBoundingClientRect();
      const mr = modal.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      const btn = (id) => {
        const el = document.querySelector('[data-testid="' + id + '"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { visible: r.width > 0 && r.height > 0, inViewport: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth };
      };
      return {
        viewport: { w: innerWidth, h: innerHeight },
        modalRect: { x: Math.round(mr.x), y: Math.round(mr.y), w: Math.round(mr.width), h: Math.round(mr.height), bottom: Math.round(mr.bottom) },
        modalInViewport: mr.top >= 0 && mr.bottom <= innerHeight && mr.left >= 0 && mr.right <= innerWidth,
        cardRect: { top: Math.round(cr.top), bottom: Math.round(cr.bottom) },
        cardFullyVisibleWithoutScroll: cr.top >= 0 && cr.bottom <= innerHeight,
        cardBottomVsFooter: Math.round(cr.bottom) + ' <= ' + Math.round(fr.top),
        bodyScrollable: body.scrollHeight > body.clientHeight + 1,
        bodyMetrics: { scrollH: body.scrollHeight, clientH: body.clientHeight, scrollTop: body.scrollTop },
        footerRect: { y: Math.round(fr.y), bottom: Math.round(fr.bottom) },
        buttons: { play: btn('export-result-play-btn'), reveal: btn('export-result-reveal-btn'), copy: btn('export-result-copy-btn') },
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth,
      };
    })()`);

    const modalRectMinSuccess = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="export-modal"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await c.cropShot('b04-07b-success-min-900x700-crop.png', modalRectMinSuccess, 'B-04 출력 완료 모달 크롭 @ 900x700');
    // Return to idle via the result card's "설정 변경" button, then capture idle modal at min size.
    await c.clickSelector('[data-testid="export-change-settings-btn"]');
    await c.wait(`document.querySelector('[data-testid="export-modal"]')?.getAttribute('data-render-state') === 'idle'`, 5000);
    await sleep(300);
    await c.shot('b04-08-idle-min-900x700.png', 'B-04 출력 모달 idle @ 최소 지원 창 크기 900x700');
    const modalRectMin = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="export-modal"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await c.cropShot('b04-08b-idle-min-900x700-crop.png', modalRectMin, 'B-04 출력 모달 idle 크롭 @ 900x700');
    verification.steps.b04.idle900 = await c.evalJs(`(() => {
      const modal = document.querySelector('[data-testid="export-modal"]');
      const body = document.querySelector('[data-testid="export-modal-body"]');
      const footer = document.querySelector('[data-testid="export-modal-footer"]');
      const mr = modal.getBoundingClientRect();
      const br = body.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      return {
        viewport: { w: innerWidth, h: innerHeight },
        modalRect: { x: Math.round(mr.x), y: Math.round(mr.y), w: Math.round(mr.width), h: Math.round(mr.height), bottom: Math.round(mr.bottom) },
        modalInViewport: mr.top >= 0 && mr.bottom <= innerHeight && mr.left >= 0 && mr.right <= innerWidth,
        bodyRect: { h: Math.round(br.height), scrollH: body.scrollHeight, clientH: body.clientHeight },
        footerRect: { y: Math.round(fr.y), h: Math.round(fr.height), bottom: Math.round(fr.bottom) },
        footerInViewport: fr.bottom <= innerHeight,
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth,
      };
    })()`);
    await c.clickSelector('[data-testid="export-modal"] .close-btn');
    await c.wait(`!document.querySelector('[data-testid="export-modal"]')`, 5000);
    await c.setViewport(1480, 920);
    await sleep(250);

    // Output file verification.
    const outPath = verification.steps.b04.success1480.outputPath;
    verification.steps.b04.outputFile = { path: outPath, exists: fs.existsSync(outPath), size: fs.existsSync(outPath) ? fs.statSync(outPath).size : 0 };
    if (outPath && fs.existsSync(outPath)) {
      const ffprobe = runCmd('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath]);
      let probe = null;
      try { probe = JSON.parse(ffprobe.out); } catch {}
      const v = probe?.streams?.find((s) => s.codec_type === 'video');
      const a = probe?.streams?.find((s) => s.codec_type === 'audio');
      verification.steps.b04.outputFile.ffprobeOk = ffprobe.ok;
      verification.steps.b04.outputFile.summary = {
        format: probe?.format?.format_name,
        width: v?.width,
        height: v?.height,
        fps: v?.r_frame_rate,
        nb_frames: v?.nb_frames,
        duration: probe?.format?.duration,
        video_codec: v?.codec_name,
        audio_codec: a?.codec_name,
        audio_rate: a?.sample_rate,
        audio_channels: a?.channels,
      };
      verification.steps.b04.outputFile.sha256 = sha256(outPath);
    }

    // ---------------- B-01 저장 직전 / 저장 / 재개 ----------------
    const previewRect = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="preview-stage"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await c.shot('b01-01-before-save-1480x920.png', 'B-01 저장 직전 동일 장면');
    await c.cropShot('b01-01b-before-save-preview-crop.png', previewRect, 'B-01 저장 직전 프리뷰 크롭');
    verification.steps.b01 = { beforeSave: await c.evalJs(`(async () => {
      const boot = await (await fetch('/api/bootstrap')).json();
      const img = document.querySelector('[data-testid="preview-stage"] img');
      const clip = document.querySelector('[data-clip-id="clp_video"]');
      return {
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        rev: boot.project.current_rev,
        dirty: boot.dirty,
        saveState: document.querySelector('[data-testid="save-state-pill"]')?.textContent?.trim(),
        stateHash: boot.hashes?.state_hash,
        assets: boot.project.assets?.length,
        clips: boot.project.timeline?.clips?.length,
        clipLeft: clip?.style.left ?? null,
        playhead: document.querySelector('[data-testid="viewer-panel"] .badge.tc')?.textContent?.trim(),
        previewSrc: img?.getAttribute('src') ?? null,
        previewLoaded: !!(img && img.complete && img.naturalWidth > 0),
      };
    })()`) };
    await c.clickSelector('.toolbar-actions button[title^="저장"]');
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('저장 완료')`, 15000);
    await sleep(400);
    await c.shot('b01-02-after-save-1480x920.png', 'B-01 저장 완료 직후');
    await c.cropShot('b01-02b-after-save-preview-crop.png', previewRect, 'B-01 저장 완료 직후 프리뷰 크롭');
    verification.steps.b01.afterSave = await c.evalJs(`(async () => {
      const boot = await (await fetch('/api/bootstrap')).json();
      return {
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        rev: boot.project.current_rev,
        dirty: boot.dirty,
        saveState: document.querySelector('[data-testid="save-state-pill"]')?.textContent?.trim(),
        stateHash: boot.hashes?.state_hash,
        assets: boot.project.assets?.length,
        clips: boot.project.timeline?.clips?.length,
      };
    })()`);
  } finally {
    c.chrome.kill();
    proc.kill();
    await sleep(400);
    fs.writeFileSync(path.join(outDir, 'main-server.log'), getLogs());
  }
  return m;
}

async function resumeScene(m) {
  const dir = path.join(runRoot, 'resume');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(m.dir, 'media'), path.join(dir, 'media'), { recursive: true });
  fs.cpSync(m.store, path.join(dir, 'store'), { recursive: true });
  const { proc, ready, getLogs } = startServer('resume', ['--store-dir', path.join(dir, 'store')]);
  const base = await ready;
  const c = await openChrome(9602, 'resume', 1480, 920);
  try {
    await c.send('Fetch.enable', { patterns: [{ urlPattern: '*api/bootstrap*', requestStage: 'Request' }] });
    c.on('Fetch.requestPaused', async (p) => {
      await sleep(900);
      await c.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    });
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="boot-skeleton"]')`, 5000);
    await sleep(150);
    await c.shot('b01-03-resumed-skeleton-1480x920.png', 'B-01 앱 재실행/프로젝트 재개 중 스켈레톤');
    verification.steps.b01.resumeLoading = await c.evalJs(`({
      skeleton: !!document.querySelector('[data-testid="boot-skeleton"]'),
      skeletonText: document.querySelector('.boot-skel-label')?.textContent?.trim() ?? null,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      editorVisible: !!document.querySelector('[data-testid="montacut-editor-shell"]'),
    })`);
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 15000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 15000);
    await c.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 20000);
    await sleep(700);
    const previewRect = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="preview-stage"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await c.shot('b01-04-resumed-1480x920.png', 'B-01 앱 재실행·프로젝트 재개 직후 동일 장면');
    await c.cropShot('b01-04b-resumed-preview-crop.png', previewRect, 'B-01 재개 직후 프리뷰 크롭');
    verification.steps.b01.resumed = await c.evalJs(`(async () => {
      const boot = await (await fetch('/api/bootstrap')).json();
      const img = document.querySelector('[data-testid="preview-stage"] img');
      const clip = document.querySelector('[data-clip-id="clp_video"]');
      return {
        bodyBg: getComputedStyle(document.body).backgroundColor,
        skeletonGone: !document.querySelector('[data-testid="boot-skeleton"]'),
        editorVisible: !!document.querySelector('[data-testid="montacut-editor-shell"]'),
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        rev: boot.project.current_rev,
        dirty: boot.dirty,
        saveState: document.querySelector('[data-testid="save-state-pill"]')?.textContent?.trim(),
        stateHash: boot.hashes?.state_hash,
        assets: boot.project.assets?.length,
        clips: boot.project.timeline?.clips?.length,
        clipLeft: clip?.style.left ?? null,
        playhead: document.querySelector('[data-testid="viewer-panel"] .badge.tc')?.textContent?.trim(),
        previewSrc: img?.getAttribute('src') ?? null,
        previewLoaded: !!(img && img.complete && img.naturalWidth > 0),
        assetCards: document.querySelectorAll('[data-testid="asset-card"]').length,
        clipBodies: document.querySelectorAll('[data-clip-id]').length,
      };
    })()`);
    verification.steps.b01.match = {
      stateHashEqual: verification.steps.b01.beforeSave.stateHash === verification.steps.b01.resumed.stateHash,
      revEqual: verification.steps.b01.beforeSave.rev === verification.steps.b01.resumed.rev,
      assetsEqual: verification.steps.b01.beforeSave.assets === verification.steps.b01.resumed.assets,
      clipsEqual: verification.steps.b01.beforeSave.clips === verification.steps.b01.resumed.clips,
      clipLeftEqual: verification.steps.b01.beforeSave.clipLeft === verification.steps.b01.resumed.clipLeft,
      playheadEqual: verification.steps.b01.beforeSave.playhead === verification.steps.b01.resumed.playhead,
      previewSrcEqual: verification.steps.b01.beforeSave.previewSrc === verification.steps.b01.resumed.previewSrc,
    };
    const ssim = runCmdMerged('/opt/homebrew/bin/ffmpeg', ['-hide_banner', '-i', path.join(outDir, 'b01-01b-before-save-preview-crop.png'), '-i', path.join(outDir, 'b01-04b-resumed-preview-crop.png'), '-lavfi', 'ssim', '-f', 'null', '-'], 30000);
    const ssimMatch = ssim.out.match(/All:([0-9.]+)/);
    verification.steps.b01.previewCropSsim = ssimMatch ? Number(ssimMatch[1]) : null;

    // First paint dark with assets blocked.
    await c.send('Fetch.disable');
    await c.send('Network.enable');
    await c.send('Network.setBlockedURLs', { urls: ['*/assets/*'] });
    await c.send('Page.navigate', { url: base + '/' });
    await sleep(400);
    await c.shot('b01-05-resumed-first-paint-1480x920.png', 'B-01 앱 재실행 첫 페인트(다크)');
    verification.steps.b01.resumeFirstPaint = await c.evalJs(`({
      bodyBg: getComputedStyle(document.body).backgroundColor,
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      appBg: getComputedStyle(document.querySelector('#app')).backgroundColor,
      editorMounted: !!document.querySelector('[data-testid="montacut-editor-shell"]'),
    })`);
  } finally {
    c.chrome.kill();
    proc.kill();
    await sleep(300);
    fs.writeFileSync(path.join(outDir, 'resume-server.log'), getLogs());
  }
}

async function emptyScene() {
  const e = prepareEmptyDir();
  const { proc, ready, getLogs } = startServer('empty', ['--project', e.project]);
  const base = await ready;
  const c = await openChrome(9603, 'empty', 1480, 920);
  try {
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await sleep(700);
    await c.shot('b05-02-empty-project-1480x920.png', 'B-05 빈 프로젝트 메인 화면');
    const headerRect = await c.evalJs(`(() => { const r = document.querySelector('.topbar')?.getBoundingClientRect() || document.querySelector('.brand-group')?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`);
    if (headerRect) await c.cropShot('b05-02b-empty-header-crop.png', headerRect, 'B-05 빈 프로젝트 헤더/출력 버튼 영역');
    verification.steps.b05.empty = await c.evalJs(`(() => {
      const outBtn = document.querySelector('[data-testid="open-export-modal-btn"]');
      const dropzone = document.querySelector('[data-testid="empty-import-dropzone"]');
      const gate = document.querySelector('[data-testid="pre-render-gate"]');
      return {
        assetCount: document.querySelectorAll('[data-testid="asset-card"]').length,
        headerEmptyPill: !!document.querySelector('[data-testid="export-empty-pill"]'),
        headerEmptyPillText: document.querySelector('[data-testid="export-empty-pill"]')?.textContent?.trim() ?? null,
        headerOkBadgePresent: !!document.querySelector('.pill.ok'),
        headerBlockedBtn: !!document.querySelector('[data-testid="export-blocked-btn"]'),
        outputBtnText: outBtn?.textContent?.trim() ?? null,
        outputBtnDisabled: outBtn?.disabled ?? null,
        gateText: gate?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 160) ?? null,
        gateState: gate?.getAttribute('data-gate-state') ?? null,
        dropzonePresent: !!dropzone,
        dropzoneText: dropzone?.innerText?.replace(/\\s+/g, ' ').trim().slice(0, 160) ?? null,
        clips: document.querySelectorAll('[data-clip-id]').length,
      };
    })()`);
    await c.clickSelector('[data-testid="open-export-modal-btn"]');
    await c.wait(`!!document.querySelector('[data-testid="export-modal"]')`, 10000);
    await sleep(300);
    await c.shot('b05-03-empty-export-modal-1480x920.png', 'B-05 빈 프로젝트 출력 모달');
    const modalRect = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="export-modal"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await c.cropShot('b05-03b-empty-export-modal-crop.png', modalRect, 'B-05 빈 프로젝트 출력 모달 크롭');
    verification.steps.b05.emptyExport = await c.evalJs(`(() => {
      const modal = document.querySelector('[data-testid="export-modal"]');
      const badge = document.querySelector('[data-testid="export-state-badge"]');
      const gate = document.querySelector('[data-testid="export-modal"] .gate-box');
      const runBtn = document.querySelector('[data-testid="run-local-render-btn"]');
      return {
        state: modal?.getAttribute('data-render-state'),
        stateBadge: badge?.textContent?.trim(),
        gateState: gate?.getAttribute('data-gate-state'),
        gateText: gate?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 220),
        runBtnText: runBtn?.textContent?.trim(),
        runBtnDisabled: runBtn?.disabled ?? null,
        settingsSummary: document.querySelector('[data-testid="export-settings-summary"]')?.textContent?.replace(/\\s+/g, ' ').trim(),
      };
    })()`);
    verification.steps.b05.compare = {
      normalHeader: verification.steps.b05.normal.headerOkPillText,
      emptyHeader: verification.steps.b05.empty.headerEmptyPillText,
      normalOutputBtnDisabled: verification.steps.b05.normal.outputBtnDisabled,
      emptyOutputBtnDisabled: verification.steps.b05.empty.outputBtnDisabled,
      emptyRunBtnDisabled: verification.steps.b05.emptyExport.runBtnDisabled,
      emptyStateBadge: verification.steps.b05.emptyExport.stateBadge,
      emptyGateState: verification.steps.b05.emptyExport.gateState,
    };
  } finally {
    c.chrome.kill();
    proc.kill();
    await sleep(300);
    fs.writeFileSync(path.join(outDir, 'empty-server.log'), getLogs());
  }
}

async function main() {
  const m = await mainScene();
  await resumeScene(m);
  await emptyScene();
  fs.writeFileSync(path.join(outDir, 'verification.json'), JSON.stringify(verification, null, 2));
  fs.writeFileSync(path.join(outDir, 'shots-manifest.json'), JSON.stringify({
    generatedAt: verification.generatedAt,
    build: verification.build,
    language: verification.language,
    shots: verification.shots,
  }, null, 2));
  console.log(JSON.stringify({ shots: verification.shots.length, b03MinScreenshotLuma: verification.steps.b03?.minScreenshotLuma, b01Match: verification.steps.b01?.match, b04Idle900: verification.steps.b04?.idle900, b04Success900: verification.steps.b04?.success900, b05Compare: verification.steps.b05?.compare }, null, 2));
}

main().catch((e) => {
  console.error(e);
  verification.error = String(e?.stack || e);
  fs.writeFileSync(path.join(outDir, 'verification.json'), JSON.stringify(verification, null, 2));
  fs.writeFileSync(path.join(outDir, 'shots-manifest.json'), JSON.stringify({
    generatedAt: verification.generatedAt,
    build: verification.build,
    language: verification.language,
    shots: verification.shots,
  }, null, 2));
  if (activeChrome?.chrome) activeChrome.chrome.kill();
  process.exit(1);
});
