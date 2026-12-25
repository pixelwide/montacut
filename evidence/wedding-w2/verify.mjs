import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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
    const dbg = await evalJs(`({ href: location.href, text: document.body?.innerText?.slice(0, 700) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  };
  const clickSelector = async (sel, settle = 450) => {
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 });
    if (settle > 0) await sleep(settle);
  };
  const setInputValue = async (sel, value) => {
    await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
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
  // 1. Open wedding board via ribbon and verify 2x2 mood lookbook (no dropdown).
  await clickSelector('[data-testid="wedding-board-toggle"]', 600);
  await wait(`!!document.querySelector('[data-testid="wedding-board"]')`, 10000);
  const lookbook = await evalJs(`(() => {
    const board = document.querySelector('[data-testid="wedding-board"]');
    const grid = document.querySelector('[data-testid="wedding-mood-grid"]');
    const cards = [...document.querySelectorAll('[data-testid^="wedding-mood-"]')].filter((e) => e.getAttribute('data-mood-id'));
    return {
      cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
      selectCount: board ? board.querySelectorAll('select').length : -1,
      cards: cards.map((c) => ({
        id: c.getAttribute('data-mood-id'),
        selected: c.getAttribute('data-selected'),
        implemented: c.getAttribute('data-implemented'),
        text: c.innerText.replace(/\\s+/g, ' ').trim(),
      })),
      lockBadge: document.querySelector('[data-testid="wedding-spec-lock-badge"]')?.textContent?.trim(),
      fineTuneCount: board ? board.querySelectorAll('[data-testid^="wedding-fine-tune-"]').length : 0,
    };
  })()`);
  check('mood-lookbook-2x2-grid', lookbook.cols === 2, lookbook.cols);
  check('mood-no-dropdown', lookbook.selectCount === 0, lookbook.selectCount);
  check('mood-four-cards', lookbook.cards.length === 4 && lookbook.cards.map((c) => c.id).join(',') === 'M1,M2,M3,M4', lookbook.cards.map((c) => c.id));
  const moodSecs = lookbook.cards.map((c) => (c.text.match(/(\d\.\d)초/) || [])[1]);
  check('mood-durations', moodSecs.join(',') === '5.2,4.8,4.3,4.0', moodSecs);
  check('mood-m1-full-others-spec', lookbook.cards[0].implemented === 'true' && lookbook.cards[0].text.includes('M1 풀 구현') && lookbook.cards.slice(1).every((c) => c.implemented === 'false' && c.text.includes('규격 데이터')), lookbook.cards.map((c) => [c.id, c.implemented]));
  check('mood-m1-selected-lock-badge', lookbook.cards[0].selected === 'true' && lookbook.lockBadge?.includes('규격 80% 잠금') && lookbook.lockBadge?.includes('미세조정 20%'), lookbook.lockBadge);
  check('mood-fine-tune-controls', lookbook.fineTuneCount >= 4, lookbook.fineTuneCount);

  // 2. Card selection M2 then back to M1 keeps lock badge and M1 timeline.
  await clickSelector('[data-testid="wedding-mood-M2"]', 500);
  await wait(`document.querySelector('[data-testid="wedding-board"]')?.getAttribute('data-mood') === 'M2'`, 10000);
  const m2 = await evalJs(`({
    badge: document.querySelector('[data-testid="wedding-spec-lock-badge"]')?.textContent?.trim(),
    lock: document.querySelector('[data-testid="wedding-mood-lock-M2"]')?.textContent?.trim(),
    slotCount: document.querySelectorAll('[data-testid^="wedding-slot-"]').length,
  })`);
  check('mood-select-m2-lock-badge', m2.badge?.includes('규격 80% 잠금') && m2.lock?.includes('미세조정 20%') && m2.slotCount === 26, m2);
  await clickSelector('[data-testid="wedding-mood-M1"]', 500);
  await wait(`document.querySelector('[data-testid="wedding-board"]')?.getAttribute('data-mood') === 'M1'`, 10000);
  await wait(`document.querySelector('[data-testid="wedding-create-btn"]') && !document.querySelector('[data-testid="wedding-create-btn"]').disabled`, 10000);

  // 3. Create synthetic wedding project via UI button -> 26 workflow cuts + 24 media assignments.
  await clickSelector('[data-testid="wedding-create-btn"]', 800);
  await wait(`document.querySelector('[data-testid="wedding-board"]')?.getAttribute('data-project') === 'wedding-synthetic-w2'`, 15000);
  await wait(`document.querySelectorAll('[data-testid^="wedding-slot-"][data-assigned="true"]').length === 24`, 15000);
  const created = await apiJson('/api/wedding/state');
  check('create-project-wedding-state', created.status === 200 && created.json.state.projectId === 'wedding-synthetic-w2' && created.json.state.slots.length === 26 && created.json.state.fallbackPool.length === 6, { status: created.status, slots: created.json.state?.slots?.length, pool: created.json.state?.fallbackPool?.length });
  const wfCreated = await apiJson('/api/workflow/state');
  check('create-project-w1-26-cuts', wfCreated.json.state.cuts.length === 26 && wfCreated.json.timelineSlots.length === 26 && wfCreated.json.state.cuts.every((c) => c.state === 'unborn'), { cuts: wfCreated.json.state?.cuts?.length });

  // 4. Beat markers via UI button, then API/MCP autonomous actions.
  await wait(`document.querySelector('[data-testid="wedding-beats-btn"]') && !document.querySelector('[data-testid="wedding-beats-btn"]').disabled`, 10000);
  await clickSelector('[data-testid="wedding-beats-btn"]', 800);
  await wait(`document.querySelectorAll('[data-testid^="wedding-marker-"]').length > 50`, 15000);
  const beatsState = await apiJson('/api/wedding/state');
  const markerCounts = beatsState.json.state.beatMarkers.reduce((acc, m) => { acc[m.type] = (acc[m.type] || 0) + 1; return acc; }, {});
  check('beat-markers-three-types', markerCounts.downbeat > 0 && markerCounts.structural === 5 && markerCounts.subtitle === 48, markerCounts);
  const markerColors = new Set(beatsState.json.state.beatMarkers.map((m) => m.color));
  check('beat-markers-three-colors', markerColors.size === 3 && beatsState.json.state.markerLegend.length === 3, [...markerColors]);

  const skeleton = await evalJs(`(() => {
    const board = document.querySelector('[data-testid="wedding-board"]');
    const slots = [...document.querySelectorAll('[data-testid^="wedding-slot-"]')].filter((e) => e.getAttribute('data-slot-id'));
    return {
      slotCount: slots.length,
      kinds: slots.reduce((a, s) => { const k = s.getAttribute('data-kind'); a[k] = (a[k] || 0) + 1; return a; }, {}),
      acts: ['opening', 'narrative', 'climax', 'ending'].map((id) => document.querySelector('[data-testid="wedding-act-' + id + '"]')?.innerText.trim()),
      structural: slots.filter((s) => s.getAttribute('data-structural') === 'true').map((s) => s.getAttribute('data-slot-id')),
      leaderBefore: Boolean(document.querySelector('[data-testid="wedding-leader-before"]')),
      leaderAfter: Boolean(document.querySelector('[data-testid="wedding-leader-after"]')),
      legend: [...document.querySelectorAll('[data-testid="wedding-marker-legend"] .legend-item')].map((e) => ({ type: e.getAttribute('data-marker-type'), text: e.innerText.trim() })),
      cards: [...document.querySelectorAll('[data-testid^="wedding-card-S"]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim()),
      fallbackCount: document.querySelectorAll('[data-testid^="wedding-fallback-FB"]').length,
      sub: board?.querySelector('.wd-sub')?.textContent ?? '',
    };
  })()`);
  check('skeleton-26-slots-24media-2card', skeleton.slotCount === 26 && skeleton.kinds.card === 2 && skeleton.kinds.photo + skeleton.kinds.video === 24, skeleton.kinds);
  check('skeleton-four-acts', skeleton.acts.every((t, i) => t && t.includes(['오프닝', '서사', '클라이맥스', '엔딩'][i])) && skeleton.acts.join('|').includes('오프닝 4') && skeleton.acts.join('|').includes('서사 10') && skeleton.acts.join('|').includes('클라이맥스 8') && skeleton.acts.join('|').includes('엔딩 4'), skeleton.acts);
  check('skeleton-structural-slots', skeleton.structural.join(',') === 'S05,S11,S15,S20,S24', skeleton.structural);
  check('skeleton-black-leaders', skeleton.leaderBefore && skeleton.leaderAfter && skeleton.sub.includes('141s') && skeleton.sub.includes('135s'), skeleton.sub);
  check('skeleton-three-color-legend', skeleton.legend.length === 3 && skeleton.legend.every((l) => l.text.length > 0), skeleton.legend);
  check('skeleton-card-typography-slots', skeleton.cards.length === 2 && skeleton.cards[0].includes('오프닝 타이틀') && skeleton.cards[1].includes('엔딩 감사'), skeleton.cards);
  check('skeleton-fallback-pool-6', skeleton.fallbackCount === 6, skeleton.fallbackCount);

  // API/MCP pipeline: place_slots, fine_tune, MCP select_mood, locked spec reject.
  const manifest = beatsState.json.state.manifest;
  const placed = await apiJson('/api/wedding/action', { action: 'place_slots', manifest });
  check('api-place-slots', placed.status === 200 && placed.json.state.slots.filter((s) => s.assigned).length === 24, placed.status);
  const mcpMood = await apiJson('/api/mcp/tools/call', { name: 'montacut.wedding', arguments: { action: 'select_mood', moodId: 'M1' } });
  check('mcp-wedding-select-mood', mcpMood.status === 200 && mcpMood.json.state.moodId === 'M1', mcpMood.status);
  const mcpRes = await apiJson('/api/mcp/tools/call', { name: 'montacut.wedding', arguments: { action: 'fine_tune', patch: { warmth: 0.65 } } });
  check('mcp-wedding-fine-tune', mcpRes.status === 200 && mcpRes.json.ok === true && mcpRes.json.state.fineTune.warmth === 0.65, { status: mcpRes.status, warmth: mcpRes.json?.state?.fineTune?.warmth });
  const lockedErr = await apiJson('/api/wedding/action', { action: 'fine_tune', patch: { avgCutSeconds: 9 } });
  check('api-spec-80-locked', lockedErr.status === 400 && lockedErr.json.code === 'WEDDING_SPEC_LOCKED', lockedErr);
  const downbeat = beatsState.json.state.beatMarkers.find((m) => m.type === 'downbeat').frame;
  const snapOk = await apiJson('/api/wedding/action', { action: 'snap_cut', slotId: 'S02', targetFrame: downbeat + 4 });
  check('api-snap-within-4f', snapOk.status === 200 && snapOk.json.state.lastSnap.snapped === true && snapOk.json.state.lastSnap.snappedFrame === downbeat, snapOk.json?.state?.lastSnap);
  const snapOver = await apiJson('/api/wedding/action', { action: 'snap_cut', slotId: 'S02', targetFrame: downbeat + 6 });
  check('api-snap-over-error-number', snapOver.status === 200 && snapOver.json.state.lastSnap.overTolerance === true && snapOver.json.state.lastSnap.errorFrames === 6 && snapOver.json.state.lastSnap.display.includes('6'), snapOver.json?.state?.lastSnap);

  // Refresh board from server and capture C01 composition screen with numeric snap error.
  await clickSelector('[data-testid="wedding-board-close"]', 200);
  await clickSelector('[data-testid="wedding-board-toggle"]', 700);
  await wait(`!!document.querySelector('[data-testid="wedding-board"]')`, 10000);
  await wait(`document.querySelector('[data-testid="wedding-snap-error"]')?.getAttribute('data-over') === 'true'`, 10000);
  const snapUi = await evalJs(`({
    text: document.querySelector('[data-testid="wedding-snap-error"]')?.textContent?.trim(),
    over: document.querySelector('[data-testid="wedding-snap-error"]')?.getAttribute('data-over'),
    err: document.querySelector('[data-testid="wedding-snap-error"]')?.getAttribute('data-error-frames'),
    fineWarmth: document.querySelector('[data-testid="wedding-fine-tune-warmth"]')?.value,
  })`);
  check('ui-snap-over-error-display', snapUi.over === 'true' && snapUi.err === '6' && snapUi.text.includes('6'), snapUi);
  check('ui-fine-tune-reflected', Number(snapUi.fineWarmth) === 0.65, snapUi.fineWarmth);
  await shot('C01-compose.png');

  // 5. W1 human gates: AI approval blocked, then human approve 26 cuts + finalize + deliver.
  await apiJson('/api/workflow/action', { action: 'set_stage', stage: 'slate' });
  for (let i = 1; i <= 26; i += 1) {
    const id = `S${String(i).padStart(2, '0')}`;
    const r1 = await apiJson('/api/workflow/action', { action: 'request_generation', slotId: id });
    if (r1.status !== 200) throw new Error(`request_generation ${id}: ${JSON.stringify(r1)}`);
    const slot = placed.json.state.slots.find((s) => s.slotId === id);
    const file = slot.assigned?.file ?? (id === 'S01' ? 'cards/S01_opening_title.png' : 'cards/S26_ending_thanks.png');
    const r2 = await apiJson('/api/workflow/action', {
      action: 'complete_generation',
      slotId: id,
      file,
      thumbnail: slot.assigned?.thumbnail ?? null,
    });
    if (r2.status !== 200) throw new Error(`complete_generation ${id}: ${JSON.stringify(r2)}`);
    if (id === 'S01') {
      const aiApprove = await apiJson('/api/workflow/action', { action: 'approve_cut', slotId: id, actor: 'ai' });
      check('w1-human-approval-gate', aiApprove.status === 400 && aiApprove.json.code === 'WORKFLOW_HUMAN_APPROVAL_REQUIRED', aiApprove);
    }
    const r3 = await apiJson('/api/workflow/action', { action: 'approve_cut', slotId: id, actor: 'human' });
    if (r3.status !== 200) throw new Error(`approve_cut ${id}: ${JSON.stringify(r3)}`);
  }
  const aiFinalize = await apiJson('/api/workflow/action', { action: 'finalize', actor: 'ai' });
  check('w1-human-finalize-gate', aiFinalize.status === 400 && aiFinalize.json.code === 'WORKFLOW_HUMAN_FINALIZE_REQUIRED', aiFinalize);
  const finalized = await apiJson('/api/workflow/action', { action: 'finalize', actor: 'human' });
  check('w1-human-finalize', finalized.status === 200 && finalized.json.state.finalize.done === true && finalized.json.state.finalize.by === 'human', finalized.json?.state?.finalize);
  const aiDeliver = await apiJson('/api/workflow/action', { action: 'deliver', actor: 'ai' });
  check('w1-human-delivery-gate', aiDeliver.status === 400 && aiDeliver.json.code === 'WORKFLOW_HUMAN_DELIVERY_REQUIRED', aiDeliver);
  const delivered = await apiJson('/api/workflow/action', { action: 'deliver', actor: 'human' });
  check('w1-human-deliver', delivered.status === 200 && delivered.json.state.deliver.done === true && delivered.json.state.deliver.by === 'human' && delivered.json.handoff.approvedSlotIds.length === 26, { deliver: delivered.json?.state?.deliver, approved: delivered.json?.handoff?.approvedSlotIds?.length });

  // Refresh wedding board -> final timeline C05 with all 26 slots approved + gate summary confirmed.
  await clickSelector('[data-testid="wedding-board-close"]', 200);
  await clickSelector('[data-testid="wedding-board-toggle"]', 700);
  await wait(`document.querySelector('[data-testid="wedding-gate-summary"]')?.textContent?.includes('통과 26/26')`, 10000);
  await wait(`document.querySelectorAll('[data-testid^="wedding-slot-"][data-approved="true"]').length === 26`, 10000);
  const finalUi = await evalJs(`({
    gate: document.querySelector('[data-testid="wedding-gate-summary"]')?.textContent?.trim(),
    approved: document.querySelectorAll('[data-testid^="wedding-slot-"][data-approved="true"]').length,
    total: document.querySelectorAll('[data-testid^="wedding-slot-"][data-slot-id]').length,
    structural: [...document.querySelectorAll('[data-testid^="wedding-slot-"][data-structural="true"]')].map((s) => s.getAttribute('data-slot-id')),
    markers: document.querySelectorAll('[data-testid^="wedding-marker-"]').length,
  })`);
  check('c05-final-timeline-all-approved', finalUi.approved === 26 && finalUi.total === 26 && finalUi.structural.join(',') === 'S05,S11,S15,S20,S24', finalUi);
  check('c05-gate-summary-confirmed', finalUi.gate.includes('마감 확정') && finalUi.gate.includes('납품 완료'), finalUi.gate);
  await shot('C05-final-timeline.png');

  // 6. Save + sidecar files on disk.
  const saved = await apiJson('/api/project/save', {});
  check('save-project-ok', saved.status === 200 && saved.json.ok === true, { ok: saved.json.ok, generation: saved.json.generation, dirty: saved.json.dirty });
  const weddingSidecars = findFiles(path.join(RUN, 'main'), 'wedding_state.json');
  const workflowSidecars = findFiles(path.join(RUN, 'main'), 'workflow_state.json');
  check('sidecar-wedding-persisted', weddingSidecars.length >= 1, weddingSidecars.map((p) => path.relative(ROOT, p)));
  check('sidecar-workflow-persisted', workflowSidecars.length >= 1, workflowSidecars.map((p) => path.relative(ROOT, p)));
  const beforeRestart = {
    wedding: (await apiJson('/api/wedding/state')).json,
    workflow: (await apiJson('/api/workflow/state')).json,
  };
  const persistedDir = path.join(OUT, 'persisted');
  fs.rmSync(persistedDir, { recursive: true, force: true });
  fs.mkdirSync(persistedDir, { recursive: true });
  const persistedWedding = path.join(persistedDir, 'wedding_state.json');
  const persistedWorkflow = path.join(persistedDir, 'workflow_state.json');
  fs.copyFileSync(weddingSidecars[0], persistedWedding);
  fs.copyFileSync(workflowSidecars[0], persistedWorkflow);
  const sidecarEvidence = {
    weddingSidecar: [
      { path: path.relative(ROOT, persistedWedding), bytes: fs.statSync(persistedWedding).size },
      { runtimePath: path.relative(ROOT, weddingSidecars[0]), bytes: fs.statSync(weddingSidecars[0]).size },
    ],
    workflowSidecar: [
      { path: path.relative(ROOT, persistedWorkflow), bytes: fs.statSync(persistedWorkflow).size },
      { runtimePath: path.relative(ROOT, workflowSidecars[0]), bytes: fs.statSync(workflowSidecars[0]).size },
    ],
    weddingProjectId: beforeRestart.wedding.state.projectId,
    weddingMoodId: beforeRestart.wedding.state.moodId,
    markerTotal: beforeRestart.wedding.state.beatMarkers.length,
    fineTuneWarmth: beforeRestart.wedding.state.fineTune.warmth,
    lastSnapDisplay: beforeRestart.wedding.state.lastSnap.display,
    workflowApproved: beforeRestart.workflow.handoff.approvedSlotIds.length,
    workflowFinalize: beforeRestart.workflow.state.finalize,
    workflowDeliver: beforeRestart.workflow.state.deliver.done,
  };

  // 7. Restart server + reload UI: wedding state and W1 gate survive.
  chrome.close();
  server.proc.kill('SIGTERM');
  await sleep(800);
  server = startServer();
  base = await server.ready;
  chrome = await openChrome(port + 1, base, 'chrome-profile-restart');
  ({ evalJs, wait, shot, clickSelector, setInputValue } = chrome);
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  const afterW = await apiJson('/api/wedding/state');
  const afterWf = await apiJson('/api/workflow/state');
  check('resume-wedding-state', afterW.status === 200 && afterW.json.state.projectId === beforeRestart.wedding.state.projectId && afterW.json.state.moodId === 'M1' && afterW.json.state.slots.length === 26 && afterW.json.state.beatMarkers.length === beforeRestart.wedding.state.beatMarkers.length && afterW.json.state.fineTune.warmth === 0.65 && afterW.json.state.lastSnap.display === beforeRestart.wedding.state.lastSnap.display, { projectId: afterW.json?.state?.projectId, markers: afterW.json?.state?.beatMarkers?.length, warmth: afterW.json?.state?.fineTune?.warmth, snap: afterW.json?.state?.lastSnap?.display });
  check('resume-w1-gates', afterWf.json.state.finalize.done === true && afterWf.json.state.finalize.by === 'human' && afterWf.json.state.deliver.done === true && afterWf.json.state.deliver.by === 'human' && afterWf.json.handoff.approvedSlotIds.length === 26, { finalize: afterWf.json?.state?.finalize, deliver: afterWf.json?.state?.deliver?.done, approved: afterWf.json?.handoff?.approvedSlotIds?.length });
  await clickSelector('[data-testid="wedding-board-toggle"]', 700);
  await wait(`document.querySelector('[data-testid="wedding-gate-summary"]')?.textContent?.includes('통과 26/26')`, 10000);
  await wait(`document.querySelectorAll('[data-testid^="wedding-slot-"][data-approved="true"]').length === 26`, 10000);
  const resumedUi = await evalJs(`({
    project: document.querySelector('[data-testid="wedding-board"]')?.getAttribute('data-project'),
    mood: document.querySelector('[data-testid="wedding-board"]')?.getAttribute('data-mood'),
    gate: document.querySelector('[data-testid="wedding-gate-summary"]')?.textContent?.trim(),
    approved: document.querySelectorAll('[data-testid^="wedding-slot-"][data-approved="true"]').length,
    markers: document.querySelectorAll('[data-testid^="wedding-marker-"]').length,
    snap: document.querySelector('[data-testid="wedding-snap-error"]')?.textContent?.trim(),
    fineWarmth: document.querySelector('[data-testid="wedding-fine-tune-warmth"]')?.value,
    cards: document.querySelectorAll('[data-testid^="wedding-card-S"]').length,
    fallback: document.querySelectorAll('[data-testid^="wedding-fallback-FB"]').length,
  })`);
  check('resume-ui-state', resumedUi.project === 'wedding-synthetic-w2' && resumedUi.mood === 'M1' && resumedUi.approved === 26 && resumedUi.gate.includes('마감 확정') && resumedUi.gate.includes('납품 완료') && resumedUi.cards === 2 && resumedUi.fallback === 6, resumedUi);
  await shot('C06-resumed-after-restart.png');

  const summary = {
    ok: checks.every((c) => c.ok),
    unit: 'wedding-w2',
    capturedAt: new Date().toISOString(),
    checks,
    screenshots: fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).sort(),
    saveResume: sidecarEvidence,
    binary: path.basename(BIN),
    dist: path.relative(ROOT, DIST) || '.',
  };
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ ok: summary.ok, checks: checks.length, screenshots: summary.screenshots, saveResume: sidecarEvidence }, null, 2));
} finally {
  try { chrome.close(); } catch {}
  try { server.proc.kill('SIGTERM'); } catch {}
}
