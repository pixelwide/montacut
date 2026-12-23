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
const srcEmptyProject = path.join(cbWork, 'monta-integrated-complete/project-import.json');
const srcStore = path.join(cbWork, 'monta-integrated-complete/run/main1/store');
const runRoot = path.join(outDir, 'run');
fs.rmSync(runRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
fs.mkdirSync(runRoot, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
  MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  MONTACUT_RUNTIME_CACHE: '/Volumes/montacut-vol/montacut-runtime-cache-astra40',
  MONTACUT_U05_CACHE: '/Volumes/montacut-vol/u05-cache-astra40',
  CARGO_TARGET_DIR: '/Volumes/montacut-vol/cargo-target',
};

function startServer(name, extraArgs, portBase = 0) {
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

async function openChrome(port, runName, onEvent = null) {
  const chrome = spawn(
    chromePath,
    [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.join(runRoot, runName, 'chrome-profile')}`,
      '--window-size=1480,920', 'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore'] }
  );
  let target = null;
  for (let i = 0; i < 100; i++) {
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
  const evalJs = async (expr, opts = {}) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, ...opts });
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
      await sleep(120);
    }
    throw new Error(`wait timeout: ${expr}`);
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  try { await send('Browser.grantPermissions', { origin: 'http://localhost', permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }); } catch {}
  return { chrome, send, on, evalJs, shot, wait };
}

function runCmd(cmd, args, timeout = 30000) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, status: 0, out };
  } catch (e) {
    return { ok: false, status: e.status ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

function prepareMainDir() {
  const dir = path.join(runRoot, 'main');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(srcMediaRoot, path.join(dir, 'media'), { recursive: true });
  fs.copyFileSync(srcMainProject, path.join(dir, 'project.json'));
  const importSrc = path.join(dir, 'import-src');
  fs.mkdirSync(importSrc, { recursive: true });
  const clipsDir = path.join(srcMediaRoot, 'clips/part-167');
  const firstClip = fs.readdirSync(clipsDir).filter((f) => f.endsWith('.mp4')).sort()[0];
  fs.copyFileSync(path.join(clipsDir, firstClip), path.join(importSrc, 'finder_extra_clip.mp4'));
  fs.copyFileSync(path.join(srcMediaRoot, 'master.wav'), path.join(importSrc, 'finder_extra_audio.wav'));
  return {
    dir,
    project: path.join(dir, 'project.json'),
    store: path.join(dir, 'store'),
    importVideo: path.join(importSrc, 'finder_extra_clip.mp4'),
    importAudio: path.join(importSrc, 'finder_extra_audio.wav'),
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

const verification = {
  generatedAt: new Date().toISOString(),
  viewport: { width: 1480, height: 920 },
  binary: bin,
  steps: {},
};

async function mainScene() {
  const m = prepareMainDir();
  const { proc, ready, getLogs } = startServer('main', [
    '--project', m.project,
    '--store-dir', m.store,
  ]);
  const base = await ready;
  const c = await openChrome(9501, 'main');
  try {
    await c.send('Page.navigate', { url: base + '/' });
    try { await c.send('Browser.grantPermissions', { origin: new URL(base).origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }); } catch {}
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c.wait(`document.querySelectorAll('[data-testid="asset-card"]').length === 32`, 20000);
    await sleep(900);
    await c.shot('01-main-initial.png');

    verification.steps.initial = await c.evalJs(`(() => {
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
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        assetCards: document.querySelectorAll('[data-testid="asset-card"]').length,
        clips: document.querySelectorAll('[data-clip-id]').length,
        floatingReplaceButton: !!replaceBtn,
        mediaBinRect: mb ? { x: mb.x, y: mb.y, w: mb.width, h: mb.height, bottom: mb.bottom } : null,
        sourceInspectorRect: si ? { x: si.x, y: si.y, w: si.width, h: si.height, bottom: si.bottom, scrollH: sourceInspector.scrollHeight, clientH: sourceInspector.clientHeight } : null,
        sourceContainedInMediaBin: !!(mb && si && si.bottom <= mb.bottom + 1),
        rangeHintTopElement: mid ? { tag: mid.tagName, testid: mid.getAttribute('data-testid'), text: (mid.textContent || '').trim().slice(0, 40) } : null,
        previewSrc: previewImg?.getAttribute('src') ?? null,
        previewLoaded: !!(previewImg && previewImg.complete && previewImg.naturalWidth > 0),
        inspectorReplaceBtn: !!document.querySelector('[data-testid="inspector-replace-btn"]'),
      };
    })()`);
    verification.steps.initial.contextMenuSource = await c.evalJs(`(async () => {
      const clip = document.querySelector('[data-clip-id="clp_video"]');
      clip?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 700 }));
      await new Promise((r) => setTimeout(r, 80));
      const item = document.querySelector('[data-testid="timeline-replace-menu-item"]');
      const text = item?.textContent?.trim() ?? null;
      document.body.click();
      return { present: !!item, text };
    })()`);

    // Step 1: real file drop through the app's native external-drop bridge (same event Finder drop emits).
    const dropPoint = await c.evalJs(`(() => {
      const r = document.querySelector('[data-testid="media-bin"]').getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + Math.min(180, r.height / 2)) };
    })()`);
    await c.evalJs(`window.dispatchEvent(new CustomEvent('montacut:external-drop', {
      detail: { paths: ${JSON.stringify([m.importVideo, m.importAudio])}, position: ${JSON.stringify(dropPoint)} }
    }))`);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('외부 파일')`, 30000);
    await sleep(700);
    await c.shot('01b-file-drop.png');
    verification.steps.fileDrop = await c.evalJs(`(() => {
      const cards = [...document.querySelectorAll('[data-testid="asset-card"]')];
      const ids = cards.map((el) => el.getAttribute('data-asset-id'));
      const newIds = ids.filter((id) => id && id.startsWith('ast_drop'));
      return {
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        assetCards: cards.length,
        clips: document.querySelectorAll('[data-clip-id]').length,
        newIds,
        sourceSelected: document.querySelector('[data-testid="source-asset-select"]')?.value ?? null,
      };
    })()`);

    // Step 2: preview/exploration for video and audio.
    await c.evalJs(`document.querySelector('[data-asset-id="ast_v_01"]')?.click()`);
    await c.wait(`!!document.querySelector('[data-testid="source-monitor"] video[data-media-preview]')`, 15000);
    await sleep(500);
    await c.evalJs(`(async () => {
      const v = document.querySelector('[data-testid="source-monitor"] video[data-media-preview]');
      v.muted = false;
      await v.play();
    })()`);
    await sleep(650);
    await c.shot('02-preview-switched.png');
    verification.steps.videoPreview = await c.evalJs(`(() => {
      const v = document.querySelector('[data-testid="source-monitor"] video[data-media-preview]');
      return {
        src: v?.getAttribute('src'),
        currentTime: v?.currentTime,
        paused: v?.paused,
        readyState: v?.readyState,
        meta: document.querySelector('[data-testid="source-preview-meta"]')?.innerText?.replace(/\\s+/g, ' ').trim(),
      };
    })()`);
    await c.evalJs(`(() => { const v = document.querySelector('[data-testid="source-monitor"] video[data-media-preview]'); v.pause(); })()`);

    await c.evalJs(`document.querySelector('[data-asset-id="ast_v_00"]')?.click()`);
    await c.wait(`document.querySelector('.source-title strong')?.textContent?.trim() === 'ast_v_00'`, 15000);
    await sleep(400);
    await c.evalJs(`(async () => {
      const v = document.querySelector('[data-testid="source-monitor"] video[data-media-preview]');
      await v.play();
      await new Promise((r) => setTimeout(r, 350));
      v.pause();
    })()`);
    await sleep(250);
    await c.shot('03-preview-paused.png');
    verification.steps.pausedPreview = await c.evalJs(`(() => {
      const v = document.querySelector('[data-testid="source-monitor"] video[data-media-preview]');
      return { src: v?.getAttribute('src'), currentTime: v?.currentTime, paused: v?.paused, readyState: v?.readyState };
    })()`);

    await c.evalJs(`document.querySelector('[data-asset-id="ast_master"]')?.click()`);
    await c.wait(`!!document.querySelector('[data-testid="source-monitor"] audio[data-media-preview]')`, 15000);
    await sleep(400);
    await c.evalJs(`(async () => {
      const a = document.querySelector('[data-testid="source-monitor"] audio[data-media-preview]');
      a.muted = false;
      await a.play();
    })()`);
    await sleep(650);
    await c.shot('02b-audio-preview.png');
    verification.steps.audioPreview = await c.evalJs(`(() => {
      const a = document.querySelector('[data-testid="source-monitor"] audio[data-media-preview]');
      const wave = document.querySelector('[data-testid="source-monitor"] img.source-wave');
      return {
        src: a?.getAttribute('src'),
        currentTime: a?.currentTime,
        paused: a?.paused,
        readyState: a?.readyState,
        waveLoaded: !!(wave && wave.complete && wave.naturalWidth > 0),
        meta: document.querySelector('[data-testid="source-preview-meta"]')?.innerText?.replace(/\\s+/g, ' ').trim(),
      };
    })()`);
    await c.evalJs(`(() => { const a = document.querySelector('[data-testid="source-monitor"] audio[data-media-preview]'); a.pause(); })()`);

    // Step 3a: before/after clip move (B-03 blackout).
    await c.evalJs(`document.querySelector('[data-asset-id="ast_v_00"]')?.click()`);
    await sleep(400);
    await c.shot('04-before-edit-move.png');
    verification.steps.beforeMove = await c.evalJs(`(() => {
      const img = document.querySelector('[data-testid="preview-stage"] img');
      return { clipLeft: document.querySelector('[data-clip-id="clp_video"]')?.style.left, previewSrc: img?.getAttribute('src') };
    })()`);
    const revBeforeMove = await c.evalJs(`(async () => (await (await fetch('/api/bootstrap')).json()).project.current_rev)()`);
    const revAfterMove = revBeforeMove + 1;
    const revAfterReplace = revAfterMove + 1;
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
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 rev=${revAfterMove}')`, 10000);
    await c.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.getAttribute('src')?.includes('rev=') && i.getAttribute('src')?.includes('%3A${revAfterMove}') && i.complete && i.naturalWidth > 0); })()`, 10000);
    await sleep(300);
    await c.shot('05-after-edit-move.png');
    verification.steps.afterMove = await c.evalJs(`(async () => {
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

    // Step 3b: replace via context menu (B-02).
    await c.evalJs(`(() => {
      const sel = document.querySelector('[data-testid="source-asset-select"]');
      sel.value = 'ast_v_01';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(250);
    await c.evalJs(`document.querySelector('[data-clip-id="clp_video"]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 420, clientY: 690 }))`);
    await c.wait(`!!document.querySelector('[data-testid="timeline-replace-menu-item"]')`);
    await c.evalJs(`document.querySelector('[data-testid="timeline-replace-menu-item"]').click()`);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 rev=${revAfterReplace}')`, 10000);
    await sleep(300);
    await c.shot('05b-after-replace.png');
    const replacedClipId = await c.evalJs(`(async () => {
      const boot = await (await fetch('/api/bootstrap')).json();
      const clip = boot.project.timeline.clips.find((c) => c.asset_id === 'ast_v_01');
      return clip?.clip_id ?? null;
    })()`);
    verification.steps.replaceFlow = await c.evalJs(`(() => {
      const mb = document.querySelector('[data-testid="media-bin"]')?.getBoundingClientRect();
      const si = document.querySelector('[data-testid="media-bin"] .source-inspector')?.getBoundingClientRect();
      const rh = document.querySelector('[data-testid="range-hint"]')?.getBoundingClientRect();
      const mid = rh ? document.elementFromPoint(rh.left + rh.width / 2, rh.top + rh.height / 2) : null;
      const replaced = document.querySelector('[data-clip-id="${replacedClipId}"]');
      return {
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        replacedClipId: ${JSON.stringify(replacedClipId)},
        clipAsset: replaced?.innerText?.replace(/\\s+/g, ' ').trim().slice(0, 120) ?? null,
        floatingReplaceButton: !!document.querySelector('[data-testid="replace-selected-btn"]'),
        sourceContained: !!(mb && si && si.bottom <= mb.bottom + 1),
        rangeHintTop: mid ? mid.getAttribute('data-testid') : null,
        inspectorReplaceVisible: !!document.querySelector('[data-testid="inspector-replace-btn"]'),
      };
    })()`);

    // Step 3c: timeline playback (audio/video) and capture 06.
    const playheadBefore = await c.evalJs(`document.querySelector('[data-testid="viewer-panel"] .badge.tc')?.textContent?.trim()`);
    await c.evalJs(`document.querySelector('[data-testid="viewer-panel"] .transport-btns button.primary')?.click()`);
    await sleep(1100);
    await c.shot('06-timeline-playing.png');
    const playingStatus = await c.evalJs(`(async () => {
      let st = null;
      try { st = await (await fetch('/api/detached/playback_status')).json(); } catch {}
      return {
        playhead: document.querySelector('[data-testid="viewer-panel"] .badge.tc')?.textContent?.trim(),
        primaryLabel: document.querySelector('[data-testid="viewer-panel"] .transport-btns button.primary')?.getAttribute('aria-label'),
        status: st,
      };
    })()`);
    await c.evalJs(`document.querySelector('[data-testid="viewer-panel"] .transport-btns button.primary')?.click()`);
    await sleep(250);
    verification.steps.timelinePlayback = {
      playheadBefore,
      ...playingStatus,
      playheadAfterPause: await c.evalJs(`document.querySelector('[data-testid="viewer-panel"] .badge.tc')?.textContent?.trim()`),
    };

    // Step 4: sound align modal + apply.
    await c.evalJs(`document.querySelector('[data-clip-id="${replacedClipId}"]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 420, clientY: 690 }))`);
    await c.wait(`!!document.querySelector('[data-testid="timeline-sound-align-menu-item"]')`, 5000);
    await c.evalJs(`document.querySelector('[data-testid="timeline-sound-align-menu-item"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="audio-align-modal"]')`, 30000);
    await sleep(350);
    await c.shot('07-align-modal.png');
    verification.steps.alignModal = await c.evalJs(`(() => {
      const modal = document.querySelector('[data-testid="audio-align-modal"]');
      const primary = modal.querySelector('.primary-btn');
      return {
        modalBg: getComputedStyle(modal).backgroundColor,
        primaryBg: primary ? getComputedStyle(primary).backgroundColor : null,
        primaryColor: primary ? getComputedStyle(primary).color : null,
        text: modal.textContent.replace(/\\s+/g, ' ').trim().slice(0, 220),
      };
    })()`);
    await c.evalJs(`document.querySelector('[data-testid="audio-align-apply"]').click()`);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('사운드 위치 정렬 적용')`, 30000);
    await sleep(500);
    await c.shot('08-after-align.png');
    verification.steps.afterAlign = await c.evalJs(`(() => ({
      status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
      revText: document.querySelector('[data-testid="project-name"]')?.parentElement?.innerText?.match(/rev\\s*\\d+/)?.[0] ?? null,
      tracks: document.querySelectorAll('[data-testid^="track-header-"], .track-header').length,
      clipCount: document.querySelectorAll('[data-clip-id]').length,
    }))()`);

    // Step 5: export modal full operations (B-04 + M-01/M-07).
    await c.evalJs(`document.querySelector('[data-testid="open-export-modal-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-modal"]')`);
    await sleep(300);
    await c.shot('09-export-modal.png');
    verification.steps.exportIdle = await c.evalJs(`(() => {
      const modal = document.querySelector('[data-testid="export-modal"]');
      const body = document.querySelector('[data-testid="export-modal-body"]');
      const footer = document.querySelector('[data-testid="export-modal-footer"]');
      const qa = document.querySelector('[data-testid="export-advanced-qa"]');
      const fps = document.querySelector('[data-testid="export-fps-select"]');
      const mr = modal.getBoundingClientRect();
      const br = body.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      return {
        modalRect: { x: Math.round(mr.x), y: Math.round(mr.y), w: Math.round(mr.width), h: Math.round(mr.height), bottom: Math.round(mr.bottom) },
        withinViewport: mr.x >= 0 && mr.y >= 0 && mr.right <= innerWidth && mr.bottom <= innerHeight,
        bodyRect: { h: Math.round(br.height), scrollH: body.scrollHeight, clientH: body.clientHeight },
        footerRect: { y: Math.round(fr.y), h: Math.round(fr.height), bottom: Math.round(fr.bottom) },
        advancedQaOpenByDefault: qa?.open ?? null,
        fpsValue: fps?.value,
        fpsHint: document.querySelector('[data-testid="export-fps-project-hint"]')?.textContent?.trim(),
        settingsSummary: document.querySelector('[data-testid="export-settings-summary"]')?.textContent?.replace(/\\s+/g, ' ').trim(),
        folderSelectBtn: document.querySelector('[data-testid="export-folder-select-btn"]')?.textContent?.trim(),
        modalBg: getComputedStyle(modal).backgroundColor,
        amber: getComputedStyle(document.documentElement).getPropertyValue('--mc-tungsten-amber').trim(),
        stateBadge: document.querySelector('[data-testid="export-state-badge"]')?.textContent?.trim(),
      };
    })()`);
    await c.evalJs(`document.querySelector('[data-testid="export-advanced-qa"] summary').click()`);
    await sleep(200);
    await c.shot('09b-export-modal-advanced.png');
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
    await setField(outInputSel, '/tmp/montacut-astra40-not-allowed-out');
    await c.evalJs(`document.querySelector('[data-testid="run-local-render-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-failure-card"]')`, 15000);
    await c.shot('09c-export-failure.png');
    verification.steps.exportFailure = await c.evalJs(`({
      state: document.querySelector('[data-testid="export-modal"]')?.getAttribute('data-render-state'),
      text: document.querySelector('[data-testid="export-failure-card"]')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 200),
      retryBtn: document.querySelector('[data-testid="export-retry-btn"]')?.textContent?.trim(),
    })`);
    await setField(outInputSel, m.outRenders);
    await c.evalJs(`document.querySelector('[data-testid="export-retry-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-progress"]')`, 5000);
    await sleep(350);
    await c.evalJs(`document.querySelector('[data-testid="export-cancel-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-cancelled-card"]')`, 30000);
    await c.shot('09d-export-cancelled.png');
    verification.steps.exportCancelled = await c.evalJs(`(async () => {
      const st = await (await fetch('/api/render/status')).json();
      return {
        state: document.querySelector('[data-testid="export-modal"]')?.getAttribute('data-render-state'),
        card: document.querySelector('[data-testid="export-cancelled-card"]')?.textContent?.replace(/\\s+/g, ' ').trim(),
        retryBtn: document.querySelector('[data-testid="export-retry-btn"]')?.textContent?.trim(),
        jobPhase: st.phase,
        jobError: st.last_error,
      };
    })()`);
    await setSelectAt(0, 'mp4');
    await setSelectAt(1, '9:16');
    await setSelectAt(2, '1280');
    await setSelectAt(3, '24');
    await setField('[data-testid="export-settings"] input[type="number"]', '8');
    await c.evalJs(`(() => {
      const sel = document.querySelectorAll('[data-testid="export-advanced-qa"] select')[1];
      sel.value = 'veryfast';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(200);
    const t0 = Date.now();
    await c.evalJs(`document.querySelector('[data-testid="export-retry-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-result-card"]')`, 180000);
    const elapsed = Date.now() - t0;
    await sleep(350);
    await c.shot('10-export-result.png');
    verification.steps.exportSuccess = await c.evalJs(`(() => {
      const card = document.querySelector('[data-testid="export-result-card"]');
      const modal = document.querySelector('[data-testid="export-modal"]');
      const body = document.querySelector('[data-testid="export-modal-body"]');
      const footer = document.querySelector('[data-testid="export-modal-footer"]');
      const cr = card.getBoundingClientRect();
      const mr = modal.getBoundingClientRect();
      const br = body.getBoundingClientRect();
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
        summarySub: card.querySelector('.summary-sub')?.textContent?.trim(),
        resultCardInViewport: cr.top >= 0 && cr.bottom <= innerHeight,
        resultCardBottomVsFooter: Math.round(cr.bottom) + ' <= ' + Math.round(fr.top),
        modalInViewport: mr.top >= 0 && mr.bottom <= innerHeight,
        bodyScrollable: body.scrollHeight > body.clientHeight + 1,
        bodyMetrics: { scrollH: body.scrollHeight, clientH: body.clientHeight, scrollTop: body.scrollTop, cardTop: Math.round(cr.top), cardBottom: Math.round(cr.bottom), bodyTop: Math.round(br.top), bodyBottom: Math.round(br.bottom) },
        qaClosedByDefault: qa ? !qa.open : null,
        qaVisibleHeight: qa ? Math.round(qa.getBoundingClientRect().height) : null,
        buttons: { play: btn('export-result-play-btn'), reveal: btn('export-result-reveal-btn'), copy: btn('export-result-copy-btn') },
        checkRows: [...document.querySelectorAll('[data-testid="export-check-summary"] .check-row')].map((r) => r.getAttribute('data-check-key') + ':' + r.getAttribute('data-check-status')),
        metrics: [...document.querySelectorAll('.result-metrics > div')].map((d) => d.textContent.replace(/\\s+/g, ' ').trim()),
      };
    })()`);
    verification.steps.exportSuccess.wallMs = elapsed;
    await c.evalJs(`document.querySelector('[data-testid="export-result-qa-details"] summary').click()`);
    await sleep(200);
    await c.shot('10b-export-qa-expanded.png');
    verification.steps.exportQaExpanded = await c.evalJs(`({
      open: document.querySelector('[data-testid="export-result-qa-details"]')?.open,
      text: document.querySelector('[data-testid="export-result-qa-details"]')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 180),
    })`);
    // Copy path
    await c.send('Page.bringToFront');
    try { await c.send('Browser.grantPermissions', { origin: new URL(base).origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }); } catch {}
    await c.evalJs(`window.focus()`);
    const focusPt = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="export-result-card"]').getBoundingClientRect(); return { x: r.x + 20, y: r.y + 20 }; })()`);
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: focusPt.x, y: focusPt.y, button: 'left', buttons: 1, clickCount: 1 });
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: focusPt.x, y: focusPt.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(120);
    const copyRect = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="export-result-copy-btn"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: copyRect.x, y: copyRect.y, button: 'left', buttons: 1, clickCount: 1 });
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: copyRect.x, y: copyRect.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(350);
    verification.steps.copyPath = await c.evalJs(`(async () => {
      let clip = null;
      try { clip = await navigator.clipboard.readText(); } catch (e) { clip = 'read-error:' + e; }
      return { feedback: document.querySelector('[data-testid="export-action-feedback"]')?.textContent?.trim(), clipboard: clip, focused: document.hasFocus() };
    })()`, { userGesture: true });
    await c.evalJs(`document.querySelector('[data-testid="export-result-reveal-btn"]').click()`);
    await sleep(700);
    verification.steps.reveal = await c.evalJs(`({ feedback: document.querySelector('[data-testid="export-action-feedback"]')?.textContent?.trim() })`);
    await c.evalJs(`document.querySelector('[data-testid="export-result-play-btn"]').click()`);
    await sleep(900);
    verification.steps.playOutput = await c.evalJs(`({ feedback: document.querySelector('[data-testid="export-action-feedback"]')?.textContent?.trim() })`);

    const outPath = verification.steps.exportSuccess.outputPath;
    verification.steps.outputFile = { path: outPath, exists: fs.existsSync(outPath), size: fs.existsSync(outPath) ? fs.statSync(outPath).size : 0 };
    if (outPath && fs.existsSync(outPath)) {
      const ffprobe = runCmd('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath]);
      let probe = null;
      try { probe = JSON.parse(ffprobe.out); } catch {}
      const v = probe?.streams?.find((s) => s.codec_type === 'video');
      const a = probe?.streams?.find((s) => s.codec_type === 'audio');
      verification.steps.outputFile.ffprobeOk = ffprobe.ok;
      verification.steps.outputFile.summary = {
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
      verification.steps.outputFile.matchesSettings = {
        formatMp4: String(probe?.format?.format_name ?? '').includes('mp4'),
        width720: v?.width === 720,
        height1280: v?.height === 1280,
        fps24: v?.r_frame_rate === '24/1',
        audioAac48kStereo: a?.codec_name === 'aac' && a?.sample_rate === '48000' && a?.channels === 2,
      };
      verification.steps.outputFile.decode = runCmd('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-i', outPath, '-f', 'null', '-'], 60000);
      verification.steps.outputFile.afplay = runCmd('/usr/bin/afplay', ['-t', '1', outPath], 15000);
      verification.steps.outputFile.ffplay = runCmd('/opt/homebrew/bin/ffplay', ['-nodisp', '-autoexit', '-t', '1', outPath], 15000);
      verification.steps.outputFile.sha256 = runCmd('/usr/bin/shasum', ['-a', '256', outPath]).out.trim().split(/\s+/)[0];
    }

    await c.evalJs(`document.querySelector('[data-testid="export-modal"] .close-btn').click()`);
    await c.wait(`!document.querySelector('[data-testid="export-modal"]')`, 5000);

    // Step 7a: save.
    await c.evalJs(`([...document.querySelectorAll('.toolbar-actions button')].find((b) => b.textContent.includes('저장')))?.click()`);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('저장 완료')`, 15000);
    await sleep(400);
    await c.shot('11-saved.png');
    verification.steps.saved = await c.evalJs(`(async () => {
      const boot = await (await fetch('/api/bootstrap')).json();
      return {
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        rev: boot.project?.current_rev,
        dirty: boot.dirty,
        saveState: document.querySelector('[data-testid="save-state-pill"]')?.textContent?.trim(),
        stateHash: boot.hashes?.state_hash,
        assets: boot.project?.assets?.length,
        clips: boot.project?.timeline?.clips?.length,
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
  const c = await openChrome(9502, 'resume');
  try {
    await c.send('Fetch.enable', { patterns: [{ urlPattern: '*api/bootstrap*', requestStage: 'Request' }] });
    c.on('Fetch.requestPaused', async (p) => {
      await sleep(900);
      await c.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    });
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="boot-skeleton"]')`, 5000);
    verification.steps.resumeLoading = await c.evalJs(`({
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
    verification.steps.resumed = await c.evalJs(`(async () => {
      const boot = await (await fetch('/api/bootstrap')).json();
      return {
        bodyBg: getComputedStyle(document.body).backgroundColor,
        skeletonGone: !document.querySelector('[data-testid="boot-skeleton"]'),
        editorVisible: !!document.querySelector('[data-testid="montacut-editor-shell"]'),
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        rev: boot.project?.current_rev,
        dirty: boot.dirty,
        saveState: document.querySelector('[data-testid="save-state-pill"]')?.textContent?.trim(),
        assetCards: document.querySelectorAll('[data-testid="asset-card"]').length,
        clipBodies: document.querySelectorAll('[data-clip-id]').length,
        previewLoaded: (() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })(),
        stateHash: boot.hashes?.state_hash,
      };
    })()`);
    await c.send('Fetch.disable');
    await c.send('Network.enable');
    await c.send('Network.setBlockedURLs', { urls: ['*/assets/*'] });
    await c.send('Page.navigate', { url: base + '/' });
    await sleep(400);
    verification.steps.resumeFirstPaint = await c.evalJs(`({
      bodyBg: getComputedStyle(document.body).backgroundColor,
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      appBg: getComputedStyle(document.querySelector('#app')).backgroundColor,
      editorMounted: !!document.querySelector('[data-testid="montacut-editor-shell"]'),
    })`);
    await c.shot('12-resumed-first-paint-dark.png');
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
  const c = await openChrome(9503, 'empty');
  try {
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await sleep(700);
    await c.shot('14-finder-drop-attempt.png');
    verification.steps.empty = await c.evalJs(`(() => {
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
    verification.steps.empty.highlighted = highlighted;
    verification.steps.empty.cleared = cleared;

    // Empty project output attempt.
    await c.evalJs(`document.querySelector('[data-testid="open-export-modal-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-modal"]')`, 10000);
    await sleep(300);
    await c.shot('14-empty-export-attempt.png');
    const emptyExport = await c.evalJs(`(() => {
      const modal = document.querySelector('[data-testid="export-modal"]');
      const badge = document.querySelector('[data-testid="export-state-badge"]');
      const gate = document.querySelector('[data-testid="export-modal"] .gate-box');
      const runBtn = document.querySelector('[data-testid="run-local-render-btn"]');
      return {
        state: modal?.getAttribute('data-render-state'),
        stateBadge: badge?.textContent?.trim(),
        gateState: gate?.getAttribute('data-gate-state'),
        gateText: gate?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 160),
        runBtnText: runBtn?.textContent?.trim(),
        runBtnDisabled: runBtn?.disabled ?? null,
      };
    })()`);
    verification.steps.emptyExport = emptyExport;
    if (emptyExport.runBtnDisabled === false) {
      await c.evalJs(`document.querySelector('[data-testid="run-local-render-btn"]').click()`);
      try {
        await c.wait(`!!document.querySelector('[data-testid="export-result-card"], [data-testid="export-failure-card"], [data-testid="export-cancelled-card"]')`, 20000);
      } catch {}
      await sleep(300);
      await c.shot('14-empty-export-result.png');
      verification.steps.emptyExport.afterRun = await c.evalJs(`(async () => {
        const st = await (await fetch('/api/render/status')).json();
        const card = document.querySelector('[data-testid="export-result-card"]') || document.querySelector('[data-testid="export-failure-card"]') || document.querySelector('[data-testid="export-cancelled-card"]');
        return {
          state: document.querySelector('[data-testid="export-modal"]')?.getAttribute('data-render-state'),
          badge: document.querySelector('[data-testid="export-state-badge"]')?.textContent?.trim(),
          cardText: card?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 240) ?? null,
          jobPhase: st.phase,
          jobError: st.last_error,
          outputPath: document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim() ?? null,
        };
      })()`);
    }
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
  console.log(JSON.stringify(verification, null, 2));
}

main().catch((e) => {
  console.error(e);
  verification.error = String(e?.stack || e);
  fs.writeFileSync(path.join(outDir, 'verification.json'), JSON.stringify(verification, null, 2));
  process.exit(1);
});
