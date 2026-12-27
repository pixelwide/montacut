import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const BIN = process.env.MONTACUT_DESKTOP_BIN || path.join(os.homedir(), 'montacut-publish', 'desktop', 'target', 'release', 'montacut_desktop');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const RUN = path.join(OUT, 'run');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shaFile = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['store', 'cache', 'out', 'chrome']) fs.mkdirSync(path.join(RUN, d), { recursive: true });
const projectPath = path.join(RUN, 'project.json');
fs.copyFileSync(path.join(OUT, 'fixture', 'project.json'), projectPath);
const fixture = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
const forbiddenIds = [
  fixture.project_id,
  fixture.timeline.sequence.sequence_id,
  ...fixture.assets.map((a) => a.asset_id),
  ...fixture.timeline.tracks.map((t) => t.track_id),
  ...fixture.timeline.clips.map((c) => c.clip_id),
  ...fixture.timeline.subtitles.map((s) => s.subtitle_id),
  ...fixture.timeline.markers.beats.map((b) => b.beat_id),
  ...fixture.timeline.markers.song_sections.map((s) => s.section_id),
  ...fixture.timeline.markers.vocal_sync_anchors.map((a) => a.anchor_id),
  ...fixture.timeline.markers.dialogue_pauses.map((p) => p.pause_id),
  ...fixture.timeline.markers.reversal_points.map((r) => r.point_id),
].filter(Boolean);

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(BIN, [
      '--headless-server',
      '--project', projectPath,
      '--media-root', path.join(OUT, 'media'),
      '--store-dir', path.join(RUN, 'store'),
      '--out-dir', path.join(RUN, 'out'),
      '--cache-dir', path.join(RUN, 'cache'),
      '--dist-dir', path.join(ROOT, 'dist/web'),
      '--surface', 'embedded',
    ], {
      cwd: ROOT,
      env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error('server timeout\n' + out)), 30000);
    const check = () => {
      const m = out.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve({ child, base: m[1].replace(/\/$/, ''), logs: () => out }); }
    };
    child.stdout.on('data', (d) => { out += d.toString(); check(); });
    child.stderr.on('data', (d) => { out += d.toString(); check(); });
    child.on('exit', (code) => reject(new Error(`server exit ${code}\n${out}`)));
  });
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
      }
    };
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return await new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

