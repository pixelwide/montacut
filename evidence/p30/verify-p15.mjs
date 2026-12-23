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
  baseCommit: git('rev-parse', 'HEAD'),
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
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}" });
  await setViewport(width, height);
  return { chrome, send, evalJs, shot, cropShot, wait, setViewport, clickAt, clickSelector };
}

function prepareMainDir() {
  const dir = path.join(runRoot, 'main');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(srcMediaRoot, path.join(dir, 'media'), { recursive: true });
  const project = JSON.parse(fs.readFileSync(srcMainProject, 'utf8'));
  // Test fixture only (original source untouched): add subtitle track/subtitle and one beat
  // so selection-driven tab switching can be verified for every object type.
  project.timeline.tracks.push({
    track_id: 'trk_sub', kind: 'subtitle', order: 3,
    magnetic_mode: false, muted: false, export_enabled: true,
  });
  project.timeline.subtitles.push({
    subtitle_id: 'sub_p12_fixture',
    track_id: 'trk_sub',
    tl_range: {
      start: { num: 0, timebase: 24, rate_den: 1 },
      end: { num: 45, timebase: 24, rate_den: 1 },
    },
    text: '검수용 자막',
    language: 'ko',
    font_sha256: null,
  });
  project.timeline.markers.beats.push({
    beat_id: 'bm_p12_fixture',
    kind: 'choreo_cue',
    time: { num: 60, timebase: 24, rate_den: 1 },
    bar_index: null, beat_in_bar: null, is_downbeat: null,
    cut_intent: true, source: 'manual', human_verified: true,
  });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(project, null, 2));
  return { dir, project: path.join(dir, 'project.json'), store: path.join(dir, 'store'), out: path.join(dir, 'out') };
}

const inspectorRectExpr = `(() => {
  const r = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: +b.x.toFixed(2), y: +b.y.toFixed(2), w: +b.width.toFixed(2), h: +b.height.toFixed(2) };
  };
  return {
    inspector: r('[data-testid="inspector-panel"]'),
    tabs: r('[data-testid="inspector-tabs"]'),
    tabBody: r('[data-testid="inspector-tab-body"]'),
    upperRow: r('.upper-row'),
    workspace: r('.workspace-grid'),
    timeline: r('[data-testid="timeline-panel"]'),
  };
})()`;

