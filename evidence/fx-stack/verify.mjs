import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const BIN = process.env.MONTACUT_BIN || path.join(os.homedir(), 'monta-target-fx-stack/release/montacut_desktop');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const RUN = path.join(OUT, 'run');
const MEDIA = path.join(RUN, 'media');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const relHome = (p) => (p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : p);

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['media/src', 'cache', 'out', 'store', 'chrome']) fs.mkdirSync(path.join(RUN, d), { recursive: true });

function makeClip(file, color, freq, frames) {
  const out = path.join(MEDIA, 'src', file);
  execFileSync(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=30:d=${frames / 30}`,
    '-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=48000:duration=${frames / 30}`,
    '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out,
  ]);
  return out;
}
const clipSpecs = [
  ['clp1', 'clip1_red_440.mp4', '0xB43C3C', 440, 30],
  ['clp2', 'clip2_green_660.mp4', '0x3CB43C', 660, 30],
  ['clp3', 'clip3_blue_880.mp4', '0x3C3CB4', 880, 30],
];
const files = clipSpecs.map(([, file, color, freq, frames]) => makeClip(file, color, freq, frames));

const rt = (num, timebase, rate_den = 1) => ({ num, timebase, rate_den });
const rng = (s, e, timebase) => ({ start: rt(s, timebase), end: rt(e, timebase) });
const identityTransform = () => ({
  x_micro: 0, y_micro: 0, scale_x_micro: 1000000, scale_y_micro: 1000000,
  crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
  opacity_micro: 1000000, keyframes: [],
});
const asset = (id, rel, abs, frames) => ({
  asset_id: id, rel_path: rel, content_sha256: sha256File(abs), media_kind: 'video', role: 'drama',
  sub_role: null, source_part_id: null, pool_status: 'active_valid', quarantine_reason: null,
  stream_timebase: 30, source_start: rt(0, 30), duration: rt(frames, 30),
  embedded_audio_present: true, proxy_map_ref: null, status: 'online', rights_note: 'synthetic',
});
const clips = clipSpecs.map(([id, file, , , frames], i) => ({
  clip_id: id, track_id: 'trk_v1', asset_id: `ast_${id}`, role_hint: 'drama', sub_role_hint: null,
  src_range: rng(0, frames, 30), tl_range: rng(i * 30, (i + 1) * 30, 30),
  speed: { num: 1, den: 1 }, speed_approved: false, freeze_pad_frames: 0, freeze_pad_approved: false,
  enabled: true, transform: identityTransform(),
  audio_link: { linked_audio_clip_id: null, gain_milli_db: 0, muted: false, l_cut_offset: rt(0, 30), audio_tail_range: null },
  sync_parent: { parent_clip_id: null, offset: rt(0, 30) },
  transition_in: null, transition_out: null, speed_ramp: null,
  origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
}));
const project = {
  schema_version: 'montacut-ir/0.2.1', project_id: 'proj_fx_stack', current_rev: 0, audit_seq: 0,
  active_branch_id: null,
  assets: clipSpecs.map(([id, file, , , frames], i) => asset(`ast_${id}`, `src/${file}`, files[i], frames)),
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_fx_stack', name: 'FX stack verification fixture', kind: 'mv', width: 320, height: 180,
      aspect_ratio: '16:9', fps: { num: 30, den: 1 }, audio_sample_rate: 48000, color_space: 'bt709',
      target_duration: rt(90, 30), origin_binding: null, template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: true },
    },
    tracks: [
      { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, export_enabled: true },
    ],
    clips,
    subtitles: [],
    markers: {
      beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [],
      dialogue_segments: [], dialogue_pauses: [], reversal_points: [],
    },
  },
  lock_table: [],
  cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};
