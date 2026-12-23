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
const runRoot = path.join(outDir, 'run');
fs.rmSync(runRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
fs.mkdirSync(runRoot, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
  MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  MONTACUT_RUNTIME_CACHE: '/Volumes/montacut-vol/montacut-runtime-cache-p26',
  MONTACUT_U05_CACHE: '/Volumes/montacut-vol/u05-cache',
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
const git = (...args) => runCmd('git', ['-C', repoRoot, ...args]).out.trim();

const verification = {
  generatedAt: new Date().toISOString(),
  baseCommit: '23ac0f4229e885d2f8bc248959587c3a6a1793ed',
  branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
  build: {
    binaryPath: bin,
    binarySha256: sha256(bin),
    webIndexSha256: sha256(path.join(repoRoot, 'dist/web/index.html')),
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
function prepareSnapDir() {
  const dir = path.join(runRoot, 'snap');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(srcMediaRoot, path.join(dir, 'media'), { recursive: true });
  const project = JSON.parse(fs.readFileSync(srcMainProject, 'utf8'));
  const clip = project.timeline.clips.find((c) => c.clip_id === 'clp_video');
  // Shorten clip to 30 frames at the same 12f start so raw 87f/90f targets stay inside the 150f sequence.
  clip.tl_range.end.num = 42;
  clip.src_range.end.num = 30;
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(project, null, 2));
  return { dir, project: path.join(dir, 'project.json'), store: path.join(dir, 'store') };
}

const cursorExpr = `(() => {
  const q = (sel) => document.querySelector(sel);
  const cursor = (el) => el ? getComputedStyle(el).cursor : null;
  const clip = q('[data-clip-id="clp_video"]');
  const edge = clip?.querySelector('.edge-handle.left');
  const lane = q('.tl-row[data-track-id="trk_v1"] .track-lane');
  const ruler = q('.ruler-lane');
  const rail = q('.range-rail');
  return {
    toolMode: q('[data-testid="timeline-panel"]')?.getAttribute('data-tool-mode'),
    selectPressed: q('[aria-label="선택 도구"]')?.getAttribute('aria-pressed'),
    razorPressed: q('[aria-label="면도날 도구"]')?.getAttribute('aria-pressed'),
    clip: cursor(clip),
    edge: cursor(edge),
    lane: cursor(lane),
    ruler: cursor(ruler),
    rail: cursor(rail),
  };
})()`;

async function main() {
  const m = prepareMainDir();
  const srv = startServer('main', ['--project', m.project, '--store-dir', m.store]);
  const base = await srv.ready;
  const c = await openChrome(9521, 'main', 1480, 920);
  try {
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c.wait(`document.querySelectorAll('[data-testid="asset-card"]').length === 32`, 20000);
    await c.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 20000);
    await sleep(700);

    // ---------- Checklist 2: main editor / timeline structure ----------
    await c.shot('checklist-02-main-editor-1480x920.png', '메인 편집기 초기 (선택 모드, 아이콘 툴바, 트랙 3색, 연속 눈금자, 힌트바 제거)');
    const tlRect = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="timeline-panel"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await c.cropShot('checklist-02-timeline-toolbar-rail-crop.png', { x: tlRect.x, y: tlRect.y, width: tlRect.width, height: Math.min(tlRect.height, 240) }, '타임라인 툴바·트랙 헤더·연속 눈금자');
    await c.cropShot('checklist-02-track-headers-colors-crop.png', { x: tlRect.x, y: tlRect.y + 40, width: Math.min(tlRect.width, 560), height: Math.min(tlRect.height - 40, 210) }, '트랙 헤더 아이콘 토글·3색 코딩(비디오/마스터/가이드)');

    verification.steps.structure = await c.evalJs(`(() => {
      const tl = document.querySelector('[data-testid="timeline-panel"]');
      const toolbar = document.querySelector('[data-testid="timeline-toolbar"]');
      const buttons = [...toolbar.querySelectorAll('button')];
      const rows = [...document.querySelectorAll('.tl-row[data-track-id]')].map((row) => {
        const h = row.querySelector('.track-header');
        const cs = getComputedStyle(h);
        const clip = row.querySelector('.clip-box');
        const clipCs = clip ? getComputedStyle(clip) : null;
        return {
          trackId: row.dataset.trackId,
          kind: row.dataset.trackKind,
          tone: row.dataset.trackTone,
          headerText: h.innerText.replace(/\\s+/g, ' ').trim(),
          headerAria: h.getAttribute('aria-label'),
          borderLeft: cs.borderLeftColor,
          backgroundImage: cs.backgroundImage,
          clipBackground: clipCs?.backgroundColor ?? null,
          clipBackgroundImage: clipCs?.backgroundImage ?? null,
          toggles: [...h.querySelectorAll('.th-icon-btn')].map((b) => ({
            testid: b.dataset.testid,
            ariaLabel: b.getAttribute('aria-label'),
            title: b.getAttribute('title'),
            ariaPressed: b.getAttribute('aria-pressed'),
            hasSvg: !!b.querySelector('svg'),
            text: b.innerText.trim(),
          })),
        };
      });
      const ruler = document.querySelector('.ruler-lane');
      const rcs = ruler ? getComputedStyle(ruler) : null;
      return {
        toolbarButtons: buttons.map((b) => ({ testid: b.dataset.testid ?? null, aria: b.getAttribute('aria-label'), title: b.getAttribute('title'), text: b.innerText.trim(), hasSvg: !!b.querySelector('svg') })),
        iconOnly: buttons.every((b) => b.querySelector('svg') && b.innerText.trim() === ''),
        snapScope: document.querySelector('[data-testid="timeline-snap-toggle"]')?.dataset.snapScope ?? null,
        snapLabel: document.querySelector('[data-testid="timeline-snap-toggle"]')?.getAttribute('aria-label'),
        zoomCluster: !!document.querySelector('.zoom-cluster'),
        zoomReadout: document.querySelector('[data-testid="timeline-zoom-readout"]')?.textContent?.trim(),
        lodPillPresent: !!document.querySelector('.lod-pill'),
        rangeHintPresent: !!document.querySelector('[data-testid="range-hint"]'),
        rangeSlotPresent: !!document.querySelector('[data-testid="range-slot"]'),
        rulerBgImage: rcs?.backgroundImage ?? null,
        rulerBgRepeat: rcs?.backgroundRepeat ?? null,
        rulerBorderBottom: rcs?.borderBottom ?? null,
        tickCount: document.querySelectorAll('.ruler-lane .tick').length,
        rows,
      };
    })()`);

    // ---------- Checklist 2: B-02 replace area remains uncluttered after hint removal ----------
    await c.evalJs(`document.querySelector('[data-testid="source-asset-select"]').value = 'ast_v_01'; document.querySelector('[data-testid="source-asset-select"]').dispatchEvent(new Event('change', { bubbles: true }))`);
    await sleep(300);
    verification.steps.replaceArea = await c.evalJs(`(() => {
      const mb = document.querySelector('[data-testid="media-bin"]').getBoundingClientRect();
      const si = document.querySelector('[data-testid="media-bin"] .source-inspector').getBoundingClientRect();
      const inv = document.querySelector('[data-testid="inspector-replace-btn"]');
      const ir = inv?.getBoundingClientRect();
      const tl = document.querySelector('[data-testid="timeline-panel"]').getBoundingClientRect();
      return {
        floatingReplaceButton: !!document.querySelector('[data-testid="replace-selected-btn"]'),
        sourceContained: si.bottom <= mb.bottom + 0.5,
        inspectorReplaceVisible: !!inv,
        inspectorReplaceInViewport: !!ir && ir.top >= 0 && ir.bottom <= innerHeight && ir.left >= 0 && ir.right <= innerWidth,
        timelineTop: Math.round(tl.top),
        rangeHintPresent: !!document.querySelector('[data-testid="range-hint"]'),
      };
    })()`);
    await c.shot('checklist-02-replace-area-1480x920.png', 'B-02 교체 버튼 영역: 플로팅 교체 없음, 힌트바 제거 상태');

    // ---------- §2-2 pointer modes + shortcuts A/B ----------
    verification.steps.pointerSelect = await c.evalJs(cursorExpr);
    await c.shot('checklist-06-pointer-select-1480x920.png', '선택 모드(A): 커서 grab/col-resize, 툴바 선택 active');
    await c.key('KeyB', 'b', 66);
    await c.wait(`document.querySelector('[data-testid="timeline-panel"]')?.getAttribute('data-tool-mode') === 'razor'`, 5000);
    verification.steps.pointerRazor = await c.evalJs(cursorExpr);
    await c.shot('checklist-06-pointer-razor-1480x920.png', '면도날 모드(B): 클립·핸들·레인·눈금자·레일 crosshair, 툴바 면도날 active');
    await c.key('KeyA', 'a', 65);
    await c.wait(`document.querySelector('[data-testid="timeline-panel"]')?.getAttribute('data-tool-mode') === 'select'`, 5000);
    verification.steps.pointerBackToSelect = await c.evalJs(cursorExpr);

    // ---------- Snap toggle shortcut N + global/track concept separation ----------
    const snapBefore = await c.evalJs(`document.querySelector('[data-testid="timeline-snap-toggle"]').getAttribute('aria-pressed')`);
    await c.key('KeyN', 'n', 78);
    await c.wait(`document.querySelector('[data-testid="timeline-snap-toggle"]').getAttribute('aria-pressed') !== '${snapBefore}'`, 5000);
    verification.steps.snapShortcutOff = await c.evalJs(`(() => {
      const b = document.querySelector('[data-testid="timeline-snap-toggle"]');
      return { pressed: b.getAttribute('aria-pressed'), aria: b.getAttribute('aria-label'), title: b.getAttribute('title') };
    })()`);
    await c.key('KeyN', 'n', 78);
    await c.wait(`document.querySelector('[data-testid="timeline-snap-toggle"]').getAttribute('aria-pressed') === '${snapBefore}'`, 5000);
    verification.steps.snapShortcutOn = await c.evalJs(`(() => {
      const b = document.querySelector('[data-testid="timeline-snap-toggle"]');
      return { pressed: b.getAttribute('aria-pressed'), aria: b.getAttribute('aria-label'), title: b.getAttribute('title') };
    })()`);

    // ---------- Track header icon toggles + magnetic confirm bar ----------
    const revBeforeMag = await c.evalJs(`(async () => (await (await fetch('/api/bootstrap')).json()).project.current_rev)()`);
    await c.clickSelector('[data-testid="track-magnetic-toggle-trk_v1"]');
    await c.wait(`!!document.querySelector('[data-testid="magnetic-confirm-bar"]')`, 5000);
    verification.steps.magneticConfirm = await c.evalJs(`(() => {
      const bar = document.querySelector('[data-testid="magnetic-confirm-bar"]');
      const btn = document.querySelector('[data-testid="track-magnetic-toggle-trk_v1"]');
      return {
        text: bar?.innerText.replace(/\\s+/g, ' ').trim(),
        hasRawTrackId: /trk_/.test(bar?.innerText ?? ''),
        hasRawMagneticMode: /magnetic_mode/.test(bar?.innerText ?? ''),
        toggleAria: btn?.getAttribute('aria-label'),
        toggleTitle: btn?.getAttribute('title'),
        togglePressed: btn?.getAttribute('aria-pressed'),
      };
    })()`);
    await c.shot('checklist-02-magnetic-confirm-1480x920.png', '트랙 헤더 마그네틱 아이콘 토글 확인바 (원시 ID/용어 제거)');
    await c.evalJs(`[...document.querySelectorAll('[data-testid="magnetic-confirm-bar"] button')].find((b) => b.textContent.trim() === '취소')?.click()`);
    await c.wait(`!document.querySelector('[data-testid="magnetic-confirm-bar"]')`, 5000);
    const revAfterCancel = await c.evalJs(`(async () => (await (await fetch('/api/bootstrap')).json()).project.current_rev)()`);
    verification.steps.magneticCancel = { revBefore: revBeforeMag, revAfter: revAfterCancel };

    const revBeforeExportToggle = await c.evalJs(`(async () => (await (await fetch('/api/bootstrap')).json()).project.current_rev)()`);
    await c.clickSelector('[data-testid="track-export-toggle-trk_v1"]');
    await c.wait(`(async () => { const b = await (await fetch('/api/bootstrap')).json(); return b.project.current_rev > ${revBeforeExportToggle} && b.project.timeline.tracks.find((t) => t.track_id === 'trk_v1').export_enabled === false; })()`, 8000);
    verification.steps.trackExportToggleOff = await c.evalJs(`(() => {
      const b = document.querySelector('[data-testid="track-export-toggle-trk_v1"]');
      return { pressed: b.getAttribute('aria-pressed'), aria: b.getAttribute('aria-label'), title: b.getAttribute('title'), svg: !!b.querySelector('svg') };
    })()`);
    await c.clickSelector('[data-testid="track-export-toggle-trk_v1"]');
    await c.wait(`(async () => { const b = await (await fetch('/api/bootstrap')).json(); return b.project.timeline.tracks.find((t) => t.track_id === 'trk_v1').export_enabled === true; })()`, 8000);
    verification.steps.trackExportToggleOn = await c.evalJs(`(() => {
      const b = document.querySelector('[data-testid="track-export-toggle-trk_v1"]');
      return { pressed: b.getAttribute('aria-pressed'), aria: b.getAttribute('aria-label'), title: b.getAttribute('title') };
    })()`);

    // ---------- Range toolbar replaces fixed-height toolbar; no hint bar, no layout shift ----------
    const layoutBefore = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="timeline-focus-target"]').getBoundingClientRect(); return { y: r.y, h: r.height }; })()`);
    const rulerBox = await c.evalJs(`(() => { const r = document.querySelector('.ruler-lane').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    // 24fps * 48px/s = 2px/frame. Drag 20f -> 60f on ruler.
    const x20 = rulerBox.x + (20 / 24) * 48;
    const x60 = rulerBox.x + (60 / 24) * 48;
    const ry = rulerBox.y + rulerBox.h / 2;
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x20, y: ry, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 6; i++) {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x20 + ((x60 - x20) * i) / 6, y: ry, button: 'left', buttons: 1 });
      await sleep(25);
    }
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x60, y: ry, button: 'left', buttons: 0, clickCount: 1 });
    await c.wait(`!!document.querySelector('[data-testid="range-toolbar"]')`, 5000);
    await sleep(200);
    const layoutAfter = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="timeline-focus-target"]').getBoundingClientRect(); return { y: r.y, h: r.height }; })()`);
    verification.steps.rangeToolbar = await c.evalJs(`(() => ({
      rangeToolbar: !!document.querySelector('[data-testid="range-toolbar"]'),
      rangeHintPresent: !!document.querySelector('[data-testid="range-hint"]'),
      rangeSlotPresent: !!document.querySelector('[data-testid="range-slot"]'),
      summary: document.querySelector('[data-testid="range-summary"]')?.textContent?.trim(),
      toolbarHeight: Math.round(document.querySelector('[data-testid="timeline-toolbar"]').getBoundingClientRect().height),
    }))()`);
    verification.steps.rangeToolbar.layoutBefore = layoutBefore;
    verification.steps.rangeToolbar.layoutAfter = layoutAfter;
    verification.steps.rangeToolbar.layoutDelta = { y: +(layoutAfter.y - layoutBefore.y).toFixed(2), h: +(layoutAfter.h - layoutBefore.h).toFixed(2) };
    await c.shot('checklist-02-range-selected-1480x920.png', '구간 선택 시 툴바 교체(힌트바 없음, 레이아웃 이동 0)');
    await c.clickSelector('[data-testid="range-clear-btn"]');
    await c.wait(`!document.querySelector('[data-testid="range-toolbar"]')`, 5000);

    // ---------- Minimum supported viewport ----------
    await c.setViewport(900, 700);
    await sleep(350);
    await c.shot('checklist-02-layout-900x700.png', '최소 지원 창 900x700 타임라인/툴바/트랙 헤더');
    verification.steps.layout900 = await c.evalJs(`(() => {
      const tl = document.querySelector('[data-testid="timeline-panel"]').getBoundingClientRect();
      const h = document.querySelector('.track-header')?.getBoundingClientRect();
      return { docScrollWidth: document.documentElement.scrollWidth, innerWidth, timelineInViewport: tl.left >= 0 && tl.right <= innerWidth + 0.5, headerWidth: h ? Math.round(h.width) : null, rangeHintPresent: !!document.querySelector('[data-testid="range-hint"]') };
    })()`);
    await c.setViewport(1480, 920);
    await sleep(250);

    // ---------- Output regression via existing modal (UI/API/recipe) ----------
    await c.evalJs(`document.querySelector('[data-testid="open-export-modal-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-modal"]')`, 10000);
    await sleep(250);
    const setField = async (selector, value) => {
      await c.evalJs(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        el.value = ${JSON.stringify(String(value))};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await sleep(100);
    };
    const setSelectAt = async (idx, value) => {
      await c.evalJs(`(() => {
        const el = document.querySelectorAll('[data-testid="export-settings"] select')[${idx}];
        el.value = ${JSON.stringify(String(value))};
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await sleep(100);
    };
    await setSelectAt(0, 'mp4');
    await setSelectAt(1, '9:16');
    await setSelectAt(2, '1280');
    await setSelectAt(3, '24');
    await setField('[data-testid="export-settings"] input[type="number"]', '8');
    await c.evalJs(`(() => { const sel = document.querySelectorAll('[data-testid="export-advanced-qa"] select')[1]; sel.value = 'veryfast'; sel.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(150);
    const t0 = Date.now();
    await c.evalJs(`document.querySelector('[data-testid="run-local-render-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-result-card"]')`, 180000);
    const elapsed = Date.now() - t0;
    await sleep(350);
    await c.shot('checklist-06-export-result-regression.png', '출력 회귀: 로컬 출력 성공 결과 카드');
    verification.steps.exportRegression = await c.evalJs(`(() => {
      const card = document.querySelector('[data-testid="export-result-card"]');
      const body = document.querySelector('[data-testid="export-modal-body"]');
      const footer = document.querySelector('[data-testid="export-modal-footer"]');
      const cr = card.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      return {
        state: document.querySelector('[data-testid="export-modal"]')?.getAttribute('data-render-state'),
        outputPath: document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim(),
        resultCardInViewport: cr.top >= 0 && cr.bottom <= innerHeight,
        resultCardBottomVsFooter: Math.round(cr.bottom) + ' <= ' + Math.round(fr.top),
        bodyScrollable: body.scrollHeight > body.clientHeight + 1,
        qaClosedByDefault: document.querySelector('[data-testid="export-result-qa-details"]') ? !document.querySelector('[data-testid="export-result-qa-details"]').open : null,
      };
    })()`);
    verification.steps.exportRegression.wallMs = elapsed;
    const outPath = verification.steps.exportRegression.outputPath;
    if (outPath && fs.existsSync(outPath)) {
      const ffprobe = runCmd('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath]);
      let probe = null;
      try { probe = JSON.parse(ffprobe.out); } catch {}
      const v = probe?.streams?.find((s) => s.codec_type === 'video');
      const a = probe?.streams?.find((s) => s.codec_type === 'audio');
      const recipeCandidates = [
        outPath.replace(/\.mp4$/i, '.recipe.json'),
        path.join(path.dirname(outPath), 'sw_bitexact.recipe.json'),
      ];
      const recipePath = recipeCandidates.find((p) => fs.existsSync(p)) ?? recipeCandidates[0];
      verification.steps.outputFile = {
        path: outPath,
        exists: true,
        size: fs.statSync(outPath).size,
        sha256: sha256(outPath),
        ffprobeOk: ffprobe.ok,
        width: v?.width, height: v?.height, fps: v?.r_frame_rate, nb_frames: v?.nb_frames,
        audioCodec: a?.codec_name, audioRate: a?.sample_rate, audioChannels: a?.channels,
        decode: runCmd('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-i', outPath, '-f', 'null', '-'], 60000).ok,
        recipeExists: fs.existsSync(recipePath),
        recipePath,
        recipeHash: fs.existsSync(recipePath) ? JSON.parse(fs.readFileSync(recipePath, 'utf8')).recipe_hash ?? null : null,
      };
    }
  } finally {
    try { c.chrome.kill('SIGKILL'); } catch {}
    try { srv.proc.kill('SIGKILL'); } catch {}
  }
  fs.writeFileSync(path.join(outDir, 'main-server.log'), srv.getLogs());

  // ---------- Snap ON 90f / OFF 87f (p18 regression) ----------
  const sm = prepareSnapDir();
  const srv2 = startServer('snap', ['--project', sm.project, '--store-dir', sm.store]);
  const base2 = await srv2.ready;
  const c2 = await openChrome(9522, 'snap', 1480, 920);
  try {
    await c2.send('Page.navigate', { url: base2 + '/' });
    await c2.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c2.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c2.wait(`!!document.querySelector('[data-clip-id="clp_video"]')`, 20000);
    await sleep(500);
    // Seek playhead to 90f via ruler click (24fps * 48px/s = 2px/frame).
    const r2 = await c2.evalJs(`(() => { const r = document.querySelector('.ruler-lane').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    await c2.clickAt(r2.x + (90 / 24) * 48, r2.y + r2.h / 2, 'left');
    await c2.wait(`document.querySelector('.ruler-lane')?.getAttribute('aria-valuenow') === '90'`, 5000);
    // Ensure global snap ON.
    const snapPressed = await c2.evalJs(`document.querySelector('[data-testid="timeline-snap-toggle"]').getAttribute('aria-pressed')`);
    if (snapPressed !== 'true') {
      await c2.clickSelector('[data-testid="timeline-snap-toggle"]');
      await c2.wait(`document.querySelector('[data-testid="timeline-snap-toggle"]').getAttribute('aria-pressed') === 'true'`, 5000);
    }

    async function dragClipToRaw(targetRawStart) {
      const cr = await c2.evalJs(`(() => { const r = document.querySelector('[data-clip-id="clp_video"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
      const startFrame = await c2.evalJs(`(async () => { const b = await (await fetch('/api/bootstrap')).json(); return b.project.timeline.clips.find((c) => c.clip_id === 'clp_video').tl_range.start.num; })()`);
      const sx = cr.x + Math.min(30, cr.w / 2);
      const sy = cr.y + cr.h / 2;
      const dx = (targetRawStart - startFrame) * 2; // 24fps @ 48px/s => 2px/frame
      await c2.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', buttons: 1, clickCount: 1 });
      for (let i = 1; i <= 10; i++) {
        await c2.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sx + (dx * i) / 10, y: sy, button: 'left', buttons: 1 });
        await sleep(25);
      }
      await sleep(120);
      const hud = await c2.evalJs(`document.querySelector('[data-testid="timeline-drag-hud"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null`);
      return { hud, releaseX: sx + dx, releaseY: sy };
    }

    // ON: raw 87f snaps to playhead 90f.
    const onDrag = await dragClipToRaw(87);
    await c2.shot('checklist-06-snap-on-90f-drag.png', '자석 ON: 원시 87f 드래그 중 재생헤드 90f 스냅 HUD');
    await c2.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: onDrag.releaseX, y: onDrag.releaseY, button: 'left', buttons: 0, clickCount: 1 });
    await c2.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 완료')`, 10000);
    await sleep(300);
    const onStart = await c2.evalJs(`(async () => { const b = await (await fetch('/api/bootstrap')).json(); return b.project.timeline.clips.find((c) => c.clip_id === 'clp_video').tl_range.start.num; })()`);
    await c2.shot('checklist-06-snap-on-90f-after.png', '자석 ON: 커밋 후 시작 90f');
    // Undo back to 12f.
    await c2.clickSelector('[data-testid="undo-btn"]');
    await c2.wait(`(async () => { const b = await (await fetch('/api/bootstrap')).json(); return b.project.timeline.clips.find((c) => c.clip_id === 'clp_video').tl_range.start.num === 12; })()`, 8000);
    await sleep(250);

    // OFF via N: raw 87f stays 87f.
    await c2.key('KeyN', 'n', 78);
    await c2.wait(`document.querySelector('[data-testid="timeline-snap-toggle"]').getAttribute('aria-pressed') === 'false'`, 5000);
    const offDrag = await dragClipToRaw(87);
    await c2.shot('checklist-06-snap-off-87f-drag.png', '자석 OFF(N): 원시 87f 그대로 유지 HUD');
    await c2.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: offDrag.releaseX, y: offDrag.releaseY, button: 'left', buttons: 0, clickCount: 1 });
    await c2.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 완료')`, 10000);
    await sleep(300);
    const offStart = await c2.evalJs(`(async () => { const b = await (await fetch('/api/bootstrap')).json(); return b.project.timeline.clips.find((c) => c.clip_id === 'clp_video').tl_range.start.num; })()`);
    await c2.shot('checklist-06-snap-off-87f-after.png', '자석 OFF: 커밋 후 시작 87f');

    verification.steps.snapRegression = {
      playhead: 90,
      snapOn: { hud: onDrag.hud, committedStart: onStart },
      snapOff: { hud: offDrag.hud, committedStart: offStart },
    };
  } finally {
    try { c2.chrome.kill('SIGKILL'); } catch {}
    try { srv2.proc.kill('SIGKILL'); } catch {}
  }
  fs.writeFileSync(path.join(outDir, 'snap-server.log'), srv2.getLogs());

  fs.writeFileSync(path.join(outDir, 'verification.json'), JSON.stringify(verification, null, 2));
  console.log(JSON.stringify(verification.steps, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
