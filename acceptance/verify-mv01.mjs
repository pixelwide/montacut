// MV01 beat punch real-app acceptance on the MV01 branch build with real MV clip copies.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HOME = process.env.HOME;
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..');
const OUT = path.join(ROOT, 'evidence/mv01');
const RUN = path.join(OUT, 'run');
const MEDIA = path.join(OUT, 'media');
const SRC_MEDIA = path.join(HOME, 'cb-work/mv-real-walkthrough-20261226/media');
const BIN = process.env.MONTACUT_BIN || path.join(HOME, 'cb-work/monta-mv01-acceptance/bin/montacut_desktop');
const DIST = path.join(ROOT, 'dist/web');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const FFPROBE = '/opt/homebrew/bin/ffprobe';
const VIEW_W = 1920, VIEW_H = 1080, FPS = 30;
const FPS_NUM = 30;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256Buf = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sha256 = (f) => sha256Buf(fs.readFileSync(f));
const relHome = (p) => (p && p.startsWith(HOME) ? '~' + p.slice(HOME.length) : p);
const round4 = (n) => Math.round(n * 1e4) / 1e4;
const stable = (v) => Array.isArray(v) ? v.map(stable) : (v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v);
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));

const { planMvBeatPunch, sampleMvBeatPunch } = await import(pathToFileURL(path.join(ROOT, 'src/modules/mv-beat-punch.mjs')).href);

fs.rmSync(RUN, { recursive: true, force: true });
fs.rmSync(MEDIA, { recursive: true, force: true });
for (const d of [RUN, MEDIA, path.join(OUT, 'frames'), path.join(OUT, 'output')]) fs.mkdirSync(d, { recursive: true });
for (const f of ['scene01.mp4', 'scene02.mp4', 'master.wav']) {
  fs.copyFileSync(path.join(SRC_MEDIA, f), path.join(MEDIA, f));
  fs.chmodSync(path.join(MEDIA, f), 0o444);
}

const checks = [];
const logLines = [];
function check(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail });
  const line = `${ok ? 'PASS' : 'FAIL'} ${id}`;
  logLines.push(line);
  console.log(line, ok ? '' : JSON.stringify(detail));
}

const mediaInfo = Object.fromEntries(['scene01.mp4', 'scene02.mp4', 'master.wav'].map((f) => [f, {
  source: relHome(path.join(SRC_MEDIA, f)), copy: `evidence/mv01/media/${f}`,
  bytes: fs.statSync(path.join(MEDIA, f)).size,
  sourceSha256: sha256(path.join(SRC_MEDIA, f)), copySha256: sha256(path.join(MEDIA, f)),
}]));
check('source-copies-match-originals', Object.values(mediaInfo).every((m) => m.sourceSha256 === m.copySha256), mediaInfo);
const mediaProbe = Object.fromEntries(['scene01.mp4', 'scene02.mp4', 'master.wav'].map((f) => {
  const r = spawnSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', path.join(MEDIA, f)], { encoding: 'utf8' });
  const j = JSON.parse(r.stdout);
  return [f, { format: j.format?.format_name, duration: Number(j.format?.duration), streams: j.streams.map((s) => ({ codec_type: s.codec_type, codec_name: s.codec_name, width: s.width, height: s.height, r_frame_rate: s.r_frame_rate, sample_rate: s.sample_rate, channels: s.channels })) }];
}));

function makeProject(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const sha = (f) => 'sha256:' + sha256(path.join(MEDIA, f));
  const rt = (num, timebase = FPS) => ({ num, timebase, rate_den: 1 });
  const rng = (s, e, timebase = FPS) => ({ start: rt(s, timebase), end: rt(e, timebase) });
  const asset = (id, file, kind, frames, role, rights) => ({
    asset_id: id, rel_path: file, content_sha256: sha(file), media_kind: kind, role,
    sub_role: null, source_part_id: 'mv-real-walkthrough-20261226', pool_status: 'active_valid',
    quarantine_reason: null, stream_timebase: kind === 'audio' ? 48000 : FPS,
    source_start: rt(0, kind === 'audio' ? 48000 : FPS),
    duration: kind === 'audio' ? { num: 8676480, timebase: 48000, rate_den: 1 } : rt(frames),
    embedded_audio_present: kind === 'video', proxy_map_ref: null, status: 'online', rights_note: rights,
  });
  const clip = (id, assetId, start, end, track, role, srcStart = 0) => ({
    clip_id: id, track_id: track, asset_id: assetId, role_hint: role, sub_role_hint: null,
    src_range: rng(srcStart, srcStart + (end - start)), tl_range: rng(start, end),
    speed: { num: 1, den: 1 }, speed_approved: false, speed_ramp: null,
    audio_link: { audio_tail_range: null, gain_milli_db: 0, l_cut_offset: rt(0), linked_audio_clip_id: null, muted: track !== 'trk_a_master' },
    freeze_pad_approved: false, freeze_pad_frames: 0,
    origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
    sync_parent: { offset: rt(0), parent_clip_id: null }, transition_in: null, transition_out: null,
    transform: { crop: { bottom_micro: 0, left_micro: 0, right_micro: 0, top_micro: 0 }, keyframes: [], opacity_micro: 1000000, scale_x_micro: 1000000, scale_y_micro: 1000000, x_micro: 0, y_micro: 0 },
    effects: [],
  });
  const project = {
    schema_version: 'montacut-ir/0.2.1', project_id: 'proj_mv01_acceptance', current_rev: 0, audit_seq: 0, active_branch_id: null,
    assets: [
      asset('ast_mv_scene01', 'scene01.mp4', 'video', 198, 'dance', 'mv-real-walkthrough-20261226 scene01 copy'),
      asset('ast_mv_scene02', 'scene02.mp4', 'video', 180, 'drama', 'mv-real-walkthrough-20261226 scene02 copy'),
      asset('ast_mv_master', 'master.wav', 'audio', 378, 'master_audio', 'mv-real-walkthrough-20261226 master.wav copy'),
    ],
    segment_tags: [],
    timeline: {
      sequence: {
        sequence_id: 'seq_mv01_acceptance', name: 'MV01 비트 펀치 인수', kind: 'mv', width: 1280, height: 720,
        aspect_ratio: '16:9', fps: { num: FPS, den: 1 }, audio_sample_rate: 48000, color_space: 'BT.709_SDR',
        target_duration: rt(378), origin_binding: null, template_version: null,
        output_policy: { allowed_audio_roles: ['master_audio', 'bgm', 'drama'], embedded_audio_allowed: false },
      },
      tracks: [
        { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, export_enabled: true, solo: false },
        { track_id: 'trk_a_master', kind: 'audio_master', order: 1, magnetic_mode: false, muted: false, export_enabled: true, solo: false },
      ],
      clips: [
        clip('clp_scene01', 'ast_mv_scene01', 0, 198, 'trk_v1', 'drama'),
        clip('clp_scene02', 'ast_mv_scene02', 198, 378, 'trk_v1', 'drama'),
        clip('clp_master', 'ast_mv_master', 0, 378, 'trk_a_master', 'master_audio'),
      ],
      subtitles: [],
      markers: { beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [], dialogue_segments: [], dialogue_pauses: [], reversal_points: [] },
    },
    lock_table: [], cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
  };
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(project, null, 2));
  return project;
}

