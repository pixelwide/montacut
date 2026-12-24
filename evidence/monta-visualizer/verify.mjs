import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const BIN = process.env.MONTACUT_BIN || '/Volumes/montacut-vol/cargo-target/debug/montacut_desktop';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const FFPROBE = '/opt/homebrew/bin/ffprobe';
const RUN = path.join(OUT, 'run');
const MEDIA = path.join(RUN, 'media');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const relHome = (p) => (p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : p);

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['media/src', 'cache', 'out', 'store', 'chrome', 'frames']) fs.mkdirSync(path.join(RUN, d), { recursive: true });

// ── synthetic media: 3s 640x360 dark stage + 120 BPM multi-band click track ──
const sr = 48000;
const seconds = 3.0;
const n = Math.round(seconds * sr);
const pcm = new Int16Array(n);
for (let t = 0.1; t < seconds; t += 0.5) {
  const start = Math.round(t * sr);
  for (let i = 0; i < 0.16 * sr && start + i < n; i++) {
    const env = Math.exp(-(i / sr) * 18);
    const v =
      0.55 * env * Math.sin((2 * Math.PI * 70 * i) / sr) +
      0.38 * env * Math.sin((2 * Math.PI * 1600 * i) / sr) +
      0.22 * env * Math.sin((2 * Math.PI * 6500 * i) / sr);
    pcm[start + i] = Math.max(-32767, Math.min(32767, Math.round(v * 32767)));
  }
}
for (let i = 0; i < n; i++) {
  const t = i / sr;
  pcm[i] = Math.max(-32767, Math.min(32767, pcm[i] + Math.round(900 * Math.sin(2 * Math.PI * 220 * t))));
}
const wav = Buffer.alloc(44 + n * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(sr, 24); wav.writeUInt32LE(sr * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
Buffer.from(pcm.buffer).copy(wav, 44);
const wavPath = path.join(MEDIA, 'src', 'clicks.wav');
fs.writeFileSync(wavPath, wav);
const srcFile = path.join(MEDIA, 'src', 'stage.mp4');
execFileSync(FFMPEG, [
  '-y', '-v', 'error',
  '-f', 'lavfi', '-i', 'color=c=0x1b2430:s=640x360:r=30:d=3',
  '-i', wavPath,
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '192k', '-shortest', srcFile,
]);
const rt = (num, timebase) => ({ num, timebase, rate_den: 1 });
const rng = (s, e, timebase) => ({ start: rt(s, timebase), end: rt(e, timebase) });
const project = {
  schema_version: 'montacut-ir/0.2.1', project_id: 'proj_vis_evidence', current_rev: 0, audit_seq: 0,
  active_branch_id: null,
  assets: [{
    asset_id: 'ast_stage', rel_path: 'src/stage.mp4', content_sha256: sha256File(srcFile), media_kind: 'video', role: 'drama',
    sub_role: null, source_part_id: null, pool_status: 'active_valid', quarantine_reason: null,
    stream_timebase: 30, source_start: rt(0, 30), duration: rt(90, 30), embedded_audio_present: true,
    proxy_map_ref: null, status: 'online', rights_note: 'synthetic',
  }],
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_vis', name: 'Sound Visualizer evidence', kind: 'mv', width: 640, height: 360,
      aspect_ratio: '16:9', fps: { num: 30, den: 1 }, audio_sample_rate: 48000, color_space: 'bt709',
      target_duration: rt(90, 30), origin_binding: null, template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: true },
    },
    tracks: [{ track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, solo: false, export_enabled: true }],
    clips: [{
      clip_id: 'clp_stage', track_id: 'trk_v1', asset_id: 'ast_stage', role_hint: 'drama', sub_role_hint: null,
      src_range: rng(0, 90, 30), tl_range: rng(0, 90, 30), speed: { num: 1, den: 1 }, speed_approved: false,
      freeze_pad_frames: 0, freeze_pad_approved: false, enabled: true,
      transform: { x_micro: 0, y_micro: 0, scale_x_micro: 1000000, scale_y_micro: 1000000,
        crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 }, opacity_micro: 1000000, keyframes: [] },
      audio_link: { linked_audio_clip_id: null, gain_milli_db: 0, muted: false, l_cut_offset: rt(0, 30), audio_tail_range: null },
      sync_parent: { parent_clip_id: null, offset: rt(0, 30) }, transition_in: null, transition_out: null, speed_ramp: null,
      origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
    }],
    subtitles: [],
    markers: { beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [], dialogue_segments: [], dialogue_pauses: [], reversal_points: [] },
  },
  lock_table: [], cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};
