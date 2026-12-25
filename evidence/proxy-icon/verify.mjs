import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const MODE = process.argv[2] === 'before' ? 'before' : 'after';
const DIST = process.env.PROXY_ICON_DIST || path.join(ROOT, 'dist/web');
const BIN = process.env.MONTACUT_BIN || '/Volumes/montacut-vol/cargo-target/debug/montacut_desktop';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const RUN = path.join(OUT, 'run');
const MEDIA = path.join(RUN, 'media');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const relHome = (p) => (p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : p);

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['media/src', 'cache', 'out', 'store', 'chrome']) fs.mkdirSync(path.join(RUN, d), { recursive: true });

// Synthetic media only: a short clip (proxy ready) + a long clip (proxy generating during capture).
const shortFile = path.join(MEDIA, 'src', 'short.mp4');
const longFile = path.join(MEDIA, 'src', 'long.mp4');
execFileSync(FFMPEG, [
  '-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=3',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', shortFile,
]);
execFileSync(FFMPEG, [
  '-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=90',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', longFile,
]);

const rt = (num, timebase) => ({ num, timebase, rate_den: 1 });
const rng = (s, e, timebase) => ({ start: rt(s, timebase), end: rt(e, timebase) });
const asset = (id, relPath, file, durationFrames) => ({
  asset_id: id, rel_path: relPath, content_sha256: sha256File(file), media_kind: 'video', role: 'drama',
  sub_role: null, source_part_id: null, pool_status: 'active_valid', quarantine_reason: null,
  stream_timebase: 30, source_start: rt(0, 30), duration: rt(durationFrames, 30), embedded_audio_present: false,
  proxy_map_ref: null, status: 'online', rights_note: 'synthetic',
});
const clip = (id, assetId, start, end) => ({
  clip_id: id, track_id: 'trk_v1', asset_id: assetId, role_hint: 'drama', sub_role_hint: null,
  src_range: rng(0, end - start, 30), tl_range: rng(start, end, 30), speed: { num: 1, den: 1 }, speed_approved: false,
  freeze_pad_frames: 0, freeze_pad_approved: false, enabled: true,
  transform: { x_micro: 0, y_micro: 0, scale_x_micro: 1000000, scale_y_micro: 1000000,
    crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 }, opacity_micro: 1000000, keyframes: [] },
  audio_link: { linked_audio_clip_id: null, gain_milli_db: 0, muted: false, l_cut_offset: rt(0, 30), audio_tail_range: null },
  sync_parent: { parent_clip_id: null, offset: rt(0, 30) }, transition_in: null, transition_out: null, speed_ramp: null,
  origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
});
const project = {
  schema_version: 'montacut-ir/0.2.1', project_id: 'proj_proxy_icon_evidence', current_rev: 0, audit_seq: 0,
  active_branch_id: null,
  assets: [
    asset('ast_short', 'src/short.mp4', shortFile, 90),
    asset('ast_long', 'src/long.mp4', longFile, 2700),
  ],
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_proxy_icon', name: 'Proxy icon evidence', kind: 'mv', width: 1920, height: 1080,
      aspect_ratio: '16:9', fps: { num: 30, den: 1 }, audio_sample_rate: 48000, color_space: 'bt709',
      target_duration: rt(2790, 30), origin_binding: null, template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: true },
    },
    tracks: [{ track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, solo: false, export_enabled: true }],
    clips: [clip('clp_short', 'ast_short', 0, 90), clip('clp_long', 'ast_long', 90, 2790)],
    subtitles: [],
    markers: { beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [], dialogue_segments: [], dialogue_pauses: [], reversal_points: [] },
  },
  lock_table: [], cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};
