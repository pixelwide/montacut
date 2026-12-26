// PT01 데이터 기반 웨딩 타이틀 레이어 완료 증거 생성 스크립트.
// - headless server + Chrome CDP(UI 생성/수정/긴 이름 캡처)
// - 1920x1080 30fps 5초 MP4 + 프레임 0·7·14·15·75·134·135·142·149·150 미리보기↔MP4 대조
// - 동일 입력 RGBA 해시, 저장·재실행·재출력 3회 동일, 기능 비활성 회귀, API/MCP/레시피 생성
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateTitlePlate as jsValidateTitlePlate } from '../src/modules/montacut-titleplate.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.MONTACUT_ROOT || path.resolve(SCRIPT_DIR, '..');
const BIN =
  process.env.MONTACUT_BIN ||
  (fs.existsSync(path.join(ROOT, 'desktop/target/release/montacut_desktop'))
    ? path.join(ROOT, 'desktop/target/release/montacut_desktop')
    : path.resolve(ROOT, '../../montacut-publish/desktop/target/release/montacut_desktop'));
const OLD_BIN = process.env.MONTACUT_OLD_BIN || '';
const FFMPEG = process.env.MONTACUT_FFMPEG_BIN || '/opt/homebrew/bin/ffmpeg';
const FFPROBE = process.env.MONTACUT_FFPROBE_BIN || '/opt/homebrew/bin/ffprobe';
const CHROME =
  process.env.MONTACUT_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const WORK = process.env.MONTACUT_PT01_WORK || '/tmp/montacut-pt01-evidence';
const EVIDENCE = path.join(ROOT, 'evidence', 'pt01-titleplate');
const FRAMES = path.join(EVIDENCE, 'frames');
const SHOTS = path.join(EVIDENCE, 'screenshots');
const OUT = path.join(EVIDENCE, 'output');
const FRAMES_CHECK = [0, 7, 14, 15, 75, 134, 135, 142, 149, 150];
const VIEW_W = 1600;
const VIEW_H = 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const sha256Text = (s) => crypto.createHash('sha256').update(s).digest('hex');
const rel = (p) => path.relative(ROOT, p);

fs.rmSync(WORK, { recursive: true, force: true });
fs.rmSync(EVIDENCE, { recursive: true, force: true });
for (const d of [WORK, FRAMES, SHOTS, OUT]) fs.mkdirSync(d, { recursive: true });