async function main() {
  const m = prepareMainDir();
  const srv = startServer('main', ['--project', m.project, '--store-dir', m.store]);
  const base = await srv.ready;
  const c = await openChrome(9531, 'main', 1480, 920);
  try {
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c.wait(`document.querySelectorAll('[data-testid="asset-card"]').length === 32`, 20000);
    await sleep(700);

    const boot0 = await c.evalJs(`(async () => await (await fetch('/api/bootstrap')).json())()`);
    verification.steps.initial = {
      selectedClipIds: boot0.view_state?.selected_clip_ids ?? boot0.view_state?.selected_clip_ids,
      rev: boot0.project?.current_rev,
      clips: boot0.project?.timeline?.clips?.length,
    };

    // ---------- Tabs: 4 horizontal fixed tabs, initial no-selection rules ----------
    verification.steps.tabs = await c.evalJs(`(() => {
      const tablist = document.querySelector('[data-testid="inspector-tabs"]');
      const tabs = [...tablist.querySelectorAll('button[role="tab"]')].map((b) => {
        const r = b.getBoundingClientRect();
        return {
          testid: b.dataset.testid,
          label: b.innerText.trim(),
          selected: b.getAttribute('aria-selected'),
          hasIcon: !!b.querySelector('svg'),
          x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2),
        };
      });
      const inv = document.querySelector('[data-testid="inspector-panel"]');
      return {
        role: tablist.getAttribute('role'),
        tabCount: tabs.length,
        tabs,
        sameRow: tabs.every((t) => Math.abs(t.y - tabs[0].y) < 0.5),
        equalHeight: tabs.every((t) => Math.abs(t.h - tabs[0].h) < 0.5),
        activeTab: document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab,
        initialSourceBlock: !!document.querySelector('[data-testid="inspector-source-summary"]'),
        rawCodeHits: ['HARD_LOCK', 'AI_GUARD', 'muted=true', 'policy=', 'tol='].filter((s) => inv.innerText.includes(s)),
        tablistWidth: Math.round(tablist.getBoundingClientRect().width),
      };
    })()`);
    await c.shot('checklist-07-inspector-initial-1480x920.png', 'M-02: 인스펙터 4탭 초기 상태(미선택, 중복 소스 블록 제거)');
    const invRect = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="inspector-panel"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    await c.cropShot('checklist-07-inspector-tabs-crop.png', invRect, 'M-02: 인스펙터 가로 4탭 클립|색감·효과|자막|마커');

    // ---------- Tab switch layout stability (CLS 0) ----------
    const tabLayouts = {};
    for (const tab of ['clip', 'effects', 'subtitle', 'marker']) {
      await c.clickSelector(`[data-testid="inspector-tab-${tab}"]`);
      await c.wait(`document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab === '${tab}'`, 5000);
      await sleep(150);
      tabLayouts[tab] = await c.evalJs(`(() => {
        const body = document.querySelector('[data-testid="inspector-tab-body"]');
        const panel = document.querySelector('[data-testid="inspector-panel-${tab}"]');
        const rects = ${inspectorRectExpr};
        return {
          ...rects,
          bodyClientHeight: body.clientHeight,
          bodyScrollHeight: body.scrollHeight,
          bodyScrollbarGutter: getComputedStyle(body).scrollbarGutter,
          panelVisible: !!panel && panel.getBoundingClientRect().height > 0,
          selectedAria: document.querySelector('[data-testid="inspector-tab-${tab}"]').getAttribute('aria-selected'),
        };
      })()`);
      await c.shot(`checklist-07-inspector-tab-${tab}-1480x920.png`, `M-02: 인스펙터 ${tab} 탭 전환(레이아웃 이동 0)`);
    }
    const rectKeys = ['inspector', 'tabs', 'tabBody', 'upperRow', 'workspace', 'timeline'];
    const maxDelta = {};
    for (const key of rectKeys) {
      let max = 0;
      const baseRect = tabLayouts.clip[key];
      for (const tab of ['clip', 'effects', 'subtitle', 'marker']) {
        const r = tabLayouts[tab][key];
        for (const f of ['x', 'y', 'w', 'h']) max = Math.max(max, Math.abs(r[f] - baseRect[f]));
      }
      maxDelta[key] = +max.toFixed(2);
    }
    verification.steps.tabLayouts = tabLayouts;
    verification.steps.layoutDeltaMaxPx = maxDelta;

    // ---------- Selection-driven tab rules: clip / subtitle / marker ----------
    await c.clickSelector('.clip-box[data-clip-id="clp_video"]');
    await c.wait(`document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab === 'clip'`, 5000);
    await sleep(250);
    verification.steps.selectClip = await c.evalJs(`(() => {
      const inv = document.querySelector('[data-testid="inspector-panel"]');
      const audio = document.querySelector('[data-testid="inspector-audio-state"]');
      return {
        activeTab: document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab,
        sourceBlock: !!document.querySelector('[data-testid="inspector-source-summary"]'),
        audioText: audio?.innerText.trim(),
        audioMuted: audio?.dataset.muted,
        rawCodeHits: ['HARD_LOCK', 'AI_GUARD', 'muted=true', 'policy=', 'tol='].filter((s) => inv.innerText.includes(s)),
      };
    })()`);
    await c.shot('checklist-07-inspector-selection-clip-1480x920.png', '선택 객체별 표시 규칙: 클립 선택 시 클립 탭 자동 활성·소스 블록 표시');

    await c.clickSelector('[data-testid="inspector-tab-effects"]');
    await c.wait(`document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab === 'effects'`, 5000);
    await c.clickSelector('.subtitle-box');
    await c.wait(`document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab === 'subtitle'`, 5000);
    await sleep(150);
    const subtitleAuto = await c.evalJs(`(() => ({
      activeTab: document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab,
      hasSubtitlePanel: !!document.querySelector('[data-testid="inspector-panel-subtitle"]'),
      applyLabel: [...document.querySelectorAll('[data-testid="inspector-panel-subtitle"] button')].map((b) => b.innerText.trim()).find((t) => t.includes('자막 적용')) ?? null,
      hasUpdateSubtitleCode: document.querySelector('[data-testid="inspector-panel-subtitle"]').innerText.includes('UpdateSubtitle'),
    }))()`);
    await c.shot('checklist-07-inspector-tab-subtitle-selected-1480x920.png', '선택 객체별 표시 규칙: 자막 선택 시 자막 탭 자동 활성');

    await c.clickSelector('.marker-pin.beat');
    await c.wait(`document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab === 'marker'`, 5000);
    await sleep(150);
    const markerAuto = await c.evalJs(`(() => {
      const panel = document.querySelector('[data-testid="inspector-panel-marker"]');
      return {
        activeTab: document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab,
        hasMarkerPanel: !!panel,
        kindOptions: [...panel.querySelectorAll('select option')].map((o) => o.textContent.trim()),
        rawKindHits: ['downbeat_grid', 'choreo_cue', 'part_boundary'].filter((s) => panel.innerText.includes(s)),
      };
    })()`);
    await c.shot('checklist-07-inspector-tab-marker-selected-1480x920.png', '선택 객체별 표시 규칙: 마커 선택 시 마커 탭 자동 활성');

    verification.steps.selectionRules = { subtitleAuto, markerAuto };

    // ---------- Layout stability with a selected clip + full effects content ----------
    await c.clickSelector('[data-testid="inspector-tab-clip"]');
    await c.wait(`document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab === 'clip'`, 5000);
    const filledLayouts = {};
    for (const tab of ['clip', 'effects', 'subtitle', 'marker']) {
      await c.clickSelector(`[data-testid="inspector-tab-${tab}"]`);
      await c.wait(`document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab === '${tab}'`, 5000);
      await sleep(180);
      filledLayouts[tab] = await c.evalJs(`(() => {
        const body = document.querySelector('[data-testid="inspector-tab-body"]');
        const rects = ${inspectorRectExpr};
        return {
          ...rects,
          bodyClientHeight: body.clientHeight,
          bodyScrollHeight: body.scrollHeight,
          internalScroll: body.scrollHeight > body.clientHeight,
          inspectorOverflow: getComputedStyle(document.querySelector('[data-testid="inspector-panel"]')).overflow,
        };
      })()`);
    }
    const filledDelta = {};
    for (const key of rectKeys) {
      let max = 0;
      const baseRect = filledLayouts.clip[key];
      for (const tab of ['clip', 'effects', 'subtitle', 'marker']) {
        const r = filledLayouts[tab][key];
        for (const f of ['x', 'y', 'w', 'h']) max = Math.max(max, Math.abs(r[f] - baseRect[f]));
      }
      filledDelta[key] = +max.toFixed(2);
    }
    verification.steps.filledTabLayouts = filledLayouts;
    verification.steps.filledLayoutDeltaMaxPx = filledDelta;

    // ---------- Effects: actual apply, save, reload restore, fake preview removal ----------
    // clp_video is already selected from the selection-rule step; return to the clip tab manually.
    await c.clickSelector('[data-testid="inspector-tab-clip"]');
    await c.wait(`document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab === 'clip'`, 5000);
    await c.clickSelector('[data-testid="inspector-tab-effects"]');
    await c.wait(`document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab === 'effects'`, 5000);
    await sleep(200);
    verification.steps.effectsInitial = await c.evalJs(`(() => {
      const panel = document.querySelector('[data-testid="effects-panel"]');
      const cs = getComputedStyle(panel);
      return {
        present: !!panel,
        fakePreviewPresent: !!document.querySelector('[data-testid="effect-preview"]'),
        panelHasGradient: cs.backgroundImage.includes('gradient') || [...panel.querySelectorAll('*')].some((el) => getComputedStyle(el).backgroundImage.includes('gradient')),
      };
    })()`);

    const revBeforeEffect = await c.evalJs(`(async () => (await (await fetch('/api/bootstrap')).json()).project.current_rev)()`);
    await c.evalJs(`(() => {
      const panel = document.querySelector('[data-testid="effects-panel"]');
      const styleBtn = [...panel.querySelectorAll('button')].find((b) => b.textContent.trim() === '필름');
      styleBtn.click();
      const presetSel = [...panel.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === '따뜻하게'));
      presetSel.value = '따뜻하게';
      presetSel.dispatchEvent(new Event('change', { bubbles: true }));
      const strengthLabel = [...panel.querySelectorAll('label')].find((l) => l.textContent.includes('프리셋 강도'));
      const range = strengthLabel.querySelector('input[type="range"]');
      range.value = '0.6';
      range.dispatchEvent(new Event('input', { bubbles: true }));
      const saveBtn = [...panel.querySelectorAll('button')].find((b) => b.textContent.includes('효과 레시피 저장'));
      saveBtn.click();
    })()`);
    await sleep(300);
    verification.steps.effectsSaved = await c.evalJs(`(() => {
      const panel = document.querySelector('[data-testid="effects-panel"]');
      const stored = JSON.parse(localStorage.getItem('montacut-effect-recipes') || '{}');
      return {
        note: panel.querySelector('.note')?.textContent?.trim(),
        storedClip: stored.clp_video ?? null,
        activeStyle: [...panel.querySelectorAll('button.active')].map((b) => b.textContent.trim()),
        presetValue: [...panel.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === '따뜻하게'))?.value,
      };
    })()`);

    // Apply a real transition command through the existing edit API.
    await c.evalJs(`(() => {
      const panel = document.querySelector('[data-testid="effects-panel"]');
      const sel = panel.querySelector('[data-testid="transition-kind"]');
      sel.value = 'wipe';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const lenLabel = [...panel.querySelectorAll('label')].find((l) => l.textContent.includes('길이'));
      const inp = lenLabel.querySelector('input[type="number"]');
      inp.value = '12';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      [...panel.querySelectorAll('button')].find((b) => b.textContent.includes('전환 적용')).click();
    })()`);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 완료')`, 10000);
    await sleep(250);
    const bootAfterEffect = await c.evalJs(`(async () => await (await fetch('/api/bootstrap')).json())()`);
    const clipAfterEffect = bootAfterEffect.project.timeline.clips.find((cl) => cl.clip_id === 'clp_video');
    verification.steps.effectsApplied = {
      revBefore: revBeforeEffect,
      revAfter: bootAfterEffect.project.current_rev,
      transitionIn: clipAfterEffect.transition_in,
      status: await c.evalJs(`document.querySelector('[data-testid="status-banner"]')?.textContent?.trim()`),
    };
    await c.shot('checklist-07-inspector-effects-applied-1480x920.png', '색감·효과 탭: 실제 전환 적용 커밋 + 효과 레시피 저장');

    // Reload page (same browser profile/localStorage) and verify recipe restore.
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await sleep(500);
    await c.clickSelector('.clip-box[data-clip-id="clp_video"]');
    await c.wait(`document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab === 'clip'`, 5000);
    await c.clickSelector('[data-testid="inspector-tab-effects"]');
    await c.wait(`document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab === 'effects'`, 5000);
    await sleep(250);
    verification.steps.effectsRestored = await c.evalJs(`(() => {
      const panel = document.querySelector('[data-testid="effects-panel"]');
      const presetSel = [...panel.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === '따뜻하게'));
      const strengthLabel = [...panel.querySelectorAll('label')].find((l) => l.textContent.includes('프리셋 강도'));
      return {
        activeStyle: [...panel.querySelectorAll('button.active')].map((b) => b.textContent.trim()),
        presetValue: presetSel?.value,
        presetStrength: strengthLabel?.querySelector('input[type="range"]')?.value,
        stored: JSON.parse(localStorage.getItem('montacut-effect-recipes') || '{}').clp_video ?? null,
      };
    })()`);
    await c.shot('checklist-07-inspector-restored-1480x920.png', '저장·복원: 새로고침 후 클립 효과 레시피 복원');

    // ---------- Locks: user language + icons, no raw code strings ----------
    await c.clickSelector('[data-testid="inspector-tab-clip"]');
    await c.wait(`document.querySelector('[data-testid="inspector-tab-body"]')?.dataset.activeTab === 'clip'`, 5000);
    const revBeforeLock = await c.evalJs(`(async () => (await (await fetch('/api/bootstrap')).json()).project.current_rev)()`);
    await c.clickSelector('[data-testid="inspector-hard-lock-btn"]');
    await c.wait(`!!document.querySelector('[data-testid="inspector-lock-warning"]')`, 10000);
    await sleep(250);
    const hardLock = await c.evalJs(`(() => {
      const inv = document.querySelector('[data-testid="inspector-panel"]');
      return {
        rev: null,
        warning: document.querySelector('[data-testid="inspector-lock-warning"]')?.innerText.replace(/\\s+/g, ' ').trim(),
        lockBadge: document.querySelector('.lock-badge')?.innerText.trim(),
        rawHits: ['HARD_LOCK', 'AI_GUARD', 'policy=', 'tol=', 'muted=true'].filter((s) => inv.innerText.includes(s)),
        hasLockIcon: !!document.querySelector('.lock-badge svg'),
      };
    })()`);
    const bootHard = await c.evalJs(`(async () => await (await fetch('/api/bootstrap')).json())()`);
    hardLock.revBefore = revBeforeLock;
    hardLock.revAfter = bootHard.project.current_rev;
    hardLock.lockStrength = bootHard.project.lock_table[0]?.strength ?? null;
    await c.shot('checklist-07-inspector-locks-1480x920.png', 'M-02: 하드 잠금/AI 보호 사용자 언어·아이콘 치환(원시 코드 0)');

    // Unlock hard lock, then apply AI guard.
    await c.evalJs(`(() => { const item = document.querySelector('[data-lock-strength="HARD_LOCK"]'); item?.querySelector('button')?.click(); })()`);
    await c.wait(`!document.querySelector('[data-testid="inspector-lock-warning"]')`, 10000);
    await sleep(200);
    await c.clickSelector('[data-testid="inspector-ai-guard-btn"]');
    await c.wait(`[...document.querySelectorAll('.lock-badge')].some((b) => b.innerText.includes('AI 보호'))`, 10000);
    await sleep(200);
    const aiGuard = await c.evalJs(`(() => {
      const inv = document.querySelector('[data-testid="inspector-panel"]');
      return {
        badges: [...document.querySelectorAll('.lock-badge')].map((b) => ({ text: b.innerText.trim(), hasIcon: !!b.querySelector('svg') })),
        rawHits: ['HARD_LOCK', 'AI_GUARD', 'policy=', 'tol=', 'muted=true'].filter((s) => inv.innerText.includes(s)),
      };
    })()`);
    verification.steps.locks = { hardLock, aiGuard };

    // ---------- Minimum viewport regression ----------
    await c.setViewport(900, 700);
    await sleep(300);
    verification.steps.layout900 = await c.evalJs(`(() => {
      const tabs = [...document.querySelectorAll('[data-testid="inspector-tabs"] button')].map((b) => {
        const r = b.getBoundingClientRect();
        return { label: b.innerText.trim(), w: Math.round(r.width), h: Math.round(r.height), inViewport: r.right <= innerWidth + 0.5 };
      });
      return {
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth,
        tabs,
        sameRow: tabs.length === 4,
      };
    })()`);
    await c.shot('checklist-07-inspector-layout-900x700.png', '최소 창 900x700: 인스펙터 4탭 가로 유지·가로 스크롤 없음');
    await c.setViewport(1480, 920);
    await sleep(250);

    // ---------- Output regression through existing modal + effect_recipes API parity ----------
    await c.evalJs(`(() => {
      const orig = window.fetch.bind(window);
      window.__p12fetch = [];
      window.fetch = async (...args) => {
        try {
          const u = typeof args[0] === 'string' ? args[0] : args[0]?.url;
          if (u && u.includes('/api/render/local')) {
            const body = args[1]?.body;
            window.__p12fetch.push({ url: u, body: typeof body === 'string' ? body : null });
          }
        } catch {}
        return orig(...args);
      };
    })()`);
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
    await c.shot('checklist-07-export-result-1480x920.png', '출력 회귀: 로컬 MP4 출력 성공 결과 카드');
    verification.steps.exportRegression = await c.evalJs(`(() => {
      const card = document.querySelector('[data-testid="export-result-card"]');
      const body = document.querySelector('[data-testid="export-modal-body"]');
      const footer = document.querySelector('[data-testid="export-modal-footer"]');
      const cr = card.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      const calls = (window.__p12fetch || []).map((x) => {
        let parsed = null;
        try { parsed = JSON.parse(x.body); } catch {}
        return { url: x.url, effectRecipes: parsed?.effect_recipes ?? null, exportSettings: parsed?.export_settings ?? null };
      });
      return {
        state: document.querySelector('[data-testid="export-modal"]')?.getAttribute('data-render-state'),
        outputPath: document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim(),
        resultCardInViewport: cr.top >= 0 && cr.bottom <= innerHeight,
        resultCardBottomVsFooter: Math.round(cr.bottom) + ' <= ' + Math.round(fr.top),
        bodyScrollable: body.scrollHeight > body.clientHeight + 1,
        qaClosedByDefault: document.querySelector('[data-testid="export-result-qa-details"]') ? !document.querySelector('[data-testid="export-result-qa-details"]').open : null,
        calls,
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
      const recipeJson = fs.existsSync(recipePath) ? JSON.parse(fs.readFileSync(recipePath, 'utf8')) : null;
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
        recipeHash: recipeJson?.recipe_hash ?? null,
      };
      if (fs.existsSync(recipePath)) fs.copyFileSync(recipePath, path.join(outDir, 'sw_bitexact.recipe.json'));
      if (fs.existsSync(outPath)) fs.copyFileSync(outPath, path.join(outDir, 'sw_bitexact_a.mp4'));
    }
  } finally {
    try { c.chrome.kill('SIGKILL'); } catch {}
    try { srv.proc.kill('SIGKILL'); } catch {}
  }
  fs.writeFileSync(path.join(outDir, 'main-server.log'), srv.getLogs());
  fs.writeFileSync(path.join(outDir, 'verification.json'), JSON.stringify(verification, null, 2));
  console.log(JSON.stringify({
    tabs: verification.steps.tabs?.tabCount,
    layoutDeltaMaxPx: verification.steps.layoutDeltaMaxPx,
    filledLayoutDeltaMaxPx: verification.steps.filledLayoutDeltaMaxPx,
    selectClip: verification.steps.selectClip,
    selectionRules: verification.steps.selectionRules,
    effectsSaved: verification.steps.effectsSaved,
    effectsApplied: verification.steps.effectsApplied,
    effectsRestored: verification.steps.effectsRestored,
    locks: verification.steps.locks,
    layout900: verification.steps.layout900,
    exportRegression: verification.steps.exportRegression,
    outputFile: verification.steps.outputFile,
  }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
