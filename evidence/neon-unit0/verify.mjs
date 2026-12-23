import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(outDir, '../..');
const cbWork = path.resolve(repoRoot, '..');
const bin = process.env.MONTACUT_DESKTOP_BIN || '/Volumes/montacut-vol/cargo-target/release/montacut_desktop';
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const mediaRoot = path.join(cbWork, 'mv-test-media');
const mainProject = path.join(cbWork, 'monta-integrated-complete/project-main.json');
const emptyProject = path.join(cbWork, 'monta-integrated-complete/project-import.json');
const storeSource = path.join(cbWork, 'monta-integrated-complete/run/main1/store');
const runRoot = path.join(outDir, 'run');
fs.rmSync(runRoot, { recursive: true, force: true });
fs.mkdirSync(runRoot, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
  MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  MONTACUT_RUNTIME_CACHE: '/Volumes/montacut-vol/montacut-runtime-cache',
  MONTACUT_U05_CACHE: '/Volumes/montacut-vol/u05-cache',
  CARGO_TARGET_DIR: '/Volumes/montacut-vol/cargo-target',
};

function startServer(name, extraArgs) {
  const dir = path.join(runRoot, name);
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const args = [
    '--headless-server', ...extraArgs,
    '--media-root', mediaRoot,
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
  return { proc, ready };
}

async function openChrome(port, runName, onEvent = null) {
  const chrome = spawn(
    chromePath,
    [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.join(runRoot, runName, 'chrome-profile')}`,
      '--window-size=1480,920', 'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore'] }
  );
  let target = null;
  for (let i = 0; i < 80; i++) {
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
    if (m.method && onEvent) onEvent(m.method, m.params);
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
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(outDir, name), Buffer.from(r.data, 'base64'));
  };
  const wait = async (expr, ms = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(100);
    }
    throw new Error(`wait timeout: ${expr}`);
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  return { chrome, send, on, evalJs, shot, wait };
}

async function runMainScene() {
  const { proc, ready } = startServer('main', ['--project', mainProject]);
  const base = await ready;
  const c = await openChrome(9431, 'main');
  try {
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`);
    await c.wait(`document.querySelectorAll('[data-testid="asset-card"]').length === 32`);
    await sleep(900);
    await c.shot('01-main-initial.png');

    const initial = await c.evalJs(`(() => {
      const mediaBin = document.querySelector('[data-testid="media-bin"]');
      const sourceInspector = mediaBin?.querySelector('.source-inspector');
      const rangeHint = document.querySelector('[data-testid="range-hint"]');
      const replaceBtn = document.querySelector('[data-testid="replace-selected-btn"]');
      const mb = mediaBin?.getBoundingClientRect();
      const si = sourceInspector?.getBoundingClientRect();
      const rh = rangeHint?.getBoundingClientRect();
      const mid = rh ? document.elementFromPoint(rh.left + rh.width / 2, rh.top + rh.height / 2) : null;
      const previewImg = document.querySelector('[data-testid="preview-stage"] img');
      return {
        floatingReplaceButton: !!replaceBtn,
        mediaBinRect: mb ? { x: mb.x, y: mb.y, w: mb.width, h: mb.height, bottom: mb.bottom } : null,
        sourceInspectorRect: si ? { x: si.x, y: si.y, w: si.width, h: si.height, bottom: si.bottom, scrollH: sourceInspector.scrollHeight, clientH: sourceInspector.clientHeight } : null,
        sourceContainedInMediaBin: !!(mb && si && si.bottom <= mb.bottom + 1),
        rangeHintRect: rh ? { x: rh.x, y: rh.y, w: rh.width, h: rh.height } : null,
        rangeHintTopElement: mid ? { tag: mid.tagName, testid: mid.getAttribute('data-testid'), text: (mid.textContent || '').trim().slice(0, 40) } : null,
        previewSrc: previewImg?.getAttribute('src') ?? null,
        previewLoaded: !!(previewImg && previewImg.complete && previewImg.naturalWidth > 0),
        inspectorReplaceBtn: !!document.querySelector('[data-testid="inspector-replace-btn"]'),
      };
    })()`);
    const contextMenuSource = await c.evalJs(`(async () => {
      const clip = document.querySelector('[data-clip-id="clp_video"]');
      clip?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 700 }));
      await new Promise((r) => setTimeout(r, 80));
      const item = document.querySelector('[data-testid="timeline-replace-menu-item"]');
      const text = item?.textContent?.trim() ?? null;
      document.body.click();
      return { present: !!item, text };
    })()`);
    initial.contextMenuSource = contextMenuSource;

    // 02/03 source monitor switch scenes (same 1480x920 viewport)
    await c.evalJs(`document.querySelector('[data-asset-id="ast_v_01"]')?.click()`);
    await sleep(900);
    await c.shot('02-preview-switched.png');
    await c.evalJs(`document.querySelector('[data-asset-id="ast_v_00"]')?.click()`);
    await sleep(900);
    await c.shot('03-preview-paused.png');

    // 04 before drag: clp_video starts at 12f, playhead 0 => preview gap (dark)
    const beforeMove = await c.evalJs(`(() => {
      const img = document.querySelector('[data-testid="preview-stage"] img');
      return { clipLeft: document.querySelector('[data-clip-id="clp_video"]')?.style.left, previewSrc: img?.getAttribute('src') };
    })()`);
    await c.shot('04-before-edit-move.png');

    // Actual pointer drag of clp_video left by 12 frames (24px at 48px/s, 24fps) to frame 0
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
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 rev=1')`, 10000);
    await c.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.getAttribute('src')?.includes('rev=proj_integrated_complete%3A1') && i.complete && i.naturalWidth > 0); })()`, 10000);
    await sleep(250);
    await c.shot('05-after-edit-move.png');

    const afterMove = await c.evalJs(`(async () => {
      const img = document.querySelector('[data-testid="preview-stage"] img');
      const clip = document.querySelector('[data-clip-id="clp_video"]');
      let meanLuma = null;
      try {
        const cvs = document.createElement('canvas');
        cvs.width = 64; cvs.height = 36;
        const ctx = cvs.getContext('2d');
        ctx.drawImage(img, 0, 0, cvs.width, cvs.height);
        const d = ctx.getImageData(0, 0, cvs.width, cvs.height).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        meanLuma = +(sum / (d.length / 4)).toFixed(2);
      } catch (e) { meanLuma = String(e); }
      return {
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        clipLeft: clip?.style.left,
        previewSrc: img?.getAttribute('src'),
        previewLoaded: !!(img && img.complete && img.naturalWidth > 0),
        previewMeanLuma: meanLuma,
      };
    })()`);

    // B-02 replace via context menu (source ast_v_01 -> selected clip clp_video)
    await c.evalJs(`(() => {
      const sel = document.querySelector('[data-testid="source-asset-select"]');
      sel.value = 'ast_v_01';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(250);
    await c.evalJs(`document.querySelector('[data-clip-id="clp_video"]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 420, clientY: 690 }))`);
    await c.wait(`!!document.querySelector('[data-testid="timeline-replace-menu-item"]')`);
    await c.evalJs(`document.querySelector('[data-testid="timeline-replace-menu-item"]').click()`);
    await sleep(700);
    const replaceFlow = await c.evalJs(`({
      status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
      clipAsset: document.querySelector('[data-clip-id="clp_video"]')?.innerText?.replace(/\\s+/g,' ').trim().slice(0,120),
      revText: document.querySelector('[data-testid="project-name"]')?.parentElement?.innerText?.match(/rev\\s*\\d+/)?.[0] ?? null,
      inspectorReplaceVisible: !!document.querySelector('[data-testid="inspector-replace-btn"]')
    })`);

    return { initial, beforeMove, afterMove, replaceFlow };
  } finally {
    c.chrome.kill();
    proc.kill();
  }
}