const projectPath = path.join(RUN, 'project.json');
fs.writeFileSync(projectPath, JSON.stringify(project));
const originalClipSnapshot = JSON.stringify(clips.map((c) => ({
  clip_id: c.clip_id, asset_id: c.asset_id, src_range: c.src_range, tl_range: c.tl_range, transform: c.transform,
})));

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(BIN, [
      '--headless-server', '--project', projectPath, '--media-root', MEDIA,
      '--cache-dir', path.join(RUN, 'cache'), '--out-dir', path.join(RUN, 'out'),
      '--store-dir', path.join(RUN, 'store'), '--dist-dir', path.join(ROOT, 'dist/web'),
    ], {
      cwd: ROOT,
      env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}`, MONTACUT_FFMPEG_BIN: FFMPEG, MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    const timer = setTimeout(() => reject(new Error('server timeout\n' + log)), 30000);
    const check = () => {
      const m = log.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve({ child, base: m[1].replace(/\/$/, '') }); }
    };
    child.stdout.on('data', (d) => { log += d.toString(); check(); });
    child.stderr.on('data', (d) => { log += d.toString(); check(); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code}\n${log}`)); });
  });
}

async function api(base, method, p, body) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}: ${text}`);
  return json;
}

function avgRgbFromImage(file) {
  const buf = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-vf', 'scale=1:1', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [buf[0], buf[1], buf[2]];
}
function extractFrame(mp4, frame, png) {
  execFileSync(FFMPEG, ['-y', '-v', 'error', '-i', mp4, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', png]);
}
function meanVolumeDb(wav) {
  const r = spawnSync(FFMPEG, ['-hide_banner', '-i', wav, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
}
function parseMeanVolume(text) {
  const m = /mean_volume:\s*(-?[\d.]+)\s*dB/.exec(text);
  return m ? Number(m[1]) : null;
}
function renderRequest(base, outDir) {
  return api(base, 'POST', '/api/render/local', {
    compare_mode: 'sw-bitexact', preset: 'veryfast', out_dir: outDir,
    dual_verify: false, verify_replay: false, compare_preview: false,
    export_settings: { format: 'mp4', aspect: '16:9', width: 320, height: 180, fps: 30, bitrate_mbps: 8 },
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

const report = {
  generatedAt: new Date().toISOString(),
  binary: relHome(BIN),
  binarySha256: sha256File(BIN),
  distIndexSha256: sha256File(path.join(ROOT, 'dist/web/index.html')),
  checks: {},
  evidence: {},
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

  // --- Baseline preview + MP4 before any effect (one frame per clip) ---
  const FRAMES = [10, 40, 70];
  const capturePreview = async (frame, name) => {
    const res = await fetch(`${base}/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=false&show_timecode=false&show_subtitles=false`);
    if (!res.ok) throw new Error(`preview frame ${frame}: ${res.status}`);
    const file = path.join(OUT, name);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    return avgRgbFromImage(file);
  };
  const beforePreviewRgbs = {};
  for (const frame of FRAMES) {
    beforePreviewRgbs[frame] = await capturePreview(frame, `before-preview-frame${frame}.png`);
  }
  const beforeRender = await renderRequest(base, path.join(RUN, 'out', 'before'));
  if (!beforeRender.ok) throw new Error('baseline render failed: ' + JSON.stringify(beforeRender));
  const beforeExportRgbs = {};
  for (const frame of FRAMES) {
    const png = path.join(OUT, `before-export-frame${frame}.png`);
    extractFrame(beforeRender.run_a_mp4, frame, png);
    beforeExportRgbs[frame] = avgRgbFromImage(png);
  }
  const beforeWavVol = parseMeanVolume(meanVolumeDb(beforeRender.run_a_wav));
  const beforePreviewRgb = beforePreviewRgbs[10];
  const beforeExportRgb = beforeExportRgbs[10];

  // --- UI before screenshot ---
  const port = 9700 + Math.floor(Math.random() * 100);
  chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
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
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: base + '/' });
  const wait = async (expr, ms = 25000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(cdp, expr)) return true;
      await sleep(150);
    }
    const dbg = await evalJs(cdp, `({ href: location.href, title: document.title, text: document.body?.innerText?.slice(0, 600), html: document.body?.innerHTML?.slice(0, 300) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const screenshot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  };
  const clickSelector = async (sel) => {
    const rect = await evalJs(cdp, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await sleep(400);
  };
  const jsClick = async (sel) => {
    const ok = await evalJs(cdp, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
    if (!ok) throw new Error('missing ' + sel);
    await sleep(500);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"], [data-testid="clip-body-clp1"]'))`);
  if (await evalJs(cdp, `Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await jsClick('[data-testid="language-option-ko"]');
  }
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp1"]'))`);
  await clickSelector('[data-testid="clip-body-clp1"]');
  await jsClick('[data-testid="inspector-tab-effects"]');
  await wait(`Boolean(document.querySelector('[data-testid="effect-stack-section"]'))`);
  await screenshot('before-ui.png');
  const uiBefore = await evalJs(cdp, `({ layers: document.querySelectorAll('[data-testid="effect-stack-list"] li').length, empty: document.querySelector('[data-testid="effect-stack-empty"]')?.textContent ?? null })`);

  // --- API: multi-apply (video + audio layers) ---
  const colorEffect = {
    id: 'fx-color-1', kind: 'video', type: 'color', enabled: true, bypass: false,
    params: { brightness: 0.35, contrast: 0.1, saturation: 0.35, temperature: 0.1, tint: 0, lut: '' },
  };
  const gainEffect = {
    id: 'fx-gain-1', kind: 'audio', type: 'gain', enabled: true, bypass: false,
    params: { gainDb: -12 },
  };
  let res = await api(base, 'POST', '/api/effects/apply', { clip_id: 'clp1', effect: colorEffect });
  report.checks.applyColorCommitted = res.outcome?.Committed?.rev >= 1;
  res = await api(base, 'POST', '/api/effects/apply', { clip_id: 'clp1', effect: gainEffect });
  report.checks.applyGainCommitted = res.outcome?.Committed?.rev >= 2;
  let state = await api(base, 'GET', '/api/effects/state');
  report.checks.multiLayerOrder = JSON.stringify((state.stacks.clp1 ?? []).map((l) => `${l.kind}:${l.type}`)) === JSON.stringify(['video:color', 'audio:gain']);
  report.checks.otherClipsUntouched = !state.stacks.clp2 && !state.stacks.clp3;

  // Reorder (gain first), toggle, params update
  await api(base, 'POST', '/api/effects/move', { clip_id: 'clp1', effect_id: 'fx-gain-1', to_index: 0 });
  await api(base, 'POST', '/api/effects/enable', { clip_id: 'clp1', effect_id: 'fx-color-1', enabled: false });
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.reorderAndToggle = state.stacks.clp1[0].id === 'fx-gain-1' && state.stacks.clp1[1].enabled === false;
  await api(base, 'POST', '/api/effects/enable', { clip_id: 'clp1', effect_id: 'fx-color-1', enabled: true });
  await api(base, 'POST', '/api/effects/params', { clip_id: 'clp1', effect_id: 'fx-gain-1', params: { gainDb: -12 } });
  // restore order color -> gain for readable UI/filter plan
  await api(base, 'POST', '/api/effects/move', { clip_id: 'clp1', effect_id: 'fx-gain-1', to_index: 1 });

  // Copy stack to a single selected clip via paste API
  state = await api(base, 'GET', '/api/effects/state');
  const clipboard = state.stacks.clp1;
  await api(base, 'POST', '/api/effects/paste', { clipboard, target_clip_ids: ['clp2'], mode: 'append' });
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.pasteSelectedClip = (state.stacks.clp2 ?? []).length === 2 && (state.stacks.clp3 ?? []).length === 0;
  await api(base, 'POST', '/api/effects/clear', { clip_ids: ['clp2'] });

  // --- UI: apply-all button wiring ---
  await cdp.send('Page.reload');
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp1"]'))`);
  await clickSelector('[data-testid="clip-body-clp1"]');
  await jsClick('[data-testid="inspector-tab-effects"]');
  await wait(`Boolean(document.querySelector('[data-testid="effect-stack-section"]'))`);
  await screenshot('after-ui-single-clip.png');
  await jsClick('[data-testid="effect-stack-apply-all"]');
  for (let i = 0; i < 40; i++) {
    state = await api(base, 'GET', '/api/effects/state');
    if ((state.stacks.clp1 ?? []).length === 2 && (state.stacks.clp2 ?? []).length === 2 && (state.stacks.clp3 ?? []).length === 2) break;
    await sleep(200);
  }
  report.checks.applyAllViaUi = (state.stacks.clp1 ?? []).length === 2 && (state.stacks.clp2 ?? []).length === 2 && (state.stacks.clp3 ?? []).length === 2;
  await wait(`document.querySelectorAll('[data-testid="effect-stack-list"] li').length === 2`);
  await wait(`document.querySelectorAll('[data-testid^="clip-fx-badge-"]').length === 3`);
  report.checks.timelineFxBadgesAllClips = (await evalJs(cdp, `document.querySelectorAll('[data-testid^="clip-fx-badge-"]').length`)) === 3;
  await screenshot('after-ui-all-clips.png');

  // Undo / redo copy-all
  const undo = await api(base, 'POST', '/api/session/undo', {});
  report.checks.undoEffectStack = undo.changed === true && !(await api(base, 'GET', '/api/effects/state')).stacks.clp2;
  const redo = await api(base, 'POST', '/api/session/redo', {});
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.redoEffectStack = redo.changed === true && (state.stacks.clp2 ?? []).length === 2;

  // Save + reopen store persistence
  const save = await api(base, 'POST', '/api/project/save', {});
  const reopen = await api(base, 'POST', '/api/project/reopen_store', {});
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.saveReopenPersists = save.ok === true && reopen.ok === true &&
    (state.stacks.clp1 ?? []).length === 2 && (state.stacks.clp2 ?? []).length === 2 && (state.stacks.clp3 ?? []).length === 2;

  // Non-destructive: clip source/timing/transform unchanged
  const boot = await api(base, 'GET', '/api/bootstrap');
  const afterClipSnapshot = JSON.stringify(boot.project.timeline.clips.map((c) => ({
    clip_id: c.clip_id, asset_id: c.asset_id, src_range: c.src_range, tl_range: c.tl_range, transform: c.transform,
  })));
  report.checks.originalClipDataUntouched = afterClipSnapshot === originalClipSnapshot;

  // --- Preview + MP4 after effects (all clips have color+gain) ---
  const afterPreviewRgbs = {};
  for (const frame of FRAMES) {
    afterPreviewRgbs[frame] = await capturePreview(frame, `after-preview-frame${frame}.png`);
  }
  const afterRender = await renderRequest(base, path.join(RUN, 'out', 'after'));
  if (!afterRender.ok) throw new Error('after render failed: ' + JSON.stringify(afterRender));
  const afterExportRgbs = {};
  for (const frame of FRAMES) {
    const png = path.join(OUT, `after-export-frame${frame}.png`);
    extractFrame(afterRender.run_a_mp4, frame, png);
    afterExportRgbs[frame] = avgRgbFromImage(png);
  }
  const afterWavVol = parseMeanVolume(meanVolumeDb(afterRender.run_a_wav));
  const afterPreviewRgb = afterPreviewRgbs[10];
  const afterExportRgb = afterExportRgbs[10];
  const diffRgb = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  report.preview = { before: beforePreviewRgbs, after: afterPreviewRgbs, removed: null };
  report.export = { before: beforeExportRgbs, after: afterExportRgbs, removed: null };
  report.audio = { beforeMeanVolumeDb: beforeWavVol, afterMeanVolumeDb: afterWavVol, removedMeanVolumeDb: null };
  report.checks.previewReflectsEffect = diffRgb(beforePreviewRgb, afterPreviewRgb) >= 20;
  report.checks.mp4ReflectsEffect = diffRgb(beforeExportRgb, afterExportRgb) >= 20;
  report.checks.previewReflectsEffectAllClips = FRAMES.every((f) => diffRgb(beforePreviewRgbs[f], afterPreviewRgbs[f]) >= 20);
  report.checks.mp4ReflectsEffectAllClips = FRAMES.every((f) => diffRgb(beforeExportRgbs[f], afterExportRgbs[f]) >= 20);
  report.checks.previewMatchesMp4AfterEffect = diffRgb(afterPreviewRgb, afterExportRgb) <= 30;
  report.checks.previewMatchesMp4AllClips = FRAMES.every((f) => diffRgb(afterPreviewRgbs[f], afterExportRgbs[f]) <= 30);
  report.checks.audioGainAppliedInPreviewAndMp4 = beforeWavVol !== null && afterWavVol !== null && (beforeWavVol - afterWavVol) >= 8;

  // --- Remove: type removal from all, then clear all ---
  await api(base, 'POST', '/api/effects/remove_all', { effect_type: 'color', clip_ids: [] });
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.removeTypeFromAll = Object.values(state.stacks).every((stack) => stack.every((l) => l.type !== 'color')) &&
    Object.values(state.stacks).every((stack) => stack.length === 1);
  await api(base, 'POST', '/api/effects/clear', { clip_ids: [] });
  state = await api(base, 'GET', '/api/effects/state');
  report.checks.clearAll = Object.keys(state.stacks).length === 0;

  const removedPreviewRgbs = {};
  for (const frame of FRAMES) {
    removedPreviewRgbs[frame] = await capturePreview(frame, `removed-preview-frame${frame}.png`);
  }
  const removedRender = await renderRequest(base, path.join(RUN, 'out', 'removed'));
  if (!removedRender.ok) throw new Error('removed render failed: ' + JSON.stringify(removedRender));
  const removedExportRgbs = {};
  for (const frame of FRAMES) {
    const png = path.join(OUT, `removed-export-frame${frame}.png`);
    extractFrame(removedRender.run_a_mp4, frame, png);
    removedExportRgbs[frame] = avgRgbFromImage(png);
  }
  const removedWavVol = parseMeanVolume(meanVolumeDb(removedRender.run_a_wav));
  const removedPreviewRgb = removedPreviewRgbs[10];
  const removedExportRgb = removedExportRgbs[10];
  report.preview.removed = removedPreviewRgbs;
  report.export.removed = removedExportRgbs;
  report.audio.removedMeanVolumeDb = removedWavVol;
  report.checks.previewRestoredAfterRemoval = diffRgb(beforePreviewRgb, removedPreviewRgb) === 0;
  report.checks.mp4RestoredAfterRemoval = diffRgb(beforeExportRgb, removedExportRgb) === 0;
  report.checks.previewRestoredAllClips = FRAMES.every((f) => diffRgb(beforePreviewRgbs[f], removedPreviewRgbs[f]) === 0);
  report.checks.mp4RestoredAllClips = FRAMES.every((f) => diffRgb(beforeExportRgbs[f], removedExportRgbs[f]) === 0);
  report.checks.audioRestoredAfterRemoval = beforeWavVol !== null && removedWavVol !== null && Math.abs(beforeWavVol - removedWavVol) <= 0.2;
  report.checks.removedMp4BytesMatchBaseline = removedRender.mp4_sha256 === beforeRender.mp4_sha256;

  // --- UI after clear screenshot ---
  await cdp.send('Page.reload');
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp1"]'))`);
  await clickSelector('[data-testid="clip-body-clp1"]');
  await jsClick('[data-testid="inspector-tab-effects"]');
  await wait(`Boolean(document.querySelector('[data-testid="effect-stack-section"]'))`);
  await screenshot('after-ui-cleared.png');
  const uiAfterClear = await evalJs(cdp, `({ layers: document.querySelectorAll('[data-testid="effect-stack-list"] li').length, empty: document.querySelector('[data-testid="effect-stack-empty"]')?.textContent ?? null })`);

  report.ui = { before: uiBefore, afterClear: uiAfterClear };
  report.render = {
    before: { mp4: path.relative(OUT, beforeRender.run_a_mp4), mp4_sha256: beforeRender.mp4_sha256 },
    after: { mp4: path.relative(OUT, afterRender.run_a_mp4), mp4_sha256: afterRender.mp4_sha256 },
    removed: { mp4: path.relative(OUT, removedRender.run_a_mp4), mp4_sha256: removedRender.mp4_sha256 },
  };
  report.evidence = {
    beforePreview: 'before-preview-frame10.png',
    afterPreview: 'after-preview-frame10.png',
    removedPreview: 'removed-preview-frame10.png',
    beforeExportFrame: 'before-export-frame10.png',
    afterExportFrame: 'after-export-frame10.png',
    removedExportFrame: 'removed-export-frame10.png',
    beforeUi: 'before-ui.png',
    afterUiSingleClip: 'after-ui-single-clip.png',
    afterUiAllClips: 'after-ui-all-clips.png',
    afterUiCleared: 'after-ui-cleared.png',
  };
  report.allChecksPass = Object.values(report.checks).every(Boolean);
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.allChecksPass) process.exitCode = 1;
} finally {
  try { chrome?.kill('SIGTERM'); } catch {}
  try { server.child.kill('SIGTERM'); } catch {}
  await sleep(300);
}
