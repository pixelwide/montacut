import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const MEDIA = process.env.MONTA_BEAT_MEDIA_ROOT || path.resolve(os.homedir(), 'cb-work', 'monta-statusbar', 'evidence', 'media');
const BASELINE_BIN = process.env.MONTACUT_BASELINE_BIN || path.resolve(os.homedir(), 'monta-target-overlap-fade', 'release', 'montacut_desktop');
const BASELINE_DIST = process.env.MONTACUT_BASELINE_DIST || path.resolve(os.homedir(), 'montacut-publish', 'dist', 'web');
const AFTER_BIN = process.env.MONTACUT_BIN || path.resolve(os.homedir(), 'monta-target-clip-fade-handles', 'debug', 'montacut_desktop');
const AFTER_DIST = process.env.MONTACUT_DIST || path.join(ROOT, 'dist', 'web');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const RUN = path.join(os.tmpdir(), `montacut-beat-edit-evidence-${process.pid}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (p) => execFileSync('shasum', ['-a', '256', p], { encoding: 'utf8' }).split(' ')[0];

fs.rmSync(RUN, { recursive: true, force: true });
fs.mkdirSync(RUN, { recursive: true });

function startServer({ bin, distDir, label }) {
  const runDir = path.join(RUN, label);
  for (const d of ['store', 'cache', 'out', 'chrome']) fs.mkdirSync(path.join(runDir, d), { recursive: true });
  const projectPath = path.join(runDir, 'project.json');
  fs.copyFileSync(path.join(OUT, 'project-main.json'), projectPath);
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [
      '--headless-server',
      '--project', projectPath,
      '--media-root', MEDIA,
      '--store-dir', path.join(runDir, 'store'),
      '--out-dir', path.join(runDir, 'out'),
      '--cache-dir', path.join(runDir, 'cache'),
      '--dist-dir', distDir,
      '--surface', 'embedded',
    ], {
      cwd: ROOT,
      env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    const timer = setTimeout(() => reject(new Error(`server timeout (${label})\n${logs}`)), 30000);
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ child, base: m[1].replace(/\/$/, ''), runDir, logs: () => logs });
      }
    };
    child.stdout.on('data', (d) => { logs += d.toString(); check(); });
    child.stderr.on('data', (d) => { logs += d.toString(); check(); });
    child.on('exit', (code) => reject(new Error(`server exit ${code} (${label})\n${logs}`)));
  });
}

async function waitJson(url, tries = 100) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {}
    await sleep(150);
  }
  throw new Error(`waitJson timeout ${url}`);
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
        }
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

async function openEditor(server, label) {
  const port = 9600 + Math.floor(Math.random() * 200);
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(RUN, label, 'chrome')}`,
    '--window-size=1480,920',
    server.base + '/',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let page = null;
  for (let i = 0; i < 120 && !page; i += 1) {
    try {
      const targets = await (await fetch(`http://localhost:${port}/json/list`)).json();
      page = targets.find((t) => t.type === 'page' && t.url.startsWith('http://localhost')) ||
        targets.find((t) => t.type === 'page');
    } catch {}
    if (!page) await sleep(150);
  }
  if (!page) throw new Error('no chrome page target');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: server.base + '/' });
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expr, ms = 30000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(150);
    }
    const dbg = await evalJs(`({ href: location.href, title: document.title, text: document.body?.innerText?.slice(0, 500) })`);
    throw new Error(`wait timeout ${expr} ${JSON.stringify(dbg)}`);
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  };
  const clickSel = async (sel) => {
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error(`missing ${sel}`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await sleep(250);
  };
  const drag = async (x1, y1, x2, y2) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', clickCount: 1 });
    await sleep(80);
    for (let i = 1; i <= 5; i += 1) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + ((x2 - x1) * i) / 5, y: y1 + ((y2 - y1) * i) / 5, button: 'left', buttons: 1 });
      await sleep(60);
    }
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', clickCount: 1 });
    await sleep(800);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`);
  if (await evalJs(`!!document.querySelector('[data-testid="language-option-ko"]')`)) {
    await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await sleep(300);
  }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`);
  await sleep(700);
  return { chrome, cdp, evalJs, wait, shot, clickSel, drag };
}

