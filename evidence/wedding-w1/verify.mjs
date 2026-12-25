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

async function openChrome(port, base) {
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(RUN, 'chrome-profile')}`, '--window-size=1480,920', base + '/',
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
  const hoverSelector = async (sel) => {
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y });
    await sleep(250);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`, 30000);
  if (await evalJs(`Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await sleep(300);
  }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  return { cdp, evalJs, wait, shot, clickSelector, hoverSelector, close: () => chrome.kill('SIGTERM') };
}

const checks = [];
const check = (id, ok, detail) => {
  checks.push({ id, ok: Boolean(ok), detail });
  if (!ok) throw new Error(`check failed: ${id} ${JSON.stringify(detail)}`);
};

let server = startServer();
let base = await server.ready;
const port = Number(new URL(base).port) + 1;
const chrome = await openChrome(port, base);
const { evalJs, wait, shot, clickSelector, hoverSelector } = chrome;

try {
  // 1. 40px 4-stage ribbon + existing 3-column workspace + bottom timeline anchor
  const layout = await evalJs(`(() => {
    const ribbon = document.querySelector('[data-testid="workflow-ribbon"]');
    const stages = [...document.querySelectorAll('[data-testid^="workflow-stage-"]')].map((e) => e.getAttribute('data-testid'));
    const upper = document.querySelector('.upper-row');
    const timeline = document.querySelector('[data-testid="timeline-panel"]');
    const r = ribbon?.getBoundingClientRect();
    const ur = upper?.getBoundingClientRect();
    const tr = timeline?.getBoundingClientRect();
    return {
      ribbonHeight: r?.height ?? 0,
      ribbonTop: r?.top ?? -1,
      stages,
      stageText: ribbon?.innerText ?? '',
      upperCols: upper ? getComputedStyle(upper).gridTemplateColumns.split(' ').length : 0,
      timelineBottom: tr ? Math.round(tr.bottom) : -1,
      timelineTop: tr ? Math.round(tr.top) : -1,
      upperBottom: ur ? Math.round(ur.bottom) : -1,
      viewportH: window.innerHeight,
    };
  })()`);
  check('ribbon-40px', Math.abs(layout.ribbonHeight - 40) < 1.1, layout.ribbonHeight);
  check('ribbon-4-stages', layout.stages.length === 4 && layout.stages.join(',') === 'workflow-stage-brief,workflow-stage-slate,workflow-stage-edit,workflow-stage-deliver', layout.stages);
  check('ribbon-labels', ['Brief', 'Slate', 'Edit', 'Deliver'].every((t) => layout.stageText.includes(t)), layout.stageText.slice(0, 120));
  check('existing-3col-workspace', layout.upperCols === 3, layout.upperCols);
  check('timeline-bottom-anchor', layout.timelineBottom >= layout.viewportH - 80 && layout.timelineTop >= layout.upperBottom - 1, { bottom: layout.timelineBottom, vh: layout.viewportH, upperBottom: layout.upperBottom, timelineTop: layout.timelineTop });
  await shot('01-ribbon.png');

  // 2. Seed synthetic 6-state cuts via UI button
  await clickSelector('[data-testid="workflow-seed-btn"]', 800);
  await wait(`document.querySelectorAll('[data-testid^="cut-card-"]').length === 6`, 15000);
  const board = await evalJs(`(() => {
    const cards = [...document.querySelectorAll('[data-testid^="cut-card-"]')];
    const slots = [...document.querySelectorAll('[data-testid^="slot-dock-"]')];
    const timelineSlots = [...document.querySelectorAll('[data-testid^="timeline-slot-"]')];
    return {
      stage: document.querySelector('[data-testid="workflow-board"]')?.getAttribute('data-stage'),
      cardStates: cards.map((c) => ({ id: c.getAttribute('data-slot-id'), state: c.getAttribute('data-state'), cutId: c.getAttribute('data-cut-id') })),
      slotRows: slots.map((s) => ({
        id: s.getAttribute('data-slot-id'), cutId: s.getAttribute('data-cut-id'), state: s.getAttribute('data-state'),
        hatch: s.getAttribute('data-hatch'), thumbnail: s.getAttribute('data-thumbnail'),
        hasHatchEl: Boolean(s.querySelector('.slot-thumb.hatch')),
        hasImg: Boolean(s.querySelector('img')),
      })),
      timelineSlots: timelineSlots.map((t) => ({ id: t.getAttribute('data-slot-id'), state: t.getAttribute('data-state'), hatch: t.getAttribute('data-hatch') })),
      ribbonHeight: document.querySelector('[data-testid="workflow-ribbon"]')?.getBoundingClientRect().height,
    };
  })()`);
  const states = new Set(board.cardStates.map((c) => c.state));
  check('six-states-coexist', states.size === 6 && ['unborn','generating','review_pending','approved','regenerating','fallback'].every((s) => states.has(s)), board.cardStates);
  check('slot-id-1to1', board.cardStates.every((c) => board.slotRows.some((s) => s.id === c.id && s.cutId === c.cutId && s.id === s.cutId)), board.slotRows.map((s) => `${s.id}/${s.cutId}`));
  const unapproved = board.slotRows.filter((s) => s.hatch === 'true');
  const approved = board.slotRows.filter((s) => s.hatch === 'false');
  check('unapproved-hatch-no-thumb', unapproved.length === 4 && unapproved.every((s) => s.hasHatchEl && !s.hasImg && s.thumbnail === 'none'), unapproved);
  check('approved-show-thumb', approved.length === 2 && approved.every((s) => !s.hasHatchEl && (s.hasImg || s.thumbnail === 'still')), approved);
  check('timeline-hatch-slots', board.timelineSlots.filter((s) => s.hatch === 'true').length === 4 && board.timelineSlots.filter((s) => s.hatch === 'false').length === 2, board.timelineSlots);
  await shot('02-board-six-states-hatch.png');

  // 3. Bidirectional hover sync cut board <-> slot dock
  await hoverSelector('[data-testid="cut-card-W03"]');
  const cardToSlot = await evalJs(`document.querySelector('[data-testid="slot-dock-W03"]')?.getAttribute('data-hovered')`);
  await hoverSelector('[data-testid="slot-dock-W05"]');
  const slotToCard = await evalJs(`document.querySelector('[data-testid="cut-card-W05"]')?.getAttribute('data-hovered')`);
  check('hover-cut-to-slot', cardToSlot === 'true', cardToSlot);
  check('hover-slot-to-cut', slotToCard === 'true', slotToCard);
  await shot('03-hover-sync.png');

  // 4. Playhead sync: clicking slot dock seeks existing editor timeline
  const w04Start = await evalJs(`fetch('/api/workflow/state').then(r=>r.json()).then(j=>j.timelineSlots.find(s=>s.slotId==='W04').startFrame)`);
  await clickSelector('[data-testid="slot-dock-W04"]', 700);
  const playheadAfter = await evalJs(`Number(document.querySelector('[data-testid="playhead-line"]')?.getAttribute('data-frame'))`);
  check('playhead-sync-slot-seek', playheadAfter === w04Start, { playheadAfter, w04Start });
  const activeSlot = await evalJs(`document.querySelector('[data-testid="slot-dock-W04"]')?.getAttribute('data-active')`);
  check('active-slot-from-playhead', activeSlot === 'true', activeSlot);

  // 5. Server-side human/insertion gates via API + MCP + handoff
  const apiJson = async (p, body) => {
    const res = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  const aiApprove = await apiJson('/api/workflow/action', { action: 'approve_cut', slotId: 'W03', actor: 'ai' });
  check('api-human-approval-gate', aiApprove.status === 400 && aiApprove.json.code === 'WORKFLOW_HUMAN_APPROVAL_REQUIRED', aiApprove);
  const unapprovedPlace = await apiJson('/api/workflow/action', { action: 'place', slotId: 'W01' });
  check('api-unapproved-insert-block', unapprovedPlace.status === 400 && unapprovedPlace.json.code === 'WORKFLOW_CUT_NOT_APPROVED', unapprovedPlace);
  const aiFinalize = await apiJson('/api/workflow/action', { action: 'finalize', actor: 'ai' });
  check('api-human-finalize-gate', aiFinalize.status === 400 && aiFinalize.json.code === 'WORKFLOW_HUMAN_FINALIZE_REQUIRED', aiFinalize);
  const mcpRes = await apiJson('/api/mcp/tools/call', { name: 'montacut.workflow', arguments: { action: 'set_stage', stage: 'slate' } });
  check('mcp-workflow-tool', mcpRes.status === 200 && mcpRes.json.ok === true && mcpRes.json.state.stage === 'slate', { status: mcpRes.status, ok: mcpRes.json.ok });
  const handoff = await apiJson('/api/workflow/handoff');
  const h = handoff.json;
  check('handoff-fcp-fields', h.schema === 'fcp.handoff.json' && h.cuts.length === 6 && ['cutId','file','beatIndex','length','reviewStatus','fallbackStill','safeZone','loudness','blackLeader'].every((k) => k in h.cuts[0]), Object.keys(h.cuts[0]));

  // 6. Revision loop via UI: defect chip + memo -> regenerating -> new version same slot
  await clickSelector('[data-testid="defect-chip-W03-face_off"]', 150);
  await evalJs(`(() => { const el = document.querySelector('[data-testid="revision-memo-W03"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '얼굴 중앙 유지'); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(150);
  await clickSelector('[data-testid="cut-request-revision-W03"]', 700);
  await wait(`document.querySelector('[data-testid="cut-card-W03"]')?.getAttribute('data-state') === 'regenerating'`, 10000);
  const queued = await apiJson('/api/workflow/state');
  const queueItem = queued.json.state.queue.find((q) => q.slotId === 'W03');
  check('revision-reinjected-queue', queueItem?.kind === 'revision' && queueItem.defectChips.includes('face_off') && queueItem.memo === '얼굴 중앙 유지', queueItem);
  await shot('04-revision-regenerating.png');
  await clickSelector('[data-testid="cut-complete-generation-W03"]', 700);
  await wait(`document.querySelector('[data-testid="cut-card-W03"]')?.getAttribute('data-state') === 'review_pending'`, 10000);
  const afterRegen = await apiJson('/api/workflow/state');
  const w03 = afterRegen.json.state.cuts.find((c) => c.slotId === 'W03');
  check('revision-new-version-same-slot', w03.version === 2 && w03.slotId === 'W03' && w03.versions.length === 2 && w03.versions[1].kind === 'revision', { version: w03.version, versions: w03.versions.length });
  await clickSelector('[data-testid="cut-approve-W03"]', 700);
  await wait(`document.querySelector('[data-testid="cut-card-W03"]')?.getAttribute('data-state') === 'approved'`, 10000);
  const afterApprove = await apiJson('/api/workflow/state');
  const approvedIds = afterApprove.json.timelineSlots.filter((s) => s.approved).map((s) => s.slotId);
  check('auto-timeline-handoff-on-approve', approvedIds.includes('W03') && approvedIds.includes('W04') && approvedIds.includes('W06'), approvedIds);

  // 7. Finish remaining cuts via API, then human finalize + deliver via UI buttons
  for (const [id, steps] of Object.entries({
    W01: [{ action: 'request_generation', slotId: 'W01' }, { action: 'complete_generation', slotId: 'W01' }, { action: 'approve_cut', slotId: 'W01', actor: 'human' }],
    W02: [{ action: 'complete_generation', slotId: 'W02' }, { action: 'approve_cut', slotId: 'W02', actor: 'human' }],
    W05: [{ action: 'complete_generation', slotId: 'W05' }, { action: 'approve_cut', slotId: 'W05', actor: 'human' }],
  })) {
    for (const step of steps) {
      const r = await apiJson('/api/workflow/action', step);
      if (r.status !== 200 || !r.json.ok) throw new Error(`setup ${id} ${step.action}: ${JSON.stringify(r)}`);
    }
  }
  await evalJs(`fetch('/api/workflow/state').then(r=>r.json())`);
  await clickSelector('[data-testid="workflow-board-close"]', 200);
  await clickSelector('[data-testid="workflow-board-toggle"]', 350);
  await wait(`document.querySelector('[data-testid="workflow-finalize-btn"]') && !document.querySelector('[data-testid="workflow-finalize-btn"]').disabled`, 10000);
  await clickSelector('[data-testid="workflow-finalize-btn"]', 700);
  await wait(`document.querySelector('[data-testid="workflow-deliver-btn"]') && !document.querySelector('[data-testid="workflow-deliver-btn"]').disabled`, 10000);
  await clickSelector('[data-testid="workflow-deliver-btn"]', 700);
  const delivered = await apiJson('/api/workflow/state');
  check('human-finalize-deliver', delivered.json.state.finalize.done === true && delivered.json.state.finalize.by === 'human' && delivered.json.state.deliver.done === true && delivered.json.state.deliver.by === 'human', { finalize: delivered.json.state.finalize, deliver: delivered.json.state.deliver });
  check('delivered-handoff-manifest', delivered.json.state.deliver.manifest?.schema === 'fcp.handoff.json' && delivered.json.handoff.approvedSlotIds.length === 6, delivered.json.handoff.approvedSlotIds);
  await shot('05-deliver-handoff.png');

  // 8. Persistence: restart server with same cache/store, reload UI, state survives
  chrome.close();
  server.proc.kill('SIGTERM');
  await sleep(700);
  server = startServer();
  base = await server.ready;
  const chrome2 = await openChrome(port + 1, base);
  try {
    const { evalJs: ev2, wait: wait2, clickSelector: click2, shot: shot2 } = chrome2;
    await wait2(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await wait2(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await click2('[data-testid="workflow-board-toggle"]', 500);
    await wait2(`document.querySelectorAll('[data-testid^="cut-card-"]').length === 6`, 10000);
    const persisted = await ev2(`(() => ({
      stage: document.querySelector('[data-testid="workflow-board"]')?.getAttribute('data-stage'),
      states: [...document.querySelectorAll('[data-testid^="cut-card-"]')].map(c=>c.getAttribute('data-state')),
      gate: document.querySelector('[data-testid="workflow-gate-summary"]')?.textContent,
      hatch: [...document.querySelectorAll('[data-testid^="slot-dock-"]')].filter(s=>s.getAttribute('data-hatch')==='true').length,
    }))()`);
    check('persist-restart-reload', persisted.states.every((s) => s === 'approved' || s === 'fallback') && persisted.hatch === 0 && persisted.gate.includes('확정') && persisted.gate.includes('완료'), persisted);
    await shot2('06-persisted-after-restart.png');
  } finally {
    chrome2.close();
  }

  const summary = {
    ok: checks.every((c) => c.ok),
    unit: 'wedding-w1',
    capturedAt: new Date().toISOString(),
    checks,
    screenshots: fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).sort(),
    binary: path.basename(BIN),
    dist: path.relative(ROOT, DIST) || '.',
  };
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ ok: summary.ok, checks: checks.length, screenshots: summary.screenshots }, null, 2));
} finally {
  try { chrome.close(); } catch {}
  try { server.proc.kill('SIGTERM'); } catch {}
}
