import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const MODE = process.argv[2] === 'before' ? 'before' : 'after';
const DIST = process.env.MEDIA_TABS_DIST || (MODE === 'before'
  ? path.join(os.homedir(), 'montacut-publish', 'dist', 'web')
  : path.join(ROOT, 'dist', 'web'));
const BIN = process.env.MONTACUT_BIN || (MODE === 'before'
  ? '/Volumes/montacut-vol/cargo-target/debug/montacut_desktop'
  : path.join(os.homedir(), '.build-cache', 'montacut-cargo-target', 'debug', 'montacut_desktop'));
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const RUN = path.join(OUT, 'run');
const MEDIA = path.join(RUN, 'media');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const relHome = (p) => (p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : p);

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['media/src', 'cache', 'out', 'store', 'chrome']) fs.mkdirSync(path.join(RUN, d), { recursive: true });

const clipFile = path.join(MEDIA, 'src', 'sample.mp4');
execFileSync(FFMPEG, [
  '-y', '-v', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=3',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-shortest', clipFile,
]);

const rt = (num, timebase) => ({ num, timebase, rate_den: 1 });
const rng = (s, e, timebase) => ({ start: rt(s, timebase), end: rt(e, timebase) });
const project = {
  schema_version: 'montacut-ir/0.2.1', project_id: 'proj_media_tabs_text', current_rev: 0, audit_seq: 0,
  active_branch_id: null,
  assets: [{
    asset_id: 'ast_sample', rel_path: 'src/sample.mp4', content_sha256: sha256File(clipFile),
    media_kind: 'video', role: 'drama', sub_role: null, source_part_id: null,
    pool_status: 'active_valid', quarantine_reason: null, stream_timebase: 30,
    source_start: rt(0, 30), duration: rt(90, 30), embedded_audio_present: true,
    proxy_map_ref: null, status: 'online', rights_note: 'synthetic',
  }],
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_media_tabs_text', name: 'Media tabs text evidence', kind: 'mv',
      width: 1280, height: 720, aspect_ratio: '16:9', fps: { num: 30, den: 1 },
      audio_sample_rate: 48000, color_space: 'bt709', target_duration: rt(90, 30),
      origin_binding: null, template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio'], embedded_audio_allowed: true },
    },
    tracks: [
      { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, solo: false, export_enabled: true },
      { track_id: 'trk_sub', kind: 'subtitle', order: 1, magnetic_mode: false, muted: false, solo: false, export_enabled: true },
    ],
    clips: [{
      clip_id: 'clp_sample', track_id: 'trk_v1', asset_id: 'ast_sample', role_hint: 'drama', sub_role_hint: null,
      src_range: rng(0, 90, 30), tl_range: rng(0, 90, 30), speed: { num: 1, den: 1 }, speed_approved: false,
      freeze_pad_frames: 0, freeze_pad_approved: false, enabled: true,
      transform: {
        x_micro: 0, y_micro: 0, scale_x_micro: 1000000, scale_y_micro: 1000000,
        crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
        opacity_micro: 1000000, keyframes: [],
      },
      audio_link: { linked_audio_clip_id: null, gain_milli_db: 0, muted: false, l_cut_offset: rt(0, 30), audio_tail_range: null },
      sync_parent: { parent_clip_id: null, offset: rt(0, 30) },
      transition_in: null, transition_out: null, speed_ramp: null,
      origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
    }],
    subtitles: [],
    markers: { beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [], dialogue_segments: [], dialogue_pauses: [], reversal_points: [] },
  },
  lock_table: [], cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};