const server = await startServer();
const port = 9700 + Math.floor(Math.random() * 200);
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(RUN, 'chrome')}`,
  '--window-size=1920,1080', server.base + '/',
], { stdio: ['ignore', 'ignore', 'ignore'] });

const evidence = {
  generatedAt: new Date().toISOString(),
  baseCommit: 'facb791',
  build: {
    binaryPath: BIN,
    binarySha256: shaFile(BIN),
    distIndexSha256: shaFile(path.join(ROOT, 'dist/web/index.html')),
  },
  viewport: { width: 1920, height: 1080 },
  checks: {},
  tabs: {},
  ruler: {},
  screenshots: [],
};

let cdp;
try {
  let page = null;
  for (let i = 0; i < 160 && !page; i++) {
    try {
      const targets = await (await fetch(`http://localhost:${port}/json/list`)).json();
      page = targets.find((t) => t.type === 'page' && t.url.startsWith('http://localhost')) || targets.find((t) => t.type === 'page');
    } catch {}
    if (!page) await sleep(150);
  }
  if (!page) throw new Error('no chrome page target');
  cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: server.base + '/' });

  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expr, ms = 25000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(150);
    }
    const dbg = await evalJs(`({ href: location.href, title: document.title, text: document.body?.innerText?.slice(0, 500) })`);
    throw new Error('wait timeout ' + expr + ' ' + JSON.stringify(dbg));
  };
  const screenshot = async (name, clip = null) => {
    const params = { format: 'png' };
    if (clip) params.clip = { ...clip, scale: 1 };
    const r = await cdp.send('Page.captureScreenshot', params);
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
    evidence.screenshots.push({ file: name, clip: clip ?? null });
  };
  const setViewport = async (w, h) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(350);
  };
  const click = async (x, y) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(450);
  };
  const drag = async (x1, y1, x2, y2) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (x1 + x2) / 2, y: (y1 + y2) / 2, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x2, y: y2, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(550);
  };
  const key = async (keyName, code, vk) => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(300);
  };

  const waitEditor = async () => {
    await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`);
    if (await evalJs(`!!document.querySelector('[data-testid="language-option-ko"]')`)) {
      await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
      await sleep(300);
    }
    await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`);
    await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료') || document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('Loaded') || document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('読み込み完了')`);
    await sleep(700);
  };

  const collectLeaks = async () => await evalJs(`(() => {
    const ids = ${JSON.stringify(forbiddenIds)};
    const surfaces = [];
    const text = document.body?.innerText ?? '';
    surfaces.push(['body', text]);
    for (const el of document.querySelectorAll('[title]')) surfaces.push(['title', el.getAttribute('title') || '']);
    for (const el of document.querySelectorAll('[aria-label]')) surfaces.push(['aria', el.getAttribute('aria-label') || '']);
    for (const el of document.querySelectorAll('[alt]')) surfaces.push(['alt', el.getAttribute('alt') || '']);
    for (const el of document.querySelectorAll('option')) surfaces.push(['option', el.textContent || '']);
    const leaks = [];
    for (const id of ids) {
      for (const [kind, value] of surfaces) {
        if (value.includes(id)) leaks.push({ kind });
      }
    }
    return { count: leaks.length, kinds: [...new Set(leaks.map((l) => l.kind))] };
  })()`);

  const measureTabs = async () => await evalJs(`(() => {
    const tabs = [...document.querySelectorAll('[data-testid="inspector-tabs"] [role="tab"]')];
    const container = document.querySelector('[data-testid="inspector-tabs"]');
    const cr = container?.getBoundingClientRect();
    return tabs.map((tab) => {
      const span = tab.querySelector('span');
      const tr = tab.getBoundingClientRect();
      const sr = span?.getBoundingClientRect();
      return {
        id: tab.getAttribute('data-testid')?.replace('inspector-tab-', ''),
        text: (span?.textContent ?? '').trim(),
        clipped: Boolean(span && (span.scrollWidth > span.clientWidth + 1 || sr.right > tr.right + 1 || sr.left < tr.left - 1)),
        tabWidth: +tr.width.toFixed(2),
        spanWidth: sr ? +sr.width.toFixed(2) : 0,
        insideContainer: Boolean(cr && tr.left >= cr.left - 1 && tr.right <= cr.right + 1),
      };
    });
  })()`);

  const measureRuler = async () => await evalJs(`(() => {
    const ticks = [...document.querySelectorAll('.ruler-lane .tick')].map((el) => {
      const r = el.getBoundingClientRect(); return { top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), left: +r.left.toFixed(2), right: +r.right.toFixed(2) };
    });
    const beatTicks = [...document.querySelectorAll('.ruler-lane .vis-beat-tick')].map((el) => {
      const r = el.getBoundingClientRect(); return { top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), left: +r.left.toFixed(2), right: +r.right.toFixed(2) };
    });
    const pins = [...document.querySelectorAll('.ruler-lane .marker-pin.beat')].map((el) => {
      const r = el.getBoundingClientRect(); return { top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), left: +r.left.toFixed(2), right: +r.right.toFixed(2) };
    });
    const tickBottom = ticks.length ? Math.max(...ticks.map((t) => t.bottom)) : null;
    const beatTop = beatTicks.length ? Math.min(...beatTicks.map((t) => t.top)) : null;
    const overlaps = [];
    for (let i = 0; i < ticks.length; i++) for (let j = 0; j < beatTicks.length; j++) {
      const a = ticks[i], b = beatTicks[j];
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) overlaps.push([i, j]);
    }
    const ruler = document.querySelector('.ruler-lane')?.getBoundingClientRect();
    return {
      tickCount: ticks.length,
      beatTickCount: beatTicks.length,
      beatPinCount: pins.length,
      tickBottom,
      beatTop,
      verticalGapPx: tickBottom !== null && beatTop !== null ? +(beatTop - tickBottom).toFixed(2) : null,
      tickBeatOverlaps: overlaps.length,
      rulerHeight: ruler ? +ruler.height.toFixed(2) : null,
      rulerRect: ruler ? { x: +ruler.x.toFixed(2), y: +ruler.y.toFixed(2), w: +ruler.width.toFixed(2), h: +ruler.height.toFixed(2) } : null,
      pinRect: pins[0] ?? null,
    };
  })()`);

  const clickSelector = async (selector) => {
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`);
    if (!rect) throw new Error('missing selector ' + selector);
    await click(rect.x, rect.y);
  };

  await waitEditor();
  await wait(`!!document.querySelector('[data-testid="timeline-energy-ribbon"]')`, 12000).catch(() => false);
  await wait(`document.querySelectorAll('.ruler-lane .vis-beat-tick').length > 0`, 12000).catch(() => false);

  evidence.checks.initialLeaks = await collectLeaks();
  evidence.tabs.ko1920 = await measureTabs();
  evidence.ruler.initial = await measureRuler();
  evidence.checks.clipLabels = await evalJs(`[...document.querySelectorAll('.clip-box .clip-name')].map((el) => el.textContent.trim())`);
  evidence.checks.sourceOptions = await evalJs(`[...document.querySelectorAll('[data-testid="source-asset-select"] option')].map((el) => el.textContent.trim())`);
  evidence.checks.mediaMetaRow = await evalJs(`document.querySelector('.source-title')?.innerText?.trim() ?? ''`);
  await screenshot('01-initial-1920x1080.png');
  if (evidence.ruler.initial.rulerRect) {
    const rr = evidence.ruler.initial.rulerRect;
    await screenshot('02-ruler-crop.png', { x: Math.max(0, rr.x - 2), y: Math.max(0, rr.y - 4), width: Math.min(1920 - Math.max(0, rr.x - 2), rr.w + 4), height: rr.h + 8 });
  }

  // Clip selection -> inspector clip tab, status bar, timeline labels
  await clickSelector('.clip-box:not(.subtitle-box):not(.titleplate-box)');
  await wait(`document.querySelector('[data-testid="status-clip-summary"]')`);
  evidence.checks.clipSelectedLeaks = await collectLeaks();
  evidence.checks.clipInspectorText = await evalJs(`document.querySelector('[data-testid="inspector-panel-clip"]')?.innerText ?? ''`);
  evidence.checks.statusBarText = await evalJs(`document.querySelector('[data-testid="editor-status-bar"]')?.innerText ?? ''`);
  evidence.checks.inspectorTabsSelected = await measureTabs();
  await screenshot('03-clip-selected-1920x1080.png');
  const inspectorRect = await evalJs(`(() => { const r = document.querySelector('[data-testid="inspector-panel"]')?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, 420) } : null; })()`);
  if (inspectorRect) await screenshot('04-inspector-tabs-clip-crop.png', inspectorRect);

  // Inspector tab click + keyboard navigation remain wired.
  const tabClickResults = [];
  for (const id of ['audio', 'effects', 'subtitle', 'marker', 'clip']) {
    await clickSelector(`[data-testid="inspector-tab-${id}"]`);
    tabClickResults.push(await evalJs(`document.querySelector('[data-testid="inspector-tab-${id}"]')?.getAttribute('aria-selected') === 'true' && !!document.querySelector('[data-testid="inspector-panel-${id}"]')`));
  }
  evidence.checks.tabClickAllOk = tabClickResults.every(Boolean);
  await evalJs(`document.querySelector('[data-testid="inspector-tab-clip"]')?.focus()`);
  await key('Tab', 'Tab', 9);
  evidence.checks.tabKeyboardMove = await evalJs(`document.activeElement?.getAttribute('data-testid') === 'inspector-tab-audio'`);
  await evalJs(`document.querySelector('[data-testid="inspector-tab-marker"]')?.focus()`);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', text: ' ', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
  await sleep(300);
  evidence.checks.tabKeyboardActivate = await evalJs(`document.querySelector('[data-testid="inspector-tab-marker"]')?.getAttribute('aria-selected') === 'true'`);
  await clickSelector('[data-testid="inspector-tab-clip"]');

  // Beat marker click -> marker tab and no id leak
  await clickSelector('.ruler-lane .marker-pin.beat');
  await wait(`document.querySelector('[data-testid="inspector-panel-marker"]')`);
  evidence.checks.beatSelectedLeaks = await collectLeaks();
  evidence.checks.beatInspectorText = await evalJs(`document.querySelector('[data-testid="inspector-panel-marker"]')?.innerText ?? ''`);
  evidence.checks.beatSelected = await evalJs(`document.querySelector('.ruler-lane .marker-pin.beat')?.getAttribute('data-beat-strength') ?? null`);
  await screenshot('05-beat-selected-1920x1080.png');

  // Range selection on ruler still works and does not block marker clicks.
  await clickSelector('[data-testid="inspector-tab-clip"]');
  const rr = await evalJs(`(() => { const r = document.querySelector('.ruler-lane')?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; })()`);
  await drag(rr.x + 24, rr.y + rr.h - 12, rr.x + 144, rr.y + rr.h - 12);
  evidence.checks.rangeSelected = await evalJs(`!!document.querySelector('[data-testid="timeline-range-selection"]')`);
  await screenshot('06-range-selected-1920x1080.png');
  await evalJs(`document.querySelector('[data-testid="timeline-focus-target"]')?.focus()`);
  await key('Escape', 'Escape', 27);
  evidence.checks.rangeCleared = await evalJs(`!document.querySelector('[data-testid="timeline-range-selection"]')`);
  const nextMarker = await evalJs(`(() => { const el = document.querySelectorAll('.ruler-lane .marker-pin.beat')[1]; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (nextMarker) await click(nextMarker.x, nextMarker.y);
  evidence.checks.markerClickAfterRange = await evalJs(`document.querySelector('[data-testid="inspector-tab-marker"]')?.getAttribute('aria-selected') === 'true'`);

  // Local export modal
  await clickSelector('[data-testid="open-export-modal-btn"]');
  await wait(`!!document.querySelector('[data-testid="export-modal"]')`);
  evidence.checks.exportModalLeaks = await collectLeaks();
  evidence.checks.exportModalText = await evalJs(`document.querySelector('[data-testid="export-modal"]')?.innerText?.slice(0, 800) ?? ''`);
  await screenshot('07-export-modal-1920x1080.png');
  await clickSelector('[data-testid="export-modal"] .close-btn');
  await sleep(300);

  // Small window and languages: ensure tabs never clip.
  await setViewport(1024, 768);
  evidence.tabs.ko1024 = await measureTabs();
  await screenshot('08-small-1024x768-ko.png');

  for (const lang of ['en', 'ja']) {
    await setViewport(1920, 1080);
    await evalJs(`localStorage.setItem('montacut.language.v1', ${JSON.stringify(lang)}); location.reload();`);
    await sleep(500);
    await waitEditor();
    evidence.tabs[`${lang}1920`] = await measureTabs();
    evidence.checks[`${lang}Leaks`] = await collectLeaks();
    await screenshot(`09-${lang}-1920x1080.png`);
    await setViewport(1024, 768);
    evidence.tabs[`${lang}1024`] = await measureTabs();
    await screenshot(`10-${lang}-1024x768.png`);
  }

  const allTabs = Object.values(evidence.tabs).flat();
  evidence.checks.tabsAllVisible = allTabs.every((t) => !t.clipped && t.insideContainer);
  evidence.checks.tabsCount = allTabs.length;
  evidence.checks.tabsClippedCount = allTabs.filter((t) => t.clipped).length;
  evidence.checks.rulerSeparated = Boolean(
    evidence.ruler.initial.tickCount > 0 &&
    evidence.ruler.initial.beatTickCount > 0 &&
    evidence.ruler.initial.tickBeatOverlaps === 0 &&
    evidence.ruler.initial.verticalGapPx !== null &&
    evidence.ruler.initial.verticalGapPx >= 2
  );
  evidence.checks.noIdLeaks = [
    evidence.checks.initialLeaks,
    evidence.checks.clipSelectedLeaks,
    evidence.checks.beatSelectedLeaks,
    evidence.checks.exportModalLeaks,
    evidence.checks.enLeaks,
    evidence.checks.jaLeaks,
  ].every((l) => l && l.count === 0);
  evidence.checks.clipLabelsUnique = new Set(evidence.checks.clipLabels).size === evidence.checks.clipLabels.length;
  evidence.checks.sourceOptionsNoId = evidence.checks.sourceOptions.every((t) => !forbiddenIds.some((id) => t.includes(id)));
  evidence.checks.allPassed = Boolean(
    evidence.checks.noIdLeaks &&
    evidence.checks.tabsAllVisible &&
    evidence.checks.rulerSeparated &&
    evidence.checks.rangeSelected &&
    evidence.checks.rangeCleared &&
    evidence.checks.markerClickAfterRange &&
    evidence.checks.tabClickAllOk &&
    evidence.checks.tabKeyboardMove &&
    evidence.checks.tabKeyboardActivate &&
    evidence.checks.clipLabelsUnique &&
    evidence.checks.sourceOptionsNoId
  );
  // Evidence JSON should not carry raw internal ids; only counts and labels.
  fs.writeFileSync(path.join(OUT, 'verification.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ allPassed: evidence.checks.allPassed, noIdLeaks: evidence.checks.noIdLeaks, tabsAllVisible: evidence.checks.tabsAllVisible, rulerSeparated: evidence.checks.rulerSeparated, ruler: evidence.ruler.initial, checks: { rangeSelected: evidence.checks.rangeSelected, markerClickAfterRange: evidence.checks.markerClickAfterRange, tabClickAllOk: evidence.checks.tabClickAllOk, tabKeyboardMove: evidence.checks.tabKeyboardMove, tabKeyboardActivate: evidence.checks.tabKeyboardActivate, clipLabelsUnique: evidence.checks.clipLabelsUnique } }, null, 2));
} finally {
  try { if (cdp) await cdp.send('Browser.close'); } catch {}
  try { chrome.kill('SIGTERM'); } catch {}
  try { server.child.kill('SIGTERM'); } catch {}
  await sleep(500);
}