function serverEnv() {
  return {
    ...process.env,
    PATH: `/opt/homebrew/bin:${process.env.PATH}`,
    MONTACUT_FFMPEG_BIN: FFMPEG,
    MONTACUT_FFPROBE_BIN: FFPROBE,
    MONTACUT_WEDDING_FONT_DIR: path.join(ROOT, 'assets/fonts'),
    MONTACUT_FONT_DIR: path.join(ROOT, 'assets/fonts'),
  };
}
function startServer(sessionDir) {
  for (const d of ['cache', 'store', 'out', 'cwd']) fs.mkdirSync(path.join(sessionDir, d), { recursive: true });
  const args = ['--headless-server', '--project', path.join(sessionDir, 'project.json'), '--media-root', MEDIA, '--cache-dir', path.join(sessionDir, 'cache'), '--out-dir', path.join(sessionDir, 'out'), '--store-dir', path.join(sessionDir, 'store'), '--surface', 'embedded'];
  const proc = spawn(BIN, args, { cwd: path.join(sessionDir, 'cwd'), env: serverEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  proc.stdout.on('data', (d) => { logs += d; });
  proc.stderr.on('data', (d) => { logs += d; });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server timeout\n${logs.slice(-2000)}`)), 60000);
    const scan = () => { const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/); if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); } };
    proc.stdout.on('data', scan); proc.stderr.on('data', scan);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code}\n${logs.slice(-2000)}`)); });
  });
  const stop = async () => {
    if (proc.exitCode !== null) return;
    const exited = new Promise((r) => proc.once('exit', r));
    proc.kill('SIGTERM');
    await Promise.race([exited, sleep(3000)]);
    if (proc.exitCode === null) proc.kill('SIGKILL');
  };
  return { proc, ready, stop, getLogs: () => logs };
}
async function api(base, method, route, body) {
  const res = await fetch(base + route, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
const getBoot = async (base) => (await api(base, 'GET', '/api/bootstrap')).json;

class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map(); }
  async open() {
    await new Promise((res, rej) => { this.ws.addEventListener('open', res); this.ws.addEventListener('error', rej); });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id); this.pending.delete(msg.id);
        msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
}
async function openChrome(port, base, profileDir) {
  fs.mkdirSync(profileDir, { recursive: true });
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, '--window-size=1920,1080', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore'] });
  let page = null;
  for (let i = 0; i < 80; i += 1) {
    await sleep(250);
    try { const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); page = list.find((t) => t.type === 'page'); if (page) break; } catch {}
  }
  if (!page) throw new Error('no chrome target');
  const cdp = new CDP(page.webSocketDebuggerUrl); await cdp.open();
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('DOM.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}" });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: base + '/' });
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expr, ms = 30000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await evalJs(expr)) return true; await sleep(140); }
    const dbg = await evalJs(`({ href: location.href, text: document.body?.innerText?.slice(0, 700) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const waitFor = async (fn, ms, label) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(150); }
    throw new Error('waitFor timeout: ' + label);
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(r.data, 'base64');
    const file = path.join(OUT, name);
    fs.writeFileSync(file, buf);
    return { name, file: `evidence/mv01/${name}`, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length, sha256: sha256(file) };
  };
  const clickSelector = async (sel, settle = 300) => {
    await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.scrollIntoView({ block: 'center', inline: 'center' }); return true; })()`);
    await sleep(80);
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
  const pressKey = async (code, key, modifiers = 0, vk = 0) => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(40);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(120);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`, 30000);
  if (await evalJs(`Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) { await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`); await sleep(300); }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp_scene01"]'))`, 20000);
  await sleep(500);
  const close = async () => { try { chrome.kill('SIGTERM'); } catch {} await sleep(300); };
  return { chrome, cdp, evalJs, wait, waitFor, shot, clickSelector, setInputValue, pressKey, close };
}