function writeClickWav(file, seconds, bpm) {
  const sr = 44100;
  const total = Math.round(seconds * sr);
  const samples = new Float32Array(total);
  const period = 60 / bpm;
  for (let k = 0; k * period < seconds; k += 1) {
    const t0 = k * period;
    const amp = k % 4 === 0 ? 0.85 : 0.35;
    const start = Math.round(t0 * sr);
    const len = Math.round(0.04 * sr);
    for (let i = 0; i < len && start + i < total; i += 1) {
      const t = i / sr;
      samples[start + i] += amp * Math.exp(-t * 55) * Math.sin(2 * Math.PI * 1100 * t);
    }
  }
  for (let i = 0; i < total; i += 1) {
    const t = i / sr;
    const amp = t < seconds * 0.5 ? 0.04 : 0.22;
    samples[i] += amp * Math.sin(2 * Math.PI * 220 * t);
  }
  const dataLen = total * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataLen, 40);
  for (let i = 0; i < total; i += 1) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
}

async function collectUi(c) {
  return await c.evalJs(`(() => {
    const txt = (sel) => document.querySelector(sel)?.textContent?.replace(/\\s+/g, ' ').trim() ?? null;
    const pins = [...document.querySelectorAll('button[data-testid^="beat-marker-"]')];
    return {
      beatEditPanel: Boolean(document.querySelector('[data-testid="beat-edit-panel"]')),
      markerSummary: txt('[data-testid="beat-marker-summary"]'),
      legend: txt('[data-testid="beat-legend"]'),
      markerCount: pins.length,
      downbeatPins: pins.filter((p) => p.dataset.beatStrength === 'downbeat').length,
      weakPins: pins.filter((p) => p.dataset.beatStrength === 'weak').length,
      autoPins: pins.filter((p) => p.classList.contains('auto')).length,
      analysisSummary: txt('[data-testid="beat-analysis-summary"]'),
      planSummary: txt('[data-testid="beat-plan-summary"]'),
      status: txt('[data-testid="beat-edit-status"]'),
      energyBars: document.querySelectorAll('[data-testid="beat-energy-curve"] .energy-bar').length,
      selectedBeatStrength: txt('[data-testid="beat-strength-label"]'),
    };
  })()`);
}

const evidence = {
  generatedAt: new Date().toISOString(),
  viewport: { width: 1480, height: 920 },
  builds: {
    baselineBinarySha256: sha256(BASELINE_BIN),
    baselineDistIndexSha256: sha256(path.join(BASELINE_DIST, 'index.html')),
    afterBinarySha256: sha256(AFTER_BIN),
    afterDistIndexSha256: sha256(path.join(AFTER_DIST, 'index.html')),
  },
  before: {},
  after: {},
  snap: {},
  accuracy: {},
  plan: {},
  checks: {},
};

