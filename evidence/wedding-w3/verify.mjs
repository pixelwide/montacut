import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildWeddingGradePlan,
  createDefaultGrading,
  LUT_FILE,
  LUT_CUBE_SIZE,
  WEDDING_W3_VERSION,
  w3ForbiddenAudit,
} from '../../src/modules/montacut-wedding-w3.mjs';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '../..');
const FIX = path.resolve(ROOT, 'evidence/astra60-p95-followup/fixture');
const BIN = process.env.MONTACUT_BIN
  || '/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target/release/montacut_desktop';
const DIST = path.resolve(process.env.MONTACUT_DIST_DIR || path.join(ROOT, 'dist/web'));
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const RUN = path.join(OUT, 'run');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pageErrors = [];

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['main/media', 'main/store', 'main/cache', 'main/out', 'chrome-profile']) {
  fs.mkdirSync(path.join(RUN, d), { recursive: true });
}
fs.cpSync(path.join(FIX, 'media'), path.join(RUN, 'main/media'), { recursive: true });
fs.copyFileSync(path.join(FIX, 'project.json'), path.join(RUN, 'main/project.json'));

const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
  MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  MONTACUT_RUNTIME_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache`,
  MONTACUT_U05_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache/u05`,
};

function startServer() {
  const dir = path.join(RUN, 'main');
  const args = [
    '--headless-server',
    '--project', path.join(dir, 'project.json'),
    '--media-root', path.join(dir, 'media'),
    '--cache-dir', path.join(dir, 'cache'),
    '--out-dir', path.join(dir, 'out'),
    '--dist-dir', DIST,
    '--surface', 'embedded',
  ];
  const proc = spawn(BIN, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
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
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code}\n${logs}`)); });
  });
  return { proc, ready, getLogs: () => logs };
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (!msg.id) {
        if (msg.method === 'Runtime.exceptionThrown') pageErrors.push(msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text);
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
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

async function openChrome(port, base, profileName) {
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(RUN, profileName)}`, '--window-size=1480,920', base + '/',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });
  let page = null;
  for (let i = 0; i < 160; i++) {
    try {
      const list = await (await fetch(`http://localhost:${port}/json/list`)).json();
      page = list.find((t) => t.type === 'page' && t.url.startsWith('http'));
      if (page) break;
    } catch {}
    await sleep(150);
  }
  if (!page) throw new Error('no chrome target');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('DOM.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}" });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: base + '/' });
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expr, ms = 30000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(140);
    }
    const dbg = await evalJs(`({ href: location.href, text: document.body?.innerText?.slice(0, 900) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  };
  const clickSelector = async (sel, settle = 450) => {
    await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.scrollIntoView({ block: 'center', inline: 'center' }); return true; })()`);
    await sleep(90);
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 });
    if (settle > 0) await sleep(settle);
  };
  const setInputValue = async (sel, value) => {
    await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype; const set = Object.getOwnPropertyDescriptor(proto, 'value').set; set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await sleep(120);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`, 30000);
  if (await evalJs(`Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await sleep(300);
  }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  return { cdp, evalJs, wait, shot, clickSelector, setInputValue, close: () => chrome.kill('SIGTERM') };
}

const checks = [];
const check = (id, ok, detail) => {
  checks.push({ id, ok: Boolean(ok), detail });
  if (!ok) throw new Error(`check failed: ${id} ${JSON.stringify(detail)}`);
};

function findFiles(dir, name, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) findFiles(full, name, acc);
    else if (entry.name === name) acc.push(full);
  }
  return acc;
}

let server = startServer();
let base = await server.ready;
const port = Number(new URL(base).port) + 1;
let chrome = await openChrome(port, base, 'chrome-profile');
let { evalJs, wait, shot, clickSelector, setInputValue } = chrome;

const apiJson = async (p, body) => {
  const res = await fetch(base + p, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json() };
};

