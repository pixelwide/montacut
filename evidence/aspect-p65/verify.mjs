import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const BIN = process.env.MONTACUT_BIN || path.resolve(ROOT, '..', 'desktop-target', 'debug', 'montacut_desktop');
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

const srcFile = path.join(MEDIA, 'src', 'red_440.mp4');
execFileSync(FFMPEG, [
  '-y', '-v', 'error',
  '-f', 'lavfi', '-i', 'color=c=0xB43C3C:s=320x180:r=30:d=2',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
  '-af', 'volume=0.4', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', srcFile,
]);
const rt = (num, timebase) => ({ num, timebase, rate_den: 1 });
const rng = (s, e, timebase) => ({ start: rt(s, timebase), end: rt(e, timebase) });
const project = {
  schema_version: 'montacut-ir/0.2.1', project_id: 'proj_aspect_p65_evidence', current_rev: 0, audit_seq: 0,
  active_branch_id: null,
  assets: [{
    asset_id: 'ast_red', rel_path: 'src/red_440.mp4', content_sha256: sha256File(srcFile), media_kind: 'video', role: 'drama',
    sub_role: null, source_part_id: null, pool_status: 'active_valid', quarantine_reason: null,
    stream_timebase: 30, source_start: rt(0, 30), duration: rt(60, 30), embedded_audio_present: true,
    proxy_map_ref: null, status: 'online', rights_note: 'synthetic',
  }],
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_aspect_p65', name: 'Aspect p65 evidence', kind: 'mv', width: 640, height: 360,
      aspect_ratio: '16:9', fps: { num: 30, den: 1 }, audio_sample_rate: 48000, color_space: 'bt709',
      target_duration: rt(60, 30), origin_binding: null, template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: true },
    },
    tracks: [{ track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, solo: false, export_enabled: true }],
    clips: [{
      clip_id: 'clp_red', track_id: 'trk_v1', asset_id: 'ast_red', role_hint: 'drama', sub_role_hint: null,
      src_range: rng(0, 60, 30), tl_range: rng(0, 60, 30), speed: { num: 1, den: 1 }, speed_approved: false,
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
    method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}: ${text}`);
  return json;
}
function pngDims(buf) {
  if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not png');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
async function fetchPreview(base, frame, file) {
  const res = await fetch(`${base}/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=false&show_timecode=false&show_subtitles=false&branch=`);
  if (!res.ok) throw new Error(`preview ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(file, buf);
  return pngDims(buf);
}
function ffprobeDims(file) {
  const r = spawnSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', file]);
  if (r.status !== 0) throw new Error(r.stderr?.toString());
  const s = JSON.parse(r.stdout.toString()).streams[0];
  return { width: s.width, height: s.height };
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
  checks: {}, evidence: {},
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
  const boot0 = await api(base, 'GET', '/api/bootstrap');
  const beforePreview = await fetchPreview(base, 10, path.join(RUN, 'frames', 'before-preview-640x360.png'));
  report.evidence.before = { width: boot0.project.timeline.sequence.width, height: boot0.project.timeline.sequence.height, aspect: boot0.project.timeline.sequence.aspect_ratio, preview: beforePreview };

  const port = 9820 + Math.floor(Math.random() * 60);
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
    await sleep(400);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"], [data-testid="aspect-popup-trigger"]'))`);
  if (await evalJs(cdp, `Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) await jsClick('[data-testid="language-option-ko"]');
  await wait(`Boolean(document.querySelector('[data-testid="aspect-popup-trigger"]'))`);
  await wait(`Boolean(document.querySelector('[data-testid="preview-frame-img-a"], [data-testid="preview-frame-img-b"]'))`);
  await sleep(900);
  await screenshot('before-01-editor.png');

  await jsClick('[data-testid="aspect-popup-trigger"]');
  await wait(`Boolean(document.querySelector('[data-testid="aspect-popup"]'))`);
  const popup = await evalJs(cdp, `({
    items: [...document.querySelectorAll('[data-testid="aspect-popup"] [role="menuitemradio"]')].map((el) => ({ id: el.getAttribute('data-aspect-id'), pressed: el.getAttribute('aria-checked'), text: el.textContent.trim() })),
    subtitle: document.querySelector('[data-testid="aspect-popup-subtitle"]')?.textContent,
    previewRatio: getComputedStyle(document.querySelector('[data-testid="aspect-popup-preview-frame"]')).aspectRatio
  })`);
  await screenshot('before-02-aspect-popup.png');

  await jsClick('[data-testid="aspect-popup-item-9-16"]');
  await wait(`fetch('/api/bootstrap').then(r=>r.json()).then(b=>b.project.timeline.sequence.aspect_ratio==='9:16' && b.project.timeline.sequence.width===360 && b.project.timeline.sequence.height===640)`);
  await wait(`(() => {
    const slot = document.querySelector('.preview-layers')?.getAttribute('data-active-slot');
    const img = document.querySelector('[data-testid="preview-frame-img-' + slot + '"]');
    return img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0
      && Math.abs(img.naturalWidth / img.naturalHeight - 360 / 640) < 0.02
      && img.getAttribute('data-frame-aspect') === '9:16';
  })()`);
  await sleep(300);
  const boot1 = await api(base, 'GET', '/api/bootstrap');
  const afterPreview = await fetchPreview(base, 10, path.join(RUN, 'frames', 'after-preview-360x640.png'));
  const uiAfter = await evalJs(cdp, `(() => {
    const slot = document.querySelector('.preview-layers')?.getAttribute('data-active-slot');
    const img = document.querySelector('[data-testid="preview-frame-img-' + slot + '"]');
    const stage = document.querySelector('[data-testid="preview-stage"]');
    return {
      activeSlot: slot,
      badge: document.querySelector('.spec-badges .badge.strong')?.textContent?.trim(),
      triggerGlyph: document.querySelector('[data-testid="aspect-popup-trigger"]')?.textContent?.trim(),
      popupOpen: Boolean(document.querySelector('[data-testid="aspect-popup"]')),
      stageAspect: stage?.getAttribute('data-project-aspect'),
      stageWidth: stage?.getAttribute('data-project-width'),
      stageHeight: stage?.getAttribute('data-project-height'),
      imgNatural: img ? { w: img.naturalWidth, h: img.naturalHeight, frameAspect: img.getAttribute('data-frame-aspect') } : null,
    };
  })()`);
  await screenshot('after-01-editor-9-16.png');

  // Re-open popup after selection to capture the selected 9:16 state.
  await jsClick('[data-testid="aspect-popup-trigger"]');
  await wait(`Boolean(document.querySelector('[data-testid="aspect-popup"]'))`);
  const popupAfter = await evalJs(cdp, `({
    selectedId: [...document.querySelectorAll('[data-testid="aspect-popup"] [role="menuitemradio"]')].find((el) => el.getAttribute('aria-checked') === 'true')?.getAttribute('data-aspect-id'),
    subtitle: document.querySelector('[data-testid="aspect-popup-subtitle"]')?.textContent,
    previewRatio: getComputedStyle(document.querySelector('[data-testid="aspect-popup-preview-frame"]')).aspectRatio
  })`);
  await screenshot('after-01b-aspect-popup-9-16.png');
  await jsClick('[data-testid="aspect-popup-trigger"]');

  // cinema preset quick check then back to 9:16 for save/reopen/export
  await jsClick('[data-testid="aspect-popup-trigger"]');
  await jsClick('[data-testid="aspect-popup-item-21-9"]');
  await wait(`fetch('/api/bootstrap').then(r=>r.json()).then(b=>b.project.timeline.sequence.aspect_ratio==='21:9')`);
  const bootCinema = await api(base, 'GET', '/api/bootstrap');
  const cinemaPreview = await fetchPreview(base, 10, path.join(RUN, 'frames', 'cinema-preview.png'));
  await jsClick('[data-testid="aspect-popup-trigger"]');
  await jsClick('[data-testid="aspect-popup-item-9-16"]');
  await wait(`fetch('/api/bootstrap').then(r=>r.json()).then(b=>b.project.timeline.sequence.aspect_ratio==='9:16')`);
  await sleep(500);

  const saveResp = await api(base, 'POST', '/api/project/save', {});
  const beforeReopen = await api(base, 'GET', '/api/bootstrap');
  const reopen = await api(base, 'POST', '/api/project/reopen_store', {});
  const bootReopen = await api(base, 'GET', '/api/bootstrap');
  const seqReopen = bootReopen.project.timeline.sequence;
  const reopenCheck = {
    saveOk: saveResp.ok, generation: saveResp.generation,
    reopenOk: reopen.ok,
    width: seqReopen.width, height: seqReopen.height, aspect: seqReopen.aspect_ratio,
    hashSame: beforeReopen.hashes.state_hash === bootReopen.hashes.state_hash,
    stateHash: bootReopen.hashes.state_hash,
  };

  // Real UI export modal: defaults follow project aspect/size, then run MP4 export.
  await jsClick('[data-testid="open-export-modal-btn"]');
  await wait(`Boolean(document.querySelector('[data-testid="export-modal"]'))`);
  await sleep(500);
  const exportUi = await evalJs(cdp, `({
    summary: document.querySelector('[data-testid="export-settings-summary"]')?.textContent?.replace(/\\s+/g, ' ').trim(),
    aspectValue: document.querySelector('[data-testid="export-aspect-select"]')?.value,
    options: [...document.querySelectorAll('[data-testid="export-aspect-select"] option')].map((o) => o.value),
  })`);
  await screenshot('after-02-export-modal-9-16.png');
  await jsClick('[data-testid="run-local-render-btn"]');
  await wait(`Boolean(document.querySelector('[data-testid="export-result-card"]'))`, 90000);
  const outPath = await evalJs(cdp, `document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim()`);
  const mp4Dims = ffprobeDims(outPath);
  await screenshot('after-03-export-result.png');

  report.evidence.after = {
    width: boot1.project.timeline.sequence.width,
    height: boot1.project.timeline.sequence.height,
    aspect: boot1.project.timeline.sequence.aspect_ratio,
    preview: afterPreview,
    ui: uiAfter,
    popupBefore: popup,
    popupAfter,
  };
  report.evidence.cinema = {
    width: bootCinema.project.timeline.sequence.width,
    height: bootCinema.project.timeline.sequence.height,
    aspect: bootCinema.project.timeline.sequence.aspect_ratio,
    preview: cinemaPreview,
  };
  report.evidence.saveReopen = reopenCheck;
  report.evidence.export = { ui: exportUi, mp4Path: relHome(outPath), mp4Dims };
  report.checks.popupHasAllPresets = popup.items.length === 6 && popup.items.some((i) => i.id === '9:16');
  report.checks.popupAfterSelectionReflects916 = popupAfter.selectedId === '9:16' && popupAfter.subtitle === '미리보기 360×640';
  report.checks.beforePreview640x360 = beforePreview.width === 640 && beforePreview.height === 360;
  report.checks.projectChangedTo916 = boot1.project.timeline.sequence.width === 360 && boot1.project.timeline.sequence.height === 640 && boot1.project.timeline.sequence.aspect_ratio === '9:16';
  const uiRatio = uiAfter.imgNatural ? uiAfter.imgNatural.w / uiAfter.imgNatural.h : 0;
  report.checks.previewMatchesProject = afterPreview.width === 360 && afterPreview.height === 640
    && Boolean(uiAfter.imgNatural) && Math.abs(uiRatio - 360 / 640) < 0.02
    && uiAfter.imgNatural.frameAspect === '9:16';
  report.checks.uiReflectsAspect = uiAfter.badge?.includes('360×640') && uiAfter.badge?.includes('9:16') && uiAfter.stageAspect === '9:16' && uiAfter.popupOpen === false;
  report.checks.cinemaPreviewMatches = bootCinema.project.timeline.sequence.aspect_ratio === '21:9' && cinemaPreview.width === bootCinema.project.timeline.sequence.width && cinemaPreview.height === bootCinema.project.timeline.sequence.height;
  report.checks.saveReopenKeepsAspect = reopenCheck.saveOk && reopenCheck.reopenOk && reopenCheck.aspect === '9:16' && reopenCheck.width === 360 && reopenCheck.height === 640 && reopenCheck.hashSame;
  report.checks.exportModalFollowsProject = exportUi.aspectValue === '9:16' && exportUi.summary?.includes('360×640') && exportUi.options.length === 6;
  report.checks.mp4ResolutionMatches = mp4Dims.width === 360 && mp4Dims.height === 640;
  report.pass = Object.values(report.checks).every(Boolean);
} finally {
  if (chrome) chrome.kill('SIGKILL');
  server.child.kill('SIGKILL');
}
fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (!report.pass) process.exit(1);
