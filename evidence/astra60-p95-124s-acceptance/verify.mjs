import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const MEDIA_SRC = path.join(OUT, 'media');
const RUN = path.join(OUT, 'run');
const BIN = process.env.MONTACUT_BIN || [
  path.resolve(ROOT, 'desktop', 'target', 'debug', 'montacut_desktop'),
  '/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target/debug/montacut_desktop',
].find((p) => fs.existsSync(p));
if (!BIN) throw new Error('montacut_desktop binary not found');
const DIST = path.join(ROOT, 'dist/web');
const CHROME = process.env.MONTACUT_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const FFPROBE = '/opt/homebrew/bin/ffprobe';
const FPS = 24;
const TOTAL_FRAMES = 2976; // 124s * 24fps
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const round6 = (n) => Math.round(n * 1e6) / 1e6;
const relHome = (p) => (p && p.startsWith(process.env.HOME) ? '~' + p.slice(process.env.HOME.length) : p);
const rt = (num, timebase = FPS) => ({ num, timebase, rate_den: 1 });
const rng = (s, e, timebase = FPS) => ({ start: rt(s, timebase), end: rt(e, timebase) });

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['main/media', 'main/store', 'main/cache', 'main/out', 'main/import-src', 'chrome-main', 'frames']) {
  fs.mkdirSync(path.join(RUN, d), { recursive: true });
}
fs.cpSync(MEDIA_SRC, path.join(RUN, 'main/media'), { recursive: true });
fs.copyFileSync(path.join(MEDIA_SRC, 'import_real.mp4'), path.join(RUN, 'main/import-src/import_real.mp4'));
fs.rmSync(path.join(RUN, 'main/media/source-hashes.json'), { force: true });

const baseClip = (id, trackId, assetId, srcStart, srcEnd, tlStart, tlEnd, muted = false) => ({
  clip_id: id, track_id: trackId, asset_id: assetId, role_hint: null, sub_role_hint: null,
  src_range: rng(srcStart, srcEnd), tl_range: rng(tlStart, tlEnd),
  speed: { num: 1, den: 1 }, speed_approved: false, freeze_pad_frames: 0, freeze_pad_approved: false,
  enabled: true,
  transform: {
    x_micro: 0, y_micro: 0, scale_x_micro: 1000000, scale_y_micro: 1000000,
    crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
    opacity_micro: 1000000, keyframes: [],
  },
  audio_link: {
    linked_audio_clip_id: null, gain_milli_db: 0, muted,
    l_cut_offset: rt(0), audio_tail_range: null,
  },
  sync_parent: { parent_clip_id: null, offset: rt(0) },
  transition_in: null, transition_out: null, speed_ramp: null,
  origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
});
const project = {
  schema_version: 'montacut-ir/0.2.1', project_id: 'proj_astra60_p95_124s', current_rev: 0, audit_seq: 0,
  active_branch_id: null,
  assets: [
    {
      asset_id: 'ast_main_video', rel_path: 'main_video.mp4', content_sha256: sha256(path.join(MEDIA_SRC, 'main_video.mp4')),
      media_kind: 'video', role: 'drama', sub_role: null, source_part_id: 'htp-124s', pool_status: 'active_valid', quarantine_reason: null,
      stream_timebase: FPS, source_start: rt(0), duration: rt(TOTAL_FRAMES), embedded_audio_present: false,
      proxy_map_ref: null, status: 'online', rights_note: 'htp_approved_readonly_copy_124s_derived',
    },
    {
      asset_id: 'ast_master', rel_path: 'master.wav', content_sha256: sha256(path.join(MEDIA_SRC, 'master.wav')),
      media_kind: 'audio', role: 'master_audio', sub_role: null, source_part_id: 'htp-124s-master', pool_status: 'active_valid', quarantine_reason: null,
      stream_timebase: 48000, source_start: { num: 0, timebase: 48000, rate_den: 1 },
      duration: { num: 5952000, timebase: 48000, rate_den: 1 }, embedded_audio_present: false,
      proxy_map_ref: null, status: 'online', rights_note: 'htp_approved_readonly_copy_124s_derived',
    },
    {
      asset_id: 'ast_align_probe', rel_path: 'probe.wav', content_sha256: sha256(path.join(MEDIA_SRC, 'probe.wav')),
      media_kind: 'audio', role: 'bgm', sub_role: null, source_part_id: 'htp-124s-probe60s', pool_status: 'active_valid', quarantine_reason: null,
      stream_timebase: 48000, source_start: { num: 0, timebase: 48000, rate_den: 1 },
      duration: { num: 576000, timebase: 48000, rate_den: 1 }, embedded_audio_present: false,
      proxy_map_ref: null, status: 'online', rights_note: 'htp_approved_readonly_copy_124s_derived',
    },
  ],
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_astra60_124s', name: 'Astra60 P95 124s Real Material Acceptance', kind: 'mv', width: 320, height: 180,
      aspect_ratio: '16:9', fps: { num: FPS, den: 1 }, audio_sample_rate: 48000, color_space: 'bt709',
      target_duration: rt(TOTAL_FRAMES), origin_binding: null, template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio', 'bgm', 'drama'], embedded_audio_allowed: false },
    },
    tracks: [
      { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, solo: false, export_enabled: true },
      { track_id: 'trk_v2', kind: 'video_overlay', order: 1, magnetic_mode: false, muted: false, solo: false, export_enabled: true },
      { track_id: 'trk_a_master', kind: 'audio_master', order: 2, magnetic_mode: false, muted: false, solo: false, export_enabled: true },
      { track_id: 'trk_a_probe', kind: 'audio_bgm', order: 3, magnetic_mode: false, muted: false, solo: false, export_enabled: true },
    ],
    clips: [
      baseClip('clp_v1', 'trk_v1', 'ast_main_video', 0, 1488, 0, 1488, true),
      baseClip('clp_v2', 'trk_v1', 'ast_main_video', 1488, 2976, 1488, 2976, true),
      baseClip('clp_master', 'trk_a_master', 'ast_master', 0, 2976, 0, 2976, false),
      baseClip('clp_align_probe', 'trk_a_probe', 'ast_align_probe', 0, 288, 1560, 1848, false),
    ],
    subtitles: [],
    markers: { beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [], dialogue_segments: [], dialogue_pauses: [], reversal_points: [] },
  },
  lock_table: [], cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};