fs.writeFileSync(path.join(RUN, 'project.json'), JSON.stringify(project, null, 2));

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(BIN, [
      '--headless-server', '--project', path.join(RUN, 'project.json'), '--media-root', MEDIA,
      '--cache-dir', path.join(RUN, 'cache'), '--out-dir', path.join(RUN, 'out'),
      '--store-dir', path.join(RUN, 'store'), '--dist-dir', DIST,
    ], {
      cwd: ROOT,
      env: {
        ...process.env,
        PATH: `/opt/homebrew/bin:${process.env.PATH || ''}`,
        MONTACUT_FFMPEG_BIN: FFMPEG,
        MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
      },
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
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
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
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
      }
    };
  }
  async send(method, params = {}) {
    await this.ready; const id = ++this.id;
    return await new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

function rawRgb(file, extra = []) {
  const r = spawnSync(FFMPEG, [
    '-v', 'error', ...extra, '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ], { maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg raw extract failed: ${r.stderr}`);
  return r.stdout;
}
function analyzeYellow(rgb, width, height) {
  let count = 0; let sumY = 0; let sumR = 0; let sumG = 0; let sumB = 0;
  for (let i = 0, px = 0; i + 2 < rgb.length; i += 3, px += 1) {
    const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
    if (r > 170 && g > 120 && b < 120 && r > b + 90) {
      count += 1;
      sumY += Math.floor(px / width);
      sumR += r; sumG += g; sumB += b;
    }
  }
  return {
    yellowPixels: count,
    meanY: count ? Math.round((sumY / count) * 10) / 10 : null,
    meanColor: count ? [Math.round(sumR / count), Math.round(sumG / count), Math.round(sumB / count)] : null,
    upperHalf: count ? sumY / count < height / 2 : false,
  };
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
  const port = 9940 + Math.floor(Math.random() * 60);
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
    const box = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!box) throw new Error('missing selector ' + selector);
    await sleep(80);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
    return box;
  };
  const setValue = async (selector, value) => {
    await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('missing ' + ${JSON.stringify(selector)});
      const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      setter ? setter.call(el, ${JSON.stringify(value)}) : (el.value = ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  };

  await wait(`Boolean(document.querySelector('[data-testid="language-select-screen"]')) || Boolean(document.querySelector('[data-testid="montacut-editor-shell"]'))`);
  if (await evalJs(`Boolean(document.querySelector('[data-testid="language-select-screen"]'))`)) {
    await clickSelector('[data-testid="language-option-ko"]');
  }
  await wait(`Boolean(document.querySelector('[data-testid="montacut-editor-shell"]'))`);
  await wait(`document.querySelectorAll('[data-testid="asset-card"]').length >= 1`);
  await sleep(600);
  report.evidence.shot01 = await screenshot('01-editor-media-tab');
  report.evidence.beforeTabsPresent = await evalJs(`Boolean(document.querySelector('[data-testid="media-bin-tabs"]'))`);

  if (MODE === 'after') {
    const checks = {};
    await wait(`Boolean(document.querySelector('[data-testid="media-bin-tab-text"]'))`);
    checks.mediaBinTabsVisible = await evalJs(`(() => {
      const tabs = [...document.querySelectorAll('[data-testid="media-bin-tabs"] [role="tab"]')].map((t) => t.textContent.trim());
      return tabs.includes('미디어') && tabs.includes('텍스트');
    })()`);
    await clickSelector('[data-testid="media-bin-tab-text"]');
    await wait(`Boolean(document.querySelector('[data-testid="media-bin-text-panel"]'))`);
    const presets = await evalJs(`[...document.querySelectorAll('[data-testid^="text-clip-preset-"]')].map((el) => ({
      id: el.getAttribute('data-preset-id'), label: el.querySelector('.text-preset-meta strong')?.textContent?.trim(), sample: el.querySelector('.text-preset-sample')?.textContent?.trim()
    }))`);
    report.evidence.presets = presets;
    checks.textPresets = presets.length >= 6 && ['big_title', 'title', 'subtitle', 'lyric', 'lower_third', 'caption'].every((id) => presets.some((p) => p.id === id));
    report.evidence.shot02 = await screenshot('02-text-presets');

    // Click the big title preset -> adds a styled subtitle clip and opens inspector controls.
    await clickSelector('[data-testid="text-clip-preset-big_title"]');
    await wait(`Boolean(document.querySelector('[data-testid="text-clip-style-controls"]'))`, 15000);
    await sleep(400);
    const boot1 = await api(base, 'GET', '/api/bootstrap');
    const sub1 = boot1.project.timeline.subtitles[0];
    report.evidence.addedSubtitle = sub1;
    checks.presetAddsTextClip = boot1.project.timeline.subtitles.length === 1
      && sub1.style?.preset === 'big_title'
      && sub1.style?.position === 'middle_center'
      && sub1.text === '우리의 순간';
    report.evidence.shot03 = await screenshot('03-text-added-inspector');

    // Edit content/font/size/color/position in the Inspector and apply.
    await setValue('[data-testid="text-clip-textarea"]', '수정된 큰 타이틀');
    await setValue('[data-testid="text-clip-font-select"]', 'AppleMyungjo');
    await setValue('[data-testid="text-clip-size-input"]', '96');
    await setValue('[data-testid="text-clip-color-input"]', '#ffcc00');
    await setValue('[data-testid="text-clip-position-select"]', 'top_center');
    await clickSelector('[data-testid="text-clip-apply-btn"]');
    for (let i = 0; i < 80; i++) {
      const b = await api(base, 'GET', '/api/bootstrap');
      const s = b.project.timeline.subtitles[0];
      if (s?.text === '수정된 큰 타이틀' && s?.style?.color === '#ffcc00') break;
      await sleep(150);
    }
    const boot2 = await api(base, 'GET', '/api/bootstrap');
    const sub2 = boot2.project.timeline.subtitles[0];
    report.evidence.editedSubtitle = sub2;
    checks.inspectorEditsPersist = sub2.text === '수정된 큰 타이틀'
      && sub2.style?.font_family === 'AppleMyungjo'
      && sub2.style?.font_size_px === 96
      && sub2.style?.color === '#ffcc00'
      && sub2.style?.position === 'top_center';
    await sleep(600);
    report.evidence.shot04 = await screenshot('04-inspector-edited-preview');

    // Preview frame PNG directly from the preview endpoint.
    const previewUrl = `${base}/api/preview/frame.png?timeline_frame=30&show_safe_area=false&show_timecode=false&show_subtitles=true&branch=&rev=${encodeURIComponent(String(boot2.project.current_rev))}`;
    const previewRes = await fetch(previewUrl);
    if (!previewRes.ok) throw new Error(`preview frame ${previewRes.status}`);
    const previewBuf = Buffer.from(await previewRes.arrayBuffer());
    const previewPath = path.join(OUT, `${MODE}-05-preview-frame.png`);
    fs.writeFileSync(previewPath, previewBuf);
    report.evidence.shot05 = path.basename(previewPath);
    const previewStats = analyzeYellow(rawRgb(previewPath), 1280, 720);
    report.evidence.previewStats = previewStats;
    checks.previewReflectsStyle = previewStats.yellowPixels > 100 && previewStats.upperHalf;

    // API/recipe update path: POST /api/text-clips/recipe updates text + style atomically.
    const recipeResp = await api(base, 'POST', '/api/text-clips/recipe', {
      textClips: [{
        subtitleId: sub2.subtitle_id,
        text: '레시피 수정 타이틀',
        startFrame: 0,
        endFrame: 90,
        preset: 'big_title',
        style: {
          fontFamily: 'AppleMyungjo', fontSizePx: 96, color: '#ffcc00', position: 'top_center',
          backgroundColor: '#000000', backgroundAlpha: 0, outlineColor: '#000000', outlineWidthPx: 5,
        },
      }],
    });
    const sub3 = recipeResp.project.timeline.subtitles[0];
    report.evidence.recipeUpdatedSubtitle = sub3;
    checks.apiRecipeAddsAndUpdatesTextClip = recipeResp.ok === true
      && recipeResp.applied.some((a) => a.startsWith('update_text_clip:'))
      && sub3.text === '레시피 수정 타이틀'
      && sub3.style?.color === '#ffcc00';

    // MP4 export must include the styled text clip as well.
    const renderResp = await api(base, 'POST', '/api/render/local', {
      compare_mode: 'sw-bitexact', preset: 'veryfast', out_dir: path.join(RUN, 'out', 'renders'),
      dual_verify: false, compare_preview: false,
    });
    report.evidence.render = {
      ok: renderResp.ok,
      run_a_mp4: relHome(renderResp.run_a_mp4),
      mp4_sha256: renderResp.mp4_sha256,
      nb_frames: renderResp.nb_frames,
    };
    const mp4FramePath = path.join(OUT, `${MODE}-06-mp4-frame.png`);
    execFileSync(FFMPEG, ['-y', '-v', 'error', '-ss', '1', '-i', renderResp.run_a_mp4, '-frames:v', '1', mp4FramePath]);
    report.evidence.shot06 = path.basename(mp4FramePath);
    const mp4Stats = analyzeYellow(rawRgb(mp4FramePath), 1280, 720);
    report.evidence.mp4Stats = mp4Stats;
    checks.mp4ReflectsStyle = renderResp.ok === true && mp4Stats.yellowPixels > 100 && mp4Stats.upperHalf;
    checks.exportMp4Created = Boolean(renderResp.run_a_mp4 && fs.existsSync(renderResp.run_a_mp4));
    checks.noHorizontalOverflow = await evalJs(`document.documentElement.scrollWidth <= window.innerWidth + 1`);
    report.checks = checks;
  } else {
    report.evidence.noTabsBefore = !report.evidence.beforeTabsPresent;
  }
  report.evidence.noHorizontalOverflow = await evalJs(`document.documentElement.scrollWidth <= window.innerWidth + 1`);
  const outFile = path.join(OUT, MODE === 'before' ? 'before.json' : 'verify.json');
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ mode: MODE, checks: report.checks, out: outFile }, null, 2));
} finally {
  try { chrome?.kill('SIGTERM'); } catch {}
  try { server.child.kill('SIGTERM'); } catch {}
}