try {
  // 0. Pure module + .cube 33 asset.
  const purePlan = buildWeddingGradePlan(createDefaultGrading());
  check('pure-plan-preview-equals-output', purePlan.match === true && purePlan.preview.signature === purePlan.output.signature, { signature: purePlan.signature });
  const cubeText = fs.readFileSync(path.join(ROOT, LUT_FILE), 'utf8');
  const cubeLines = cubeText.split('\n').filter((l) => l && /^[0-9]/.test(l));
  check('lut-cube-33-asset', cubeText.includes(`LUT_3D_SIZE ${LUT_CUBE_SIZE}`) && cubeLines.length === 33 ** 3, { lines: cubeLines.length, file: LUT_FILE });

  // 1. Open wedding board and create the 26-slot wedding project.
  await clickSelector('[data-testid="wedding-board-toggle"]', 700);
  await wait(`!!document.querySelector('[data-testid="wedding-board"]')`, 10000);
  await clickSelector('[data-testid="wedding-create-btn"]', 900);
  await wait(`document.querySelector('[data-testid="wedding-board"]')?.getAttribute('data-project') === 'wedding-synthetic-w2'`, 15000);
  await wait(`!!document.querySelector('[data-testid="wedding-w3"]')`, 10000);

  // 2. W3 defaults via API and UI.
  const st0 = await apiJson('/api/wedding/state');
  const s0 = st0.json.state;
  check('w3-version', s0.w3Version === WEDDING_W3_VERSION, s0.w3Version);
  check('w3-grading-fixed-order', Array.isArray(s0.grading?.fixedOrder) && s0.grading.fixedOrder.join(',') === 'lookLut,skinGuard,filmTexture', s0.grading?.fixedOrder);
  check('w3-lut-default-color-70', s0.grading?.lookLut?.file === LUT_FILE && s0.grading?.lookLut?.cubeSize === 33 && s0.grading?.lookLut?.mode === 'color' && s0.grading?.lookLut?.mix === 0.7 && s0.grading?.lookLut?.ticks?.join(',') === '0.7,1', s0.grading?.lookLut);
  check('w3-skin-guard-default-on', s0.grading?.skinGuard?.enabled === true && s0.grading?.skinGuard?.level === 'standard', s0.grading?.skinGuard);
  check('w3-film-texture-separate-unbaked', s0.grading?.filmTexture?.separateLayers === true && s0.grading?.filmTexture?.baked === false && ['off', 'subtle', 'editorial'].includes(s0.grading?.filmTexture?.grain) && ['off', 'subtle', 'editorial'].includes(s0.grading?.filmTexture?.vignette), s0.grading?.filmTexture);
  check('w3-typography-pinned-m1', s0.typography?.pinned === true && s0.typography?.pair?.join('|') === 'Noto Serif KR|Cormorant' && s0.typography?.accordionOpen === false, s0.typography);
  check('w3-safe-zone-15-1344x756', s0.typography?.safeZone?.percent === 15 && s0.typography?.safeZone?.width === 1344 && s0.typography?.safeZone?.height === 756 && s0.typography?.safeZone?.autoOnSubtitleEdit === true, s0.typography?.safeZone);
  check('w3-black-subtitle-bar-blocked', s0.typography?.subtitleBar?.blocked === true && s0.typography?.subtitleBar?.blackBar === false && s0.typography?.subtitleBar?.toggleAllowed === false, s0.typography?.subtitleBar);

  const uiDefaults = await evalJs(`(() => {
    const w3 = document.querySelector('[data-testid="wedding-w3"]');
    const grade = document.querySelector('[data-testid="wedding-grade-block"]');
    const pinned = document.querySelector('[data-testid="wedding-typography-pinned"]');
    const acc = document.querySelector('[data-testid="wedding-font-accordion"]');
    const text = w3?.innerText ?? '';
    return {
      exists: Boolean(w3),
      fixedOrder: grade?.getAttribute('data-fixed-order'),
      modeColor: document.querySelector('[data-testid="wedding-lut-mode-color"]')?.className.includes('active'),
      mixValue: document.querySelector('[data-testid="wedding-lut-mix-value"]')?.textContent?.trim(),
      tick70: Boolean(document.querySelector('[data-testid="wedding-lut-tick-70"]')),
      tick100: Boolean(document.querySelector('[data-testid="wedding-lut-tick-100"]')),
      skinChecked: document.querySelector('[data-testid="wedding-skin-guard-toggle"]')?.checked,
      textureBaked: document.querySelector('[data-testid="wedding-grade-film-texture"]')?.getAttribute('data-baked'),
      textureSeparate: document.querySelector('[data-testid="wedding-grade-film-texture"]')?.getAttribute('data-separate'),
      pinnedFonts: pinned?.getAttribute('data-fonts'),
      accordionOpen: acc?.open,
      accordionSummary: acc?.querySelector('summary')?.textContent?.trim(),
      barBlocked: document.querySelector('[data-testid="wedding-subtitle-bar-blocked"]')?.getAttribute('data-black-bar-blocked'),
      planMatch: document.querySelector('[data-testid="wedding-grade-plan-match"]')?.getAttribute('data-match'),
      beforeFilter: document.querySelector('[data-testid="wedding-grade-before"]')?.getAttribute('style') ?? '',
      afterFilter: document.querySelector('[data-testid="wedding-grade-after"]')?.getAttribute('data-filter'),
      heart: /[❤♥💕💖💗💓]/u.test(text) || /[❤♥💕💖💗💓]/u.test(w3?.innerHTML ?? ''),
      pinkGoldGradient: /(?:pink|gold|#ff[0-9a-f]{4}|#f[0-9a-f]{5})/i.test(w3?.innerHTML ?? '') && /gradient/i.test(w3?.innerHTML ?? ''),
      calligraphyVisible: /Nanum Pen Script|필기|캘리그라피/.test(text) && !acc?.open,
      oneClickAutoEdit: /원클릭|자동\s*편집/.test(text),
      selectCount: w3?.querySelectorAll('select').length ?? -1,
    };
  })()`);
  check('ui-w3-rendered', uiDefaults.exists === true && uiDefaults.fixedOrder === 'lookLut,skinGuard,filmTexture', uiDefaults);
  check('ui-lut-color-70-magnet-ticks', uiDefaults.modeColor === true && uiDefaults.mixValue === '70%' && uiDefaults.tick70 && uiDefaults.tick100, uiDefaults);
  check('ui-skin-guard-default-on', uiDefaults.skinChecked === true, uiDefaults.skinChecked);
  check('ui-texture-separate-unbaked', uiDefaults.textureBaked === 'false' && uiDefaults.textureSeparate === 'true', uiDefaults);
  check('ui-pinned-pair-accordion-collapsed', uiDefaults.pinnedFonts === 'Noto Serif KR|Cormorant' && uiDefaults.accordionOpen === false && uiDefaults.accordionSummary.includes('접힌 아코디언'), { fonts: uiDefaults.pinnedFonts, open: uiDefaults.accordionOpen, summary: uiDefaults.accordionSummary });
  check('ui-black-subtitle-bar-blocked', uiDefaults.barBlocked === 'true', uiDefaults.barBlocked);
  check('ui-preview-output-match', uiDefaults.planMatch === 'true' && uiDefaults.afterFilter && uiDefaults.beforeFilter !== `filter:${uiDefaults.afterFilter}`, { match: uiDefaults.planMatch, filter: uiDefaults.afterFilter });
  check('ui-forbidden-defaults-absent', uiDefaults.heart === false && uiDefaults.pinkGoldGradient === false && uiDefaults.calligraphyVisible === false && uiDefaults.oneClickAutoEdit === false && uiDefaults.selectCount === 0, uiDefaults);

  // 3. C06 — color cut Mix 70% before/after comparison capture.
  await evalJs(`document.querySelector('[data-testid="wedding-grade-block"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(250);
  const colorCompare = await evalJs(`({
    mode: document.querySelector('[data-testid="wedding-grade-compare"]')?.getAttribute('data-mode'),
    mix: document.querySelector('[data-testid="wedding-grade-compare"]')?.getAttribute('data-mix'),
    before: document.querySelector('[data-testid="wedding-grade-before"]')?.getAttribute('style') ?? '',
    after: document.querySelector('[data-testid="wedding-grade-after"]')?.getAttribute('data-filter'),
    label: document.querySelector('[data-testid="wedding-grade-compare"]')?.innerText?.replace(/\\s+/g, ' ').trim(),
  })`);
  check('c06-color-mix70-compare', colorCompare.mode === 'color' && Number(colorCompare.mix) === 0.7 && colorCompare.after?.includes('saturate(0.958)'), colorCompare);
  await shot('C06-color-mix70-before-after.png');

  // 4. Apply the fixed 3-stage block to the selected clip (top of effect stack) via UI.
  await clickSelector('[data-testid="wedding-grade-apply-clip"]', 900);
  await wait(`document.querySelector('[data-testid="wedding-grade-applied-clip"]')?.textContent?.includes('clp_')`, 12000);
  const effectsState = await apiJson('/api/effects/state');
  const firstClip = Object.keys(effectsState.json.stacks ?? {})[0];
  const stack = firstClip ? effectsState.json.stacks[firstClip] : [];
  check('grade-applied-to-effect-stack-top', stack.length >= 4 && stack.slice(0, 4).map((l) => l.id).join(',') === 'wedding-look-lut,wedding-skin-guard,wedding-film-grain,wedding-film-vignette', stack.map((l) => l.id));
  check('grade-stack-lut-cube33-mix70', Number(stack[0]?.params?.cubeSize) === 33 && Number(stack[0]?.params?.mix) === 0.7 && stack[0]?.params?.file === LUT_FILE, stack[0]?.params);
  check('grade-stack-texture-unbaked', String(stack[2]?.params?.baked) === 'false' && String(stack[3]?.params?.baked) === 'false', [stack[2]?.params, stack[3]?.params]);
  const w3Timeline = await evalJs(`({
    mode: document.querySelector('[data-testid="wedding-w3-timeline"]')?.getAttribute('data-grade-mode'),
    mix: document.querySelector('[data-testid="wedding-w3-timeline"]')?.getAttribute('data-grade-mix'),
    slots: document.querySelectorAll('[data-testid^="wedding-slot-"][data-grade-mode="color"]').length,
  })`);
  check('w3-timeline-connected', w3Timeline.mode === 'color' && Number(w3Timeline.mix) === 0.7 && w3Timeline.slots === 26, w3Timeline);

  // 5. Switch to B&W cut 100% via UI and capture C07 before/after comparison.
  await clickSelector('[data-testid="wedding-lut-mode-bw"]', 700);
  await wait(`document.querySelector('[data-testid="wedding-grade-compare"]')?.getAttribute('data-mode') === 'bw'`, 10000);
  await wait(`document.querySelector('[data-testid="wedding-lut-mix-value"]')?.textContent?.trim() === '100%'`, 10000);
  await evalJs(`document.querySelector('[data-testid="wedding-grade-block"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(250);
  const bwCompare = await evalJs(`({
    mode: document.querySelector('[data-testid="wedding-grade-compare"]')?.getAttribute('data-mode'),
    mix: document.querySelector('[data-testid="wedding-grade-compare"]')?.getAttribute('data-mix'),
    after: document.querySelector('[data-testid="wedding-grade-after"]')?.getAttribute('data-filter'),
    label: document.querySelector('[data-testid="wedding-grade-compare"]')?.innerText?.replace(/\\s+/g, ' ').trim(),
    planMatch: document.querySelector('[data-testid="wedding-grade-plan-match"]')?.getAttribute('data-match'),
    outputFilters: document.querySelector('[data-testid="wedding-grade-output-filters"]')?.textContent,
  })`);
  check('c07-bw-mix100-compare', bwCompare.mode === 'bw' && Number(bwCompare.mix) === 1 && bwCompare.after?.includes('grayscale(1.000)') && bwCompare.planMatch === 'true' && bwCompare.outputFilters?.includes('hue=s=0'), bwCompare);
  await shot('C07-bw-mix100-before-after.png');

  // 6. Skin guard strong + separate film texture layers via UI.
  await clickSelector('[data-testid="wedding-skin-guard-strong"]', 400);
  await wait(`document.querySelector('[data-testid="wedding-grade-skin-guard"]')?.getAttribute('data-level') === 'strong'`, 10000);
  await clickSelector('[data-testid="wedding-texture-grain-subtle"]', 350);
  await wait(`document.querySelector('[data-testid="wedding-texture-grain-subtle"]')?.className.includes('active')`, 10000);
  await clickSelector('[data-testid="wedding-texture-vignette-editorial"]', 350);
  await wait(`document.querySelector('[data-testid="wedding-texture-vignette-editorial"]')?.className.includes('active')`, 10000);
  const textureUi = await evalJs(`({
    skin: document.querySelector('[data-testid="wedding-grade-skin-guard"]')?.getAttribute('data-level'),
    baked: document.querySelector('[data-testid="wedding-grade-film-texture"]')?.getAttribute('data-baked'),
    separate: document.querySelector('[data-testid="wedding-grade-film-texture"]')?.getAttribute('data-separate'),
    match: document.querySelector('[data-testid="wedding-grade-plan-match"]')?.getAttribute('data-match'),
    preview: document.querySelector('[data-testid="wedding-grade-preview-filter"]')?.textContent,
    output: document.querySelector('[data-testid="wedding-grade-output-filters"]')?.textContent,
  })`);
  check('skin-strong-texture-separate-unbaked', textureUi.skin === 'strong' && textureUi.baked === 'false' && textureUi.separate === 'true' && textureUi.match === 'true', textureUi);
  check('preview-output-plan-evidence', textureUi.preview?.length > 0 && textureUi.output?.includes('noise=alls=') && textureUi.output?.includes('vignette=angle='), textureUi);

  // 7. Subtitle edit auto-lights 15% safe zone (1344x756) and counter 7~9 / amber >=10.
  await clickSelector('[data-testid="wedding-subtitle-edit-toggle"]', 700);
  await wait(`document.querySelector('[data-testid="wedding-safe-zone-guide"]')?.getAttribute('data-visible') === 'true'`, 10000);
  const guideUi = await evalJs(`({
    visible: document.querySelector('[data-testid="wedding-safe-zone-guide"]')?.getAttribute('data-visible'),
    width: document.querySelector('[data-testid="wedding-safe-zone-guide"]')?.getAttribute('data-width'),
    height: document.querySelector('[data-testid="wedding-safe-zone-guide"]')?.getAttribute('data-height'),
    percent: document.querySelector('[data-testid="wedding-safe-zone-guide"]')?.getAttribute('data-percent'),
    autoOn: document.querySelector('[data-testid="wedding-safe-zone-guide"]')?.getAttribute('data-auto-on'),
    mainSafe: Boolean(document.querySelector('[data-testid="safe-guide-titleSafe-area"]')),
  })`);
  check('c08-safe-zone-auto-on-15-1344x756', guideUi.visible === 'true' && guideUi.width === '1344' && guideUi.height === '756' && guideUi.percent === '15' && guideUi.autoOn === 'true' && guideUi.mainSafe === true, guideUi);
  const stEdit = await apiJson('/api/wedding/state');
  check('api-subtitle-editing-safe-zone', stEdit.json.state.typography?.subtitleEditing === true && stEdit.json.state.typography?.safeZone?.visible === true, stEdit.json.state.typography?.safeZone);

  // Add first subtitle via UI (real screen connection), then 8 more via API to reach target 9.
  await setInputValue('[data-testid="wedding-subtitle-input"]', '우리, 결혼합니다');
  await clickSelector('[data-testid="wedding-subtitle-add"]', 600);
  await wait(`document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-count') === '1'`, 10000);
  for (let i = 2; i <= 9; i += 1) {
    const r = await apiJson('/api/wedding/action', { action: 'add_subtitle', id: `s${i}`, text: `자막 ${i}`, slotId: 'S02' });
    if (r.status !== 200) throw new Error(`add_subtitle ${i}: ${JSON.stringify(r)}`);
  }
  // Refresh board from server and verify target 9 (7~9 green/normal).
  await clickSelector('[data-testid="wedding-board-close"]', 200);
  await clickSelector('[data-testid="wedding-board-toggle"]', 700);
  await wait(`document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-count') === '9'`, 10000);
  const count9 = await evalJs(`({
    count: document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-count'),
    state: document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-state'),
    warn: document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-warn'),
    label: document.querySelector('[data-testid="wedding-subtitle-counter"]')?.innerText?.replace(/\\s+/g, ' ').trim(),
  })`);
  check('subtitle-counter-target-9', count9.count === '9' && count9.state === 'target' && count9.warn === 'false' && count9.label.includes('절제 OK'), count9);

  // 10th subtitle -> amber warning.
  const tenth = await apiJson('/api/wedding/action', { action: 'add_subtitle', id: 's10', text: '자막 10', slotId: 'S02' });
  check('api-subtitle-10-warn', tenth.status === 200 && tenth.json.summary?.w3?.typography?.counter?.warn === true && tenth.json.summary?.w3?.typography?.counter?.amber === true, tenth.json.summary?.w3?.typography?.counter);
  await clickSelector('[data-testid="wedding-board-close"]', 200);
  await clickSelector('[data-testid="wedding-board-toggle"]', 700);
  await wait(`document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-count') === '10'`, 10000);
  await wait(`document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-amber') === 'true'`, 10000);
  await evalJs(`document.querySelector('[data-testid="wedding-typography"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(300);
  const count10 = await evalJs(`(() => {
    const el = document.querySelector('[data-testid="wedding-subtitle-counter"]');
    return {
      count: el?.getAttribute('data-count'),
      state: el?.getAttribute('data-state'),
      warn: el?.getAttribute('data-warn'),
      amber: el?.getAttribute('data-amber'),
      label: el?.innerText?.replace(/\\s+/g, ' ').trim(),
      color: el ? getComputedStyle(el).borderColor : '',
      safeVisible: document.querySelector('[data-testid="wedding-safe-zone-guide"]')?.getAttribute('data-visible'),
      safeWidth: document.querySelector('[data-testid="wedding-safe-zone-guide"]')?.getAttribute('data-width'),
      safeHeight: document.querySelector('[data-testid="wedding-safe-zone-guide"]')?.getAttribute('data-height'),
    };
  })()`);
  check('c08-subtitle-counter-10-amber-warn', count10.count === '10' && count10.state === 'warn' && count10.warn === 'true' && count10.amber === 'true' && count10.label.includes('앰버 경고') && count10.safeVisible === 'true' && count10.safeWidth === '1344' && count10.safeHeight === '756', count10);
  await shot('C08-safe-zone-subtitle-counter.png');

  // 8. Save + sidecar persistence and restart resume.
  const saved = await apiJson('/api/project/save', {});
  check('save-project-ok', saved.status === 200 && saved.json.ok === true, { ok: saved.json.ok });
  const weddingSidecars = findFiles(path.join(RUN, 'main'), 'wedding_state.json');
  check('wedding-w3-sidecar-persisted', weddingSidecars.length >= 1, weddingSidecars);
  const persistedDir = path.join(OUT, 'persisted');
  fs.rmSync(persistedDir, { recursive: true, force: true });
  fs.mkdirSync(persistedDir, { recursive: true });
  const persistedWedding = path.join(persistedDir, 'wedding_state.json');
  fs.copyFileSync(weddingSidecars[0], persistedWedding);
  const persisted = JSON.parse(fs.readFileSync(persistedWedding, 'utf8'));
  check('sidecar-has-w3-state', persisted.w3Version === WEDDING_W3_VERSION && persisted.grading?.lookLut?.mode === 'bw' && persisted.grading?.lookLut?.mix === 1 && persisted.grading?.skinGuard?.level === 'strong' && persisted.grading?.filmTexture?.grain === 'subtle' && persisted.grading?.filmTexture?.vignette === 'editorial' && persisted.typography?.subtitles?.length === 10 && persisted.typography?.safeZone?.visible === true, { mode: persisted.grading?.lookLut?.mode, mix: persisted.grading?.lookLut?.mix, level: persisted.grading?.skinGuard?.level, grain: persisted.grading?.filmTexture?.grain, vignette: persisted.grading?.filmTexture?.vignette, subs: persisted.typography?.subtitles?.length, safe: persisted.typography?.safeZone?.visible });
  const persistedEffects = await apiJson('/api/effects/state');
  fs.writeFileSync(path.join(persistedDir, 'effects_state.json'), JSON.stringify(persistedEffects.json, null, 2));
  const persistedCube = path.join(persistedDir, 'montacut_m1_editorial_classic_33.cube');
  fs.copyFileSync(path.join(ROOT, LUT_FILE), persistedCube);
  const sidecarEvidence = {
    weddingSidecar: { path: path.relative(ROOT, persistedWedding), bytes: fs.statSync(persistedWedding).size },
    effectsState: { path: path.relative(ROOT, path.join(persistedDir, 'effects_state.json')), bytes: fs.statSync(path.join(persistedDir, 'effects_state.json')).size },
    lutCube: { path: path.relative(ROOT, persistedCube), bytes: fs.statSync(persistedCube).size, lines: cubeLines.length },
    appliedClip: firstClip,
    appliedStackTop: stack.slice(0, 4).map((l) => l.id),
    previewSignature: purePlan.signature,
  };

  chrome.close();
  server.proc.kill('SIGTERM');
  await sleep(800);
  server = startServer();
  base = await server.ready;
  chrome = await openChrome(port + 1, base, 'chrome-profile-restart');
  ({ evalJs, wait, shot, clickSelector, setInputValue } = chrome);
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  const resumed = await apiJson('/api/wedding/state');
  const rs = resumed.json.state;
  check('resume-w3-state', rs.grading?.lookLut?.mode === 'bw' && rs.grading?.lookLut?.mix === 1 && rs.grading?.skinGuard?.level === 'strong' && rs.grading?.filmTexture?.grain === 'subtle' && rs.grading?.filmTexture?.vignette === 'editorial' && rs.typography?.subtitles?.length === 10 && rs.typography?.safeZone?.visible === true, { mode: rs.grading?.lookLut?.mode, level: rs.grading?.skinGuard?.level, subs: rs.typography?.subtitles?.length });
  await clickSelector('[data-testid="wedding-board-toggle"]', 700);
  await wait(`!!document.querySelector('[data-testid="wedding-w3"]')`, 10000);
  await wait(`document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-count') === '10'`, 10000);
  const resumedUi = await evalJs(`({
    mode: document.querySelector('[data-testid="wedding-w3-timeline"]')?.getAttribute('data-grade-mode'),
    mix: document.querySelector('[data-testid="wedding-w3-timeline"]')?.getAttribute('data-grade-mix'),
    count: document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-count'),
    warn: document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-amber'),
    safe: document.querySelector('[data-testid="wedding-safe-zone-guide"]')?.getAttribute('data-visible'),
  })`);
  check('resume-w3-ui', resumedUi.mode === 'bw' && Number(resumedUi.mix) === 1 && resumedUi.count === '10' && resumedUi.warn === 'true' && resumedUi.safe === 'true', resumedUi);
  await evalJs(`document.querySelector('[data-testid="wedding-grade-block"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(250);
  await shot('C09-resumed-w3.png');

  const summary = {
    ok: checks.every((c) => c.ok),
    unit: 'wedding-w3',
    capturedAt: new Date().toISOString(),
    checks,
    screenshots: fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).sort(),
    plan: {
      previewCssFilter: purePlan.previewCssFilter,
      outputFilters: purePlan.outputFilters,
      previewSignature: purePlan.preview.signature,
      outputSignature: purePlan.output.signature,
      match: purePlan.match,
      forbiddenAudit: w3ForbiddenAudit({ moodId: 'M1' }),
    },
    sidecar: sidecarEvidence,
    binary: path.basename(BIN),
    dist: path.relative(ROOT, DIST) || '.',
    pageErrors,
  };
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ ok: summary.ok, checks: checks.length, screenshots: summary.screenshots, sidecar: sidecarEvidence }, null, 2));
} finally {
  try { chrome.close(); } catch {}
  try { server.proc.kill('SIGTERM'); } catch {}
}