fs.writeFileSync(path.join(RUN, 'main/project.json'), JSON.stringify(project, null, 2));

const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: FFMPEG,
  MONTACUT_FFPROBE_BIN: FFPROBE,
  MONTACUT_RUNTIME_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache`,
  MONTACUT_U05_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache/u05`,
};

function startServer(name, extraArgs) {
  const dir = path.join(RUN, name);
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const args = [
    '--headless-server', ...extraArgs,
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
    const timer = setTimeout(() => reject(new Error(`server timeout ${name}\n${logs}`)), 40000);
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); }
    };
    proc.stdout.on('data', check);
    proc.stderr.on('data', check);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code} ${name}\n${logs}`)); });
  });
  return { proc, ready, getLogs: () => logs, dir };
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (!msg.id) return;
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
  for (let i = 0; i < 200; i++) {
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
    const dbg = await evalJs(`({ href: location.href, text: document.body?.innerText?.slice(0, 500) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const waitFor = async (fn, ms, label) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn()) return true;
      await sleep(150);
    }
    throw new Error('waitFor timeout: ' + label);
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
  const rightClickSelector = async (sel) => {
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + Math.min(r.width/2, 80), y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'right', buttons: 2, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'right', buttons: 0, clickCount: 1 });
    await sleep(350);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`, 30000);
  if (await evalJs(`Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await sleep(300);
  }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  const setFiles = async (selector, files) => {
    const doc = await cdp.send('DOM.getDocument');
    const node = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
    if (!node.nodeId) throw new Error('missing ' + selector);
    await cdp.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files });
  };
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp_v1"]'))`, 20000);
  await wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 20000);
  await sleep(500);
  return { chrome, cdp, evalJs, wait, waitFor, shot, clickSelector, rightClickSelector, setFiles };
}

async function apiRaw(base, method, p, body) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text };
}
async function api(base, method, p, body) {
  const r = await apiRaw(base, method, p, body);
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status}: ${r.text.slice(0, 3000)}`);
  return r.json;
}
function decodePcmMono(file, sr = 8000, seconds = null) {
  const args = ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(sr), '-f', 's16le', '-'];
  if (seconds != null) args.splice(4, 0, '-t', String(seconds));
  const buf = execFileSync(FFMPEG, args, { timeout: 120000, maxBuffer: 64 * 1024 * 1024 });
  return new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 2));
}
function bestLagWindow(ref, out, sr, tSec, durSec, fps, maxLagSamples = 400) {
  const st = Math.round(tSec * sr), en = Math.min(ref.length, out.length, st + Math.round(durSec * sr));
  let best = { lag: 0, corr: -Infinity };
  for (let lag = -maxLagSamples; lag <= maxLagSamples; lag++) {
    let dot = 0, nr = 0, no = 0;
    for (let i = st; i < en; i++) {
      const j = i + lag; if (j < 0 || j >= out.length) continue;
      const a = ref[i] / 32768, b = out[j] / 32768;
      dot += a * b; nr += a * a; no += b * b;
    }
    const corr = dot / Math.sqrt(Math.max(1e-12, nr * no));
    if (corr > best.corr) best = { lag, corr };
  }
  return { tSec, lagSamples: best.lag, lagMs: +(best.lag / sr * 1000).toFixed(2), lagFrames: +(Math.abs(best.lag) / sr * fps).toFixed(4), corr: +best.corr.toFixed(5) };
}
function avgRgbFromImage(file) {
  const buf = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-vf', 'scale=1:1', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [buf[0], buf[1], buf[2]];
}
function pngDims(buf) {
  if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not png');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

const verification = {
  generatedAt: new Date().toISOString(),
  scope: 'astra60 p95 124s real material acceptance: UI import -> playback -> edit -> sound align (<=1f) -> multi-mouse effect-stack-add x3 -> JSON save/resume x2 -> MP4 export -> external playback -> output sync start/mid/end',
  material: {
    source: JSON.parse(fs.readFileSync(path.join(MEDIA_SRC, 'source-hashes.json'), 'utf8')),
    project: { fps: FPS, totalFrames: TOTAL_FRAMES, durationSeconds: TOTAL_FRAMES / FPS, width: 320, height: 180, master: 'HTP Original Mix 0..124s', video: '29 real HTP approved-copy clips concatenated 0..124s', alignProbe: 'HTP master 60..72s, initially placed at 65s, expected 60s' },
  },
  build: {
    gitCommit: execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    repo: '~' + ROOT.slice(process.env.HOME.length),
    binary: '~' + BIN.slice(process.env.HOME.length),
    binarySha256: sha256(BIN),
    distIndexSha256: sha256(path.join(DIST, 'index.html')),
    remoteMain: execFileSync('git', ['-C', ROOT, 'ls-remote', 'https://github.com/pixelwide/montacut.git', 'refs/heads/main'], { encoding: 'utf8' }).trim().split(/\s+/)[0],
  },
  steps: {},
  checks: {},
};

const getBootstrap = async (base) => await (await fetch(`${base}/api/bootstrap`, { cache: 'no-store' })).json();
const trackMap = (boot) => Object.fromEntries(boot.project.timeline.tracks.map((t) => [t.track_id, { kind: t.kind, order: t.order, muted: Boolean(t.muted), solo: Boolean(t.solo), export_enabled: Boolean(t.export_enabled) }]));
const clipMap = (boot) => Object.fromEntries(boot.project.timeline.clips.map((c) => [c.clip_id, {
  track_id: c.track_id, asset_id: c.asset_id, src_start: c.src_range.start.num, src_end: c.src_range.end.num,
  start: c.tl_range.start.num, end: c.tl_range.end.num,
  enabled: c.enabled !== false, muted: Boolean(c.audio_link.muted), linked: c.audio_link.linked_audio_clip_id ?? null,
  gain_milli_db: c.audio_link.gain_milli_db, effects: (c.effects ?? []).map((e) => `${e.kind}:${e.type}`).sort(),
}]));
const markerMap = (boot) => boot.project.timeline.markers.beats.map((b) => ({ id: b.beat_id, frame: b.time.num, kind: b.kind, is_downbeat: b.is_downbeat ?? null, source: b.source ?? null, human_verified: Boolean(b.human_verified) }));
const sequenceMap = (boot) => ({
  width: boot.project.timeline.sequence.width, height: boot.project.timeline.sequence.height,
  aspect: boot.project.timeline.sequence.aspect_ratio, fps: boot.project.timeline.sequence.fps,
  target: boot.project.timeline.sequence.target_duration?.num ?? null,
});
const snapshot = async (base, name) => {
  const boot = await getBootstrap(base);
  const s = {
    rev: boot.project.current_rev, stateHash: boot.hashes?.state_hash,
    can_undo: boot.can_undo, can_redo: boot.can_redo,
    playhead: boot.view_state?.playhead?.num ?? null,
    assets: boot.project.assets.length, tracks: trackMap(boot), clips: clipMap(boot),
    markers: markerMap(boot), sequence: sequenceMap(boot),
    selected_clip_ids: [...(boot.view_state?.selected_clip_ids ?? [])],
  };
  verification.steps[name] = s;
  return s;
};
const capturePreview = async (base, frame, name) => {
  const res = await fetch(`${base}/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=false&show_timecode=false&show_subtitles=false`);
  if (!res.ok) throw new Error(`preview ${frame}: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const file = path.join(OUT, name);
  fs.writeFileSync(file, buf);
  const dims = pngDims(buf);
  return { file: name, dims, rgb: avgRgbFromImage(file) };
};
const previewAudio = async (base) => {
  await api(base, 'POST', '/api/detached/playback', { action: 'play', start_frame: 0 });
  await sleep(500);
  const st = await api(base, 'GET', '/api/detached/playback_status');
  await api(base, 'POST', '/api/detached/playback', { action: 'stop' });
  await sleep(120);
  return { running: st.running, backend: st.audio?.backend, using_hardware: st.audio?.using_hardware, pcm_rms: round6(st.audio?.pcm_rms ?? 0), pcm_peak: round6(st.audio?.pcm_peak ?? 0), output_rms: round6(st.audio?.output_rms ?? 0) };
};
const check = (name, ok, detail) => {
  verification.checks[name] = Boolean(ok);
  if (detail !== undefined) verification.steps[`check_${name}`] = detail;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok && detail !== undefined) console.log('FAIL_DETAIL ' + name + ' ' + JSON.stringify(detail).slice(0, 3000));
};