async function selectClip(ui, clipId) {
  await ui.clickSelector(`[data-testid="clip-body-${clipId}"]`, 400);
  await ui.waitFor(async () => await ui.evalJs(`document.querySelector('[data-testid="inspector-panel-clip"]')?.textContent?.includes(${JSON.stringify(clipId)}) === true`), 10000, 'select clip ' + clipId);
}
async function prepareBeats(ui, base) {
  await ui.clickSelector('[data-testid="inspector-tab-marker"]', 250);
  await ui.clickSelector('[data-testid="beat-analyze-btn"]', 100);
  await ui.waitFor(async () => await ui.evalJs(`Boolean(document.querySelector('[data-testid="beat-analysis-summary"]')) && !document.querySelector('[data-testid="beat-analyze-btn"]')?.disabled`), 30000, 'beat analyze');
  await ui.clickSelector('[data-testid="beat-apply-markers-btn"]', 100);
  await ui.waitFor(async () => { const b = await getBoot(base); return b.project.timeline.markers.beats.length > 0; }, 30000, 'beat markers');
  await ui.waitFor(async () => await ui.evalJs(`!document.querySelector('[data-testid="beat-apply-markers-btn"]')?.disabled`), 15000, 'beat markers idle');
  return getBoot(base);
}
async function setPunchSettings(ui, { intensity, frequency, adaptive }) {
  await ui.clickSelector('[data-testid="inspector-tab-marker"]', 250);
  await ui.setInputValue('[data-testid="mv-punch-intensity"]', intensity);
  await ui.setInputValue('[data-testid="mv-punch-frequency"]', frequency);
  const checked = await ui.evalJs(`Boolean(document.querySelector('[data-testid="mv-punch-adaptive"]')?.checked)`);
  if (checked !== Boolean(adaptive)) await ui.clickSelector('[data-testid="mv-punch-adaptive"]', 180);
  const state = await ui.evalJs(`(() => ({ intensity: document.querySelector('[data-testid="mv-punch-intensity"]')?.value, frequency: document.querySelector('[data-testid="mv-punch-frequency"]')?.value, adaptive: Boolean(document.querySelector('[data-testid="mv-punch-adaptive"]')?.checked) }))()`);
  if (Number(state.intensity) !== intensity || Number(state.frequency) !== frequency || state.adaptive !== Boolean(adaptive)) throw new Error('punch settings not applied ' + JSON.stringify(state));
  return state;
}
async function planPunch(ui) {
  await ui.clickSelector('[data-testid="mv-punch-plan"]', 150);
  await ui.waitFor(async () => await ui.evalJs(`document.querySelector('[data-testid="mv-punch-plan-summary"]')?.textContent?.trim().length > 0 && (document.querySelector('[data-testid="beat-edit-status"]')?.textContent ?? '').includes('비트 펀치 계획')`), 15000, 'punch plan');
  return await ui.evalJs(`document.querySelector('[data-testid="mv-punch-plan-summary"]')?.textContent?.replace(/\\s+/g, ' ').trim()`);
}
async function applyPunch(ui) {
  await ui.clickSelector('[data-testid="mv-punch-apply"]', 150);
  await ui.waitFor(async () => await ui.evalJs(`(document.querySelector('[data-testid="beat-edit-status"]')?.textContent ?? '').includes('비파괴 비트 펀치 적용 완료')`), 15000, 'punch apply');
}
async function planAndApply(ui) {
  const summary = await planPunch(ui);
  await applyPunch(ui);
  return summary;
}

