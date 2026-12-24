import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const FFMPEG = process.env.MONTACUT_FFMPEG_BIN || '/opt/homebrew/bin/ffmpeg';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const AFTER_BIN =
  process.env.MONTACUT_BIN || path.join(ROOT, 'desktop/target/debug/montacut_desktop');
const AFTER_DIST = process.env.MONTACUT_DIST_DIR || path.join(ROOT, 'dist/web');
const BEFORE_BIN =
  process.env.MONTACUT_BASELINE_BIN ||
  path.join(os.homedir(), 'monta-target-clip-fade-handles', 'debug', 'montacut_desktop');
const BEFORE_DIST =
  process.env.MONTACUT_BASELINE_DIST || '/tmp/montacut-baseline-dist';
const RUN = path.join(OUT, 'run');
const MEDIA = path.join(OUT, 'media');
const PROJECT = path.join(OUT, 'project-main.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

fs.rmSync(RUN, { recursive: true, force: true });
fs.mkdirSync(RUN, { recursive: true });
fs.mkdirSync(MEDIA, { recursive: true });

function ensureMediaAndProject() {
  const src = path.join(MEDIA, 'src/source.mp4');
  fs.mkdirSync(path.dirname(src), { recursive: true });
  if (!fs.existsSync(src)) {
    execFileSync(FFMPEG, [
      '-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'color=c=0x3C6EB4:s=320x180:r=30:d=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
      '-af', 'volume=0.3',
      '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', src,
    ]);
  }
  const rt = (num, timebase, rate_den = 1) => ({ num, timebase, rate_den });
  const rng = (s, e, timebase) => ({ start: rt(s, timebase), end: rt(e, timebase) });
  const identityTransform = () => ({
    x_micro: 0, y_micro: 0, scale_x_micro: 1000000, scale_y_micro: 1000000,
    crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
    opacity_micro: 1000000, keyframes: [],
  });
  const asset = {
    asset_id: 'ast_src',
    rel_path: 'src/source.mp4',
    content_sha256: sha256(src),
    media_kind: 'video',
    role: 'drama',
    sub_role: null,
    source_part_id: null,
    pool_status: 'active_valid',
    quarantine_reason: null,
    stream_timebase: 30,
    source_start: rt(0, 30),
    duration: rt(120, 30),
    embedded_audio_present: true,
    proxy_map_ref: null,
    status: 'online',
    rights_note: 'synthetic_multi_mouse_evidence',
  };
  const clip = (id, start, end, srcStart) => ({
    clip_id: id,
    track_id: 'trk_v1',
    asset_id: 'ast_src',
    role_hint: 'drama',
    sub_role_hint: null,
    src_range: rng(srcStart, srcStart + (end - start), 30),
    tl_range: rng(start, end, 30),
    speed: { num: 1, den: 1 },
    speed_approved: false,
    freeze_pad_frames: 0,
    freeze_pad_approved: false,
    enabled: true,
    transform: identityTransform(),
    audio_link: {
      linked_audio_clip_id: null,
      gain_milli_db: 0,
      muted: false,
      l_cut_offset: rt(0, 30),
      audio_tail_range: null,
    },
    sync_parent: { parent_clip_id: null, offset: rt(0, 30) },
    transition_in: null,
    transition_out: null,
    speed_ramp: null,
    origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
  });
  const project = {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'proj_multi_mouse_evidence',
    current_rev: 0,
    audit_seq: 0,
    active_branch_id: null,
    assets: [asset],
    segment_tags: [],
    timeline: {
      overlap_mode: false,
      sequence: {
        sequence_id: 'seq_multi_mouse_evidence',
        name: 'Multi mouse evidence',
        kind: 'mv',
        width: 320,
        height: 180,
        aspect_ratio: '16:9',
        fps: { num: 30, den: 1 },
        audio_sample_rate: 48000,
        color_space: 'bt709',
        target_duration: rt(150, 30),
        origin_binding: null,
        template_version: null,
        output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: true },
      },
      tracks: [
        {
          track_id: 'trk_v1',
          kind: 'video_primary',
          order: 0,
          magnetic_mode: false,
          muted: false,
          solo: false,
          export_enabled: true,
        },
      ],
      clips: [
        clip('clp_a', 0, 30, 0),
        clip('clp_b', 30, 60, 30),
        clip('clp_c', 60, 90, 60),
        clip('clp_d', 90, 120, 90),
      ],
      subtitles: [],
      markers: {
        beat_grid_status: 'MISSING',
        beats: [],
        song_sections: [],
        vocal_sync_anchors: [],
        dialogue_segments: [],
        dialogue_pauses: [],
        reversal_points: [],
      },
    },
    lock_table: [],
    cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
  };
  fs.writeFileSync(PROJECT, JSON.stringify(project, null, 2));
}