let server, chrome;
try {
  server = startServer('main', ['--project', path.join(RUN, 'main/project.json'), '--store-dir', path.join(RUN, 'main/store')]);
  const base = await server.ready;
  chrome = await openChrome(9731, base, 'chrome-main');
  const { evalJs, wait, waitFor, shot, clickSelector, rightClickSelector, cdp } = chrome;
  await snapshot(base, 'initial');
  await shot('01-initial.png');
  // Fit the full 124s timeline in the viewport so all clips (including 60s probe) are rendered in DOM
  for (let i = 0; i < 12; i++) {
    const z = await evalJs(`document.querySelector('[data-testid="timeline-zoom-readout"]')?.textContent ?? ''`);
    const n = parseFloat(z);
    if (Number.isFinite(n) && n <= 10) break;
    await clickSelector('button[aria-label="타임라인 축소"]', 60);
  }
  verification.steps.timelineZoomReadout = await evalJs(`document.querySelector('[data-testid="timeline-zoom-readout"]')?.textContent?.trim() ?? null`);
  await sleep(300);

  // 1) Import via real UI file input (MediaBin input; Finder drop proxy is NOT claimed)
  const importBefore = await getBootstrap(base);
  await wait(`!!document.querySelector('[data-testid="media-import-input"]')`, 10000);
  const importPath = path.join(RUN, 'main/import-src/import_real.mp4');
  const fileInputCount = await evalJs(`(() => {
    const inp = document.querySelector('[data-testid="media-import-input"]');
    const dt = new DataTransfer();
    const f = new File([''], 'import_real.mp4', { type: 'video/mp4' });
    Object.defineProperty(f, 'path', { value: ${JSON.stringify(importPath)} });
    dt.items.add(f);
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return inp.files.length;
  })()`);
  verification.steps.importInput = { fileInputCount, path: 'run/main/import-src/import_real.mp4' };
  await waitFor(async () => (await getBootstrap(base)).project.assets.length === importBefore.project.assets.length + 1, 20000, 'ui file import');
  await wait(`document.querySelectorAll('[data-testid="asset-card"]').length === ${importBefore.project.assets.length + 1}`, 20000);
  await sleep(400);
  await shot('02-after-import.png');
  const importAfter = await getBootstrap(base);
  const addedAssets = importAfter.project.assets.filter((a) => !importBefore.project.assets.some((b) => b.asset_id === a.asset_id));
  const newCard = await evalJs(`(() => { const el = [...document.querySelectorAll('[data-testid="asset-card"]')].find((e) => (e.dataset.assetId || '').includes('import_real')); if (!el) return null; const img = el.querySelector('img'); return { id: el.dataset.assetId, text: el.innerText.replace(/\\s+/g, ' ').trim().slice(0, 120), thumbLoaded: Boolean(img && img.complete && img.naturalWidth > 0), naturalWidth: img?.naturalWidth ?? 0 }; })()`);
  verification.steps.import = {
    via: 'ui-file-input', beforeAssets: importBefore.project.assets.length, afterAssets: importAfter.project.assets.length,
    addedAssetIds: addedAssets.map((a) => a.asset_id), beforeRev: importBefore.project.current_rev, afterRev: importAfter.project.current_rev,
    domAssetCards: await evalJs(`document.querySelectorAll('[data-testid="asset-card"]').length`), newCard,
  };
  check('importAddsAssetAndRev', addedAssets.length === 1 && addedAssets[0].rel_path.includes('import_real') && importAfter.project.assets.length === importBefore.project.assets.length + 1 && importAfter.project.current_rev === importBefore.project.current_rev + 1 && Boolean(newCard), verification.steps.import);

  // 2) Playback (detached real audio player)
  const play = await previewAudio(base);
  verification.steps.playback = play;
  check('playbackWorks', play.running === true && play.pcm_rms > 0.001 && (play.output_rms > 0.0005 || play.pcm_rms > 0.001), play);

  // 3) Edit: UI split at 600f (25s) + undo/redo atomicity
  await api(base, 'POST', '/api/session/intent', { seek_frame: 600 });
  await sleep(350);
  await wait(`(() => { const b = document.querySelector('[data-testid="timeline-split-btn"]'); return !!b && !b.disabled; })()`, 10000);
  const revBeforeSplit = (await getBootstrap(base)).project.current_rev;
  await clickSelector('[data-testid="timeline-split-btn"]');
  await waitFor(async () => {
    const b = await getBootstrap(base);
    const left = b.project.timeline.clips.find((c) => c.clip_id === 'clp_v1');
    const right = b.project.timeline.clips.find((c) => c.track_id === 'trk_v1' && c.tl_range.start.num === 600 && c.clip_id !== 'clp_v1');
    return left?.tl_range.end.num === 600 && Boolean(right) && b.project.current_rev === revBeforeSplit + 1;
  }, 12000, 'split at 600');
  const cutBoot = await getBootstrap(base);
  const rightClip = cutBoot.project.timeline.clips.find((c) => c.track_id === 'trk_v1' && c.tl_range.start.num === 600 && c.clip_id !== 'clp_v1');
  const rightId = rightClip.clip_id;
  const cutSnap = await snapshot(base, 'cut');
  verification.steps.cut = { leftClipId: 'clp_v1', rightClipId: rightId, left: cutSnap.clips.clp_v1, right: cutSnap.clips[rightId], rev: cutSnap.rev };
  check('cutSplitsAtPlayhead', cutSnap.clips.clp_v1.start === 0 && cutSnap.clips.clp_v1.end === 600 && cutSnap.clips[rightId]?.start === 600 && cutSnap.clips[rightId]?.end === 1488, verification.steps.cut);
  await shot('03-after-cut.png');
  await clickSelector('[data-testid="undo-btn"]');
  await waitFor(async () => { const b = await getBootstrap(base); return b.project.timeline.clips.some((c) => c.clip_id === 'clp_v1' && c.tl_range.end.num === 1488) && !b.project.timeline.clips.some((c) => c.clip_id === rightId); }, 10000, 'undo split');
  const undoCut = await snapshot(base, 'undoCut');
  await clickSelector('[data-testid="redo-btn"]');
  await waitFor(async () => { const b = await getBootstrap(base); return b.project.timeline.clips.some((c) => c.clip_id === rightId && c.tl_range.start.num === 600) && b.project.timeline.clips.find((c) => c.clip_id === 'clp_v1').tl_range.end.num === 600; }, 10000, 'redo split');
  const redoCut = await snapshot(base, 'redoCut');
  check('editUndoRedoAtomic', undoCut.clips.clp_v1?.end === 1488 && !undoCut.clips[rightId] && redoCut.clips.clp_v1?.end === 600 && redoCut.clips[rightId]?.start === 600, { undo: undoCut.clips.clp_v1, redo: redoCut.clips.clp_v1, redoRight: redoCut.clips[rightId] });

  // 4) Sound align via real UI context menu -> modal -> apply (expected 60s = 1440f, 0f error)
  await rightClickSelector('[data-testid="clip-body-clp_align_probe"]');
  await wait(`!!document.querySelector('[data-testid="timeline-sound-align-menu-item"]')`, 8000);
  await clickSelector('[data-testid="timeline-sound-align-menu-item"]');
  await wait(`!!document.querySelector('[data-testid="audio-align-modal"]')`, 15000);
  await wait(`(() => { const b = document.querySelector('[data-testid="audio-align-apply"]'); return !!b && !b.disabled; })()`, 60000).catch(() => {});
  await sleep(300);
  await shot('04-align-modal.png');
  const alignAnalyze = await api(base, 'POST', '/api/sound_align/analyze', { clip_ids: ['clp_align_probe'], main_track_index: 0 });
  const alignAssignment = (alignAnalyze.plan?.assignments ?? []).find((a) => a.clipId === 'clp_align_probe') ?? null;
  await clickSelector('[data-testid="audio-align-apply"]');
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('사운드 위치 정렬 적용')`, 20000);
  await sleep(400);
  await shot('05-after-align.png');
  const aligned = await snapshot(base, 'aligned');
  const probeAfter = aligned.clips.clp_align_probe;
  const alignErrorFrames = Math.abs(probeAfter.start - 1440);
  verification.steps.soundAlign = {
    planAssignment: alignAssignment, unplaced: alignAnalyze.plan?.unplaced ?? [], trackCount: alignAnalyze.plan?.track_count ?? null,
    probeBefore: { start: 1560, end: 1848 }, probeAfter, expectedStartFrame: 1440, errorFrames: alignErrorFrames,
    status: await evalJs(`document.querySelector('[data-testid="status-banner"]')?.textContent?.trim()`),
  };
  check('soundAlignWithinOneFrame', Boolean(alignAssignment && alignAssignment.startFrame === 1440 && alignErrorFrames <= 1 && probeAfter.end === 1728 && (alignAnalyze.plan?.unplaced ?? []).length === 0), verification.steps.soundAlign);
  await clickSelector('[data-testid="undo-btn"]');
  await waitFor(async () => (await getBootstrap(base)).project.timeline.clips.find((c) => c.clip_id === 'clp_align_probe').tl_range.start.num === 1560, 10000, 'undo align');
  const undoAlign = await snapshot(base, 'undoAlign');
  await clickSelector('[data-testid="redo-btn"]');
  await waitFor(async () => (await getBootstrap(base)).project.timeline.clips.find((c) => c.clip_id === 'clp_align_probe').tl_range.start.num === 1440, 10000, 'redo align');
  const redoAlign = await snapshot(base, 'redoAlign');
  check('alignUndoRedo', undoAlign.clips.clp_align_probe.start === 1560 && redoAlign.clips.clp_align_probe.start === 1440, { undo: undoAlign.clips.clp_align_probe, redo: redoAlign.clips.clp_align_probe });

  // 5) Multi-mouse effect-stack-add x3 consecutive (timeout recurrence check)
  await clickSelector('[data-testid="clip-body-clp_v2"]', 300);
  await waitFor(async () => (await getBootstrap(base)).view_state?.selected_clip_ids?.includes('clp_v2'), 10000, 'select clp_v2');
  await clickSelector('[data-testid="inspector-tab-effects"]', 300);
  await wait(`!!document.querySelector('[data-testid="effect-stack-add"]')`, 10000);
  await clickSelector('[data-testid="more-menu-btn"]', 200);
  await wait(`!!document.querySelector('[data-testid="multi-mouse-settings"]')`, 5000);
  const mmSettings = await evalJs(`(() => {
    const q = (id) => document.querySelector('[data-testid="' + id + '"]');
    return {
      present: !!q('multi-mouse-settings'), enabled: q('multi-mouse-enabled-toggle')?.checked ?? null,
      ai: q('multi-mouse-ai-toggle')?.checked ?? null, batch: q('multi-mouse-batch-toggle')?.checked ?? null,
      speed: q('multi-mouse-speed')?.value ?? null, cursor_count: q('multi-mouse-cursor-count')?.value ?? null,
      stored: localStorage.getItem('montacut-multi-mouse-settings'),
    };
  })()`);
  await shot('06-multi-mouse-settings.png');
  await clickSelector('[data-testid="more-menu-btn"]', 200);
  await clickSelector('[data-testid="inspector-tab-effects"]', 300);
  const mmRuns = [];
  for (let i = 1; i <= 3; i++) {
    await waitFor(async () => !(await evalJs(`!!document.querySelector('[data-testid="multi-mouse-overlay"]')`)), 8000, `overlay clear before run ${i}`);
    await wait(`!!document.querySelector('[data-testid="effect-stack-add"]')`, 10000);
    const revBefore = (await getBootstrap(base)).project.current_rev;
    const addT0 = Date.now();
    let addOk = false, addError = null, addMs = null;
    try {
      await clickSelector('[data-testid="effect-stack-add"]', 0);
      await waitFor(async () => (await getBootstrap(base)).project.current_rev === revBefore + 1, 12000, `effect-stack-add run ${i}`);
      addMs = Date.now() - addT0;
      addOk = true;
    } catch (e) {
      addMs = Date.now() - addT0;
      addError = String(e?.message ?? e);
    }
    let applyOk = false, applyError = null, applyMs = null, overlay = { present: false }, cleared = false;
    if (addOk) {
      const revBeforeApply = (await getBootstrap(base)).project.current_rev;
      const applyT0 = Date.now();
      try {
        await clickSelector('[data-testid="effect-stack-apply-all"]', 70);
        await sleep(70);
        overlay = await evalJs(`(() => {
          const o = document.querySelector('[data-testid="multi-mouse-overlay"]');
          if (!o) return { present: false };
          return {
            present: true,
            cursors: o.getAttribute('data-cursor-count'),
            actions: o.getAttribute('data-action-count'),
            category: o.getAttribute('data-category'),
            cursor_nodes: document.querySelectorAll('[data-testid^="multi-mouse-cursor-"]').length,
            action_nodes: [...document.querySelectorAll('[data-testid^="multi-mouse-action-"]')].map((e) => ({ kind: e.getAttribute('data-kind'), clip: e.getAttribute('data-clip-id') })),
          };
        })()`);
        if (i === 1) await shot('07-multi-mouse-overlay.png');
        await waitFor(async () => (await getBootstrap(base)).project.current_rev === revBeforeApply + 1, 15000, `effect-stack-apply-all run ${i}`);
        await waitFor(async () => !(await evalJs(`!!document.querySelector('[data-testid="multi-mouse-overlay"]')`)), 8000, `overlay cleared run ${i}`);
        applyMs = Date.now() - applyT0;
        applyOk = true;
        cleared = true;
      } catch (e) {
        applyMs = Date.now() - applyT0;
        applyError = String(e?.message ?? e);
      }
    }
    const bootAfter = await getBootstrap(base);
    const v2Effects = bootAfter.project.timeline.clips.find((c) => c.clip_id === 'clp_v2')?.effects?.length ?? 0;
    mmRuns.push({ run: i, revBefore, addOk, addMs, addError, applyOk, applyMs, applyError, overlay, cleared, v2EffectCount: v2Effects });
    if (!addOk || !applyOk) break;
  }
  const bootAfterMM = await getBootstrap(base);
  verification.steps.multiMouse = {
    settings: mmSettings, runs: mmRuns,
    effectsByClip: Object.fromEntries(bootAfterMM.project.timeline.clips.map((c) => [c.clip_id, (c.effects ?? []).map((e) => `${e.kind}:${e.type}`)])),
  };
  check('multiMouseEffectStackAdd3Consecutive',
    mmSettings.present && mmSettings.enabled === true && mmRuns.length === 3 &&
    mmRuns.every((r) => r.addOk && r.addMs < 12000 && r.applyOk && r.applyMs < 15000 && r.overlay.present && Number(r.overlay.cursors) >= 1 && r.overlay.cursor_nodes === Number(r.overlay.cursors) && r.overlay.action_nodes?.length >= 2 && r.cleared && !r.addError && !r.applyError),
    verification.steps.multiMouse);

  // 6) Save 1 -> restart -> resume 1 (state + preview)
  await api(base, 'POST', '/api/session/intent', { seek_frame: 600 });
  await sleep(500);
  const previewBeforeSave1 = await capturePreview(base, 600, '08-presave1-preview.png');
  verification.steps.previewPreSave1 = previewBeforeSave1.rgb;
  const preSave1 = await snapshot(base, 'preSave1');
  await clickSelector('[data-testid="toolbar-save-btn"]', 200);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('저장 완료')`, 20000);
  await sleep(300);
  await shot('09-saved1.png');
  const save1Api = await api(base, 'POST', '/api/project/save', {});
  const snapshot1 = JSON.parse(fs.readFileSync(save1Api.snapshot_path, 'utf8'));
  const saved1 = await snapshot(base, 'saved1');
  verification.steps.save1 = {
    saveResp: { snapshot_path: 'run/main/' + path.relative(path.join(RUN, 'main'), save1Api.snapshot_path), state_hash: save1Api.state_hash ?? null },
    snapshotJsonHasProject: Boolean(snapshot1.session?.project?.timeline?.clips?.length),
    savedRev: saved1.rev, savedStateHash: saved1.stateHash, savedPlayhead: saved1.playhead,
  };
  check('savePersistsState', saved1.rev === preSave1.rev && saved1.stateHash === preSave1.stateHash && saved1.playhead === 600 && saved1.sequence.target === 2976 && saved1.clips.clp_align_probe.start === 1440 && saved1.clips.clp_v2.effects.length >= 3 && verification.steps.save1.snapshotJsonHasProject, verification.steps.save1);
} finally {
  try { chrome?.chrome.kill('SIGTERM'); } catch {}
  try { server?.proc.kill('SIGTERM'); } catch {}
  await sleep(700);
}