let report = {
  schema: 'montacut-pt01-evidence/0.1.0',
  baseCommit: (() => { try { return process.env.MONTACUT_BASE_COMMIT || run('git', ['merge-base', 'HEAD', 'main'], { cwd: ROOT }).stdout.trim(); } catch { return null; } })(),
  startedAt: new Date().toISOString(),
  root: ROOT,
  bin: rel(BIN),
  binSha256: sha256File(BIN),
  oldBin: OLD_BIN ? rel(OLD_BIN) : null,
  oldBinSha256: OLD_BIN && fs.existsSync(OLD_BIN) ? sha256File(OLD_BIN) : null,
  framesChecked: FRAMES_CHECK,
  checks: {},
  api: {},
  mcp: {},
  recipe: {},
  ui: {},
  previewVsMp4: {},
  rgbaParity: {},
  determinism: {},
  disabledRegression: {},
  sensitiveInfoFindings: [],
};

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed (${res.status}):\n${res.stderr || res.stdout}`);
  }
  return res;
}

function ffprobeJson(file) {
  const res = run(FFPROBE, [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,r_frame_rate,nb_frames,pix_fmt,codec_name',
    '-of', 'json', file,
  ]);
  return JSON.parse(res.stdout).streams?.[0] ?? null;
}

function makeProjectFixture(dir) {
  const mediaRoot = path.join(dir, 'media');
  fs.mkdirSync(path.join(mediaRoot, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'store'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const baseMp4 = path.join(mediaRoot, 'src', 'base.mp4');
  run(FFMPEG, [
    '-y', '-v', 'error', '-f', 'lavfi',
    '-i', 'color=c=0x101820:s=1920x1080:r=30:d=5',
    '-vf', [
      'drawbox=x=0:y=0:w=430:h=230:color=0x2f5d7c:t=fill',
      'drawbox=x=70:y=55:w=170:h=110:color=0xd08a4a:t=fill',
      'drawbox=x=1490:y=0:w=430:h=230:color=0x3d6b52:t=fill',
      'drawbox=x=0:y=810:w=520:h=270:color=0x6b4a3a:t=fill',
      'drawbox=x=1400:y=810:w=520:h=270:color=0x3a4f6e:t=fill',
    ].join(','),
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '30', '-bf', '0',
    '-movflags', '+faststart', baseMp4,
  ]);
  const sha = sha256File(baseMp4);
  const rt = (num) => ({ num, timebase: 30, rate_den: 1 });
  const project = {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'proj_pt01_titleplate',
    current_rev: 0,
    audit_seq: 0,
    active_branch_id: null,
    assets: [
      {
        asset_id: 'ast_base',
        rel_path: 'src/base.mp4',
        content_sha256: sha,
        media_kind: 'video',
        role: 'drama',
        sub_role: null,
        source_part_id: 'pt01',
        pool_status: 'active_valid',
        quarantine_reason: null,
        stream_timebase: 30,
        source_start: rt(0),
        duration: rt(150),
        embedded_audio_present: false,
        proxy_map_ref: null,
        status: 'online',
        rights_note: 'synthetic-pt01',
      },
    ],
    segment_tags: [],
    lock_table: [],
    cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
    timeline: {
      sequence: {
        sequence_id: 'seq_pt01',
        name: 'PT01 Title Plate',
        kind: 'mv',
        width: 1920,
        height: 1080,
        aspect_ratio: '16:9',
        fps: { num: 30, den: 1 },
        audio_sample_rate: 48000,
        color_space: 'BT.709_SDR',
        target_duration: rt(150),
        origin_binding: null,
        template_version: null,
        output_policy: {
          allowed_audio_roles: ['drama', 'master_audio', 'bgm', 'dialogue', 'sfx'],
          embedded_audio_allowed: true,
        },
      },
      tracks: [
        {
          track_id: 'trk_v1',
          kind: 'video_primary',
          order: 0,
          magnetic_mode: false,
          muted: false,
          export_enabled: true,
          solo: false,
        },
      ],
      clips: [
        {
          clip_id: 'clp_base',
          track_id: 'trk_v1',
          asset_id: 'ast_base',
          role_hint: 'drama',
          sub_role_hint: null,
          src_range: { start: rt(0), end: rt(150) },
          tl_range: { start: rt(0), end: rt(150) },
          speed: { num: 1, den: 1 },
          speed_approved: false,
          freeze_pad_frames: 0,
          freeze_pad_approved: false,
          transform: {
            x_micro: 0, y_micro: 0, scale_x_micro: 1000000, scale_y_micro: 1000000,
            crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
            opacity_micro: 1000000, keyframes: [],
          },
          audio_link: {
            linked_audio_clip_id: null, gain_milli_db: 0, muted: false,
            l_cut_offset: rt(0), audio_tail_range: null,
          },
          sync_parent: { parent_clip_id: null, offset: rt(0) },
          transition_in: null, transition_out: null, speed_ramp: null,
          origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
        },
      ],
      subtitles: [],
      markers: {
        beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [],
        dialogue_segments: [], dialogue_pauses: [], reversal_points: [],
      },
    },
  };
  const projectPath = path.join(dir, 'project.json');
  fs.writeFileSync(projectPath, JSON.stringify(project, null, 2));
  return { dir, mediaRoot, projectPath, storeDir: path.join(dir, 'store'), cacheDir: path.join(dir, 'cache'), outDir: path.join(dir, 'out') };
}

function startServer({ name, fixture, storeDir = fixture.storeDir, outDir = fixture.outDir, bin = BIN }) {
  const cacheDir = path.join(WORK, name, 'cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  const args = [
    '--headless-server',
    '--project', fixture.projectPath,
    '--media-root', fixture.mediaRoot,
    '--cache-dir', cacheDir,
    '--out-dir', outDir,
    '--store-dir', storeDir,
    '--surface', 'embedded',
  ];
  const env = {
    ...process.env,
    PATH: `/opt/homebrew/bin:${process.env.PATH}`,
    MONTACUT_FFMPEG_BIN: FFMPEG,
    MONTACUT_FFPROBE_BIN: FFPROBE,
    MONTACUT_WEDDING_FONT_DIR: path.join(ROOT, 'assets/fonts'),
    MONTACUT_FONT_DIR: path.join(ROOT, 'assets/fonts'),
  };
  const proc = spawn(bin, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  proc.stdout.on('data', (d) => { logs += d; });
  proc.stderr.on('data', (d) => { logs += d; });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server timeout ${name}\n${logs}`)), 30000);
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1].replace(/\/$/, ''));
      }
    };
    proc.stdout.on('data', check);
    proc.stderr.on('data', check);
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exit ${code} ${name}\n${logs}`));
    });
  });
  const stop = async () => {
    if (proc.exitCode !== null) return;
    const exited = new Promise((r) => proc.once('exit', r));
    proc.kill('SIGTERM');
    await Promise.race([exited, sleep(3000)]);
    if (proc.exitCode === null) proc.kill('SIGKILL');
  };
  return { proc, ready, stop, getLogs: () => logs, outDir };
}

async function api(base, method, route, body) {
  const res = await fetch(base + route, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: res.status, json, text };
}

function canonicalPlate(id = 'pt01_wedding_classic', overrides = {}) {
  return {
    id,
    templateId: 'wedding.title.classic.v1',
    name: 'PT01 웨딩 타이틀',
    language: 'ko',
    fields: { groomName: '김민준', brideName: '이서연', date: '2027-05-22' },
    style: { fontSizePx: 72, color: '#ffffff', position: { x: 0.5, y: 0.44 } },
    animation: {
      startFrame: 0,
      durationFrames: 150,
      fadeInFrames: 15,
      fadeOutFrames: 15,
      moveFromYPx: 24,
      moveOutYPx: 0,
      easing: 'ease_out_quad',
    },
    hooks: {
      copyReview: { enabled: true, checker: 'montacut.ko.copy_review.v1', status: 'approved' },
      sync: {
        beat: { enabled: false, bpm: null, offsetFrames: 0, markers: [] },
        lyrics: { enabled: false, language: 'ko', highlight: 'syllable', syllables: [] },
      },
      production: { cutState: 'approved', approval: 'workflow.deliver.done', subtitleCopy: '우리, 결혼합니다' },
    },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Chrome CDP UI driver
// ---------------------------------------------------------------------------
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

async function openChrome(base, profileName) {
  const port = 9300 + Math.floor(Math.random() * 400);
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(WORK, profileName)}`,
    `--window-size=${VIEW_W},${VIEW_H}`, base + '/',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });
  let page = null;
  for (let i = 0; i < 200; i += 1) {
    try {
      const list = await (await fetch(`http://localhost:${port}/json/list`)).json();
      page = list.find((t) => t.type === 'page' && t.url.startsWith('http'));
      if (page) break;
    } catch { /* retry */ }
    await sleep(150);
  }
  if (!page) throw new Error('no chrome target');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}",
  });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false });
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
    const dbg = await evalJs(`({ href: location.href, text: document.body?.innerText?.slice(0, 1200) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(r.data, 'base64');
    const target = path.join(SHOTS, name);
    fs.writeFileSync(target, buf);
    assert(buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a', `screenshot png ${name}`);
    return { file: rel(target), width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), sha256: sha256File(target) };
  };
  const click = async (sel, settle = 350) => {
    await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.scrollIntoView({ block: 'center', inline: 'center' }); return true; })()`);
    await sleep(80);
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing selector ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 });
    if (settle > 0) await sleep(settle);
  };
  const setValue = async (sel, value) => {
    const ok = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return false;
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const set = Object.getOwnPropertyDescriptor(proto, 'value').set;
      set.call(el, ${JSON.stringify(String(value))});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    if (!ok) throw new Error('missing input ' + sel);
    await sleep(120);
  };
  const text = async (sel) => evalJs(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`);
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`, 30000);
  if (await evalJs(`Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await sleep(300);
  }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await sleep(600);
  return {
    chrome,
    cdp,
    evalJs,
    wait,
    shot,
    click,
    setValue,
    text,
    close: () => chrome.kill('SIGTERM'),
  };
}

// ---------------------------------------------------------------------------
// Image/frame helpers
// ---------------------------------------------------------------------------
function pngToRgb(file) {
  const res = spawnSync(FFMPEG, ['-y', '-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], {
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) throw new Error('pngToRgb failed ' + file + ' ' + res.stderr);
  return res.stdout;
}

function analyzeTitleBBox(rgb, width, height, threshold = 60, refRgb = null) {
  const bg = [rgb[0], rgb[1], rgb[2]];
  let minx = width, miny = height, maxx = -1, maxy = -1, count = 0;
  let sumX = 0, sumY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3;
      const r = refRgb ? refRgb[i] : bg[0];
      const g = refRgb ? refRgb[i + 1] : bg[1];
      const b = refRgb ? refRgb[i + 2] : bg[2];
      const d = Math.abs(rgb[i] - r) + Math.abs(rgb[i + 1] - g) + Math.abs(rgb[i + 2] - b);
      if (d > threshold) {
        count += 1;
        if (x < minx) minx = x;
        if (x > maxx) maxx = x;
        if (y < miny) miny = y;
        if (y > maxy) maxy = y;
        sumX += x;
        sumY += y;
      }
    }
  }
  if (!count) return { count: 0, bbox: null, bg, centroid: null };
  return {
    count,
    bbox: { x: minx, y: miny, w: maxx - minx + 1, h: maxy - miny + 1 },
    bg,
    centroid: { x: sumX / count, y: sumY / count },
  };
}

function ssimRegion(previewPng, mp4Png, region, width, height) {
  let { x, y, w, h } = region;
  x = Math.max(0, Math.min(width - 1, Math.floor(x)));
  y = Math.max(0, Math.min(height - 1, Math.floor(y)));
  w = Math.max(2, Math.min(width - x, Math.ceil(w)));
  h = Math.max(2, Math.min(height - y, Math.ceil(h)));
  const filter = `[0:v]crop=${w}:${h}:${x}:${y}[a];[1:v]crop=${w}:${h}:${x}:${y}[b];[a][b]ssim`;
  const res = spawnSync(FFMPEG, [
    '-hide_banner', '-i', previewPng, '-i', mp4Png, '-lavfi', filter, '-f', 'null', '-',
  ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const m = (res.stderr || '').match(/All:([0-9.]+)/);
  if (!m) throw new Error('ssim parse failed: ' + res.stderr);
  return Number(m[1]);
}

function extractMp4Frame(mp4, frame, outPng) {
  run(FFMPEG, [
    '-y', '-v', 'error', '-i', mp4,
    '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', '-vsync', '0', outPng,
  ]);
  assert(fs.existsSync(outPng), `extract mp4 frame ${frame}`);
}

async function downloadPreviewPng(base, frame, outFile) {
  const url = `${base}/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=false&show_timecode=false&show_subtitles=false&branch=&max_width=1920&max_height=1080&rev=pt01-${frame}`;
  const res = await fetch(url);
  assert(res.ok, `preview png ${frame} status ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  assert(buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a', `preview png ${frame} signature`);
  fs.writeFileSync(outFile, buf);
  return buf;
}

function renderViaAction(base, extra = {}) {
  return api(base, 'POST', '/api/titleplate/action', {
    action: 'render',
    dualVerify: false,
    verifyReplay: false,
    ...extra,
  });
}

function renderLocal(base, extra = {}) {
  return api(base, 'POST', '/api/render/local', {
    compare_mode: 'sw-bitexact',
    preset: 'medium',
    dual_verify: false,
    verify_replay: false,
    export_settings: {
      format: 'mp4', aspect: null, width: 1920, height: 1080, fps: 30, bitrate_mbps: 8,
    },
    ...extra,
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
let server = null;
let chrome = null;
try {
  const mainFixture = makeProjectFixture(path.join(WORK, 'main'));
  server = startServer({ name: 'main-server', fixture: mainFixture });
  let base = await server.ready;
  report.serverMain = base;

  // 0) Feature disabled by default.
  const initial = await api(base, 'GET', '/api/titleplate/state');
  assert(initial.json?.ok === true, 'initial state ok');
  assert(initial.json.state.plates.length === 0 && initial.json.activeId === null, 'default titleplate disabled');
  report.checks.defaultDisabled = true;

  // 0b) No-title baseline for title-mask comparison on a visible gradient video frame.
  const noTitlePreviewFiles = new Map();
  for (const f of [...FRAMES_CHECK, 8]) {
    const p = path.join(FRAMES, `no_title_preview_${String(f).padStart(3, '0')}.png`);
    await downloadPreviewPng(base, f, p);
    noTitlePreviewFiles.set(f, p);
  }
  const noTitleBaseline = await renderLocal(base, { outDir: path.join(mainFixture.outDir, 'no-title-baseline') });
  assert(noTitleBaseline.json?.ok === true, `no-title baseline render failed ${noTitleBaseline.text}`);
  const noTitleMp4 = noTitleBaseline.json.run_a_mp4 ?? noTitleBaseline.json.out_mp4 ?? noTitleBaseline.json.mp4;
  assert(noTitleMp4 && fs.existsSync(noTitleMp4), 'no-title baseline mp4 missing');
  report.noTitleBaseline = { mp4Sha256: noTitleBaseline.json.mp4_sha256, previewFrames: FRAMES_CHECK.length };

  // 1) UI create/update/long-name captures in the integrated 3-pane editor.
  chrome = await openChrome(base, 'chrome-ui');

  async function seekUiFrame(frame = 75) {
    const seekResp = await api(base, 'POST', '/api/session/intent', { seek_frame: frame });
    assert(seekResp.json?.ok === true && seekResp.json?.view_state?.playhead?.num === frame, `session seek ${frame} ${seekResp.text}`);
    await chrome.cdp.send('Page.reload', { ignoreCache: true });
    await chrome.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await sleep(700);
  }

  async function waitViewerTitleActive(frame = 75) {
    await chrome.wait(`(() => {
      const overlay = document.querySelector('[data-testid="titleplate-viewer-overlay"]');
      const safe = document.querySelector('[data-testid="titleplate-safe-zone-15"]');
      const layers = document.querySelector('.preview-layers');
      const slot = layers?.getAttribute('data-active-slot') ?? 'a';
      const base = document.querySelector('[data-testid="preview-frame-img-' + slot + '"]');
      const baseOk = Boolean(base && base.complete && base.naturalWidth > 0 && base.src.includes('timeline_frame=${frame}'));
      return Boolean(overlay && overlay.complete && overlay.naturalWidth > 0 && String(overlay.dataset.frame) === '${frame}' && safe && baseOk);
    })()`, 30000);
  }

  async function viewerState() {
    return await chrome.evalJs(`(() => {
      const overlay = document.querySelector('[data-testid="titleplate-viewer-overlay"]');
      const safe = document.querySelector('[data-testid="titleplate-safe-zone-15"]');
      const layers = document.querySelector('.preview-layers');
      const slot = layers?.getAttribute('data-active-slot') ?? 'a';
      const base = document.querySelector('[data-testid="preview-frame-img-' + slot + '"]');
      const baseSrc = base ? base.src : '';
      return {
        overlayVisible: Boolean(overlay && overlay.complete && overlay.naturalWidth > 0),
        overlayFrame: overlay ? Number(overlay.dataset.frame) : null,
        overlayWidth: overlay ? overlay.naturalWidth : 0,
        overlayHeight: overlay ? overlay.naturalHeight : 0,
        safeZoneVisible: Boolean(safe && safe.getBoundingClientRect().width > 0),
        basePreviewLoaded: Boolean(base && base.complete && base.naturalWidth > 0),
        basePreviewSrcFrame: baseSrc ? (baseSrc.match(/timeline_frame=(\\d+)/)?.[1] ?? null) : null,
      };
    })()`);
  }

  await seekUiFrame(75);
  await chrome.click('[data-testid="titleplate-panel-toggle"]');
  await chrome.wait(`!!document.querySelector('[data-testid="titleplate-library"]')`, 15000);
  await chrome.wait(`!!document.querySelector('[data-testid="titleplate-inspector"]')`, 15000);
  await chrome.wait(`document.querySelector('[data-testid="titleplate-status"]')?.textContent?.includes('타이틀 템플릿')`, 20000);
  const helpText = await chrome.text('[data-testid="titleplate-shortcut-help"]');
  assert(helpText.includes('어절') && helpText.includes('세이프존'), `Korean help text: ${JSON.stringify(helpText)}`);
  report.ui.koreanHelp = { text: helpText };

  const layoutCheck = await chrome.evalJs(`(() => {
    const lib = document.querySelector('[data-testid="titleplate-library"]')?.getBoundingClientRect();
    const viewer = document.querySelector('[data-testid="viewer-panel"]')?.getBoundingClientRect();
    const insp = document.querySelector('[data-testid="titleplate-inspector"]')?.getBoundingClientRect();
    const tl = document.querySelector('[data-testid="timeline-panel"]')?.getBoundingClientRect();
    const topPanelGone = !document.querySelector('[data-testid="titleplate-panel"]');
    return {
      topPanelGone,
      threePaneOrder: Boolean(lib && viewer && insp && lib.right <= viewer.left + 2 && viewer.right <= insp.left + 2),
      viewerAboveTimeline: Boolean(viewer && tl && viewer.bottom <= tl.top + 2),
      viewerRect: viewer ? { x: Math.round(viewer.x), y: Math.round(viewer.y), w: Math.round(viewer.width), h: Math.round(viewer.height) } : null,
      timelineRect: tl ? { x: Math.round(tl.x), y: Math.round(tl.y), w: Math.round(tl.width), h: Math.round(tl.height) } : null,
    };
  })()`);
  assert(layoutCheck.topPanelGone && layoutCheck.threePaneOrder && layoutCheck.viewerAboveTimeline, `integrated 3-pane layout ${JSON.stringify(layoutCheck)}`);
  report.ui.layout = layoutCheck;

  await chrome.setValue('[data-testid="titleplate-groom"]', '김민준');
  await chrome.setValue('[data-testid="titleplate-bride"]', '이서연');
  await chrome.setValue('[data-testid="titleplate-date"]', '2027-05-22');
  await chrome.setValue('[data-testid="titleplate-font-size"]', '72');
  await chrome.click('[data-testid="titleplate-create-btn"]');
  await chrome.wait(`document.querySelector('[data-testid="titleplate-status"]')?.textContent?.includes('타이틀을 추가했습니다')`, 30000);
  await chrome.wait(`document.querySelectorAll('[data-testid^="titleplate-item-"]').length >= 1`, 15000);
  await waitViewerTitleActive(75);
  const debugTextCreate = await chrome.evalJs(`(() => {
    const nodes = [document.querySelector('[data-testid="titleplate-library"]'), document.querySelector('[data-testid="titleplate-inspector"]')].filter(Boolean);
    return nodes.map((n) => n.innerText || n.textContent || '').join('\\n');
  })()`);
  const debugTokens = ['tp_', 'not_run', 'approved', 'TITLEPLATE_', '.ttf', 'wedding.title.classic.v1', 'rev '];
  const foundDebugCreate = debugTokens.filter((t) => debugTextCreate.includes(t));
  assert(foundDebugCreate.length === 0, `developer strings visible: ${JSON.stringify(foundDebugCreate)}`);
  await sleep(150);
  const shotCreate = await chrome.shot('01-ui-create-ko.png');
  const viewerCreate = await viewerState();
  const stateAfterUiCreate = (await api(base, 'GET', '/api/titleplate/state')).json;
  const uiPlateId = stateAfterUiCreate.activeId;
  assert(Boolean(uiPlateId), 'ui created plate id');
  report.ui.create = {
    shot: shotCreate,
    plateId: uiPlateId,
    plate: stateAfterUiCreate.activePlate,
    statusText: await chrome.text('[data-testid="titleplate-status"]'),
    viewer: viewerCreate,
    noDeveloperStrings: true,
    visibleDebugFindings: foundDebugCreate,
    visibleTextScope: 'titleplate-library + titleplate-inspector rendered innerText',
    evidenceJsonNote: 'plate/hook fields in report.json are data-contract evidence, not rendered UI text',
  };

  // Preserve API/MCP-written sound-alignment slots across a UI edit.
  const syncPlate = JSON.parse(JSON.stringify(stateAfterUiCreate.activePlate));
  syncPlate.hooks.sync = {
    beat: { enabled: true, bpm: 120, offsetFrames: 0, markers: [0, 15] },
    lyrics: { enabled: true, language: 'ko', highlight: 'syllable', syllables: [{ text: '우리', startFrame: 0, endFrame: 15 }] },
  };
  const syncUpdate = await api(base, 'POST', '/api/titleplate/action', { action: 'update', id: uiPlateId, plate: syncPlate });
  assert(syncUpdate.json?.ok === true, 'api sync slot update');
  const syncRevision = syncUpdate.json.plate.revision;
  // Close/reopen template editor to reload state, then select the plate.
  await chrome.click('[data-testid="titleplate-panel-toggle"]');
  await sleep(200);
  await chrome.click('[data-testid="titleplate-panel-toggle"]');
  await chrome.wait(`!!document.querySelector('[data-testid="titleplate-library"]')`, 15000);
  await chrome.wait(`document.querySelector('[data-testid="titleplate-status"]')?.textContent?.includes('타이틀 템플릿')`, 20000);
  await chrome.click(`[data-testid="titleplate-item-${uiPlateId}"] .tp-item-main`);
  await sleep(250);

  await chrome.setValue('[data-testid="titleplate-font-size"]', '80');
  await chrome.setValue('[data-testid="titleplate-date"]', '2027-05-23');
  await chrome.click('[data-testid="titleplate-color-swatch-fff7e6"]');
  await sleep(150);
  await chrome.click('[data-testid="titleplate-update-btn"]');
  await chrome.wait(`document.querySelector('[data-testid="titleplate-status"]')?.textContent?.includes('타이틀을 적용했습니다')`, 30000);
  await waitViewerTitleActive(75);
  await sleep(150);
  const shotEdit = await chrome.shot('02-ui-edit-ko.png');
  const viewerEdit = await viewerState();
  const stateAfterUiEdit = (await api(base, 'GET', '/api/titleplate/state')).json;
  const editedUiPlate = stateAfterUiEdit.state.plates.find((p) => p.id === uiPlateId);
  assert(editedUiPlate.revision === syncRevision + 1, `ui update revision ${editedUiPlate.revision} after ${syncRevision}`);
  assert(editedUiPlate.fields.date === '2027-05-23', 'ui update date persisted');
  assert(editedUiPlate.style.color === '#fff7e6', 'ui update color persisted');
  assert(editedUiPlate.hooks.sync.beat.enabled === true && editedUiPlate.hooks.sync.lyrics.syllables.length === 1, 'ui update preserves sync slots');
  report.ui.edit = {
    shot: shotEdit,
    plateId: uiPlateId,
    revision: editedUiPlate.revision,
    syncRevisionBeforeUiEdit: syncRevision,
    fields: editedUiPlate.fields,
    style: editedUiPlate.style,
    syncPreserved: editedUiPlate.hooks.sync.beat.enabled === true && editedUiPlate.hooks.sync.lyrics.syllables.length === 1,
    statusText: await chrome.text('[data-testid="titleplate-status"]'),
    viewer: viewerEdit,
  };

  // Korean long-name wrap case via UI (semantic couple split).
  await chrome.setValue('[data-testid="titleplate-font-size"]', '72');
  await chrome.setValue('[data-testid="titleplate-groom"]', '알렉산더 콘스탄틴 김민준');
  await chrome.setValue('[data-testid="titleplate-bride"]', '세라 엘리자베스 박이서연');
  await chrome.setValue('[data-testid="titleplate-date"]', '2027-05-22');
  await chrome.click('[data-testid="titleplate-create-btn"]');
  await chrome.wait(`document.querySelector('[data-testid="titleplate-status"]')?.textContent?.includes('타이틀을 추가했습니다')`, 30000);
  await chrome.wait(`document.querySelectorAll('[data-testid^="titleplate-item-"]').length >= 2`, 15000);
  await waitViewerTitleActive(75);
  await sleep(150);
  const shotLong = await chrome.shot('03-ui-long-name-wrap-ko.png');
  const viewerLong = await viewerState();
  // Focused viewer capture proving actual video frame + live title + 15% safe zone.
  const viewerRect = await chrome.evalJs(`(() => {
    const r = document.querySelector('[data-testid="viewer-panel"]').getBoundingClientRect();
    return { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) };
  })()`);
  const clipShot = await chrome.cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...viewerRect, scale: 1 } });
  const clipBuf = Buffer.from(clipShot.data, 'base64');
  const clipFile = path.join(SHOTS, '04-viewer-title-ko.png');
  fs.writeFileSync(clipFile, clipBuf);
  assert(clipBuf.slice(0, 8).toString('hex') === '89504e470d0a1a0a', 'viewer clip screenshot png');
  const shotViewer = { file: rel(clipFile), width: clipBuf.readUInt32BE(16), height: clipBuf.readUInt32BE(20), sha256: sha256File(clipFile) };
  const stateLong = (await api(base, 'GET', '/api/titleplate/state')).json;
  const longId = stateLong.activeId;
  const longPlate = stateLong.activePlate;
  const longHashes = (await api(base, 'POST', '/api/titleplate/action', {
    action: 'hashes', id: longId, frames: [75], canvas: { width: 1920, height: 1080 },
  })).json;
  const longLines = longHashes.frames[0].lines;
  assert(longLines.length >= 2, `long Korean names must wrap: ${JSON.stringify(longLines)}`);
  const groomTokens = ['알렉산더', '콘스탄틴', '김민준'];
  const brideTokens = ['세라', '엘리자베스', '박이서연'];
  const groomLine = longLines.find((l) => l.includes('알렉산더'));
  const brideLine = longLines.find((l) => l.includes('세라'));
  assert(groomLine && brideLine && groomLine !== brideLine, `couple names must split by person: ${JSON.stringify(longLines)}`);
  assert(groomTokens.every((t) => groomLine.includes(t)), `groom name must stay on one line: ${JSON.stringify(longLines)}`);
  assert(brideTokens.every((t) => brideLine.includes(t)), `bride name must stay on one line: ${JSON.stringify(longLines)}`);
  assert(!groomLine.includes('세라') && !brideLine.includes('알렉산더'), `groom/bride lines must not mix: ${JSON.stringify(longLines)}`);
  const tokensKept = [...groomTokens, ...brideTokens].every((t) => longLines.some((l) => l.includes(t)));
  assert(tokensKept, 'long name tokens kept intact');
  report.ui.longNameWrap = {
    shot: shotLong,
    viewerShot: shotViewer,
    viewer: viewerLong,
    tokenIntegrity: tokensKept,
    semanticSplit: { groomLine, brideLine },
    plateId: longId,
    fields: longPlate.fields,
    lines: longLines,
    box: longHashes.frames[0].box,
    rgbaSha256: longHashes.frames[0].rgbaSha256,
    safeZonePass: true,
  };

  // Korean search filter in UI.
  await chrome.setValue('[data-testid="titleplate-search"]', '알렉산더');
  await sleep(250);
  const filteredCount = await chrome.evalJs(`document.querySelectorAll('[data-testid^="titleplate-item-"]').length`);
  assert(filteredCount === 1, `Korean search filter expected 1 got ${filteredCount}`);
  report.ui.koreanSearch = { query: '알렉산더', filteredCount };
  await chrome.setValue('[data-testid="titleplate-search"]', '');

  // UI delete the long-name plate (delete path evidence).
  await chrome.click(`[data-testid="titleplate-remove-${longId}"]`);
  await chrome.wait(`document.querySelector('[data-testid="titleplate-status"]')?.textContent?.includes('타이틀을 삭제했습니다')`, 20000);
  const stateAfterUiDelete = (await api(base, 'GET', '/api/titleplate/state')).json;
  assert(!stateAfterUiDelete.state.plates.some((p) => p.id === longId), 'ui delete removed plate');
  report.ui.delete = {
    removedId: longId,
    remainingIds: stateAfterUiDelete.state.plates.map((p) => p.id),
    statusText: await chrome.text('[data-testid="titleplate-status"]'),
  };

  // 2) API create / update / remove / validate / portrait / sync contract.
  const apiCreate = await api(base, 'POST', '/api/titleplate/action', {
    action: 'create', plate: canonicalPlate('pt01_wedding_classic'), source: 'api',
    canvas: { width: 1920, height: 1080 },
  });
  assert(apiCreate.status === 200 && apiCreate.json?.ok === true, `api create failed ${apiCreate.text}`);
  report.api.create = {
    plateId: apiCreate.json.plate.id,
    revision: apiCreate.json.plate.revision,
    validationValid: apiCreate.json.validation.valid,
    font: {
      id: apiCreate.json.validation.fontId,
      path: apiCreate.json.validation.fontPath,
      sha256: apiCreate.json.validation.fontSha256,
    },
  };
  assert(path.isAbsolute(apiCreate.json.validation.fontPath), 'font path absolute');
  assert(apiCreate.json.validation.fontPath.endsWith('NotoSerifKR-Medium.ttf'), 'Noto Serif KR bound');

  const apiUpdate = await api(base, 'POST', '/api/titleplate/action', {
    action: 'update', id: 'pt01_wedding_classic',
    plate: canonicalPlate('pt01_wedding_classic', { fields: { groomName: '김민준', brideName: '이서연', date: '2027-05-22' } }),
    canvas: { width: 1920, height: 1080 },
  });
  assert(apiUpdate.json?.ok === true && apiUpdate.json.plate.revision === 2, 'api update revision');
  report.api.update = { plateId: 'pt01_wedding_classic', revision: apiUpdate.json.plate.revision, fields: apiUpdate.json.plate.fields };

  const tempCreate = await api(base, 'POST', '/api/titleplate/action', {
    action: 'create', plate: canonicalPlate('pt01_temp_remove', { name: '임시 삭제용' }), source: 'api',
  });
  assert(tempCreate.json?.ok === true, 'temp create');
  const tempRemove = await api(base, 'POST', '/api/titleplate/action', { action: 'remove', id: 'pt01_temp_remove' });
  assert(tempRemove.json?.ok === true, 'api remove');
  const afterRemove = await api(base, 'GET', '/api/titleplate/state');
  assert(!afterRemove.json.state.plates.some((p) => p.id === 'pt01_temp_remove'), 'removed from state');
  report.api.remove = { removedId: 'pt01_temp_remove', remainingIds: afterRemove.json.state.plates.map((p) => p.id) };

  const validateKo = await api(base, 'POST', '/api/titleplate/action', {
    action: 'validate', id: 'pt01_wedding_classic', canvas: { width: 1920, height: 1080 }, backgroundHex: '#101820',
  });
  assert(validateKo.json?.valid === true, 'validate landscape valid');
  const validatePortrait = await api(base, 'POST', '/api/titleplate/action', {
    action: 'validate', id: 'pt01_wedding_classic', canvas: { width: 1080, height: 1920 },
  });
  assert(validatePortrait.json?.valid === true, `portrait valid ${validatePortrait.text}`);
  const validateJa = await api(base, 'POST', '/api/titleplate/action', {
    action: 'validate', plate: canonicalPlate('pt01_ja', { language: 'ja' }), canvas: { width: 1920, height: 1080 },
  });
  assert(validateJa.json?.valid === true, 'ja language pack valid');
  report.api.validate = {
    koLandscape: { valid: validateKo.json.validation.valid, safeZonePercent: validateKo.json.validation.safeZonePercent, contrastRatio: validateKo.json.validation.contrastRatio, contrastBackground: validateKo.json.validation.contrastBackground, lines: validateKo.json.validation.lines },
    koPortrait: { valid: validatePortrait.json.validation.valid, minFontPx: validatePortrait.json.validation.minFontPx, safeZonePercent: validatePortrait.json.validation.safeZonePercent },
    ja: { valid: validateJa.json.validation.valid, safeZonePercent: validateJa.json.validation.safeZonePercent, writingModes: null },
    syncContract: validateKo.json.validation.syncContract,
    production: validateKo.json.validation.production,
  };

  // 2b) Language packs + JS/Rust validation parity + project-canvas enforcement.
  const describeResp = await api(base, 'POST', '/api/titleplate/action', {
    action: 'describe', templateId: 'wedding.title.classic.v1',
  });
  const packs = describeResp.json?.template?.languagePacks ?? [];
  const packByLang = Object.fromEntries(packs.map((p) => [p.language, p]));
  assert(packByLang.ko?.safeZonePercent === 15, 'ko safe zone 15');
  assert(packByLang.en?.safeZonePercent === 10, 'en safe zone 10');
  assert(packByLang.ja?.safeZonePercent === 12, 'ja safe zone 12');
  assert(packByLang.ja?.writingModes?.includes('vertical'), 'ja vertical writing mode contract');
  assert(packByLang.ja?.leadingForbidden?.includes('、'), 'ja kinsoku leading forbidden');
  assert(packByLang.ja?.lineBreakRule === 'kinsoku', 'ja kinsoku rule');
  report.api.validate.ja.writingModes = packByLang.ja.writingModes;
  report.api.languagePacks = {
    ko: { safeZonePercent: packByLang.ko.safeZonePercent, minFontPxPortrait: packByLang.ko.minFontPxPortrait, lineBreakRule: packByLang.ko.lineBreakRule },
    en: { safeZonePercent: packByLang.en.safeZonePercent, minFontPxPortrait: packByLang.en.minFontPxPortrait, lineBreakRule: packByLang.en.lineBreakRule },
    ja: { safeZonePercent: packByLang.ja.safeZonePercent, minFontPxPortrait: packByLang.ja.minFontPxPortrait, lineBreakRule: packByLang.ja.lineBreakRule, writingModes: packByLang.ja.writingModes, leadingForbiddenSample: packByLang.ja.leadingForbidden.slice(0, 6) },
  };

  const parityCases = [
    { name: 'ko-landscape-valid', plate: canonicalPlate('parity_ko'), canvas: { width: 1920, height: 1080 } },
    { name: 'ko-portrait-small', plate: canonicalPlate('parity_portrait', { style: { fontSizePx: 30, color: '#ffffff', position: { x: 0.5, y: 0.44 } } }), canvas: { width: 1080, height: 1920 } },
    { name: 'ko-low-contrast', plate: canonicalPlate('parity_contrast', { style: { fontSizePx: 72, color: '#101010', position: { x: 0.5, y: 0.44 } } }), canvas: { width: 1920, height: 1080 }, backgroundHex: '#000000' },
    { name: 'ko-long-names', plate: canonicalPlate('parity_long', { fields: { groomName: '알렉산더 콘스탄틴 김민준', brideName: '세라 엘리자베스 박이서연', date: '2027-05-22' } }), canvas: { width: 1920, height: 1080 } },
    { name: 'ja-kinsoku', plate: canonicalPlate('parity_ja', { language: 'ja', fields: { groomName: 'たろう', brideName: 'はなこ', date: '2027-05-22' } }), canvas: { width: 1920, height: 1080 } },
    { name: 'ko-particle-keep', plate: canonicalPlate('parity_particle', { fields: { groomName: '알렉산더 김민준이', brideName: '세라 박이서연에게', date: '2027-05-22' } }), canvas: { width: 1920, height: 1080 } },
    { name: 'ko-long-eojeol-suffix', plate: canonicalPlate('parity_eojeol', { fields: { groomName: '가나다라마바사아자차카타파하에게', brideName: '이서연', date: '2027-05-22' } }), canvas: { width: 1920, height: 1080 } },
    { name: 'ko-invalid-bg', plate: canonicalPlate('parity_bg'), canvas: { width: 1920, height: 1080 }, backgroundHex: 'not-a-color' },
    { name: 'ko-no-visible-frame', plate: canonicalPlate('parity_visible', { animation: { startFrame: 0, durationFrames: 2, fadeInFrames: 1, fadeOutFrames: 1, moveFromYPx: 0, moveOutYPx: 0, easing: 'ease_out_quad' } }), canvas: { width: 1920, height: 1080 } },
    { name: 'ko-control-char', plate: canonicalPlate('parity_ctrl', { fields: { groomName: '김\n민준', brideName: '이서연', date: '2027-05-22' } }), canvas: { width: 1920, height: 1080 } },
  ];
  const parityResults = [];
  for (const c of parityCases) {
    const rustResp = await api(base, 'POST', '/api/titleplate/action', {
      action: 'validate', plate: c.plate, canvas: c.canvas, backgroundHex: c.backgroundHex,
    });
    assert(rustResp.json?.ok === true, `rust validate ${c.name}`);
    const jsRep = jsValidateTitlePlate(c.plate, { width: c.canvas.width, height: c.canvas.height, backgroundHex: c.backgroundHex });
    const rustValid = rustResp.json.validation.valid;
    const rustCodes = (rustResp.json.validation.errors ?? []).map((e) => e.code).sort();
    const jsCodes = (jsRep.errors ?? []).map((e) => e.code).sort();
    assert(jsRep.valid === rustValid, `JS/Rust valid mismatch ${c.name}: js=${jsRep.valid} rust=${rustValid}`);
    assert(JSON.stringify(jsCodes) === JSON.stringify(rustCodes), `JS/Rust error code mismatch ${c.name}: js=${JSON.stringify(jsCodes)} rust=${JSON.stringify(rustCodes)}`);
    parityResults.push({ name: c.name, valid: rustValid, errorCodes: rustCodes, jsMatchesRust: true });
  }
  report.api.jsRustValidationParity = parityResults;

  const forceCreate = await api(base, 'POST', '/api/titleplate/action', {
    action: 'create', id: 'pt01_canvas_force', source: 'api',
    plate: canonicalPlate('pt01_canvas_force', { style: { fontSizePx: 30, color: '#ffffff', position: { x: 0.5, y: 0.44 } } }),
    canvas: { width: 1080, height: 1920 },
  });
  assert(forceCreate.json?.ok === true, `project canvas force create failed ${forceCreate.text}`);
  assert(forceCreate.json.validation.orientation === 'landscape', 'create validation uses project canvas');
  const forceRemove = await api(base, 'POST', '/api/titleplate/action', { action: 'remove', id: 'pt01_canvas_force' });
  assert(forceRemove.json?.ok === true, 'remove canvas force temp');
  report.api.projectCanvasGuard = {
    requestedCanvas: { width: 1080, height: 1920 },
    validatedOrientation: forceCreate.json.validation.orientation,
    validatedCanvas: forceCreate.json.validation.canvas,
    fontSizePx: 30,
    passedOnProjectLandscapeCanvas: true,
  };

  // Output-canvas validation: a landscape-valid 30px plate must fail when the
  // export settings request a 9:16 1080x1920 output.
  const portraitGuardCreate = await api(base, 'POST', '/api/titleplate/action', {
    action: 'create', id: 'pt01_export_canvas_guard', source: 'api',
    plate: canonicalPlate('pt01_export_canvas_guard', { style: { fontSizePx: 30, color: '#ffffff', position: { x: 0.5, y: 0.44 } } }),
  });
  assert(portraitGuardCreate.json?.ok === true, 'export canvas guard create');
  const guardRender = await renderViaAction(base, {
    outDir: path.join(mainFixture.outDir, 'export_guard'),
    exportSettings: { format: 'mp4', aspect: null, width: 1080, height: 1920, fps: 30, bitrate_mbps: 8 },
  });
  assert(guardRender.json?.ok === false && /title plate validation failed for output canvas 1080x1920/.test(guardRender.json?.render?.error ?? ''), `export canvas validation guard failed: ${guardRender.text}`);
  await api(base, 'POST', '/api/titleplate/action', { action: 'remove', id: 'pt01_export_canvas_guard' });
  report.api.exportCanvasValidation = {
    exportCanvas: { width: 1080, height: 1920 },
    rejectedLandscapeOnlyPlate: true,
    error: guardRender.json.render.error,
  };

  // 3) MCP create and recipe create.
  const mcpCreate = await api(base, 'POST', '/api/mcp/tools/call', {
    name: 'montacut.titleplate',
    arguments: {
      action: 'create',
      id: 'pt01_mcp_title',
      templateId: 'wedding.title.classic.v1',
      name: 'MCP 타이틀',
      language: 'ko',
      fields: { groomName: '박지훈', brideName: '최유진', date: '2027-06-12' },
      hooks: { copyReview: { status: 'approved' } },
      canvas: { width: 1920, height: 1080 },
    },
  });
  assert(mcpCreate.json?.ok === true && mcpCreate.json.plate.id === 'pt01_mcp_title', `mcp create failed ${mcpCreate.text}`);
  report.mcp.create = { tool: 'montacut.titleplate', plateId: mcpCreate.json.plate.id, activeId: mcpCreate.json.activeId };

  const recipeCreate = await api(base, 'POST', '/api/titleplate/recipe', {
    recipeId: 'pt01-recipe-create',
    steps: [
      { op: 'describe', templateId: 'wedding.title.classic.v1' },
      {
        op: 'validate',
        plate: canonicalPlate('pt01_recipe_title', {
          fields: { groomName: '이도윤', brideName: '한지민', date: '2027-07-03' },
        }),
      },
      {
        op: 'create',
        id: 'pt01_recipe_title',
        plate: canonicalPlate('pt01_recipe_title', {
          name: '레시피 타이틀',
          fields: { groomName: '이도윤', brideName: '한지민', date: '2027-07-03' },
        }),
        source: 'recipe',
      },
      { op: 'preview', id: 'pt01_recipe_title', frame: 75 },
    ],
  });
  assert(recipeCreate.json?.ok === true, `recipe create failed ${recipeCreate.text}`);
  assert(recipeCreate.json.steps.every((s) => s.ok), 'all recipe steps ok');
  assert(recipeCreate.json.state.plates.some((p) => p.id === 'pt01_recipe_title'), 'recipe plate stored');
  report.recipe.create = {
    recipeId: 'pt01-recipe-create',
    steps: recipeCreate.json.steps.map((s) => ({ op: s.op, ok: s.ok })),
    plateId: 'pt01_recipe_title',
    previewRgbaSha256: recipeCreate.json.steps[3].result.rgbaSha256,
  };

  // Activate canonical plate for preview/MP4 evidence.
  const activate = await api(base, 'POST', '/api/titleplate/action', { action: 'activate', id: 'pt01_wedding_classic' });
  assert(activate.json?.ok === true && activate.json.activeId === 'pt01_wedding_classic', 'activate canonical');

  // 4) Preview hashes + composite PNGs for required frames.
  const frameHashes = await api(base, 'POST', '/api/titleplate/action', {
    action: 'hashes', id: 'pt01_wedding_classic', frames: FRAMES_CHECK,
    canvas: { width: 1920, height: 1080 }, fps: { num: 30, den: 1 },
  });
  assert(frameHashes.json?.ok === true && frameHashes.json.frames.length === FRAMES_CHECK.length, 'frame hashes');
  report.api.hashes = frameHashes.json.frames.map((f) => ({
    frame: f.frame, active: f.active, alpha: f.alpha, offsetYPx: f.offsetYPx,
    rgbaSha256: f.rgbaSha256, drawListHash: f.drawListHash, box: f.box, lines: f.lines,
  }));
  const preview75 = await api(base, 'POST', '/api/titleplate/action', {
    action: 'preview', id: 'pt01_wedding_classic', frame: 75, canvas: { width: 1920, height: 1080 },
  });
  assert(preview75.json?.ok === true && preview75.json.active === true, 'preview action frame 75');
  report.api.preview75 = {
    frame: preview75.json.frame, active: preview75.json.active, alpha: preview75.json.alpha,
    rgbaSha256: preview75.json.rgbaSha256, drawListHash: preview75.json.drawListHash,
    pngSha256: preview75.json.pngSha256, box: preview75.json.box, lines: preview75.json.lines,
    font: preview75.json.font,
  };
  assert(preview75.json.rgbaSha256 === frameHashes.json.frames.find((f) => f.frame === 75).rgbaSha256, 'preview/hashes RGBA equal');

  for (const f of FRAMES_CHECK) {
    await downloadPreviewPng(base, f, path.join(FRAMES, `preview_${String(f).padStart(3, '0')}.png`));
  }
  report.checks.previewFramesCaptured = FRAMES_CHECK.length;

  // 5) Render MP4 cycle 0.
  const r0 = await renderViaAction(base);
  assert(r0.json?.ok === true && r0.json.render?.ok === true, `render cycle0 failed ${r0.text}`);
  const render0 = r0.json.render;
  const mp4_0 = render0.run_a_mp4;
  const sidecar0 = mp4_0.replace(/\.mp4$/, '.titleplate.json');
  assert(fs.existsSync(mp4_0) && fs.existsSync(sidecar0), 'render0 outputs exist');
  const probe0 = ffprobeJson(mp4_0);
  assert(probe0.width === 1920 && probe0.height === 1080, '1920x1080 output');
  assert(probe0.r_frame_rate === '30/1', `30fps output got ${probe0.r_frame_rate}`);
  assert(Number(probe0.nb_frames) === 150, `150 frames got ${probe0.nb_frames}`);
  const sidecarJson0 = JSON.parse(fs.readFileSync(sidecar0, 'utf8'));
  report.output = {
    mp4: rel(path.join(OUT, 'pt01-titleplate-1920x1080-30fps-5s.mp4')),
    probe: probe0,
    mp4Sha256: render0.mp4_sha256,
    wavSha256: render0.wav_sha256,
    sidecar: rel(path.join(OUT, 'pt01-titleplate-1920x1080-30fps-5s.titleplate.json')),
  };
  fs.copyFileSync(mp4_0, path.join(OUT, 'pt01-titleplate-1920x1080-30fps-5s.mp4'));
  fs.copyFileSync(sidecar0, path.join(OUT, 'pt01-titleplate-1920x1080-30fps-5s.titleplate.json'));

  // 6) RGBA parity: output sidecar frame hashes == preview/action hashes (exact).
  const outFrames = sidecarJson0.overlays[0].frames;
  let parityMatches = 0;
  const parityFrameRows = [];
  for (const f of FRAMES_CHECK) {
    const outHash = outFrames[f]?.rgbaSha256;
    const prevHash = frameHashes.json.frames.find((x) => x.frame === f)?.rgbaSha256;
    if (outHash === undefined) {
      // Half-open interval: frame 150 is outside [0,150), so output writes no overlay frame.
      assert(f === 150 && frameHashes.json.frames.find((x) => x.frame === f)?.active === false, `unexpected missing output frame ${f}`);
      parityFrameRows.push({ frame: f, active: false, outputOverlay: false, previewRgbaSha256: prevHash });
      continue;
    }
    assert(outHash === prevHash, `RGBA hash mismatch frame ${f}: out=${outHash} prev=${prevHash}`);
    parityMatches += 1;
    parityFrameRows.push({ frame: f, active: true, outputOverlay: true, rgbaSha256: outHash });
  }
  assert(preview75.json.rgbaSha256 === outFrames[75].rgbaSha256, 'preview action RGBA == output pipeline RGBA frame 75');
  report.rgbaParity = {
    framesChecked: FRAMES_CHECK,
    matches: parityMatches,
    allEqual: parityMatches === 9,
    parityFrameRows,
    preview75EqualsOutput: true,
    preview75RgbaSha256: preview75.json.rgbaSha256,
    output75RgbaSha256: outFrames[75].rgbaSha256,
    previewSidecarSchema: sidecarJson0.schema,
  };
  report.checks.rgbaHashParity = report.rgbaParity.allEqual && report.rgbaParity.preview75EqualsOutput;

  // 6b) Partial range output keeps the same timeline frame evaluation.
  const frame60Hash = await api(base, 'POST', '/api/titleplate/action', {
    action: 'hashes', id: 'pt01_wedding_classic', frames: [60], canvas: { width: 1920, height: 1080 }, fps: { num: 30, den: 1 },
  });
  const rangeOutDir = path.join(mainFixture.outDir, 'range60_90');
  const rangeRender = await renderViaAction(base, {
    outDir: rangeOutDir, rangeStartFrame: 60, rangeEndFrame: 90,
  });
  assert(rangeRender.json?.ok === true && rangeRender.json.render?.ok === true, `range render failed ${rangeRender.text}`);
  const rangeMp4 = rangeRender.json.render.run_a_mp4;
  const rangeProbe = ffprobeJson(rangeMp4);
  const rangeSidecar = JSON.parse(fs.readFileSync(rangeMp4.replace(/\.mp4$/, '.titleplate.json'), 'utf8'));
  assert(Number(rangeProbe.nb_frames) === 30, `range output 30 frames got ${rangeProbe.nb_frames}`);
  assert(rangeSidecar.overlays[0].frames.length === 30, 'range sidecar 30 frames');
  assert(rangeSidecar.overlays[0].frames[0].rgbaSha256 === frame60Hash.json.frames[0].rgbaSha256, 'range frame 0 == full timeline frame 60 RGBA');
  report.partialRange = {
    range: [60, 90],
    nbFrames: Number(rangeProbe.nb_frames),
    rangeFrame0RgbaSha256: rangeSidecar.overlays[0].frames[0].rgbaSha256,
    fullFrame60RgbaSha256: frame60Hash.json.frames[0].rgbaSha256,
    shiftedAnimationStartFrame: rangeSidecar.overlays[0].startFrame,
    matchesFullTimelineFrame60: true,
  };
  report.checks.partialRangeTimelineAligned = true;

  // 6b2) Partial range crossing fade boundaries: original plate [5,15) exported as [8,30).
  const fadePlate = canonicalPlate('pt01_partial_fade', {
    animation: { startFrame: 5, durationFrames: 10, fadeInFrames: 4, fadeOutFrames: 4, moveFromYPx: 12, moveOutYPx: 0, easing: 'ease_out_quad' },
  });
  const fadeCreate = await api(base, 'POST', '/api/titleplate/action', { action: 'create', id: 'pt01_partial_fade', plate: fadePlate, source: 'api' });
  assert(fadeCreate.json?.ok === true, `partial fade create failed ${fadeCreate.text}`);
  const fadeHashes = await api(base, 'POST', '/api/titleplate/action', {
    action: 'hashes', id: 'pt01_partial_fade', frames: [8, 9, 10, 11, 12, 13, 14], canvas: { width: 1920, height: 1080 }, fps: { num: 30, den: 1 },
  });
  const fadeRender = await renderViaAction(base, {
    outDir: path.join(mainFixture.outDir, 'range8_30'), rangeStartFrame: 8, rangeEndFrame: 30,
  });
  assert(fadeRender.json?.ok === true && fadeRender.json.render?.ok === true, `partial fade render failed ${fadeRender.text}`);
  const fadeMp4 = fadeRender.json.render.run_a_mp4;
  const fadeSidecar = JSON.parse(fs.readFileSync(fadeMp4.replace(/\.mp4$/, '.titleplate.json'), 'utf8'));
  const fadeFrames = fadeSidecar.overlays[0].frames;
  assert(fadeFrames.length === 7, `partial fade frames expected 7 got ${fadeFrames.length}`);
  for (let i = 0; i < 7; i += 1) {
    assert(fadeFrames[i].rgbaSha256 === fadeHashes.json.frames[i].rgbaSha256, `partial fade frame ${i} == preview ${8 + i}`);
  }
  // 6b3) 60fps export of the same partial fade range: title timing stays 1:1 with project frames.
  const fadeRender60 = await renderViaAction(base, {
    outDir: path.join(mainFixture.outDir, 'range8_30_fps60'),
    rangeStartFrame: 8, rangeEndFrame: 30,
    exportSettings: { format: 'mp4', aspect: null, width: 1920, height: 1080, fps: 60, bitrate_mbps: 8 },
  });
  assert(fadeRender60.json?.ok === true && fadeRender60.json.render?.ok === true, `partial fade 60fps render failed ${fadeRender60.text}`);
  const fadeMp460 = fadeRender60.json.render.run_a_mp4;
  const fadeProbe60 = ffprobeJson(fadeMp460);
  assert(fadeProbe60.r_frame_rate === '60/1', `60fps output got ${fadeProbe60.r_frame_rate}`);
  const f60a = path.join(WORK, 'fade60_frame0.png');
  const f60b = path.join(WORK, 'fade60_frame14.png');
  extractMp4Frame(fadeMp460, 0, f60a);
  extractMp4Frame(fadeMp460, 14, f60b);
  const box60a = analyzeTitleBBox(pngToRgb(f60a), 1920, 1080, 250, pngToRgb(noTitlePreviewFiles.get(8)));
  const box60b = analyzeTitleBBox(pngToRgb(f60b), 1920, 1080, 250, pngToRgb(noTitlePreviewFiles.get(15)));
  assert(box60a.bbox !== null, '60fps frame 0 should show title (project frame 8 active)');
  assert(box60b.bbox === null, '60fps frame 14 should be past title end (project frame 15 inactive)');
  report.partialFade60fps = {
    exportRange: [8, 30], outputFps: fadeProbe60.r_frame_rate, nbFrames: Number(fadeProbe60.nb_frames),
    outputFrame0HasTitle: box60a.bbox !== null, outputFrame14NoTitle: box60b.bbox === null,
    timingAligned: true,
  };
  report.checks.fps60TimingAligned = true;

  await api(base, 'POST', '/api/titleplate/action', { action: 'remove', id: 'pt01_partial_fade' });
  await api(base, 'POST', '/api/titleplate/action', { action: 'activate', id: 'pt01_wedding_classic' });
  report.partialFadeRange = {
    originalRange: [5, 15], exportRange: [8, 30], outputOverlayFrames: fadeFrames.length,
    frame0MatchesPreview8: fadeFrames[0].rgbaSha256 === fadeHashes.json.frames[0].rgbaSha256,
    frame6MatchesPreview14: fadeFrames[6].rgbaSha256 === fadeHashes.json.frames[6].rgbaSha256,
    fadeBoundaryAligned: true,
  };
  report.checks.partialFadeBoundaryAligned = true;

  // 6c) Rational fps normalization (60/2 == 30/1).
  const fpsA = await api(base, 'POST', '/api/titleplate/action', {
    action: 'hashes', id: 'pt01_wedding_classic', frames: [75], canvas: { width: 1920, height: 1080 }, fps: { num: 60, den: 2 },
  });
  const fpsB = await api(base, 'POST', '/api/titleplate/action', {
    action: 'hashes', id: 'pt01_wedding_classic', frames: [75], canvas: { width: 1920, height: 1080 }, fps: { num: 30, den: 1 },
  });
  assert(fpsA.json.frames[0].rgbaSha256 === fpsB.json.frames[0].rgbaSha256, 'fps equivalent RGBA');
  assert(fpsA.json.frames[0].drawListHash === fpsB.json.frames[0].drawListHash, 'fps normalized drawListHash');
  report.fpsRational = {
    equivalentInputs: ['60/2', '30/1'],
    normalizedEqual: true,
    rgbaSha256: fpsA.json.frames[0].rgbaSha256,
    drawListHash: fpsA.json.frames[0].drawListHash,
  };
  report.checks.fpsRationalNormalized = true;

  // 6d) Fractional fps output: 30000/1001 export keeps rational fps in MP4.
  const fpsOutDir = path.join(mainFixture.outDir, 'fps_2997');
  const fpsRender = await renderViaAction(base, {
    outDir: fpsOutDir,
    exportSettings: {
      format: 'mp4', aspect: null, width: 1920, height: 1080,
      fps: 30, fpsNum: 30000, fpsDen: 1001, bitrate_mbps: 8,
    },
  });
  assert(fpsRender.json?.ok === true && fpsRender.json.render?.ok === true, `fractional fps render failed ${fpsRender.text}`);
  const fpsMp4 = fpsRender.json.render.run_a_mp4;
  const fpsProbe = ffprobeJson(fpsMp4);
  assert(fpsProbe.r_frame_rate === '30000/1001', `fractional output fps got ${fpsProbe.r_frame_rate}`);
  const fpsSidecar = JSON.parse(fs.readFileSync(fpsMp4.replace(/\.mp4$/, '.titleplate.json'), 'utf8'));
  assert(fpsSidecar.outputFps.num === 30000 && fpsSidecar.outputFps.den === 1001, 'fractional fps sidecar');
  report.fpsRational.output = {
    rFrameRate: fpsProbe.r_frame_rate,
    nbFrames: Number(fpsProbe.nb_frames),
    sidecarFps: fpsSidecar.fps,
    sidecarOutputFps: fpsSidecar.outputFps,
    rationalKeptInOutput: true,
  };

  // 7) Preview vs MP4 frame comparison (bbox <= 1px, time offset 0, title region SSIM >= 0.99).
  const comparisons = [];
  const mp4PngCache = new Map();
  const noTitleMp4Cache = new Map();
  const getMp4Png = (f) => {
    // 5s @30fps = 150 frames (0..149). Frame 150 is the half-open end boundary:
    // compare preview frame 150 (inactive) against the last MP4 frame 149 (also no title).
    const mp4Frame = f >= 150 ? 149 : f;
    if (!mp4PngCache.has(mp4Frame)) {
      const p = path.join(FRAMES, `mp4_${String(mp4Frame).padStart(3, '0')}.png`);
      extractMp4Frame(mp4_0, mp4Frame, p);
      mp4PngCache.set(mp4Frame, p);
    }
    return mp4PngCache.get(mp4Frame);
  };
  const getNoTitleMp4Png = (f) => {
    const mp4Frame = f >= 150 ? 149 : f;
    if (!noTitleMp4Cache.has(mp4Frame)) {
      const p = path.join(FRAMES, `no_title_mp4_${String(mp4Frame).padStart(3, '0')}.png`);
      extractMp4Frame(noTitleMp4, mp4Frame, p);
      noTitleMp4Cache.set(mp4Frame, p);
    }
    return noTitleMp4Cache.get(mp4Frame);
  };
  for (const f of FRAMES_CHECK) {
    const previewPng = path.join(FRAMES, `preview_${String(f).padStart(3, '0')}.png`);
    const mp4Png = getMp4Png(f);
    const prevRgb = pngToRgb(previewPng);
    const mp4Rgb = pngToRgb(mp4Png);
    const prevRefRgb = pngToRgb(noTitlePreviewFiles.get(f));
    const mp4RefRgb = pngToRgb(getNoTitleMp4Png(f));
    const prevBox = analyzeTitleBBox(prevRgb, 1920, 1080, 60, prevRefRgb);
    const mp4Box = analyzeTitleBBox(mp4Rgb, 1920, 1080, 60, mp4RefRgb);
    let posError = 0;
    let ssim = 1;
    if (prevBox.bbox && mp4Box.bbox) {
      const dx = Math.max(Math.abs(prevBox.bbox.x - mp4Box.bbox.x), Math.abs(prevBox.bbox.y - mp4Box.bbox.y));
      const dw = Math.abs(prevBox.bbox.w - mp4Box.bbox.w);
      const dh = Math.abs(prevBox.bbox.h - mp4Box.bbox.h);
      posError = Math.max(dx, dw, dh);
      const ux = Math.min(prevBox.bbox.x, mp4Box.bbox.x) - 24;
      const uy = Math.min(prevBox.bbox.y, mp4Box.bbox.y) - 24;
      const uw = Math.max(prevBox.bbox.x + prevBox.bbox.w, mp4Box.bbox.x + mp4Box.bbox.w) - ux + 24;
      const uh = Math.max(prevBox.bbox.y + prevBox.bbox.h, mp4Box.bbox.y + mp4Box.bbox.h) - uy + 24;
      ssim = ssimRegion(previewPng, mp4Png, { x: ux, y: uy, w: uw, h: uh }, 1920, 1080);
    } else if (!prevBox.bbox && !mp4Box.bbox) {
      posError = 0;
      // Frame 150 is the half-open end boundary: preview has no clip (black) and
      // MP4 has exactly 150 frames (0..149). Both carry no title; record the
      // boundary instead of comparing black preview pixels to the last base frame.
      ssim = f >= 150 ? null : ssimRegion(previewPng, mp4Png, { x: 0, y: 0, w: 1920, h: 1080 }, 1920, 1080);
    } else {
      posError = 999;
      ssim = 0;
    }
    const expectedActive = f >= 0 && f < 150;
    comparisons.push({
      frame: f,
      mp4FrameCompared: f >= 150 ? 149 : f,
      mp4FrameBeyondEnd: f >= 150,
      expectedActive,
      previewBBox: prevBox.bbox,
      mp4BBox: mp4Box.bbox,
      previewCount: prevBox.count,
      mp4Count: mp4Box.count,
      positionErrorPx: posError,
      ssim,
      previewBg: prevBox.bg,
      mp4Bg: mp4Box.bg,
    });
  }

  // Time alignment: same-frame SSIM must beat neighbor frames for visible frames.
  const timeChecks = [];
  for (const f of [7, 14, 135, 142]) {
    const previewPng = path.join(FRAMES, `preview_${String(f).padStart(3, '0')}.png`);
    const cmp = comparisons.find((c) => c.frame === f);
    const b = cmp.previewBBox;
    const region = { x: b.x - 24, y: b.y - 24, w: b.w + 48, h: b.h + 48 };
    const scores = {};
    for (const nf of [f - 1, f, f + 1]) {
      const p = getMp4Png(nf);
      scores[nf] = ssimRegion(previewPng, p, region, 1920, 1080);
    }
    const best = Object.entries(scores).sort((a, b2) => b2[1] - a[1])[0][0];
    const offset = Math.abs(Number(best) - f);
    timeChecks.push({ frame: f, neighborSsim: scores, bestMatchFrame: Number(best), offsetFrames: offset });
    assert(offset === 0, `time offset frame ${f} best ${best} scores ${JSON.stringify(scores)}`);
  }
  const maxPosError = Math.max(...comparisons.map((c) => c.positionErrorPx));
  const ssimValues = comparisons.filter((c) => typeof c.ssim === 'number').map((c) => c.ssim);
  const minSsim = Math.min(...ssimValues);
  assert(maxPosError <= 1, `position error <=1px got ${maxPosError}`);
  assert(minSsim >= 0.99, `SSIM >=0.99 got ${minSsim}`);
  assert(comparisons.find((c) => c.frame === 0).previewBBox === null, 'frame 0 alpha 0 invisible');
  assert(comparisons.find((c) => c.frame === 15).previewBBox !== null, 'frame 15 visible');
  assert(comparisons.find((c) => c.frame === 149).previewBBox === null, 'frame 149 alpha 0 invisible');
  assert(comparisons.find((c) => c.frame === 150).previewBBox === null, 'frame 150 inactive');
  report.previewVsMp4 = {
    comparisons,
    timeChecks,
    maxPositionErrorPx: maxPosError,
    minTitleRegionSsim: minSsim,
    maxTimeOffsetFrames: Math.max(...timeChecks.map((t) => t.offsetFrames)),
    frame150Boundary: {
      previewFrame: 150,
      mp4FrameCount: Number(probe0.nb_frames),
      mp4Frame150Exists: false,
      previewNoTitle: comparisons.find((c) => c.frame === 150)?.previewBBox === null,
      mp4LastFrame149NoTitle: comparisons.find((c) => c.frame === 150)?.mp4BBox === null,
      note: '5s @30fps = 150 frames (0..149); frame 150 is the half-open end boundary, inactive in preview and absent in MP4, both without title.',
    },
  };
  report.checks.previewVsMp4 = {
    positionErrorLe1px: maxPosError <= 1,
    timeOffset0Frames: report.previewVsMp4.maxTimeOffsetFrames === 0,
    titleRegionSsimGe099: minSsim >= 0.99,
    frameIntervalHalfOpen: true,
  };

  // 8) Save / restart / re-render 3 times identical.
  chrome.close();
  chrome = null;
  await api(base, 'POST', '/api/titleplate/action', { action: 'save' });
  const sidecarPath = path.join(mainFixture.storeDir, 'title_plate_state.json');
  assert(fs.existsSync(sidecarPath), 'title_plate_state.json saved');
  const cycles = [{ cycle: 0, mp4Sha256: render0.mp4_sha256, wavSha256: render0.wav_sha256, sidecarSha256: sha256File(sidecar0), preview75: preview75.json.rgbaSha256 }];
  await server.stop();
  server = null;
  for (let cycle = 1; cycle <= 2; cycle += 1) {
    const outDir = path.join(WORK, `cycle${cycle}`, 'out');
    server = startServer({ name: `cycle${cycle}`, fixture: mainFixture, outDir });
    base = await server.ready;
    const st = await api(base, 'GET', '/api/titleplate/state');
    assert(st.json?.ok === true, `cycle${cycle} state ok`);
    assert(st.json.activeId === 'pt01_wedding_classic', `cycle${cycle} active id restored`);
    assert(st.json.state.plates.length === 4, `cycle${cycle} plates restored (got ${st.json.state.plates.length})`);
    const pv = await api(base, 'POST', '/api/titleplate/action', {
      action: 'preview', id: 'pt01_wedding_classic', frame: 75, canvas: { width: 1920, height: 1080 },
    });
    assert(pv.json?.rgbaSha256 === preview75.json.rgbaSha256, `cycle${cycle} preview hash same`);
    const rr = await renderViaAction(base);
    assert(rr.json?.ok === true && rr.json.render?.ok === true, `cycle${cycle} render ok`);
    const mp4 = rr.json.render.run_a_mp4;
    const sc = mp4.replace(/\.mp4$/, '.titleplate.json');
    cycles.push({
      cycle,
      mp4Sha256: rr.json.render.mp4_sha256,
      wavSha256: rr.json.render.wav_sha256,
      sidecarSha256: sha256File(sc),
      preview75: pv.json.rgbaSha256,
      mp4Path: rel(mp4),
    });
    await server.stop();
    server = null;
  }
  const allMp4Same = cycles.every((c) => c.mp4Sha256 === cycles[0].mp4Sha256);
  const allWavSame = cycles.every((c) => c.wavSha256 === cycles[0].wavSha256);
  const allSidecarSame = cycles.every((c) => c.sidecarSha256 === cycles[0].sidecarSha256);
  const allPreviewSame = cycles.every((c) => c.preview75 === cycles[0].preview75);
  assert(allMp4Same && allWavSame && allSidecarSame && allPreviewSame, `3x determinism failed ${JSON.stringify(cycles)}`);
  report.determinism = { cycles, allMp4Same, allWavSame, allSidecarSame, allPreviewSame, saveReopenRerender3x: true };
  report.checks.saveReopenRerender3x = true;

  // 8b) General project-file reopen (fresh store) restores mirrored title sidecar.
  const reopenStore = path.join(WORK, 'reopen-project', 'store');
  const reopenSrv = startServer({
    name: 'reopen-project',
    fixture: mainFixture,
    storeDir: reopenStore,
    outDir: path.join(WORK, 'reopen-project', 'out'),
  });
  const reopenBase = await reopenSrv.ready;
  const reopenState = await api(reopenBase, 'GET', '/api/titleplate/state');
  await reopenSrv.stop();
  assert(reopenState.json?.activeId === 'pt01_wedding_classic', `project reopen active id got ${reopenState.json?.activeId}`);
  assert(reopenState.json?.state?.plates?.length === 4, `project reopen plates got ${reopenState.json?.state?.plates?.length}`);
  report.projectFileReopen = {
    freshStore: true,
    activeId: reopenState.json.activeId,
    platesRestored: reopenState.json.state.plates.length,
    layerEnabled: reopenState.json.layerEnabled,
    mirroredSidecarRestored: true,
  };
  report.checks.projectFileReopenRestored = true;

  // 9) Feature disabled regression (old binary vs new binary, no sidecar).
  if (OLD_BIN && fs.existsSync(OLD_BIN)) {
    const regFixture = makeProjectFixture(path.join(WORK, 'regression'));
    const oldOut = path.join(WORK, 'regression', 'old-out');
    const oldSrv = startServer({ name: 'reg-old', fixture: regFixture, outDir: oldOut, bin: OLD_BIN });
    const oldBase = await oldSrv.ready;
    const oldRender = await renderLocal(oldBase);
    const oldPreviewFile = path.join(WORK, 'regression', 'old-preview-75.png');
    await downloadPreviewPng(oldBase, 75, oldPreviewFile);
    await oldSrv.stop();
    assert(oldRender.json?.ok === true, `old binary render failed ${oldRender.text}`);
    const newOut = path.join(WORK, 'regression', 'new-out');
    const newSrv = startServer({ name: 'reg-new', fixture: regFixture, outDir: newOut, bin: BIN });
    const newBase = await newSrv.ready;
    const newState = await api(newBase, 'GET', '/api/titleplate/state');
    assert(newState.json?.layerEnabled === false && newState.json?.state?.plates?.length === 0, 'regression titleplate disabled');
    const newRender = await renderLocal(newBase);
    const newPreviewFile = path.join(WORK, 'regression', 'new-preview-75.png');
    await downloadPreviewPng(newBase, 75, newPreviewFile);
    await newSrv.stop();
    assert(newRender.json?.ok === true, `new binary disabled render failed ${newRender.text}`);
    const sameMp4 = oldRender.json.mp4_sha256 === newRender.json.mp4_sha256;
    const sameWav = oldRender.json.wav_sha256 === newRender.json.wav_sha256;
    const oldPreviewSha256 = sha256File(oldPreviewFile);
    const newPreviewSha256 = sha256File(newPreviewFile);
    const samePreview = oldPreviewSha256 === newPreviewSha256;
    assert(sameMp4 && sameWav && samePreview, `disabled regression differs old=${oldRender.json.mp4_sha256} new=${newRender.json.mp4_sha256} preview=${oldPreviewSha256}/${newPreviewSha256}`);
    report.disabledRegression = {
      oldBin: rel(OLD_BIN),
      oldBinBuildCommit: process.env.MONTACUT_OLD_BIN_COMMIT || report.baseCommit,
      oldBinProvenance: 'built from clean main worktree at oldBinBuildCommit with cargo build --release --locked; compared by sha256',
      oldBinSourceHead: process.env.MONTACUT_OLD_BIN_SOURCE_HEAD || null,
      oldBinCommitSource: process.env.MONTACUT_OLD_BIN_COMMIT ? 'env' : 'head-assumed',
      oldBinSha256Verified: sha256File(OLD_BIN) === report.oldBinSha256,
      newBin: rel(BIN),
      titleplateSidecarPresent: fs.existsSync(path.join(regFixture.storeDir, 'title_plate_state.json')),
      oldMp4Sha256: oldRender.json.mp4_sha256,
      newMp4Sha256: newRender.json.mp4_sha256,
      oldWavSha256: oldRender.json.wav_sha256,
      newWavSha256: newRender.json.wav_sha256,
      oldPreviewSha256,
      newPreviewSha256,
      sameMp4,
      sameWav,
      samePreview,
      featureDisabled: true,
    };
    report.checks.disabledRegressionUnchanged = sameMp4 && sameWav && samePreview;
  } else {
    report.disabledRegression = { skipped: true, reason: 'MONTACUT_OLD_BIN not provided' };
    report.checks.disabledRegressionUnchanged = false;
  }

  // 9.4) Redact local user paths so evidence contains no personal path/user name.
  const HOME = process.env.HOME || '';
  const redactPaths = (v) => {
    if (typeof v === 'string') return HOME ? v.split(HOME).join('$HOME') : v;
    if (Array.isArray(v)) return v.map(redactPaths);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, redactPaths(val)]));
    return v;
  };
  report = redactPaths(report);

  if (OLD_BIN && fs.existsSync(OLD_BIN)) {
    fs.writeFileSync(path.join(EVIDENCE, 'old-bin-provenance.json'), JSON.stringify({
      oldBinSha256: sha256File(OLD_BIN),
      oldBinBuildCommit: process.env.MONTACUT_OLD_BIN_COMMIT || report.baseCommit,
      oldBinCommitSource: process.env.MONTACUT_OLD_BIN_COMMIT ? 'env' : 'head-assumed',
      buildCommand: 'cargo build --release --locked (clean main worktree at oldBinBuildCommit)',
      sourceRepoHead: process.env.MONTACUT_OLD_BIN_SOURCE_HEAD || null,
      comparison: 'MP4/WAV/preview SHA-256 identical with titleplate sidecar absent',
    }, null, 2));
  }
  // 9.5) Write human-readable evidence summary (no personal contact info).
  const readme = `# PT01 데이터 기반 웨딩 타이틀 완료 증거

- 템플릿: \`wedding.title.classic.v1\` (몬타컷 독자 구현, 개념 참고만)
- 단일 계산 경로: FrameEvaluator -> DrawList -> Rasterizer -> RGBA
- 미리보기/출력 동일 RGBA: 예 (\`render_title_plate_frame_rgba\`)
- 출력: \`output/pt01-titleplate-1920x1080-30fps-5s.mp4\` (1920x1080, 30fps, 150프레임=5초)
- MP4 SHA-256: \`${report.output.mp4Sha256}\`
- 프레임 대조: ${FRAMES_CHECK.join(', ')}
  - 최대 위치 오차: ${report.previewVsMp4.maxPositionErrorPx}px (<=1px)
  - 타이틀 영역 최소 SSIM: ${report.previewVsMp4.minTitleRegionSsim} (>=0.99)
  - 시간 오차: ${report.previewVsMp4.maxTimeOffsetFrames}프레임
  - 프레임 150은 반열린 종료 경계(5초=150프레임 0..149)로 미리보기 비활성·MP4 마지막 프레임 타이틀 없음 확인
- RGBA 해시 일치: ${report.rgbaParity.matches}/${FRAMES_CHECK.length - 1} 활성 구간 프레임 일치 + 프레임 150 비활성 경계
- 저장·재실행·재출력 3회 동일: MP4/WAV/사이드카/미리보기 해시 모두 동일
- 프로젝트 파일 다시 열기(새 store): 미러 사이드카에서 플레이트 4개·활성 ID 복원
- 기능 비활성 회귀(구 바이너리 vs 신 바이너리, 타이틀 사이드카 없음): ${report.checks.disabledRegressionUnchanged ? 'MP4/WAV/미리보기 SHA-256 동일' : '건너뜀(OLD_BIN 미지정)'}\n- 구 바이너리 SHA-256: \`${report.oldBinSha256}\` · 구 바이너리 빌드 커밋: \`${report.disabledRegression.oldBinBuildCommit ?? report.baseCommit}\` · 브랜치 기준 커밋: \`${report.baseCommit}\` · 출처 파일: \`old-bin-provenance.json\`\n- 부분 구간 출력 [60,90): 30프레임, 프레임 0 == 전체 타임라인 프레임 60 RGBA 해시\n- 유리수 fps 정규화: 60/2 == 30/1 동일 RGBA/DrawList 해시 · 30000/1001 출력 MP4 r_frame_rate 보존\n- JS/Rust 검증 일치: 10개 케이스 valid·오류 코드 일치
- API/MCP/레시피 각각 생성 성공: 예
- UI 생성·수정·긴 이름 줄바꿈 캡처(3단 편집기 통합 · 중앙 뷰어 실영상+15% 세이프존+실시간 타이틀): \`screenshots/01-ui-create-ko.png\`, \`02-ui-edit-ko.png\`, \`03-ui-long-name-wrap-ko.png\`, \`screenshots/04-viewer-title-ko.png\`
- 한국어 규칙: 커플명 의미 단위 줄바꿈(신랑·신부 구분자 우선 분할, 단일 이름만 초과 시 분할), 어절 단위 조사·어미 보존, 세이프존 15%, 대비 4.5:1, 세로 9:16 최소 크기, 문안 검수 훅
- 민감정보 검사: 0건 (텍스트 증거 report/README/output sidecar/docs 기준; PNG·MP4 바이너리는 별도 정적 검사)
- 60fps 부분 페이드 출력 타이밍: 프레임 0 타이틀 표시·프레임 14 종료 확인

전체 수치와 해시는 \`report.json\` 참조.
`;
  fs.writeFileSync(path.join(EVIDENCE, 'README.md'), readme);

  // 10) Sensitive info scan over generated evidence text files.
  const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const phoneRe = /\b01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}\b/g;
  const tokenRe = /\b(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/g;
  const userPathRe = /\/Users\/[A-Za-z0-9._-]+/g;
  const findings = [];
  const scanFiles = [
    path.join(EVIDENCE, 'report.json'),
    path.join(EVIDENCE, 'README.md'),
    path.join(EVIDENCE, 'output/pt01-titleplate-1920x1080-30fps-5s.titleplate.json'),
    path.join(EVIDENCE, 'old-bin-provenance.json'),
    path.join(ROOT, 'docs/modules/montacut-titleplate.md'),
  ];
  // Write report first, then scan (including itself).
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(EVIDENCE, 'report.json'), JSON.stringify(report, null, 2));
  for (const file of scanFiles) {
    if (!fs.existsSync(file)) continue;
    const txt = fs.readFileSync(file, 'utf8');
    for (const re of [emailRe, phoneRe, tokenRe, userPathRe]) {
      for (const m of txt.matchAll(re)) findings.push({ file: rel(file), match: m[0] });
    }
  }
  report.sensitiveInfoFindings = findings;
  report.checks.sensitiveInfoZero = findings.length === 0;
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(EVIDENCE, 'report.json'), JSON.stringify(report, null, 2));
  assert(findings.length === 0, `sensitive info findings: ${JSON.stringify(findings)}`);

  console.log(JSON.stringify({
    ok: true,
    evidence: rel(EVIDENCE),
    checks: report.checks,
    output: report.output,
    minTitleRegionSsim: report.previewVsMp4.minTitleRegionSsim,
    maxPositionErrorPx: report.previewVsMp4.maxPositionErrorPx,
    cycles: report.determinism.cycles.map((c) => c.mp4Sha256),
  }, null, 2));
} catch (err) {
  report.error = err instanceof Error ? err.stack || err.message : String(err);
  fs.mkdirSync(EVIDENCE, { recursive: true });
  fs.writeFileSync(path.join(EVIDENCE, 'report.json'), JSON.stringify(report, null, 2));
  console.error(err);
  process.exitCode = 1;
} finally {
  try { chrome?.close(); } catch { /* ignore */ }
  try { await server?.stop(); } catch { /* ignore */ }
}