async function runEmptyScene() {
  const { proc, ready } = startServer('empty', ['--project', emptyProject]);
  const base = await ready;
  const c = await openChrome(9432, 'empty');
  try {
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`);
    await sleep(700);
    await c.shot('14-finder-drop-attempt.png');
    const empty = await c.evalJs(`(() => {
      const dropzone = document.querySelector('[data-testid="empty-import-dropzone"]');
      const headerBadge = document.querySelector('[data-testid="export-empty-pill"]');
      const gate = document.querySelector('[data-testid="pre-render-gate"]');
      return {
        assetCount: document.querySelectorAll('[data-testid="asset-card"]').length,
        headerBadgeText: headerBadge?.textContent?.trim() ?? null,
        headerOkBadgePresent: !!document.querySelector('.pill.ok'),
        gateText: gate?.textContent?.trim() ?? null,
        gateState: gate?.getAttribute('data-gate-state') ?? null,
        dropzonePresent: !!dropzone,
        dropzoneText: dropzone?.innerText?.replace(/\\s+/g, ' ').trim() ?? null,
        dropzoneHighlighted: dropzone?.getAttribute('data-drop-highlighted') ?? null,
        dropzoneRect: dropzone ? (() => { const r = dropzone.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })() : null,
      };
    })()`);

    const highlighted = await c.evalJs(`(async () => {
      const dropzone = document.querySelector('[data-testid="empty-import-dropzone"]');
      const dt = new DataTransfer();
      dt.items.add(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
      dropzone.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dropzone.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await new Promise((r) => setTimeout(r, 80));
      return { attr: dropzone.getAttribute('data-drop-highlighted'), cls: dropzone.className };
    })()`);
    await c.shot('14-empty-drop-highlight.png');
    const cleared = await c.evalJs(`(async () => {
      const dropzone = document.querySelector('[data-testid="empty-import-dropzone"]');
      dropzone.dispatchEvent(new DragEvent('dragleave', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 80));
      return { attr: dropzone.getAttribute('data-drop-highlighted'), cls: dropzone.className };
    })()`);
    return { empty, highlighted, cleared };
  } finally {
    c.chrome.kill();
    proc.kill();
  }
}

async function runResumeScene() {
  const dir = path.join(runRoot, 'resume');
  fs.mkdirSync(dir, { recursive: true });
  const storeCopy = path.join(dir, 'store');
  fs.cpSync(storeSource, storeCopy, { recursive: true });
  const { proc, ready } = startServer('resume', ['--store-dir', storeCopy]);
  const base = await ready;
  const c = await openChrome(9433, 'resume');
  try {
    // Delay only /api/bootstrap so the dark boot skeleton is observable.
    await c.send('Fetch.enable', { patterns: [{ urlPattern: '*api/bootstrap*', requestStage: 'Request' }] });
    c.on('Fetch.requestPaused', async (p) => {
      await sleep(900);
      await c.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    });
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="boot-skeleton"]')`, 5000);
    const loading = await c.evalJs(`({
      skeleton: !!document.querySelector('[data-testid="boot-skeleton"]'),
      skeletonText: document.querySelector('.boot-skel-label')?.textContent?.trim() ?? null,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      editorVisible: !!document.querySelector('[data-testid="montacut-editor-shell"]'),
    })`);
    await c.shot('12-resumed-loading-skeleton.png');
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 15000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 15000);
    await sleep(900);
    await c.shot('12-resumed.png');
    const resumed = await c.evalJs(`({
      bodyBg: getComputedStyle(document.body).backgroundColor,
      skeletonGone: !document.querySelector('[data-testid="boot-skeleton"]'),
      editorVisible: !!document.querySelector('[data-testid="montacut-editor-shell"]'),
      status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim() ?? null,
      revText: document.querySelector('[data-testid="project-name"]')?.parentElement?.innerText?.match(/rev\\s*\\d+/)?.[0] ?? null,
      saveState: document.querySelector('[data-testid="save-state-pill"]')?.textContent?.trim() ?? null,
      assetCards: document.querySelectorAll('[data-testid="asset-card"]').length,
      clipBodies: document.querySelectorAll('[data-clip-id]').length,
      previewLoaded: (() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })(),
    })`);

    // First-paint proof: block JS/CSS assets and verify inline shell stays dark.
    await c.send('Fetch.disable');
    await c.send('Network.enable');
    await c.send('Network.setBlockedURLs', { urls: ['*/assets/*'] });
    await c.send('Page.navigate', { url: base + '/' });
    await sleep(400);
    const firstPaint = await c.evalJs(`({
      bodyBg: getComputedStyle(document.body).backgroundColor,
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      appBg: getComputedStyle(document.querySelector('#app')).backgroundColor,
      editorMounted: !!document.querySelector('[data-testid="montacut-editor-shell"]'),
    })`);
    await c.shot('12-resumed-first-paint-dark.png');
    return { loading, resumed, firstPaint };
  } finally {
    c.chrome.kill();
    proc.kill();
  }
}

const results = {
  generatedAt: new Date().toISOString(),
  viewport: '1480x920',
  binary: bin,
  main: await runMainScene(),
  empty: await runEmptyScene(),
  resume: await runResumeScene(),
};
fs.writeFileSync(path.join(outDir, 'verification.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