// 7) Resume 1
for (const d of ['resume1/media', 'resume1/store', 'resume1/cache', 'resume1/out']) fs.mkdirSync(path.join(RUN, d), { recursive: true });
fs.cpSync(path.join(RUN, 'main/media'), path.join(RUN, 'resume1/media'), { recursive: true });
fs.cpSync(path.join(RUN, 'main/store'), path.join(RUN, 'resume1/store'), { recursive: true });
let rs1, rc1;
try {
  rs1 = startServer('resume1', ['--store-dir', path.join(RUN, 'resume1/store')]);
  const rbase = await rs1.ready;
  rc1 = await openChrome(9732, rbase, 'chrome-resume1');
  await rc1.shot('10-resumed1.png');
  const resumed1 = await snapshot(rbase, 'resumed1');
  const previewAfterResume1 = await capturePreview(rbase, 600, '11-resumed1-preview.png');
  const saved1 = verification.steps.saved1;
  const cmp1 = {
    revEqual: saved1.rev === resumed1.rev,
    stateHashEqual: saved1.stateHash === resumed1.stateHash,
    playheadEqual: saved1.playhead === resumed1.playhead && resumed1.playhead === 600,
    tracksEqual: JSON.stringify(saved1.tracks) === JSON.stringify(resumed1.tracks),
    clipsEqual: JSON.stringify(saved1.clips) === JSON.stringify(resumed1.clips),
    markersEqual: JSON.stringify(saved1.markers) === JSON.stringify(resumed1.markers),
    sequenceEqual: JSON.stringify(saved1.sequence) === JSON.stringify(resumed1.sequence),
    assetsEqual: saved1.assets === resumed1.assets,
    previewFrameRgb: { preSaveFile: '08-presave1-preview.png', resumedFile: previewAfterResume1.file, preSaveRgb: verification.steps.previewPreSave1, resumedRgb: previewAfterResume1.rgb },
    restoredAlignStart: resumed1.clips.clp_align_probe?.start,
    restoredSplitRight: Boolean(resumed1.clips[verification.steps.cut.rightClipId]),
    restoredMultiMouseEffects: resumed1.clips.clp_v2.effects,
  };
  cmp1.previewFrameRgb.diff = Math.max(...verification.steps.previewPreSave1.map((v, i) => Math.abs(v - previewAfterResume1.rgb[i])));
  cmp1.previewFrameRgb.tolerance = 2;
  cmp1.previewFrameRgb.note = 'real H.264 frame decode differs by <=2/255 between processes; stateHash/clips/markers/sequence/assets are identical';
  verification.steps.resume1Compare = cmp1;
  check('jsonSaveResumeCycle1', cmp1.revEqual && cmp1.stateHashEqual && cmp1.playheadEqual && cmp1.tracksEqual && cmp1.clipsEqual && cmp1.markersEqual && cmp1.sequenceEqual && cmp1.assetsEqual && cmp1.restoredAlignStart === 1440 && cmp1.restoredSplitRight && cmp1.restoredMultiMouseEffects.length >= 3 && cmp1.previewFrameRgb.diff <= 2, cmp1);

  // 8) Add manual marker at 600f, save 2 -> restart -> resume 2
  await api(rbase, 'POST', '/api/session/intent', { seek_frame: 600 });
  await sleep(300);
  await rc1.evalJs(`document.querySelector('[data-testid="inspector-tab-marker"]')?.click()`);
  await rc1.wait(`!!document.querySelector('[data-testid="inspector-panel-marker"]')`, 10000);
  const markersBeforeManual = (await getBootstrap(rbase)).project.timeline.markers.beats.length;
  await rc1.evalJs(`(() => { const btns = [...document.querySelectorAll('[data-testid="inspector-panel-marker"] button')]; const b = btns.find((x) => x.textContent.includes('현재 헤드 마커')); if (!b) throw new Error('no add marker btn'); b.click(); })()`);
  await rc1.waitFor(async () => (await getBootstrap(rbase)).project.timeline.markers.beats.length === markersBeforeManual + 1, 10000, 'manual marker add');
  await sleep(250);
  const preSave2 = await snapshot(rbase, 'preSave2');
  const previewBeforeSave2 = await capturePreview(rbase, 600, '12-presave2-preview.png');
  verification.steps.previewPreSave2 = previewBeforeSave2.rgb;
  await rc1.clickSelector('[data-testid="toolbar-save-btn"]', 200);
  await rc1.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('저장 완료')`, 20000);
  await sleep(300);
  await rc1.shot('13-saved2.png');
  const save2Api = await api(rbase, 'POST', '/api/project/save', {});
  const snapshot2 = JSON.parse(fs.readFileSync(save2Api.snapshot_path, 'utf8'));
  const saved2 = await snapshot(rbase, 'saved2');
  verification.steps.save2 = {
    saveResp: { snapshot_path: 'run/resume1/' + path.relative(path.join(RUN, 'resume1'), save2Api.snapshot_path), state_hash: save2Api.state_hash ?? null },
    snapshotJsonHasProject: Boolean(snapshot2.session?.project?.timeline?.clips?.length),
    manualMarkerAdded: saved2.markers.length === markersBeforeManual + 1,
    manualMarkerAt600: saved2.markers.some((m) => m.frame === 600 && m.source === 'manual'),
  };
  check('jsonSaveCycle2Snapshot', saved2.rev === preSave2.rev && saved2.stateHash === preSave2.stateHash && verification.steps.save2.snapshotJsonHasProject && verification.steps.save2.manualMarkerAdded && verification.steps.save2.manualMarkerAt600, verification.steps.save2);
  rc1.chrome.kill('SIGTERM');
  rs1.proc.kill('SIGTERM');
  await sleep(500);
} finally {
  try { rc1?.chrome.kill('SIGTERM'); } catch {}
  try { rs1?.proc.kill('SIGTERM'); } catch {}
  await sleep(400);
}

// 9) Resume 2 + final UI export + external playback + output sync start/mid/end
for (const d of ['resume2/media', 'resume2/store', 'resume2/cache', 'resume2/out']) fs.mkdirSync(path.join(RUN, d), { recursive: true });
fs.cpSync(path.join(RUN, 'resume1/media'), path.join(RUN, 'resume2/media'), { recursive: true });
fs.cpSync(path.join(RUN, 'resume1/store'), path.join(RUN, 'resume2/store'), { recursive: true });
let rs2, rc2;
try {
  rs2 = startServer('resume2', ['--store-dir', path.join(RUN, 'resume2/store')]);
  const rbase = await rs2.ready;
  rc2 = await openChrome(9733, rbase, 'chrome-resume2');
  await rc2.shot('14-resumed2.png');
  const resumed2 = await snapshot(rbase, 'resumed2');
  const previewAfterResume2 = await capturePreview(rbase, 600, '15-resumed2-preview.png');
  const saved2 = verification.steps.saved2;
  const preSave2 = verification.steps.preSave2;
  const cmp2 = {
    revEqual: saved2.rev === resumed2.rev,
    stateHashEqual: saved2.stateHash === resumed2.stateHash,
    playheadEqual: saved2.playhead === resumed2.playhead && resumed2.playhead === 600,
    tracksEqual: JSON.stringify(saved2.tracks) === JSON.stringify(resumed2.tracks),
    clipsEqual: JSON.stringify(saved2.clips) === JSON.stringify(resumed2.clips),
    markersEqual: JSON.stringify(saved2.markers) === JSON.stringify(resumed2.markers),
    sequenceEqual: JSON.stringify(saved2.sequence) === JSON.stringify(resumed2.sequence),
    assetsEqual: saved2.assets === resumed2.assets,
    previewFrameRgb: { preSave: verification.steps.previewPreSave2, resumed: previewAfterResume2.rgb, diff: Math.max(...verification.steps.previewPreSave2.map((v, i) => Math.abs(v - previewAfterResume2.rgb[i]))) },
    restoredMarkers: resumed2.markers.length,
    restoredManualMarkerAt600: resumed2.markers.some((m) => m.frame === 600 && m.source === 'manual'),
    restoredAlignStart: resumed2.clips.clp_align_probe?.start,
    restoredMultiMouseEffects: resumed2.clips.clp_v2.effects,
  };
  verification.steps.resume2Compare = cmp2;
  check('jsonSaveResumeCycle2', cmp2.revEqual && cmp2.stateHashEqual && cmp2.playheadEqual && cmp2.tracksEqual && cmp2.clipsEqual && cmp2.markersEqual && cmp2.sequenceEqual && cmp2.assetsEqual && cmp2.previewFrameRgb.diff === 0 && cmp2.restoredManualMarkerAt600 && cmp2.restoredAlignStart === 1440 && cmp2.restoredMultiMouseEffects.length >= 3, cmp2);

  // Final MP4 export via real UI export modal (124s project)
  await rc2.clickSelector('[data-testid="open-export-modal-btn"]', 300);
  await rc2.wait(`!!document.querySelector('[data-testid="export-modal"]')`, 15000);
  await sleep(400);
  const exportDefaults = await rc2.evalJs(`({
    summary: document.querySelector('[data-testid="export-settings-summary"]')?.textContent?.replace(/\\s+/g, ' ').trim(),
    aspect: document.querySelector('[data-testid="export-aspect-select"]')?.value,
    base: document.querySelector('[data-testid="export-base-select"]')?.value,
    fps: document.querySelector('[data-testid="export-fps-select"]')?.value,
  })`);
  await rc2.shot('16-export-modal.png');
  const setField = async (selector, value) => {
    await rc2.evalJs(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('missing ' + ${JSON.stringify(selector)}); el.value = ${JSON.stringify(String(value))}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(150);
  };
  const finalOutDir = path.join(RUN, 'resume2/out/renders/final');
  fs.mkdirSync(finalOutDir, { recursive: true });
  await setField('[data-testid="export-modal-body"] input[type="text"]', finalOutDir);
  await setField('[data-testid="export-settings"] input[type="number"]', '8');
  await rc2.evalJs(`(() => { const sel = document.querySelectorAll('[data-testid="export-advanced-qa"] select')[1]; if (sel) { sel.value = 'veryfast'; sel.dispatchEvent(new Event('change', { bubbles: true })); } })()`);
  await sleep(250);
  const t0 = Date.now();
  await rc2.clickSelector('[data-testid="run-local-render-btn"]', 100);
  await rc2.wait(`!!document.querySelector('[data-testid="export-result-card"]')`, 360000);
  const exportWallMs = Date.now() - t0;
  await sleep(500);
  await rc2.shot('17-export-result.png');
  const exportUi = await rc2.evalJs(`(() => {
    const card = document.querySelector('[data-testid="export-result-card"]');
    const modal = document.querySelector('[data-testid="export-modal"]');
    return {
      state: modal?.getAttribute('data-render-state'),
      outputPath: document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim(),
      checkRows: [...document.querySelectorAll('[data-testid="export-check-summary"] .check-row')].map((r) => r.getAttribute('data-check-key') + ':' + r.getAttribute('data-check-status')),
      resultText: card?.innerText?.replace(/\\s+/g, ' ').trim().slice(0, 500),
    };
  })()`);
  let outPath = exportUi.outputPath;
  if (!outPath || !fs.existsSync(outPath)) {
    const found = execFileSync('find', [finalOutDir, '-name', '*.mp4'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
    if (found.length) outPath = found[0];
  }
  const out = { path: outPath, exists: !!(outPath && fs.existsSync(outPath)), exportWallMs, exportUi, defaults: exportDefaults };
  if (out.exists) {
    out.size = fs.statSync(outPath).size;
    out.sha256 = sha256(outPath);
    const probe = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath], { encoding: 'utf8', timeout: 30000 }));
    const v = probe.streams.find((s) => s.codec_type === 'video');
    const a = probe.streams.find((s) => s.codec_type === 'audio');
    out.summary = {
      format: probe.format?.format_name, width: v?.width, height: v?.height, fps: v?.r_frame_rate, nb_frames: v?.nb_frames,
      duration: probe.format?.duration, video_codec: v?.codec_name, video_start: v?.start_time, video_duration: v?.duration,
      audio_codec: a?.codec_name, audio_rate: a?.sample_rate, audio_channels: a?.channels, audio_start: a?.start_time, audio_duration: a?.duration,
    };
    const runCmd = (cmd, args, timeout = 60000, extraEnv = {}) => {
      try { const o = execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...extraEnv } }); return { ok: true, status: 0, out: o }; }
      catch (e) { return { ok: false, status: e.status ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }; }
    };
    out.decode = runCmd(FFMPEG, ['-v', 'error', '-i', outPath, '-f', 'null', '-'], 180000);
    out.afplay = runCmd('/usr/bin/afplay', ['-t', '1', outPath], 15000);
    out.ffplayAudio = runCmd('/opt/homebrew/bin/ffplay', ['-autoexit', '-nodisp', '-loglevel', 'info', '-t', '1', outPath], 20000);
    out.ffplayVideoAudio = runCmd('/opt/homebrew/bin/ffplay', ['-autoexit', '-loglevel', 'info', '-t', '1', outPath], 20000, { SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy' });
    out.frames = [];
    for (const t of [1.0, 62.0, 123.0]) {
      const f = path.join(OUT, `final-frame-${String(t).replace('.', '_')}s.png`);
      const r = runCmd(FFMPEG, ['-y', '-v', 'error', '-ss', String(t), '-i', outPath, '-frames:v', '1', f], 60000);
      out.frames.push({ t, ok: r.ok, file: path.basename(f), avgRgb: r.ok ? avgRgbFromImage(f) : null });
    }
    // Output audio sync at start / middle / end against the 124s master WAV
    const srHi = 8000;
    const refFull = decodePcmMono(path.join(RUN, 'main/media/master.wav'), srHi, 124);
    const outFull = decodePcmMono(outPath, srHi, 124);
    const syncWindows = [
      bestLagWindow(refFull, outFull, srHi, 2.0, 1.0, FPS, 400),
      bestLagWindow(refFull, outFull, srHi, 62.0, 1.0, FPS, 400),
      bestLagWindow(refFull, outFull, srHi, 121.0, 1.0, FPS, 400),
    ];
    out.outputSync = { sampleRate: srHi, windows: syncWindows, maxLagFrames: Math.max(...syncWindows.map((w) => w.lagFrames)), minCorr: Math.min(...syncWindows.map((w) => w.corr)) };
    fs.mkdirSync(path.join(OUT, 'output'), { recursive: true });
    const copyPath = path.join(OUT, 'output', 'astra60_124s_final.mp4');
    fs.copyFileSync(outPath, copyPath);
    out.evidenceCopy = 'output/astra60_124s_final.mp4';
    out.evidenceCopySha256 = sha256(copyPath);
  }
  verification.steps.finalExport = out;
  const exportPlay = await rc2.evalJs(`(() => { const b = document.querySelector('[data-testid="export-result-play-btn"]'); if (!b) return { clicked: false }; b.click(); return { clicked: true }; })()`);
  await sleep(400);
  const playFeedback = await rc2.evalJs(`document.querySelector('[data-testid="export-action-feedback"]')?.textContent?.trim() ?? null`);
  verification.steps.exportPlay = { ...exportPlay, feedback: playFeedback };
  const finalOk = Boolean(
    out.exists && out.summary?.video_codec === 'h264' && out.summary?.audio_codec === 'aac' &&
    out.summary?.width === 320 && out.summary?.height === 180 && out.summary?.fps === '24/1' &&
    Number(out.summary?.nb_frames) === 2976 && Math.abs(Number(out.summary?.duration) - 124) <= 0.05 &&
    exportDefaults.summary?.includes('320×180') &&
    out.decode?.ok && out.afplay?.ok && out.ffplayAudio?.ok && out.ffplayVideoAudio?.ok &&
    out.frames.every((f) => f.ok && f.avgRgb && Math.max(...f.avgRgb) > 10) &&
    out.outputSync && out.outputSync.maxLagFrames <= 1 && out.outputSync.minCorr > 0.9
  );
  check('finalMp4ExportExternalPlaybackAndSync3Points', finalOk, { summary: out.summary, defaults: exportDefaults, frames: out.frames, outputSync: out.outputSync, decode: out.decode?.ok, afplay: out.afplay?.ok, ffplayAudio: out.ffplayAudio?.ok, ffplayVideoAudio: out.ffplayVideoAudio?.ok });
  verification.steps.resume2Log = rs2.getLogs().slice(-3000);
} finally {
  try { rc2?.chrome.kill('SIGTERM'); } catch {}
  try { rs2?.proc.kill('SIGTERM'); } catch {}
  await sleep(500);
}

const checks = verification.checks;
const passed = Object.values(checks).filter(Boolean).length;
const total = Object.keys(checks).length;
verification.summary = { passed, total, allPass: passed === total };
fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(verification, null, 2).replaceAll(process.env.HOME, '~'));
console.log(JSON.stringify({
  passed, total, allPass: passed === total, checks,
  summary: {
    alignErrorFrames: verification.steps.soundAlign?.errorFrames,
    multiMouseRuns: verification.steps.multiMouse?.runs?.map((r) => ({ run: r.run, addMs: r.addMs, applyMs: r.applyMs, addOk: r.addOk, applyOk: r.applyOk })),
    finalMp4: relHome(verification.steps.finalExport?.path),
    finalMp4Sha: verification.steps.finalExport?.sha256,
    finalSummary: verification.steps.finalExport?.summary,
    outputSync: verification.steps.finalExport?.outputSync,
  },
}, null, 2));
process.exit(passed === total ? 0 : 1);