const projectPath = path.join(RUN, 'project.json');
fs.writeFileSync(projectPath, JSON.stringify(project, null, 2));

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(BIN, [
      '--headless-server', '--project', projectPath, '--media-root', MEDIA,
      '--cache-dir', path.join(RUN, 'cache'), '--out-dir', path.join(RUN, 'out'),
      '--store-dir', path.join(RUN, 'store'), '--dist-dir', path.join(ROOT, 'dist/web'),
    ], {
      cwd: ROOT,
      env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}`, MONTACUT_FFMPEG_BIN: FFMPEG, MONTACUT_FFPROBE_BIN: FFPROBE },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    const logFile = path.join(RUN, 'server.log');
    const timer = setTimeout(() => reject(new Error('server timeout\n' + log)), 30000);
    const check = () => {
      const m = log.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve({ child, base: m[1].replace(/\/$/, '') }); }
    };
    child.stdout.on('data', (d) => { log += d.toString(); fs.appendFileSync(logFile, d); check(); });
    child.stderr.on('data', (d) => { log += d.toString(); fs.appendFileSync(logFile, d); check(); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code}\n${log}`)); });
  });
}
async function api(base, method, p, body) {
  const res = await fetch(`${base}${p}`, {
    method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}: ${text}`);
  return json;
}
async function fetchPreview(base, frame, file) {
  const res = await fetch(`${base}/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=false&show_timecode=false&show_subtitles=false&branch=`);
  if (!res.ok) throw new Error(`preview ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(file, buf);
  return { bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
}
function probe(file, entries) {
  const r = spawnSync(FFPROBE, ['-v', 'error', '-show_entries', entries, '-of', 'json', file]);
  if (r.status !== 0) throw new Error(r.stderr?.toString());
  return JSON.parse(r.stdout.toString());
}
function decodeAlphaStats(webm) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-c:v', 'libvpx-vp9', '-i', webm, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  if (r.status !== 0) throw new Error(r.stderr?.toString());
  const b = r.stdout;
  let transparent = 0, opaque = 0;
  for (let i = 3; i < b.length; i += 4) {
    if (b[i] === 0) transparent++;
    else if (b[i] > 200) opaque++;
  }
  return { bytes: b.length, transparent, opaque };
}
function pngDiff(a, b) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', a, '-i', b, '-filter_complex', 'blend=all_mode=difference,signalstats', '-frames:v', '1', '-f', 'null', '-']);
  // use raw RGBA diff instead for deterministic numeric result
  const dec = (f) => spawnSync(FFMPEG, ['-v', 'error', '-i', f, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']).stdout;
  const ba = dec(a), bb = dec(b);
  const len = Math.min(ba.length, bb.length);
  let sum = 0, changed = 0;
  for (let i = 0; i < len; i += 4) {
    const d = Math.abs(ba[i] - bb[i]) + Math.abs(ba[i + 1] - bb[i + 1]) + Math.abs(ba[i + 2] - bb[i + 2]);
    sum += d;
    if (d > 12) changed++;
  }
  return { meanAbsDiff: +(sum / Math.max(1, len / 4)).toFixed(3), changedPixels: changed };
}
class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id) { const p = this.pending.get(msg.id); if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); } }
    };
  }
  async send(method, params = {}) {
    await this.ready; const id = ++this.id;
    return await new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  binary: relHome(BIN), binarySha256: sha256File(BIN),
  distIndexSha256: sha256File(path.join(ROOT, 'dist/web/index.html')),
  viewport: { width: 1480, height: 920 },
  checks: {}, timings: {}, evidence: {},
};
const server = await startServer();
let chrome;
try {
  const base = server.base;
  const evalJs = async (cdp, expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const beforePreview = await fetchPreview(base, 18, path.join(RUN, 'frames', 'before-preview.png'));
  const boot0 = await api(base, 'GET', '/api/bootstrap');
  report.evidence.before = { clips: boot0.project.timeline.clips.length, tracks: boot0.project.timeline.tracks.length, preview: beforePreview };

  // API analyze (p62 shared FFT contract in Rust engine)
  const apiAnalyze = await api(base, 'POST', '/api/visualizer/analyze', { asset_id: 'ast_stage', bar_count: 48 });
  report.timings.apiAnalyzeMs = apiAnalyze.analysis.total_ms;
  report.evidence.analysis = {
    bpm: apiAnalyze.analysis.bpm, beatCount: apiAnalyze.analysis.beat_count,
    frameCount: apiAnalyze.analysis.frame_count, barCount: apiAnalyze.analysis.bar_count,
    shares: apiAnalyze.analysis.shares, algorithm: apiAnalyze.analysis.algorithm,
    decodeMs: apiAnalyze.analysis.decode_ms, analysisMs: apiAnalyze.analysis.analysis_ms,
  };

  // ── Browser UI ──
  const port = 9840 + Math.floor(Math.random() * 60);
  chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(RUN, 'chrome')}`,
    '--window-size=1480,920', base + '/',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let cdp;
  for (let i = 0; i < 100; i++) {
    try {
      const list = await (await fetch(`http://localhost:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.url.startsWith('http'));
      if (page) { cdp = new CDP(page.webSocketDebuggerUrl); break; }
    } catch {}
    await sleep(150);
  }
  if (!cdp) throw new Error('chrome CDP unavailable');
  await cdp.send('Runtime.enable'); await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: base + '/' });
  const wait = async (expr, ms = 30000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await evalJs(cdp, expr)) return true; await sleep(150); }
    const dbg = await evalJs(cdp, `({ href: location.href, text: document.body?.innerText?.slice(0, 800) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const screenshot = async (relPath) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, relPath), Buffer.from(r.data, 'base64'));
  };
  const jsClick = async (sel) => {
    const ok = await evalJs(cdp, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
    if (!ok) throw new Error('missing ' + sel);
    await sleep(350);
  };
  const setRange = async (testid, value) => {
    await evalJs(cdp, `(() => {
      const el = document.querySelector('[data-testid="${testid}"]');
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, String(${value}));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(250);
  };
  const mouse = (type, x, y, extra = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });
  const readVis = () => evalJs(cdp, `(() => {
    const c = document.querySelector('[data-testid="visualizer-overlay"]');
    if (!c) return null;
    const box = c.getBoundingClientRect();
    return {
      box: { x: box.x, y: box.y, w: box.width, h: box.height },
      rect: {
        x: Number(c.getAttribute('data-rect-x')),
        y: Number(c.getAttribute('data-rect-y')),
        w: Number(c.getAttribute('data-rect-w')),
        h: Number(c.getAttribute('data-rect-h')),
      },
      style: c.getAttribute('data-style'),
      cursor: c.style.cursor,
      canvasPixels: (() => {
        const ctx = c.getContext('2d');
        const d = ctx.getImageData(0, 0, c.width, c.height).data;
        let nonEmpty = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 10) nonEmpty++;
        return nonEmpty;
      })(),
    };
  })()`);

  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"], [data-testid="aspect-popup-trigger"]'))`);
  if (await evalJs(cdp, `Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) await jsClick('[data-testid="language-option-ko"]');
  await wait(`Boolean(document.querySelector('[data-testid="preview-frame-img-a"], [data-testid="preview-frame-img-b"]'))`);
  // Wait for shared p62 analysis + live visualizer overlay canvas.
  await wait(`Boolean(document.querySelector('[data-testid="visualizer-overlay"]'))`, 30000);
  await wait(`document.querySelector('[data-testid="visualizer-overlay"]')?.getAttribute('data-style') === 'bars'`);
  await sleep(600);
  const seekFrame = async (frame) => {
    const box = await evalJs(cdp, `(() => { const el = document.querySelector('.ruler-lane'); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const x = box.x + (frame / 30) * 48;
    const y = box.y + box.h / 2;
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y);
    await mouse('mouseReleased', x, y);
    await sleep(700);
  };
  await seekFrame(18);
  const playheadAfterSeek = await evalJs(cdp, `document.querySelector('.spec-badges .badge.tc')?.textContent?.trim()`);
  const visInitial = await readVis();
  await screenshot('before-01-editor-live-visualizer.png');

  // Timeline energy/beat ribbon
  const ribbon = await evalJs(cdp, `(() => ({
    present: Boolean(document.querySelector('[data-testid="timeline-energy-ribbon"]')),
    bars: document.querySelectorAll('.vis-energy-bar').length,
    beats: document.querySelectorAll('.vis-beat-tick').length,
  }))()`);

  // Inspector panel controls
  await jsClick('[data-testid="inspector-tab-marker"]');
  await wait(`Boolean(document.querySelector('[data-testid="visualizer-panel"]'))`);
  await evalJs(cdp, `(() => { const body = document.querySelector('[data-testid="inspector-tab-body"]'); const p = document.querySelector('[data-testid="visualizer-panel"]'); if (body && p) body.scrollTop += p.getBoundingClientRect().top - body.getBoundingClientRect().top - 4; })()`);
  await sleep(300);
  await screenshot('before-02-panel-controls.png');
  await evalJs(cdp, `(() => { const el = document.querySelector('[data-testid="inspector-tab-body"]'); if (el) el.scrollTop = 9999; })()`);
  await sleep(250);
  await screenshot('before-02b-panel-bottom.png');

  // Style switching: radial
  await jsClick('[data-testid="visualizer-style-radial"]');
  await wait(`document.querySelector('[data-testid="visualizer-overlay"]')?.getAttribute('data-style') === 'radial'`);
  await sleep(250);
  await screenshot('before-03-style-radial.png');
  const visRadial = await readVis();

  // Speed / bar count / colors / peak hold controls
  await jsClick('[data-testid="visualizer-style-bars"]');
  await setRange('visualizer-bar-count', 64);
  await setRange('visualizer-reaction-speed', 1.75);
  await setRange('visualizer-sensitivity', 1.3);
  await setRange('visualizer-peak-hold-ms', 450);
  await jsClick('[data-testid="visualizer-primary-color"]');
  await evalJs(cdp, `(() => {
    const el = document.querySelector('[data-testid="visualizer-primary-color"]');
    el.value = '#00f5d4'; el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(300);
  const panelState = await evalJs(cdp, `(() => ({
    barCount: document.querySelector('[data-testid="visualizer-bar-count"]')?.value,
    speed: document.querySelector('[data-testid="visualizer-reaction-speed"]')?.value,
    sensitivity: document.querySelector('[data-testid="visualizer-sensitivity"]')?.value,
    peakHoldMs: document.querySelector('[data-testid="visualizer-peak-hold-ms"]')?.value,
    summary: document.querySelector('[data-testid="visualizer-analysis-summary"]')?.textContent?.replace(/\\s+/g, ' ').trim(),
  }))()`);

  // Mouse drag move in preview (real CDP mouse events)
  const beforeDrag = await readVis();
  const cx = beforeDrag.box.x + (beforeDrag.rect.x + beforeDrag.rect.w / 2) * beforeDrag.box.w;
  const cy = beforeDrag.box.y + (beforeDrag.rect.y + beforeDrag.rect.h / 2) * beforeDrag.box.h;
  await mouse('mouseMoved', cx, cy);
  await mouse('mousePressed', cx, cy);
  for (let i = 1; i <= 6; i++) await mouse('mouseMoved', cx + (60 * i) / 6, cy - (36 * i) / 6, { buttons: 1 });
  await mouse('mouseReleased', cx + 60, cy - 36);
  await sleep(300);
  const afterDrag = await readVis();
  await screenshot('before-04-dragged.png');

  // Mouse resize via SE corner handle
  const seX = afterDrag.box.x + (afterDrag.rect.x + afterDrag.rect.w) * afterDrag.box.w;
  const seY = afterDrag.box.y + (afterDrag.rect.y + afterDrag.rect.h) * afterDrag.box.h;
  await mouse('mouseMoved', seX, seY);
  await mouse('mousePressed', seX, seY);
  for (let i = 1; i <= 6; i++) await mouse('mouseMoved', seX + (54 * i) / 6, seY + (28 * i) / 6, { buttons: 1 });
  await mouse('mouseReleased', seX + 54, seY + 28);
  await sleep(300);
  const afterResize = await readVis();
  await screenshot('before-05-resized.png');

  report.evidence.uiBefore = {
    playheadAfterSeek,
    initial: visInitial,
    radial: visRadial,
    ribbon,
    panelState,
    drag: { before: beforeDrag.rect, after: afterDrag.rect },
    resize: { before: afterDrag.rect, after: afterResize.rect },
  };
  report.checks.liveOverlayVisible = Boolean(visInitial) && visInitial.canvasPixels > 40 && visInitial.style === 'bars';
  report.checks.timelineEnergyRibbon = ribbon.present && ribbon.bars > 10 && ribbon.beats > 0;
  report.checks.styleSwitchRadial = visRadial?.style === 'radial';
  report.checks.panelControls = panelState.barCount === '64' && panelState.speed === '1.75' && panelState.peakHoldMs === '450' && /64/.test(panelState.summary || '');
  report.checks.mouseDragMoves = afterDrag.rect.x > beforeDrag.rect.x + 0.05 && afterDrag.rect.y < beforeDrag.rect.y - 0.03;
  report.checks.mouseResizeScales = afterResize.rect.w > afterDrag.rect.w + 0.04 && afterResize.rect.h > afterDrag.rect.h + 0.02;

  // ── UI render button: generate transparent clip + add to timeline (from frame 0) ──
  await seekFrame(0);
  const renderClickT0 = Date.now();
  await jsClick('[data-testid="visualizer-render-btn"]');
  await wait(`document.querySelector('[data-testid="visualizer-render-status"]')?.textContent?.includes('클립 생성 완료')`, 60000);
  const uiRenderElapsedMs = Date.now() - renderClickT0;
  const uiRenderStatus = await evalJs(cdp, `document.querySelector('[data-testid="visualizer-render-status"]')?.textContent?.trim()`);
  const bootAfterUi = await api(base, 'GET', '/api/bootstrap');
  const visClip = bootAfterUi.project.timeline.clips.find((c) => c.clip_id.startsWith('clp_vis_'));
  const visTrack = bootAfterUi.project.timeline.tracks.find((t) => t.track_id === visClip?.track_id);
  const visAsset = bootAfterUi.project.assets.find((a) => a.asset_id === visClip?.asset_id);
  report.evidence.uiRender = {
    elapsedMs: uiRenderElapsedMs, status: uiRenderStatus,
    clip: visClip ? { clip_id: visClip.clip_id, track_id: visClip.track_id, asset_id: visClip.asset_id, tl: [visClip.tl_range.start.num, visClip.tl_range.end.num] } : null,
    track: visTrack ? { track_id: visTrack.track_id, kind: visTrack.kind, order: visTrack.order } : null,
    asset: visAsset ? { asset_id: visAsset.asset_id, rel_path: visAsset.rel_path, media_kind: visAsset.media_kind, duration: visAsset.duration } : null,
  };
  report.checks.uiRenderCreatesClip = Boolean(visClip && visTrack?.kind === 'video_overlay' && visAsset?.rel_path.endsWith('.webm'));
  await seekFrame(18);
  await evalJs(cdp, `(() => { const el = document.querySelector('[data-testid="inspector-tab-body"]'); if (el) el.scrollTop = 9999; })()`);
  await sleep(500);
  await screenshot('after-01-clip-on-timeline.png');

  // after preview PNG: Rust compositor should now show the transparent visualizer clip over the stage
  const bootDbg = await api(base, 'GET', '/api/bootstrap');
  const dbgFrames = {};
  for (const f of [0, 18, 30]) {
    const r = await fetch(`${base}/api/preview/frame.png?timeline_frame=${f}&show_safe_area=false&show_timecode=false&show_subtitles=false&branch=`);
    const b = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(path.join(RUN, 'frames', `after-preview-${f}.png`), b);
    dbgFrames[f] = { bytes: b.length, sha: crypto.createHash('sha256').update(b).digest('hex') };
  }
  report.evidence.afterPreviewDbg = { rev: bootDbg.project.current_rev, clips: bootDbg.project.timeline.clips.length, tracks: bootDbg.project.timeline.tracks.length, frames: dbgFrames };
  const afterPreview = await fetchPreview(base, 18, path.join(RUN, 'frames', 'after-preview.png'));
  const previewDiff = pngDiff(path.join(RUN, 'frames', 'before-preview.png'), path.join(RUN, 'frames', 'after-preview.png'));
  report.evidence.afterPreview = { preview: afterPreview, diffVsBefore: previewDiff };
  report.checks.previewCompositesClip = previewDiff.changedPixels > 500 && afterPreview.sha256 !== beforePreview.sha256;

  // ── AI/API recipe render (transparent WebM, radial style, no timeline mutation) ──
  const apiRecipeT0 = Date.now();
  const apiRender = await api(base, 'POST', '/api/visualizer/recipe', {
    kind: 'montacut.sound-visualizer', version: 1, asset_id: 'ast_stage',
    style: 'radial',
    options: {
      style: 'radial', barCount: 64, reactionSpeed: 1.5, sensitivity: 1.2,
      peakHold: true, peakHoldMs: 500,
      primaryColor: '#00f5d4', secondaryColor: '#ff4fd8', peakColor: '#ffffff',
      glow: 0.7, rect: { x: 0.26, y: 0.52, w: 0.48, h: 0.42 },
    },
    timeline_start_frame: 0, duration_sec: 3, width: 640, height: 360, fps: 30, add_to_timeline: false,
  });
  const apiWallMs = Date.now() - apiRecipeT0;
  const apiWebm = apiRender.out_path;
  const apiProbe = probe(apiWebm, 'stream=codec_name,pix_fmt,width,height,r_frame_rate:stream_tags=alpha_mode');
  const apiAlpha = decodeAlphaStats(apiWebm);
  report.timings.apiRender = {
    wallMs: apiWallMs, totalMs: apiRender.total_ms, analysisMs: apiRender.analysis_ms,
    renderMs: apiRender.render_ms, encodeMs: apiRender.encode_ms, bytes: apiRender.webm_bytes,
    frames: apiRender.frame_count,
  };
  report.evidence.apiRender = {
    style: apiRender.style, bar_count: apiRender.bar_count, width: apiRender.width, height: apiRender.height,
    fps: apiRender.fps, frame_count: apiRender.frame_count, rel_path: apiRender.rel_path,
    webm_sha256: apiRender.webm_sha256, probe: apiProbe, alpha: apiAlpha,
    recipe: apiRender.recipe,
  };
  report.checks.apiRecipeCreatesTransparentWebm = apiRender.ok && apiAlpha.transparent > 10000 && apiAlpha.opaque > 50 && apiProbe.streams[0].width === 640 && apiProbe.streams[0].height === 360;

  // ── Local MP4 export includes the alpha overlay clip ──
  const exportT0 = Date.now();
  const localRender = await api(base, 'POST', '/api/render/local', { out_dir: path.join(RUN, 'out') });
  const exportMs = Date.now() - exportT0;
  const mp4 = localRender.run_a_mp4;
  const mp4Probe = probe(mp4, 'stream=codec_name,width,height,nb_frames');
  const mp4Frame = path.join(RUN, 'frames', 'export-frame18.png');
  execFileSync(FFMPEG, ['-y', '-v', 'error', '-i', mp4, '-vf', 'select=eq(n\\,18)', '-frames:v', '1', mp4Frame]);
  const exportDiff = pngDiff(path.join(RUN, 'frames', 'before-preview.png'), mp4Frame);
  report.timings.exportMs = exportMs;
  report.evidence.export = { ok: localRender.ok, mp4: relHome(mp4), probe: mp4Probe, diffVsBasePreview: exportDiff };
  report.checks.exportIncludesVisualizer = localRender.ok && mp4Probe.streams[0].width === 640 && mp4Probe.streams[0].height === 360 && exportDiff.changedPixels > 500;

  // ── Save + reopen persistence ──
  const saveResp = await api(base, 'POST', '/api/project/save', {});
  const beforeReopen = await api(base, 'GET', '/api/bootstrap');
  const reopen = await api(base, 'POST', '/api/project/reopen_store', {});
  const bootReopen = await api(base, 'GET', '/api/bootstrap');
  const clipStill = bootReopen.project.timeline.clips.some((c) => c.clip_id.startsWith('clp_vis_'));
  const reopenPreview = await fetchPreview(base, 18, path.join(RUN, 'frames', 'reopen-preview.png'));
  report.evidence.saveReopen = {
    saveOk: saveResp.ok, reopenOk: reopen.ok, clipStill, hashSame: beforeReopen.hashes.state_hash === bootReopen.hashes.state_hash,
    stateHash: bootReopen.hashes.state_hash, preview: reopenPreview,
  };
  report.checks.saveReopenKeepsClip = saveResp.ok && reopen.ok && clipStill && beforeReopen.hashes.state_hash === bootReopen.hashes.state_hash;
  report.checks.reopenPreviewStillComposite = reopenPreview.sha256 === afterPreview.sha256;

  // Screenshot after reopen (final state)
  await seekFrame(18);
  await evalJs(cdp, `(() => { const el = document.querySelector('[data-testid="inspector-tab-body"]'); if (el) el.scrollTop = 9999; })()`);
  await sleep(500);
  await screenshot('after-02-reopen.png');

  report.pass = Object.values(report.checks).every(Boolean);
} finally {
  if (chrome) chrome.kill('SIGKILL');
  server.child.kill('SIGKILL');
}
fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (!report.pass) process.exit(1);