ensureMediaAndProject();

function startServer({ bin, distDir, label }) {
  const runDir = path.join(RUN, label);
  for (const d of ['store', 'cache', 'out', 'chrome']) {
    fs.mkdirSync(path.join(runDir, d), { recursive: true });
  }
  const projectPath = path.join(runDir, 'project.json');
  fs.copyFileSync(PROJECT, projectPath);
  return new Promise((resolve, reject) => {
    const child = spawn(
      bin,
      [
        '--headless-server',
        '--project', projectPath,
        '--media-root', MEDIA,
        '--store-dir', path.join(runDir, 'store'),
        '--out-dir', path.join(runDir, 'out'),
        '--cache-dir', path.join(runDir, 'cache'),
        '--dist-dir', distDir,
        '--surface', 'embedded',
      ],
      {
        cwd: ROOT,
        env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}` },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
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

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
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

async function openEditor(server, label) {
  const port = 9700 + Math.floor(Math.random() * 200);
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
      await sleep(120);
    }
    const dbg = await evalJs(`({ href: location.href, text: document.body?.innerText?.slice(0, 600) })`);
    throw new Error(`wait timeout ${expr} ${JSON.stringify(dbg)}`);
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  };
  const clickSel = async (sel, settle = 180) => {
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error(`missing ${sel}`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    if (settle > 0) await sleep(settle);
  };
  const drag = async (x1, y1, x2, y2, steps = 8, settle = 120) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', clickCount: 1 });
    await sleep(50);
    for (let i = 1; i <= steps; i += 1) {
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: x1 + ((x2 - x1) * i) / steps,
        y: y1 + ((y2 - y1) * i) / steps,
        button: 'left',
        buttons: 1,
      });
      await sleep(30);
    }
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', clickCount: 1 });
    if (settle > 0) await sleep(settle);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`);
  if (await evalJs(`!!document.querySelector('[data-testid="language-option-ko"]')`)) {
    await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await sleep(250);
  }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`);
  await sleep(600);
  return { chrome, cdp, evalJs, wait, shot, clickSel, drag };
}

async function captureFrames(env, prefix, count, intervalMs) {
  const frames = [];
  for (let i = 0; i < count; i += 1) {
    const r = await env.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    const file = path.join(RUN, `${prefix}-${String(i).padStart(3, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    frames.push(file);
    const present = await env.evalJs(`!!document.querySelector('[data-testid="multi-mouse-overlay"]')`);
    if (!present && i >= 3) break;
    await sleep(intervalMs);
  }
  return frames;
}

function encodeVideo(frames, outFile) {
  if (frames.length === 0) return;
  const list = path.join(RUN, `${path.basename(outFile)}.txt`);
  const lines = frames.map((f) => `file '${f.replace(/'/g, "'\\''")}'\nduration 0.09`).join('\n');
  fs.writeFileSync(list, `${lines}\nfile '${frames[frames.length - 1].replace(/'/g, "'\\''")}'\n`);
  execFileSync(FFMPEG, [
    '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list,
    '-vf', 'fps=12,pad=ceil(iw/2)*2:ceil(ih/2)*2',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    outFile,
  ]);
}

const results = { before: {}, after: {}, api: {}, checks: {} };

// ---------- BEFORE (baseline main build, no multi-mouse) ----------
const beforeServer = await startServer({ bin: BEFORE_BIN, distDir: BEFORE_DIST, label: 'before' });
const before = await openEditor(beforeServer, 'before');
await before.shot('before-01-initial.png');
await before.clickSel('[data-testid="clip-body-clp_a"]');
await before.clickSel('[data-testid="inspector-tab-effects"]');
await before.clickSel('[data-testid="effect-stack-add"]');
await before.clickSel('[data-testid="effect-stack-apply-all"]', 350);
await before.shot('before-02-effect-all.png');
await before.clickSel('[data-testid="more-menu-btn"]');
await before.shot('before-03-settings.png');
results.before = {
  overlay_present: await before.evalJs(`!!document.querySelector('[data-testid="multi-mouse-overlay"]')`),
  settings_present: await before.evalJs(`!!document.querySelector('[data-testid="multi-mouse-settings"]')`),
  effect_badges: await before.evalJs(`Array.from(document.querySelectorAll('.fx-tag')).map(e => e.textContent.trim())`),
};
before.chrome.kill('SIGTERM');
beforeServer.child.kill('SIGTERM');
await sleep(400);

// ---------- AFTER (feature build) ----------
const afterServer = await startServer({ bin: AFTER_BIN, distDir: AFTER_DIST, label: 'after' });
const after = await openEditor(afterServer, 'after');

// Settings screenshot
await after.clickSel('[data-testid="more-menu-btn"]');
await after.shot('after-01-settings.png');
results.after.settings = await after.evalJs(`(() => {
  const q = (id) => document.querySelector('[data-testid="' + id + '"]');
  return {
    present: !!q('multi-mouse-settings'),
    enabled: q('multi-mouse-enabled-toggle')?.checked ?? null,
    ai: q('multi-mouse-ai-toggle')?.checked ?? null,
    batch: q('multi-mouse-batch-toggle')?.checked ?? null,
    speed: q('multi-mouse-speed')?.value ?? null,
    cursor_count: q('multi-mouse-cursor-count')?.value ?? null,
  };
})()`);
await after.clickSel('[data-testid="more-menu-btn"]', 120);

// Batch "apply effect to all clips": 4 real cursors linked to 4 clips
await after.clickSel('[data-testid="clip-body-clp_a"]');
await after.clickSel('[data-testid="inspector-tab-effects"]');
await after.clickSel('[data-testid="effect-stack-add"]', 250);
await after.clickSel('[data-testid="effect-stack-apply-all"]', 0);
await sleep(70);
await after.shot('after-02-overlay-batch-effect.png');
results.after.batch_effect = await after.evalJs(`(() => {
  const o = document.querySelector('[data-testid="multi-mouse-overlay"]');
  if (!o) return { present: false };
  return {
    present: true,
    cursors: o.getAttribute('data-cursor-count'),
    actions: o.getAttribute('data-action-count'),
    category: o.getAttribute('data-category'),
    duration_ms: o.getAttribute('data-duration-ms'),
    cursor_nodes: document.querySelectorAll('[data-testid^="multi-mouse-cursor-"]').length,
    action_nodes: Array.from(document.querySelectorAll('[data-testid^="multi-mouse-action-"]')).map(e => ({
      kind: e.getAttribute('data-kind'),
      clip: e.getAttribute('data-clip-id'),
    })),
  };
})()`);
await sleep(700);
results.after.overlay_cleared_after_completion = !(await after.evalJs(
  `!!document.querySelector('[data-testid="multi-mouse-overlay"]')`
));

// Speed control: slow to 0.5x via settings UI and record action video
await after.clickSel('[data-testid="more-menu-btn"]');
await after.evalJs(`(() => {
  const el = document.querySelector('[data-testid="multi-mouse-speed"]');
  el.value = '0.5';
  el.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await sleep(120);
await after.clickSel('[data-testid="more-menu-btn"]', 100);
await after.clickSel('[data-testid="effect-stack-apply-all"]', 0);
const effectFrames = await captureFrames(after, 'effect-video', 16, 55);
encodeVideo(effectFrames, path.join(OUT, 'action-effect.mp4'));
results.after.speed_video_frames = effectFrames.length;
await sleep(700);

// Skip button: effect ends immediately on user request
await after.clickSel('[data-testid="effect-stack-apply-all"]', 0);
await sleep(55);
const beforeSkip = await after.evalJs(`!!document.querySelector('[data-testid="multi-mouse-overlay"]')`);
await after.evalJs(`document.querySelector('[data-testid="multi-mouse-skip-btn"]')?.click()`);
await sleep(40);
const afterSkip = await after.evalJs(`!!document.querySelector('[data-testid="multi-mouse-overlay"]')`);
results.after.skip = { before: beforeSkip, after: afterSkip };
await after.shot('after-03-skipped.png');

// Off switch: no overlay when master toggle is off
await after.clickSel('[data-testid="more-menu-btn"]');
await after.evalJs(`document.querySelector('[data-testid="multi-mouse-enabled-toggle"]')?.click()`);
await sleep(100);
await after.clickSel('[data-testid="more-menu-btn"]', 100);
await after.clickSel('[data-testid="effect-stack-apply-all"]', 0);
await sleep(120);
results.after.disabled = {
  overlay_present: await after.evalJs(`!!document.querySelector('[data-testid="multi-mouse-overlay"]')`),
};
await after.shot('after-04-disabled.png');
await after.clickSel('[data-testid="more-menu-btn"]');
await after.evalJs(`document.querySelector('[data-testid="multi-mouse-enabled-toggle"]')?.click()`);
await after.evalJs(`(() => {
  const el = document.querySelector('[data-testid="multi-mouse-speed"]');
  el.value = '1';
  el.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await sleep(100);
await after.clickSel('[data-testid="more-menu-btn"]', 100);

// Multi-select move: marquee-select 4 clips, then drag them together -> 4 simultaneous cursors
const lane = await after.evalJs(`(() => {
  const el = document.querySelector('.tl-row[data-track-id="trk_v1"] .track-lane');
  const r = el.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
})()`);
await after.drag(lane.right - 12, lane.top + 1, lane.left + 6, lane.bottom - 4, 8, 220);
results.after.marquee_selected = await after.evalJs(
  `document.querySelector('[data-testid="status-selected-count"]')?.getAttribute('data-count')`
);
const clipA = await after.evalJs(`(() => {
  const el = document.querySelector('[data-testid="clip-body-clp_a"]');
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`);
await after.drag(clipA.x, clipA.y, clipA.x + 24, clipA.y, 6, 0);
await sleep(70);
await after.shot('after-05-overlay-multiselect-move.png');
results.after.multi_move = await after.evalJs(`(() => {
  const o = document.querySelector('[data-testid="multi-mouse-overlay"]');
  if (!o) return { present: false };
  return {
    present: true,
    cursors: o.getAttribute('data-cursor-count'),
    actions: o.getAttribute('data-action-count'),
    category: o.getAttribute('data-category'),
    action_nodes: Array.from(document.querySelectorAll('[data-testid^="multi-mouse-action-"]')).map(e => ({
      kind: e.getAttribute('data-kind'),
      clip: e.getAttribute('data-clip-id'),
    })),
  };
})()`);
await sleep(500);

// Record multi-select move video too (drag again)
const clipA2 = await after.evalJs(`(() => {
  const el = document.querySelector('[data-testid="clip-body-clp_a"]');
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`);
await after.clickSel('[data-testid="more-menu-btn"]');
await after.evalJs(`(() => {
  const el = document.querySelector('[data-testid="multi-mouse-speed"]');
  el.value = '0.5';
  el.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await sleep(80);
await after.clickSel('[data-testid="more-menu-btn"]', 80);
await after.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: clipA2.x, y: clipA2.y, button: 'left', clickCount: 1 });
await sleep(50);
for (let i = 1; i <= 6; i += 1) {
  await after.cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: clipA2.x + 4 * i,
    y: clipA2.y,
    button: 'left',
    buttons: 1,
  });
  await sleep(25);
}
await after.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: clipA2.x + 24, y: clipA2.y, button: 'left', clickCount: 1 });
const moveFrames = await captureFrames(after, 'move-video', 16, 55);
encodeVideo(moveFrames, path.join(OUT, 'action-move.mp4'));
results.after.move_video_frames = moveFrames.length;

// ---------- API/recipe option verification ----------
const selectionResp = await api(afterServer.base, 'POST', '/api/selection/edit', {
  operations: [{ op: 'move', clip_ids: ['clp_a', 'clp_b'], delta_frames: 4 }],
  selected_clip_ids: ['clp_a', 'clp_b'],
  multi_mouse: { enabled: true, speed: 1.5, cursor_count: 3, show_trail: true },
});
const effectsResp = await api(afterServer.base, 'POST', '/api/effects/copy', {
  source_clip_id: 'clp_a',
  target_clip_ids: [],
  mode: 'append',
  multi_mouse: { enabled: true, speed: 1, cursor_count: 4 },
});
const rangeResp = await api(afterServer.base, 'POST', '/api/range/edit', {
  range: { start_frame: 0, end_frame: 150 },
  operations: [{ op: 'batch', style: '필름', style_strength: 0.7 }],
  multi_mouse: { enabled: true, speed: 2, cursor_count: 2 },
});
results.api = {
  selection: {
    enabled: selectionResp.multi_mouse?.enabled,
    speed: selectionResp.multi_mouse?.speed,
    cursor_count: selectionResp.multi_mouse?.cursor_count,
    actions: selectionResp.multi_mouse?.actions?.map((a) => ({ kind: a.kind, clip_id: a.clip_id })),
  },
  effects: {
    enabled: effectsResp.multi_mouse?.enabled,
    cursor_count: effectsResp.multi_mouse?.cursor_count,
    action_count: effectsResp.multi_mouse?.actions?.length ?? 0,
    kinds: [...new Set((effectsResp.multi_mouse?.actions ?? []).map((a) => a.kind))],
  },
  range: {
    enabled: rangeResp.multi_mouse?.enabled,
    speed: rangeResp.multi_mouse?.speed,
    cursor_count: rangeResp.multi_mouse?.cursor_count,
    action_count: rangeResp.multi_mouse?.actions?.length ?? 0,
    kinds: [...new Set((rangeResp.multi_mouse?.actions ?? []).map((a) => a.kind))],
  },
};

results.checks = {
  before_no_overlay: results.before.overlay_present === false,
  before_no_settings: results.before.settings_present === false,
  after_settings_present: results.after.settings.present === true,
  batch_overlay_4_cursors: results.after.batch_effect.present === true &&
    Number(results.after.batch_effect.cursors) === 4 &&
    results.after.batch_effect.cursor_nodes === 4,
  batch_actions_linked_to_clips:
    results.after.batch_effect.action_nodes?.length >= 4 &&
    results.after.batch_effect.action_nodes.every((a) => a.kind === 'effect' && a.clip),
  overlay_clears_after_completion: results.after.overlay_cleared_after_completion === true,
  skip_immediate: results.after.skip.before === true && results.after.skip.after === false,
  off_switch_suppresses: results.after.disabled.overlay_present === false,
  marquee_selected_all_4: results.after.marquee_selected === '4',
  multiselect_move_4_cursors: results.after.multi_move.present === true &&
    Number(results.after.multi_move.cursors) === 4 &&
    results.after.multi_move.action_nodes?.length >= 4 &&
    results.after.multi_move.action_nodes.every((a) => a.kind === 'move' && a.clip),
  api_selection_option: results.api.selection.enabled === true &&
    results.api.selection.speed === 1.5 &&
    results.api.selection.cursor_count === 3 &&
    results.api.selection.actions?.length >= 2 &&
    results.api.selection.actions.every((a) => a.kind === 'move'),
  api_effects_option: results.api.effects.enabled === true &&
    results.api.effects.action_count >= 4 &&
    results.api.effects.kinds.length === 1 && results.api.effects.kinds[0] === 'effect',
  api_range_option: results.api.range.enabled === true &&
    results.api.range.speed === 2 &&
    results.api.range.action_count >= 4 &&
    results.api.range.kinds.length === 1 && results.api.range.kinds[0] === 'effect',
};

fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
const failed = Object.entries(results.checks).filter(([, ok]) => !ok).map(([k]) => k);
after.chrome.kill('SIGTERM');
afterServer.child.kill('SIGTERM');
if (failed.length > 0) {
  console.error('FAILED CHECKS:', failed.join(', '));
  process.exit(1);
}
console.log('ALL CHECKS PASS', Object.keys(results.checks).length);