let beforeServer;
let afterServer;
try {
  // ---- Before (baseline main UI) ----
  beforeServer = await startServer({ bin: BASELINE_BIN, distDir: BASELINE_DIST, label: 'before' });
  const beforeUi = await openEditor(beforeServer, 'before');
  await beforeUi.evalJs(`document.querySelector('[data-testid="inspector-tab-marker"]')?.click()`);
  await sleep(350);
  evidence.before = await collectUi(beforeUi);
  await beforeUi.shot('before-marker-tab.png');
  beforeUi.chrome.kill('SIGTERM');
  beforeServer.child.kill('SIGTERM');
  await sleep(300);

  // ---- After (feature UI) ----
  afterServer = await startServer({ bin: AFTER_BIN, distDir: AFTER_DIST, label: 'after' });
  const afterUi = await openEditor(afterServer, 'after');
  await afterUi.evalJs(`document.querySelector('[data-testid="inspector-tab-marker"]')?.click()`);
  await sleep(350);
  evidence.after.initial = await collectUi(afterUi);

  await afterUi.evalJs(`document.querySelector('[data-testid="beat-analyze-btn"]').click()`);
  await afterUi.wait(`!!document.querySelector('[data-testid="beat-analysis-summary"]')`, 30000);
  evidence.after.analyzed = await collectUi(afterUi);
  await afterUi.evalJs(`document.querySelector('[data-testid="beat-analysis-summary"]')?.scrollIntoView({ block: 'nearest' })`);
  await sleep(200);
  await afterUi.shot('after-beat-analyze.png');

  await afterUi.evalJs(`document.querySelector('[data-testid="beat-apply-markers-btn"]').click()`);
  await afterUi.wait(`(document.querySelector('[data-testid="beat-edit-status"]')?.textContent || '').includes('자동 배치')`, 30000);
  await afterUi.wait(`document.querySelectorAll('button[data-testid^="beat-marker-"]').length > 0`, 15000);
  await sleep(500);
  evidence.after.markers = await collectUi(afterUi);
  await afterUi.evalJs(`document.querySelector('[data-testid="beat-analysis-summary"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(200);
  await afterUi.shot('after-beat-markers.png');

  await afterUi.evalJs(`document.querySelector('[data-testid="beat-plan-btn"]').click()`);
  await afterUi.wait(`!!document.querySelector('[data-testid="beat-plan-summary"]')`, 30000);
  await sleep(300);
  evidence.after.plan = await collectUi(afterUi);
  await afterUi.evalJs(`document.querySelector('[data-testid="beat-plan-summary"]')?.scrollIntoView({ block: 'end' })`);
  await sleep(200);
  await afterUi.shot('after-beat-plan.png');

  // Energy strength 100% plan preview changes cut distribution.
  await afterUi.evalJs(`(() => { const el = document.querySelector('[data-testid="beat-energy-strength"]'); el.value = '100'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(200);
  await afterUi.evalJs(`document.querySelector('[data-testid="beat-plan-btn"]').click()`);
  await sleep(1500);
  evidence.after.planStrong = await collectUi(afterUi);

  // Magnetic snap evidence: drag the clip body near a beat marker and verify committed frame.
  const beforeBoot = await (await fetch(`${afterServer.base}/api/bootstrap`)).json();
  const beforeStart = beforeBoot.project.timeline.clips.find((c) => c.clip_id === 'clp_video')?.tl_range.start.num;
  const snapBeats = beforeBoot.project.timeline.markers.beats
    .map((b) => ({ id: b.beat_id, frame: b.time.num, is_downbeat: b.is_downbeat }))
    .filter((b) => b.frame >= 0 && b.frame <= 20 && b.frame !== beforeStart);
  const targetBeat = snapBeats[Math.floor(snapBeats.length / 2)] || snapBeats[0] || null;
  if (targetBeat) {
    const snapInfo = await afterUi.evalJs(`(() => {
      const clip = document.querySelector('[data-testid="clip-body-clp_video"]');
      const pin = document.querySelector('[data-testid="beat-marker-${targetBeat.id}"]');
      if (!clip || !pin) return null;
      const cr = clip.getBoundingClientRect();
      const pr = pin.getBoundingClientRect();
      return {
        clip: { x: cr.x, y: cr.y, w: cr.width, h: cr.height },
        target: { id: pin.dataset.testid, strength: pin.dataset.beatStrength, centerX: pr.x + pr.width / 2, y: pr.y + pr.height / 2 },
      };
    })()`);
    evidence.snap.before = { ...snapInfo, beat: targetBeat };
    if (snapInfo) {
      const startX = snapInfo.clip.x + 30;
      const y = snapInfo.clip.y + snapInfo.clip.h / 2;
      // Land clip start 1px off the beat marker center (well inside snap tolerance).
      const dx = (snapInfo.target.centerX + 1) - snapInfo.clip.x;
      const endX = startX + dx;
      await afterUi.evalJs(`(async () => {
        const clip = document.querySelector('[data-testid="clip-body-clp_video"]');
        const opts = { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse' };
        clip.dispatchEvent(new PointerEvent('pointerdown', { ...opts, clientX: ${startX}, clientY: ${y}, buttons: 1 }));
        await new Promise((r) => setTimeout(r, 60));
        for (let i = 1; i <= 6; i += 1) {
          window.dispatchEvent(new PointerEvent('pointermove', { ...opts, clientX: ${startX} + (${endX - startX}) * i / 6, clientY: ${y}, buttons: 1 }));
          await new Promise((r) => setTimeout(r, 60));
        }
        const hud = document.querySelector('[data-testid="timeline-drag-hud"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
        window.dispatchEvent(new PointerEvent('pointerup', { ...opts, clientX: ${endX}, clientY: ${y}, buttons: 0 }));
        await new Promise((r) => setTimeout(r, 900));
        return true;
      })()`);
      const afterBoot = await (await fetch(`${afterServer.base}/api/bootstrap`)).json();
      const afterStart = afterBoot.project.timeline.clips.find((c) => c.clip_id === 'clp_video')?.tl_range.start.num;
      evidence.snap.result = { beforeStart, afterStart, target: snapInfo.target, expectedFrame: targetBeat.frame };
      await afterUi.shot('after-magnet-snap.png');
    }
  }
  // ---- Accuracy + processing time on a synthetic 120 BPM click track ----
  const accuracyDir = path.join(RUN, 'accuracy');
  fs.mkdirSync(accuracyDir, { recursive: true });
  const clickWav = path.join(accuracyDir, 'click120.wav');
  writeClickWav(clickWav, 30, 120);
  const synthProject = JSON.parse(fs.readFileSync(path.join(OUT, 'project-main.json'), 'utf8'));
  synthProject.project_id = 'proj_beat_accuracy';
  synthProject.timeline.sequence.target_duration = { num: 720, timebase: 24, rate_den: 1 };
  const masterAsset = synthProject.assets.find((a) => a.asset_id === 'ast_master');
  masterAsset.rel_path = clickWav;
  masterAsset.duration = { num: 30 * 48000, timebase: 48000, rate_den: 1 };
  const masterClip = synthProject.timeline.clips.find((c) => c.clip_id === 'clp_master');
  masterClip.tl_range.end = { num: 720, timebase: 24, rate_den: 1 };
  masterClip.src_range.end = { num: 30 * 48000, timebase: 48000, rate_den: 1 };
  const synthPath = path.join(accuracyDir, 'synthetic-project.json');
  fs.writeFileSync(synthPath, JSON.stringify(synthProject));
  const openRes = await fetch(`${afterServer.base}/api/project/open`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: synthPath }),
  });
  if (!openRes.ok) throw new Error(`open synth failed: ${await openRes.text()}`);

  const t0 = Date.now();
  const analyzeRes = await fetch(`${afterServer.base}/api/beat/analyze`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ asset_id: 'ast_master' }),
  });
  const analyzeJson = await analyzeRes.json();
  const analyzeWallMs = Date.now() - t0;
  if (!analyzeRes.ok) throw new Error(`analyze failed: ${JSON.stringify(analyzeJson)}`);
  const analysis = analyzeJson.analysis;
  const expectedBeats = [];
  for (let t = 0; t < 30 - 1e-9; t += 0.5) expectedBeats.push(t);
  const detectedTimes = analysis.beats.map((b) => b.time_sec);
  const errors = expectedBeats.map((t) => {
    let best = Infinity;
    for (const d of detectedTimes) best = Math.min(best, Math.abs(d - t));
    return best * 1000;
  });
  const sortedErrors = [...errors].sort((a, b) => a - b);
  const within = (ms) => errors.filter((e) => e <= ms).length;
  evidence.accuracy = {
    source: 'synthetic 120 BPM click track (30s, accented every 4th beat, low->high energy)',
    expectedBeats: expectedBeats.length,
    detectedBeats: analysis.beat_count,
    downbeats: analysis.downbeat_count,
    weakBeats: analysis.weak_count,
    bpm: +analysis.bpm.toFixed(3),
    bpmError: +Math.abs(analysis.bpm - 120).toFixed(3),
    confidence: +analysis.bpm_confidence.toFixed(3),
    meanErrorMs: +(errors.reduce((a, b) => a + b, 0) / errors.length).toFixed(2),
    medianErrorMs: +sortedErrors[Math.floor(sortedErrors.length / 2)].toFixed(2),
    maxErrorMs: +sortedErrors[sortedErrors.length - 1].toFixed(2),
    within1Frame30fps: `${within(33.34)}/${errors.length}`,
    within50ms: `${within(50)}/${errors.length}`,
    decodeMs: +analysis.decode_ms.toFixed(2),
    analysisMs: +analysis.analysis_ms.toFixed(2),
    totalMs: +analysis.total_ms.toFixed(2),
    apiWallMs: analyzeWallMs,
  };

  const planRes = await fetch(`${afterServer.base}/api/beat/plan`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      asset_id: 'ast_master',
      plan_options: { beat_sync: true, energy_strength: 1.0, min_clip_sec: 0.5, max_clip_sec: 6, base_clip_sec: 2.0 },
    }),
  });
  const planJson = await planRes.json();
  if (!planRes.ok) throw new Error(`plan failed: ${JSON.stringify(planJson)}`);
  const plan = planJson.plan;
  const firstHalfCuts = plan.cuts.filter((c) => c.frame < 360).length;
  const secondHalfCuts = plan.cuts.filter((c) => c.frame >= 360).length;
  evidence.plan = {
    beat_sync: plan.beat_sync,
    energy_strength: plan.energy_strength,
    totalCuts: plan.total_cuts,
    avgCutSec: +plan.avg_cut_sec.toFixed(3),
    minCutSec: +plan.min_cut_sec.toFixed(3),
    maxCutSec: +plan.max_cut_sec.toFixed(3),
    lowEnergyHalfCuts: firstHalfCuts,
    highEnergyHalfCuts: secondHalfCuts,
    highReasonCuts: plan.cuts.filter((c) => c.reason === 'energy_high').length,
    lowReasonCuts: plan.cuts.filter((c) => c.reason === 'low' || c.reason === 'energy_low').length,
  };

  const editRes = await fetch(`${afterServer.base}/api/beat/edit`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      asset_id: 'ast_master',
      operations: [
        { op: 'analyze' },
        { op: 'apply_markers', replace_auto: true },
        { op: 'plan' },
      ],
    }),
  });
  const editJson = await editRes.json();
  if (!editRes.ok) throw new Error(`beat edit failed: ${JSON.stringify(editJson)}`);
  evidence.recipe = {
    applied: editJson.applied,
    markersAdded: editJson.markers_added,
    markersRemoved: editJson.markers_removed,
    planCuts: editJson.plan?.total_cuts ?? null,
    beatsAfter: editJson.project.timeline.markers.beats.length,
  };

  // AI auto-edit Solve request accepts beat_sync + energy_strength (API contract).
  const solveRes = await fetch(`${afterServer.base}/api/review/solve`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ beat_sync: true, energy_strength: 0.7 }),
  });
  const solveJson = await solveRes.json();
  evidence.solveApi = {
    httpOk: solveRes.ok,
    outcome: solveJson.outcome ?? null,
    branchCount: solveJson.solver_summary?.branch_ids?.length ?? 0,
    error: solveRes.ok ? null : (solveJson || null),
  };

  evidence.checks = {
    beforeHasNoBeatPanel: evidence.before.beatEditPanel === false,
    beforeHasNoBeatMarkers: evidence.before.markerCount === 0,
    afterPanelVisible: evidence.after.initial.beatEditPanel === true,
    analyzeShowsSummary: Boolean(evidence.after.analyzed.analysisSummary && evidence.after.analyzed.energyBars > 0),
    markersAutoPlaced: evidence.after.markers.markerCount > 0,
    strongWeakDistinguished:
      evidence.after.markers.downbeatPins > 0 &&
      evidence.after.markers.weakPins > 0 &&
      evidence.after.markers.downbeatPins + evidence.after.markers.weakPins === evidence.after.markers.markerCount,
    planPreviewShown: Boolean(evidence.after.plan.planSummary),
    energyAdjustsCuts:
      evidence.plan.highEnergyHalfCuts > evidence.plan.lowEnergyHalfCuts &&
      evidence.plan.totalCuts > 0,
    accuracyWithin50ms: within(50) === errors.length,
    bpmWithin1: Math.abs(analysis.bpm - 120) <= 1,
    magnetSnapCommitted: Boolean(
      evidence.snap.result &&
      evidence.snap.result.beforeStart !== evidence.snap.result.afterStart &&
      evidence.snap.result.afterStart === evidence.snap.result.expectedFrame
    ),
    recipeApplied: evidence.recipe.markersAdded > 0 && evidence.recipe.beatsAfter >= evidence.recipe.markersAdded,
    solveApiAcceptsBeatSync: evidence.solveApi.httpOk === true,
  };

  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence.checks, null, 2));
  console.log(JSON.stringify({ accuracy: evidence.accuracy, plan: evidence.plan, snap: evidence.snap.result }, null, 2));
  afterUi.chrome.kill('SIGTERM');
  afterServer.child.kill('SIGTERM');
  await sleep(400);
} finally {
  try { beforeServer?.child.kill('SIGTERM'); } catch {}
  try { afterServer?.child.kill('SIGTERM'); } catch {}
  await sleep(300);
  fs.rmSync(RUN, { recursive: true, force: true });
}