fs.writeFileSync(path.join(RUN, 'project.json'), JSON.stringify(project, null, 2));
// Manual generation keeps the long clip in 'generating' long enough for the capture.
fs.writeFileSync(path.join(RUN, 'cache', 'proxy_settings.json'), JSON.stringify({
  auto_generate: false, resolution: '540p', generate_timing: 'manual', cache_dir: '', cache_limit_mb: 4096,
}));

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(BIN, [
      '--headless-server', '--project', path.join(RUN, 'project.json'), '--media-root', MEDIA,
      '--cache-dir', path.join(RUN, 'cache'), '--out-dir', path.join(RUN, 'out'),
      '--store-dir', path.join(RUN, 'store'), '--dist-dir', DIST,
    ], {
      cwd: ROOT,
      env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}`, MONTACUT_FFMPEG_BIN: FFMPEG, MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe' },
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
  mode: MODE,
  generatedAt: new Date().toISOString(),
  binary: relHome(BIN), binarySha256: sha256File(BIN),
  distIndexSha256: sha256File(path.join(DIST, 'index.html')),
  viewport: { width: 1480, height: 920 },
  checks: {}, evidence: {},
};
const server = await startServer();
let chrome;
try {
  const base = server.base;
  // Make one proxy ready, then leave the long clip generating during captures.
  await api(base, 'POST', '/api/proxy/generate', { asset_ids: ['ast_short'] });
  for (let i = 0; i < 120; i++) {
    const st = await api(base, 'GET', '/api/proxy/status');
    const short = st.assets.find((a) => a.asset_id === 'ast_short');
    if (short?.status === 'done') break;
    await sleep(150);
  }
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
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expr, ms = 30000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await evalJs(expr)) return true; await sleep(150); }
    const dbg = await evalJs(`({ href: location.href, text: document.body?.innerText?.slice(0, 500) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const screenshot = async (name, clip = null) => {
    const params = { format: 'png' };
    if (clip) params.clip = { ...clip, scale: 1 };
    const r = await cdp.send('Page.captureScreenshot', params);
    const file = path.join(OUT, `${MODE}-${name}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    return path.basename(file);
  };
  const clickSelector = async (selector) => {
    const box = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!box) throw new Error('missing selector ' + selector);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
    return box;
  };
  const rightClickSelector = async (selector) => {
    const box = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
      return { x, y };
    })()`);
    if (!box) throw new Error('missing selector ' + selector);
    return box;
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-select-screen"]')) || Boolean(document.querySelector('[data-testid="montacut-editor-shell"]'))`);
  if (await evalJs(`Boolean(document.querySelector('[data-testid="language-select-screen"]'))`)) {
    await clickSelector('[data-testid="language-option-ko"]');
  }
  await wait(`Boolean(document.querySelector('[data-testid="montacut-editor-shell"]'))`);
  await wait(`document.querySelectorAll('[data-testid="asset-card"]').length >= 2`);
  await sleep(500);

  // Start long proxy generation; wait for UI to reflect generating state.
  await api(base, 'POST', '/api/proxy/generate', { asset_ids: ['ast_long'] });
  if (MODE === 'after') {
    await wait(`document.querySelector('[data-testid="asset-card"][data-asset-id="ast_long"] [data-testid="asset-proxy-status"]')?.getAttribute('data-proxy-state') === 'generating'`, 10000);
  } else {
    await wait(`document.querySelector('[data-testid="asset-card"][data-asset-id="ast_long"] [data-testid="asset-proxy-status"]')?.textContent?.includes('프록시')`, 10000);
  }
  report.evidence.proxyStatesAtCapture = await api(base, 'GET', '/api/proxy/status').then((s) => s.assets.map((a) => ({ asset_id: a.asset_id, status: a.status, progress: a.progress })));
  report.evidence.shot01 = await screenshot('01-editor-proxy-states');
  report.evidence.assetStatus = await evalJs(`[...document.querySelectorAll('[data-testid="asset-proxy-status"]')].map((el) => ({ text: el.textContent.trim(), state: el.getAttribute('data-proxy-state'), title: el.getAttribute('title'), svg: Boolean(el.querySelector('svg')) }))`);

  // Select the short clip so the bottom status bar shows its proxy state.
  await clickSelector('[data-testid="clip-body-clp_short"]');
  await sleep(350);
  if (MODE === 'after') {
    await wait(`document.querySelector('[data-testid="status-proxy-icon"]')?.getAttribute('data-proxy-state') === 'proxy'`, 5000);
  }
  report.evidence.shot02 = await screenshot('02-selected-statusbar');
  report.evidence.statusBarProxy = await evalJs(`(() => { const el = document.querySelector('[data-testid="status-proxy-icon"]'); return el ? { state: el.getAttribute('data-proxy-state'), title: el.getAttribute('title'), aria: el.getAttribute('aria-label'), svg: Boolean(el.querySelector('svg')) } : null; })()`);

  // File menu.
  await clickSelector('[data-testid="file-menu-btn"]');
  await wait(`Boolean(document.querySelector('[data-testid="file-menu"]'))`);
  report.evidence.shot03 = await screenshot('03-file-menu');
  report.evidence.fileMenu = await evalJs(`(() => { const menu = document.querySelector('[data-testid="file-menu"]'); return menu ? [...menu.querySelectorAll('button')].map((b) => ({ text: b.textContent.replace(/\\s+/g, ' ').trim(), title: b.getAttribute('title'), svg: Boolean(b.querySelector('svg')) })) : []; })()`);
  await clickSelector('[data-testid="file-menu-btn"]');
  await sleep(150);

  // More menu.
  await clickSelector('[data-testid="more-menu-btn"]');
  await wait(`Boolean(document.querySelector('[data-testid="more-menu"]'))`);
  report.evidence.shot04 = await screenshot('04-more-menu');
  report.evidence.moreMenu = await evalJs(`(() => { const menu = document.querySelector('[data-testid="more-menu"]'); return menu ? [...menu.querySelectorAll(':scope > button')].map((b) => ({ text: b.textContent.replace(/\\s+/g, ' ').trim(), title: b.getAttribute('title'), svg: Boolean(b.querySelector('svg')), shortcut: b.querySelector('.menu-shortcut')?.textContent?.trim() ?? null })) : []; })()`);
  await clickSelector('[data-testid="more-menu-btn"]');
  await sleep(150);

  // Range drag on the first track rail -> status bar range toolbar.
  const rail = await evalJs(`(() => { const el = document.querySelector('[data-testid="range-rail-trk_v1"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width }; })()`);
  if (rail) {
    const x1 = rail.x + rail.w * 0.08;
    const x2 = rail.x + rail.w * 0.35;
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: rail.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x2, y: rail.y, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: rail.y, button: 'left', clickCount: 1 });
    await sleep(350);
  }
  report.evidence.shot05 = await screenshot('05-range-toolbar');
  report.evidence.rangeToolbar = await evalJs(`(() => { const bar = document.querySelector('[data-testid="range-toolbar"]'); return bar ? { active: bar.getAttribute('data-active'), buttons: [...bar.querySelectorAll('button')].map((b) => ({ testid: b.getAttribute('data-testid'), text: b.textContent.trim(), title: b.getAttribute('title'), svg: Boolean(b.querySelector('svg')) })) } : null; })()`);
  await evalJs(`document.querySelector('[data-testid="range-clear-btn"]')?.click()`);
  await sleep(250);

  // Viewer controls crop.
  const viewerBox = await evalJs(`(() => { const el = document.querySelector('.viewer-topbar'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.max(0, r.x - 4), y: Math.max(0, r.y - 4), width: r.width + 8, height: r.height + 8 }; })()`);
  report.evidence.shot06 = await screenshot('06-viewer-controls', viewerBox);
  report.evidence.viewerControls = await evalJs(`(() => { const q = (s) => document.querySelector(s); const info = (s) => { const el = q(s); return el ? { text: el.textContent.replace(/\\s+/g, ' ').trim(), title: el.getAttribute('title'), aria: el.getAttribute('aria-label'), svg: Boolean(el.querySelector('svg')), pressed: el.getAttribute('aria-pressed') } : null; }; return { split: info('[data-testid="preview-split-toggle"]'), safe: info('[data-testid="preview-overlay-safe"]'), tc: info('[data-testid="preview-overlay-tc"]'), sub: info('[data-testid="preview-overlay-sub"]'), vis: info('[data-testid="preview-overlay-visualizer"]') }; })()`);

  // Proxy settings modal.
  await clickSelector('[data-testid="open-proxy-settings-btn"]');
  await wait(`Boolean(document.querySelector('[data-testid="proxy-settings-modal"]'))`);
  await sleep(500);
  report.evidence.shot07 = await screenshot('07-proxy-modal');
  report.evidence.proxyModal = await evalJs(`(() => { const m = document.querySelector('[data-testid="proxy-settings-modal"]'); return m ? { icons: m.querySelectorAll('svg').length, assetIcons: [...m.querySelectorAll('.asset-status-row .proxy-modal-icon')].map((el) => ({ state: el.getAttribute('data-proxy-state'), title: el.getAttribute('title'), svg: Boolean(el.querySelector('svg')) })) } : null; })()`);
  await evalJs(`document.querySelector('[data-testid="proxy-settings-modal"] button[aria-label="프록시 설정 닫기"]')?.click()`);
  await sleep(250);

  // Timeline context menu.
  await rightClickSelector('[data-testid="clip-body-clp_short"]');
  await sleep(250);
  report.evidence.shot08 = await screenshot('08-timeline-context-menu');
  report.evidence.timelineMenu = await evalJs(`(() => { const menu = document.querySelector('[data-testid="timeline-context-menu"]'); return menu ? [...menu.querySelectorAll('button')].map((b) => ({ text: b.textContent.replace(/\\s+/g, ' ').trim(), title: b.getAttribute('title'), svg: Boolean(b.querySelector('svg')) })) : []; })()`);
  await evalJs(`document.querySelector('.timeline-shell')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))`);

  // Structural checks (after only).
  if (MODE === 'after') {
    const checks = {
      assetProxyIcons: report.evidence.assetStatus.length >= 2 && report.evidence.assetStatus.every((a) => a.svg && a.title) && report.evidence.assetStatus.some((a) => a.state === 'proxy') && report.evidence.assetStatus.some((a) => a.state === 'generating'),
      statusBarProxyIcon: Boolean(report.evidence.statusBarProxy?.svg && report.evidence.statusBarProxy?.title && report.evidence.statusBarProxy?.state === 'proxy'),
      topProxyTriggerIcon: await evalJs(`(() => { const b = document.querySelector('[data-testid="open-proxy-settings-btn"]'); return Boolean(b && b.querySelector('svg') && b.getAttribute('title')); })()`),
      fileMenuIcons: report.evidence.fileMenu.length >= 3 && report.evidence.fileMenu.every((i) => i.svg && i.title),
      moreMenuIcons: report.evidence.moreMenu.length >= 8 && report.evidence.moreMenu.every((i) => i.svg && i.title),
      moreMenuShortcuts: report.evidence.moreMenu.some((i) => i.shortcut),
      rangeToolbarIcons: Boolean(report.evidence.rangeToolbar?.active === 'true' && report.evidence.rangeToolbar.buttons.length >= 8 && report.evidence.rangeToolbar.buttons.every((b) => b.svg && b.title && b.text === '')),
      viewerSplitIcon: Boolean(report.evidence.viewerControls.split?.svg && report.evidence.viewerControls.split?.title?.includes('Shift+\\') && report.evidence.viewerControls.split?.text === ''),
      viewerOverlayIcons: ['safe', 'tc', 'sub', 'vis'].every((k) => report.evidence.viewerControls[k]?.svg && report.evidence.viewerControls[k]?.title && report.evidence.viewerControls[k]?.text === ''),
      proxyModalIcons: Boolean(report.evidence.proxyModal?.assetIcons?.length >= 2 && report.evidence.proxyModal.assetIcons.every((i) => i.svg && i.title)),
      timelineMenuIcons: report.evidence.timelineMenu.length >= 6 && report.evidence.timelineMenu.every((i) => i.svg && i.title),
    };
    report.checks = checks;
  }
  report.evidence.noHorizontalOverflow = await evalJs(`document.documentElement.scrollWidth <= window.innerWidth + 1`);
  const outFile = path.join(OUT, MODE === 'before' ? 'before.json' : 'verify.json');
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ mode: MODE, checks: report.checks, out: outFile, evidence: report.evidence }, null, 2));
} finally {
  try { chrome?.kill('SIGTERM'); } catch {}
  try { server.child.kill('SIGTERM'); } catch {}
}