const rawCache = new Map();
function rawRgb(file) {
  if (!rawCache.has(file)) {
    const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 128 * 1024 * 1024 });
    if (r.status !== 0) throw new Error('raw decode failed ' + file + ' ' + r.stderr?.toString());
    rawCache.set(file, r.stdout);
  }
  return rawCache.get(file);
}
function meanAbsDiff(a, b) {
  const ra = rawRgb(a), rb = rawRgb(b);
  const n = Math.min(ra.length, rb.length);
  let sum = 0, changed = 0, max = 0;
  for (let i = 0; i < n; i += 1) {
    const d = Math.abs(ra[i] - rb[i]);
    sum += d; if (d > max) max = d;
    if (d > 2) changed += 1;
  }
  return { meanAbs: round4(sum / Math.max(1, n)), maxAbs: max, changedChannelRatio: round4(changed / Math.max(1, n)), bytes: n };
}
function ssim(a, b) {
  const res = spawnSync(FFMPEG, ['-v', 'info', '-i', a, '-i', b, '-lavfi', '[0:v][1:v]ssim', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const m = (res.stderr || '').match(/All:([0-9.]+)/);
  return m ? Number(m[1]) : null;
}
async function previewPng(base, frame, name) {
  const res = await fetch(`${base}/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=false&show_timecode=false&show_subtitles=false&include_title_plate=false&branch=`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (res.status !== 200 || buf[0] !== 0x89) throw new Error(`preview failed ${frame} status=${res.status} bytes=${buf.length}`);
  const file = path.join(OUT, 'frames', name);
  fs.writeFileSync(file, buf);
  return { frame, file, rel: `evidence/mv01/frames/${name}`, bytes: buf.length, sha256: sha256Buf(buf) };
}
function extractMp4Frame(mp4, frame, name) {
  const file = path.join(OUT, 'frames', name);
  const r = spawnSync(FFMPEG, ['-y', '-v', 'error', '-i', mp4, '-vf', `select=eq(n\\,${frame})`, '-fps_mode', 'passthrough', '-frames:v', '1', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('extract frame failed ' + r.stderr);
  return { frame, file, rel: `evidence/mv01/frames/${name}`, bytes: fs.statSync(file).size, sha256: sha256(file) };
}
function probeMp4(mp4) {
  const r = spawnSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', mp4], { encoding: 'utf8' });
  const j = JSON.parse(r.stdout);
  const v = j.streams.find((s) => s.codec_type === 'video');
  const a = j.streams.find((s) => s.codec_type === 'audio');
  const dec = spawnSync(FFMPEG, ['-v', 'error', '-i', mp4, '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return {
    width: v?.width, height: v?.height, fps: v?.r_frame_rate, nb_frames: Number(v?.nb_frames), video_codec: v?.codec_name,
    audio_codec: a?.codec_name, audio_rate: a?.sample_rate, audio_channels: a?.channels,
    duration: Number(j.format?.duration), size: Number(j.format?.size), decodeOk: dec.status === 0,
  };
}
function clipInvariants(project) {
  return project.timeline.clips.map((c) => ({
    clip_id: c.clip_id, track_id: c.track_id, asset_id: c.asset_id, role_hint: c.role_hint,
    src_range: c.src_range, tl_range: c.tl_range, audio_link: c.audio_link, speed: c.speed,
    transform: c.transform, transition_in: c.transition_in, transition_out: c.transition_out,
  }));
}
function effectOf(project, clipId) {
  const clip = project.timeline.clips.find((c) => c.clip_id === clipId);
  return (clip?.effects ?? []).find((l) => l.type === 'mvBeatPunch') ?? null;
}
function numericEvents(events) {
  return (events ?? []).map((e) => ({
    beatId: e.beatId ?? e.beat_id, timelineFrame: Number(e.timelineFrame), frame: Number(e.frame),
    energy: Number(e.energy), peakScale: Number(e.peakScale), attackFrames: Number(e.attackFrames), releaseFrames: Number(e.releaseFrames),
  }));
}
const strongSettings = { intensity: 90, frequency: 80, adaptive: false };
let peakTimelineFrameGlobal = null;
let offbeatLocalGlobal = null;

const report = {
  generatedAt: new Date().toISOString(),
  unit: 'monta-mv01-acceptance',
  scope: 'MV01 beat punch real-app acceptance with real MV clip copies (scene01/scene02/master.wav)',
  viewport: { width: VIEW_W, height: VIEW_H },
  build: {
    branch: spawnSync('git', ['-C', ROOT, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).stdout.trim(),
    head: spawnSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(),
    binary: relHome(BIN), binarySha256: sha256(BIN),
    distIndexSha256: sha256(path.join(DIST, 'index.html')),
  },
  media: mediaInfo,
  mediaProbe,
  checks, steps: {}, frames: {}, screenshots: [],
};

const MAIN_DIR = path.join(RUN, 'main');
makeProject(MAIN_DIR);
let server = startServer(MAIN_DIR);
let base = await server.ready;
let ui = await openChrome(9931, base, path.join(RUN, 'chrome-main'));
try {
  report.screenshots.push(await ui.shot('01-initial.png'));
  const boot0 = await getBoot(base);
  check('app-loaded-real-mv-project', boot0.project.assets.length === 3 && boot0.project.timeline.clips.length === 3, { assets: boot0.project.assets.map((a) => a.rel_path), clips: boot0.project.timeline.clips.map((c) => c.clip_id) });

  const bootWithBeats = await prepareBeats(ui, base);
  const analysisResp = await api(base, 'POST', '/api/beat/analyze', { asset_id: 'ast_mv_master' });
  const analysis = analysisResp.json.analysis;
  const beats = bootWithBeats.project.timeline.markers.beats;
  check('beat-analysis-and-markers-real-audio', analysisResp.status === 200 && beats.length > 0 && analysis.beat_count === beats.length,
    { bpm: analysis.bpm, beatCount: analysis.beat_count, downbeatCount: analysis.downbeat_count, markers: beats.length, energyCurve: analysis.energy_curve.length });

  await selectClip(ui, 'clp_scene01');
  const strongUiState = await setPunchSettings(ui, strongSettings);
  const summary = await planPunch(ui);
  const beatsForPlan = beats.map((b) => ({ beat_id: b.beat_id, frame: Math.round(b.time.num * b.time.rate_den * FPS / (b.time.timebase * 1)), is_downbeat: b.is_downbeat, energy: 0.5 }));
  const expectedPlan = planMvBeatPunch({
    beats: beatsForPlan,
    energyCurve: analysis.energy_curve.map((p) => ({ frame: p.frame, energy: p.energy })),
    fps: FPS, clipStartFrame: 0, clipEndFrame: 198,
    intensity: strongSettings.intensity / 100, frequency: strongSettings.frequency / 100, energyAdaptive: strongSettings.adaptive,
  });
  const primaryExpected = [...expectedPlan.events].sort((a, b) => b.peakScale - a.peakScale || a.timelineFrame - b.timelineFrame)[0];
  const peakTimelineFrame = primaryExpected.timelineFrame;
  peakTimelineFrameGlobal = peakTimelineFrame;
  let offbeatLocal = null;
  for (let f = 0; f < 198; f += 1) {
    if (sampleMvBeatPunch(expectedPlan, f) === 1) {
      const nearEvent = expectedPlan.events.some((e) => f >= e.frame - e.attackFrames - 1 && f <= e.frame + e.releaseFrames + 1);
      if (!nearEvent) { offbeatLocal = f; break; }
    }
  }
  if (offbeatLocal === null) offbeatLocal = 197;
  offbeatLocalGlobal = offbeatLocal;
  const neighborFrames = [];
  for (let f = peakTimelineFrame - 2; f <= peakTimelineFrame + 6; f += 1) neighborFrames.push(f);
  const baseline = {};
  baseline.peak = await previewPng(base, peakTimelineFrame, `baseline-beat-${peakTimelineFrame}.png`);
  baseline.offbeat = await previewPng(base, offbeatLocal, `baseline-offbeat-${offbeatLocal}.png`);
  baseline.scene02 = await previewPng(base, 250, 'baseline-scene02-250.png');
  baseline.neighbors = [];
  for (const f of neighborFrames) baseline.neighbors.push(await previewPng(base, f, `baseline-neighbor-${f}.png`));
  const preApplyProject = (await getBoot(base)).project;

  await applyPunch(ui);
  const bootApplied = await getBoot(base);
  const layer = effectOf(bootApplied.project, 'clp_scene01');
  check('ui-plan-apply-non-destructive-layer', layer && layer.enabled === true && layer.type === 'mvBeatPunch' && layer.id === 'mv-beat-punch-clp_scene01' && layer.params.events.length === expectedPlan.events.length && same(numericEvents(layer.params.events), expectedPlan.events) && effectOf(bootApplied.project, 'clp_scene02') === null,
    { summary, events: layer?.params?.events?.length, expectedEvents: expectedPlan.events.length, uiState: strongUiState, clip2Effects: bootApplied.project.timeline.clips.find((c) => c.clip_id === 'clp_scene02')?.effects ?? [] });
  const events = numericEvents(layer.params.events);
  const primary = [...events].sort((a, b) => b.peakScale - a.peakScale || a.timelineFrame - b.timelineFrame)[0];
  const peakLocalFrame = primary.frame;
  report.steps.plan = { strongSettings, strongUiState, summary, expectedPlan, appliedEvents: events, primaryEvent: primary, peakTimelineFrame, offbeatLocalFrame: offbeatLocal, beatCount: beats.length, bpm: analysis.bpm };

  const applied = {};
  applied.peak = await previewPng(base, peakTimelineFrame, `applied-beat-${peakTimelineFrame}.png`);
  applied.offbeat = await previewPng(base, offbeatLocal, `applied-offbeat-${offbeatLocal}.png`);
  applied.scene02 = await previewPng(base, 250, 'applied-scene02-250.png');
  applied.neighbors = [];
  for (const f of neighborFrames) applied.neighbors.push(await previewPng(base, f, `applied-neighbor-${f}.png`));
  const peakDiff = meanAbsDiff(baseline.peak.file, applied.peak.file);
  const offbeatDiff = meanAbsDiff(baseline.offbeat.file, applied.offbeat.file);
  const scene02Diff = meanAbsDiff(baseline.scene02.file, applied.scene02.file);
  const neighborDiffs = neighborFrames.map((f, i) => ({ frame: f, ...meanAbsDiff(baseline.neighbors[i].file, applied.neighbors[i].file) }));
  const maxNeighbor = [...neighborDiffs].sort((a, b) => b.meanAbs - a.meanAbs)[0];
  check('same-frame-before-after-differs-at-beat', peakDiff.meanAbs > 0.05 && baseline.peak.sha256 !== applied.peak.sha256, { frame: peakTimelineFrame, expectedPeakScale: primary.peakScale, diff: peakDiff, baselineSha: baseline.peak.sha256, appliedSha: applied.peak.sha256 });
  check('beat-peak-frame-is-strongest-diff', maxNeighbor.frame === peakTimelineFrame, { peakTimelineFrame, neighborDiffs });
  check('offbeat-frame-unchanged', baseline.offbeat.sha256 === applied.offbeat.sha256 && offbeatDiff.meanAbs === 0, { frame: offbeatLocal, diff: offbeatDiff, sha: baseline.offbeat.sha256 });
  check('partial-apply-scene02-unchanged', effectOf(bootApplied.project, 'clp_scene02') === null && baseline.scene02.sha256 === applied.scene02.sha256 && scene02Diff.meanAbs === 0, { frame: 250, diff: scene02Diff, sha: baseline.scene02.sha256 });

  const clipInvPre = clipInvariants(preApplyProject);
  const clipInvPost = clipInvariants(bootApplied.project);
  check('original-clips-timing-order-audio-invariant', same(clipInvPre, clipInvPost) && same(preApplyProject.assets, bootApplied.project.assets) && same(preApplyProject.timeline.tracks, bootApplied.project.timeline.tracks),
    { clips: clipInvPost.map((c) => ({ clip_id: c.clip_id, tl_range: c.tl_range, src_range: c.src_range, audio_link: c.audio_link })) });

  // Undo / redo via real UI buttons.
  await ui.clickSelector('[data-testid="undo-btn"]', 400);
  await ui.waitFor(async () => { const b = await getBoot(base); return effectOf(b.project, 'clp_scene01') === null; }, 10000, 'undo removes effect');
  const undonePreview = await previewPng(base, peakTimelineFrame, 'undone-beat.png');
  await ui.clickSelector('[data-testid="redo-btn"]', 400);
  await ui.waitFor(async () => { const b = await getBoot(base); return Boolean(effectOf(b.project, 'clp_scene01')); }, 10000, 'redo restores effect');
  const redonePreview = await previewPng(base, peakTimelineFrame, 'redone-beat.png');
  const bootRedone = await getBoot(base);
  check('undo-removes-effect-and-restores-original-frame', undonePreview.sha256 === baseline.peak.sha256, { undoneSha: undonePreview.sha256, baselineSha: baseline.peak.sha256 });
  check('redo-restores-same-effect-and-punch-frame', redonePreview.sha256 === applied.peak.sha256 && same(effectOf(bootRedone.project, 'clp_scene01'), layer), { redoneSha: redonePreview.sha256, appliedSha: applied.peak.sha256, sameLayer: same(effectOf(bootRedone.project, 'clp_scene01'), layer) });

  // Individual release via real Effects UI checkbox.
  await ui.clickSelector('[data-testid="inspector-tab-effects"]', 300);
  await ui.waitFor(async () => await ui.evalJs(`Boolean(document.querySelector('[data-testid="effect-layer-mv-beat-punch-clp_scene01"]'))`), 10000, 'effect layer visible');
  report.screenshots.push(await ui.shot('02-applied-effects.png'));
  const toggleSel = '[data-testid="effect-layer-mv-beat-punch-clp_scene01"] .fx-toggle input';
  await ui.clickSelector(toggleSel, 300);
  await ui.waitFor(async () => { const b = await getBoot(base); return effectOf(b.project, 'clp_scene01')?.enabled === false; }, 10000, 'effect disabled');
  const disabledPreview = await previewPng(base, peakTimelineFrame, 'disabled-beat.png');
  const disabledDiff = meanAbsDiff(baseline.peak.file, disabledPreview.file);
  await ui.clickSelector(toggleSel, 300);
  await ui.waitFor(async () => { const b = await getBoot(base); return effectOf(b.project, 'clp_scene01')?.enabled === true; }, 10000, 'effect re-enabled');
  const reenabledPreview = await previewPng(base, peakTimelineFrame, 'reenabled-beat.png');
  check('individual-disable-restores-original-exactly', disabledPreview.sha256 === baseline.peak.sha256 && disabledDiff.meanAbs === 0, { disabledSha: disabledPreview.sha256, baselineSha: baseline.peak.sha256, diff: disabledDiff });
  check('individual-reenable-restores-punch-exactly', reenabledPreview.sha256 === applied.peak.sha256, { reenabledSha: reenabledPreview.sha256, appliedSha: applied.peak.sha256 });

  // Save via Cmd+S, verify atomic store, restart and resume.
  await ui.evalJs(`document.activeElement && document.activeElement.blur()`);
  const beforeSave = await getBoot(base);
  await ui.pressKey('KeyS', 's', 4, 83);
  await sleep(600);
  const statusAfterSave = await ui.evalJs(`document.querySelector('[data-testid="status-banner"]')?.textContent?.trim() ?? ''`);
  const saveResp = (await api(base, 'POST', '/api/project/save', {})).json;
  await sleep(300);
  const savedBoot = await getBoot(base);
  const storeDir = path.join(MAIN_DIR, 'store');
  const storeFiles = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else storeFiles.push(p); } };
  walk(storeDir);
  const jsonFiles = storeFiles.filter((f) => f.endsWith('.json'));
  const tmpLeft = storeFiles.filter((f) => f.includes('.tmp'));
  let jsonOk = true;
  for (const f of jsonFiles) { try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch { jsonOk = false; } }
  check('save-cmd-s-store-atomic', saveResp?.ok === true && jsonOk && tmpLeft.length === 0 && savedBoot.project.current_rev >= beforeSave.project.current_rev && savedBoot.hashes?.state_hash === beforeSave.hashes?.state_hash,
    { shortcut: 'Cmd+S', statusAfterSave, rev: savedBoot.project.current_rev, stateHash: savedBoot.hashes?.state_hash, storeJson: jsonFiles.length, tmpLeft: tmpLeft.length, saveResp: { ok: saveResp?.ok, generation: saveResp?.generation } });
  report.steps.save = { shortcut: 'Cmd+S', statusAfterSave, rev: savedBoot.project.current_rev, stateHash: savedBoot.hashes?.state_hash, storeFiles: storeFiles.map((f) => path.relative(storeDir, f)), jsonOk, tmpLeft: tmpLeft.length };
  report.frames.peak = { timelineFrame: peakTimelineFrame, baseline: baseline.peak, applied: applied.peak, disabled: disabledPreview, undone: undonePreview, redone: redonePreview };

  await ui.close();
  await server.stop();

  // Restart server and reopen UI; verify persisted effects and exact preview frame.
  server = startServer(MAIN_DIR);
  base = await server.ready;
  ui = await openChrome(9932, base, path.join(RUN, 'chrome-resumed'));
  const resumedBoot = await getBoot(base);
  const resumedLayer = effectOf(resumedBoot.project, 'clp_scene01');
  const resumedPeak = await previewPng(base, peakTimelineFrame, `resumed-beat-${peakTimelineFrame}.png`);
  await selectClip(ui, 'clp_scene01');
  await ui.clickSelector('[data-testid="inspector-tab-effects"]', 300);
  await ui.waitFor(async () => await ui.evalJs(`Boolean(document.querySelector('[data-testid="effect-layer-mv-beat-punch-clp_scene01"]'))`), 10000, 'resumed effect layer visible');
  report.screenshots.push(await ui.shot('03-resumed-effects.png'));
  check('restart-resume-effects-persisted', resumedLayer && same(resumedLayer, layer) && same(clipInvariants(resumedBoot.project), clipInvPost) && resumedBoot.hashes?.state_hash === savedBoot.hashes?.state_hash,
    { rev: resumedBoot.project.current_rev, stateHash: resumedBoot.hashes?.state_hash, sameLayer: same(resumedLayer, layer), events: resumedLayer?.params?.events?.length });
  check('restart-resume-preview-frame-exact-match', resumedPeak.sha256 === applied.peak.sha256, { resumedSha: resumedPeak.sha256, preRestartSha: applied.peak.sha256 });
  report.steps.resume = { rev: resumedBoot.project.current_rev, stateHash: resumedBoot.hashes?.state_hash, resumedLayerEvents: resumedLayer?.params?.events?.length, previewSha: resumedPeak.sha256, preRestartSha: applied.peak.sha256 };
  await ui.close();
  await server.stop();
} catch (err) {
  console.error('MAIN SESSION ERROR', err);
  logLines.push('MAIN SESSION ERROR: ' + (err?.stack || err));
  check('main-session-completed', false, String(err?.stack || err));
  try { await ui?.close(); } catch {}
  try { await server?.stop(); } catch {}
}

// 3 independent fresh sessions: identical input -> identical plan/effects/frame.
const reproRuns = [];
for (let i = 1; i <= 3; i += 1) {
  const dir = path.join(RUN, `repro-${i}`);
  makeProject(dir);
  const srv = startServer(dir);
  const b = await srv.ready;
  const ch = await openChrome(9940 + i, b, path.join(RUN, `chrome-repro-${i}`));
  try {
    await prepareBeats(ch, b);
    await selectClip(ch, 'clp_scene01');
    await setPunchSettings(ch, strongSettings);
    const sum = await planAndApply(ch);
    const boot = await getBoot(b);
    const l = effectOf(boot.project, 'clp_scene01');
    const frame = l.params.events[0].timelineFrame;
    const pv = await previewPng(b, frame, `repro-${i}-beat-${frame}.png`);
    reproRuns.push({ run: i, summary: sum, events: l.params.events, effectLayer: l, stateHash: boot.hashes?.state_hash, rev: boot.project.current_rev, previewFrame: frame, previewSha256: pv.sha256 });
  } catch (err) {
    reproRuns.push({ run: i, error: String(err?.stack || err) });
    logLines.push(`REPRO ${i} ERROR: ${err?.stack || err}`);
  } finally {
    await ch.close();
    await srv.stop();
  }
}
const reproOk = reproRuns.length === 3 && reproRuns.every((r) => !r.error && same(r.events, reproRuns[0].events) && r.summary === reproRuns[0].summary && r.previewSha256 === reproRuns[0].previewSha256 && same(r.effectLayer, reproRuns[0].effectLayer));
check('identical-input-3x-reproducible', reproOk, reproRuns.map((r) => ({ run: r.run, error: r.error ?? null, events: r.events?.length, summary: r.summary, previewFrame: r.previewFrame, previewSha256: r.previewSha256, stateHash: r.stateHash })));
report.steps.reproducibility = reproRuns;

// Render session: 4 comparison MP4s (original/weak/strong/adaptive) through real app + UI apply + render API.
const RENDER_DIR = path.join(RUN, 'render-session');
makeProject(RENDER_DIR);
let renderServer = startServer(RENDER_DIR);
let renderBase = await renderServer.ready;
let renderUi = await openChrome(9950, renderBase, path.join(RUN, 'chrome-render'));
const variantSpecs = {
  weak: { intensity: 30, frequency: 80, adaptive: false },
  strong: { intensity: 90, frequency: 80, adaptive: false },
  adaptive: { intensity: 90, frequency: 80, adaptive: true },
};
const variants = {};
try {
  const peakTimelineFrame = peakTimelineFrameGlobal;
  const offbeatLocal = offbeatLocalGlobal;
  await prepareBeats(renderUi, renderBase);
  const renderAnalysis = (await api(renderBase, 'POST', '/api/beat/analyze', { asset_id: 'ast_mv_master' })).json.analysis;

  async function renderVariant(name) {
    const outDir = path.join(RENDER_DIR, 'out', 'renders', `mv01-${name}`);
    fs.mkdirSync(outDir, { recursive: true });
    const resp = await api(renderBase, 'POST', '/api/render/local', { out_dir: outDir, preset: 'veryfast', compare_mode: 'sw-bitexact', dual_verify: false, verify_replay: false, compare_preview: false });
    if (resp.status !== 200 || !resp.json?.ok || !resp.json?.run_a_mp4 || !fs.existsSync(resp.json.run_a_mp4)) throw new Error(`render ${name} failed: ${resp.status} ${resp.text.slice(0, 500)}`);
    const dest = path.join(OUT, `mv01-${name}.mp4`);
    fs.copyFileSync(resp.json.run_a_mp4, dest);
    const boot = await getBoot(renderBase);
    const layers = { clp_scene01: effectOf(boot.project, 'clp_scene01'), clp_scene02: effectOf(boot.project, 'clp_scene02') };
    const info = probeMp4(dest);
    const entry = {
      name, file: `evidence/mv01/mv01-${name}.mp4`, bytes: fs.statSync(dest).size, sha256: sha256(dest),
      wav: resp.json.run_a_wav ? { file: relHome(resp.json.run_a_wav), sha256: sha256(resp.json.run_a_wav) } : null,
      renderElapsedMs: resp.json.elapsed_ms, info,
      events: { clp_scene01: layers.clp_scene01?.params?.events ?? [], clp_scene02: layers.clp_scene02?.params?.events ?? [] },
      effectEnabled: { clp_scene01: layers.clp_scene01?.enabled ?? null, clp_scene02: layers.clp_scene02?.enabled ?? null },
    };
    variants[name] = entry;
    return entry;
  }

  // original: clear all effects.
  await api(renderBase, 'POST', '/api/effects/clear', { clip_ids: [] });
  const clearBoot = await getBoot(renderBase);
  check('variant-original-no-effects', clearBoot.project.timeline.clips.every((c) => (c.effects ?? []).length === 0), { effects: clearBoot.project.timeline.clips.map((c) => [c.clip_id, (c.effects ?? []).length]) });
  const orig = await renderVariant('original');
  const origPreview = await previewPng(renderBase, peakTimelineFrame, 'variant-original-preview.png');
  orig.previewAtPeak = origPreview;

  for (const name of ['weak', 'strong', 'adaptive']) {
    const spec = variantSpecs[name];
    for (const clipId of ['clp_scene01', 'clp_scene02']) {
      await selectClip(renderUi, clipId);
      await setPunchSettings(renderUi, spec);
      await planAndApply(renderUi);
    }
    const boot = await getBoot(renderBase);
    const l1 = effectOf(boot.project, 'clp_scene01');
    const l2 = effectOf(boot.project, 'clp_scene02');
    check(`variant-${name}-applied-both-clips`, Boolean(l1 && l2) && l1.enabled === true && l2.enabled === true && l1.params.events.length > 0 && l2.params.events.length > 0
      && l1.params.events.every((e) => e.timelineFrame >= 0 && e.timelineFrame < 198 && e.frame === e.timelineFrame)
      && l2.params.events.every((e) => e.timelineFrame >= 198 && e.timelineFrame < 378 && e.frame === e.timelineFrame - 198),
      { clip1Events: l1?.params?.events?.length, clip2Events: l2?.params?.events?.length, clip1Frames: l1?.params?.events?.slice(0, 4), clip2Frames: l2?.params?.events?.slice(0, 4) });
    const entry = await renderVariant(name);
    const pv = await previewPng(renderBase, peakTimelineFrame, `variant-${name}-preview.png`);
    entry.previewAtPeak = pv;
    report.screenshots.push(await renderUi.shot(`04-variant-${name}.png`));
  }

  const vNames = ['original', 'weak', 'strong', 'adaptive'];
  for (const n of vNames) {
    const v = variants[n];
    check(`mp4-${n}-valid-decodable`, v.info.width === 1280 && v.info.height === 720 && v.info.fps === '30/1' && v.info.nb_frames === 378 && v.info.video_codec === 'h264' && v.info.audio_codec === 'aac' && v.info.audio_rate === '48000' && v.info.audio_channels === 2 && v.info.decodeOk,
      { ...v.info, sha256: v.sha256 });
  }
  const wavHashes = vNames.map((n) => variants[n].wav?.sha256);
  check('audio-unchanged-across-all-variants', wavHashes.every((h) => h && h === wavHashes[0]), { wavHashes });

  const origFrame = extractMp4Frame(variants.original.file.startsWith('evidence/') ? path.join(ROOT, variants.original.file) : variants.original.file, peakTimelineFrame, `mp4-original-beat-${peakTimelineFrame}.png`);
  report.frames.mp4Peak = { original: origFrame };
  for (const n of ['weak', 'strong', 'adaptive']) {
    const mp4 = path.join(ROOT, variants[n].file);
    const fr = extractMp4Frame(mp4, peakTimelineFrame, `mp4-${n}-beat-${peakTimelineFrame}.png`);
    report.frames.mp4Peak[n] = fr;
    variants[n].mp4DiffVsOriginal = meanAbsDiff(origFrame.file, fr.file);
    variants[n].previewDiffVsOriginal = meanAbsDiff(orig.previewAtPeak.file, variants[n].previewAtPeak.file);
  }
  check('comparison-videos-differ-from-original', ['weak', 'strong', 'adaptive'].every((n) => variants[n].mp4DiffVsOriginal.meanAbs > 0.01), Object.fromEntries(['weak', 'strong', 'adaptive'].map((n) => [n, variants[n].mp4DiffVsOriginal])));
  check('strong-punch-exceeds-weak-punch', variants.strong.mp4DiffVsOriginal.meanAbs > variants.weak.mp4DiffVsOriginal.meanAbs, { weak: variants.weak.mp4DiffVsOriginal, strong: variants.strong.mp4DiffVsOriginal });
  const strongPeaks = variants.strong.events.clp_scene01.map((e) => e.peakScale);
  const adaptivePeaks = variants.adaptive.events.clp_scene01.map((e) => e.peakScale);
  check('energy-adaptive-changes-peaks-by-energy', variants.strong.sha256 !== variants.adaptive.sha256 && variants.adaptive.mp4DiffVsOriginal.meanAbs > 0 && !same(strongPeaks, adaptivePeaks),
    { strongEvents: variants.strong.events.clp_scene01.length, adaptiveEvents: variants.adaptive.events.clp_scene01.length, strongPeaks: strongPeaks.slice(0, 8), adaptivePeaks: adaptivePeaks.slice(0, 8), adaptiveDiff: variants.adaptive.mp4DiffVsOriginal });

  // Preview vs export frame parity on strong variant at beat peak and offbeat frames.
  const strongMp4 = path.join(ROOT, variants.strong.file);
  const strongMp4Peak = report.frames.mp4Peak.strong;
  const parityPeak = {
    frame: peakTimelineFrame,
    preview: variants.strong.previewAtPeak,
    mp4Frame: strongMp4Peak,
    ssim: ssim(variants.strong.previewAtPeak.file, strongMp4Peak.file),
    diff: meanAbsDiff(variants.strong.previewAtPeak.file, strongMp4Peak.file),
  };
  const offbeatFrame = offbeatLocal;
  const previewOffbeat = await previewPng(renderBase, offbeatFrame, `variant-strong-preview-offbeat.png`);
  const mp4Offbeat = extractMp4Frame(strongMp4, offbeatFrame, `mp4-strong-offbeat-${offbeatFrame}.png`);
  const parityOffbeat = { frame: offbeatFrame, preview: previewOffbeat, mp4Frame: mp4Offbeat, ssim: ssim(previewOffbeat.file, mp4Offbeat.file), diff: meanAbsDiff(previewOffbeat.file, mp4Offbeat.file) };
  check('preview-output-frame-match-at-beat', parityPeak.ssim !== null && parityPeak.ssim >= 0.90 && parityPeak.diff.meanAbs < 12, parityPeak);
  check('preview-output-frame-match-offbeat', parityOffbeat.ssim !== null && parityOffbeat.ssim >= 0.95 && parityOffbeat.diff.meanAbs < 8, parityOffbeat);
  report.steps.previewOutputParity = { atBeat: parityPeak, offbeat: parityOffbeat };

  // Side-by-side and 4-up comparison stills.
  const side = path.join(OUT, 'frames', 'preview-vs-output-beat.png');
  spawnSync(FFMPEG, ['-y', '-v', 'error', '-i', variants.strong.previewAtPeak.file, '-i', strongMp4Peak.file, '-lavfi', '[0:v][1:v]hstack=inputs=2', side]);
  report.frames.previewVsOutput = { file: 'evidence/mv01/frames/preview-vs-output-beat.png', sha256: sha256(side) };
  const four = path.join(OUT, 'frames', 'compare-4up-beat.png');
  spawnSync(FFMPEG, ['-y', '-v', 'error', '-i', origFrame.file, '-i', report.frames.mp4Peak.weak.file, '-i', report.frames.mp4Peak.strong.file, '-i', report.frames.mp4Peak.adaptive.file,
    '-lavfi', '[0:v]scale=640:360[a];[1:v]scale=640:360[b];[2:v]scale=640:360[c];[3:v]scale=640:360[d];[a][b][c][d]hstack=inputs=4', four]);
  report.frames.compare4up = { file: 'evidence/mv01/frames/compare-4up-beat.png', sha256: sha256(four), order: ['original', 'weak', 'strong', 'adaptive'] };

  report.steps.variants = Object.fromEntries(vNames.map((n) => [n, {
    file: variants[n].file, bytes: variants[n].bytes, sha256: variants[n].sha256, wavSha256: variants[n].wav?.sha256 ?? null,
    info: variants[n].info, events: variants[n].events, mp4DiffVsOriginal: variants[n].mp4DiffVsOriginal ?? null,
    previewDiffVsOriginal: variants[n].previewDiffVsOriginal ?? null,
  }]));
} catch (err) {
  console.error('RENDER SESSION ERROR', err);
  logLines.push('RENDER SESSION ERROR: ' + (err?.stack || err));
  check('render-session-completed', false, String(err?.stack || err));
} finally {
  try { await renderUi?.close(); } catch {}
  try { await renderServer?.stop(); } catch {}
}

// Final media copy immutability check after all sessions.
const mediaAfter = Object.fromEntries(['scene01.mp4', 'scene02.mp4', 'master.wav'].map((f) => [f, sha256(path.join(MEDIA, f))]));
check('source-copies-unmodified-after-tests', Object.entries(mediaAfter).every(([f, h]) => h === mediaInfo[f].copySha256), mediaAfter);

report.allPass = checks.every((c) => c.ok);
report.summary = { passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length };
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2).replaceAll(HOME, '~'));
fs.writeFileSync(path.join(OUT, 'verify.log'), logLines.join('\n').replaceAll(HOME, '~') + '\n');
console.log(JSON.stringify(report.summary));
process.exit(report.allPass ? 0 : 1);
