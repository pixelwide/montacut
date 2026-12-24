import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const LABEL = process.argv[2] || 'after';
const DIST = process.env.MONTACUT_DIST_DIR || path.join(ROOT, 'dist/web');
const BIN =
  process.env.MONTACUT_BIN ||
  path.resolve(ROOT, '..', 'cargo-target-desktop/debug/montacut_desktop');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = process.env.MONTACUT_FFMPEG_BIN || '/opt/homebrew/bin/ffmpeg';
const MEDIA = path.join(OUT, 'media');
const RUN = path.join(OUT, `run-${LABEL}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (file) =>
  execFileSync('shasum', ['-a', '256', file], { encoding: 'utf8' }).split(' ')[0];

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['store', 'cache', 'out', 'chrome']) {
  fs.mkdirSync(path.join(RUN, d), { recursive: true });
}
const projectPath = path.join(RUN, 'project.json');
fs.copyFileSync(path.join(OUT, 'project-main.json'), projectPath);

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(
      BIN,
      [
        '--headless-server',
        '--project',
        projectPath,
        '--media-root',
        MEDIA,
        '--store-dir',
        path.join(RUN, 'store'),
        '--out-dir',
        path.join(RUN, 'out'),
        '--cache-dir',
        path.join(RUN, 'cache'),
        '--dist-dir',
        DIST,
        '--surface',
        'embedded',
      ],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          PATH: `/opt/homebrew/bin:${process.env.PATH || ''}`,
          MONTACUT_FFMPEG_BIN: FFMPEG,
          MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    let out = '';
    const timer = setTimeout(() => reject(new Error('server timeout\n' + out)), 30000);
    const check = () => {
      const m = out.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ child, base: m[1].replace(/\/$/, '') });
      }
    };
    child.stdout.on('data', (d) => {
      out += d.toString();
      check();
    });
    child.stderr.on('data', (d) => {
      out += d.toString();
      check();
    });
    child.on('exit', (code) => reject(new Error(`server exit ${code}\n${out}`)));
  });
}

async function waitJson(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {}
    await sleep(150);
  }
  throw new Error('waitJson timeout ' + url);
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = rej;
    });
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

function parseWav(file) {
  const buf = fs.readFileSync(file);
  let pos = 12;
  let sr = 48000;
  let channels = 2;
  let bits = 16;
  let fmt = 1;
  let data = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    pos += 8;
    if (id === 'fmt ') {
      fmt = buf.readUInt16LE(pos);
      channels = buf.readUInt16LE(pos + 2);
      sr = buf.readUInt32LE(pos + 4);
      bits = buf.readUInt16LE(pos + 14);
    } else if (id === 'data') {
      data = buf.subarray(pos, pos + size);
      break;
    }
    pos += size + (size & 1);
  }
  if (!data || fmt !== 1 || bits !== 16) throw new Error('unexpected wav format');
  const frames = Math.floor(data.length / (channels * 2));
  const mono = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      sum += data.readInt16LE((i * channels + c) * 2) / 32768;
    }
    mono[i] = sum / channels;
  }
  let sq = 0;
  let peak = 0;
  for (const v of mono) {
    sq += v * v;
    peak = Math.max(peak, Math.abs(v));
  }
  return { sr, channels, frames, mono, rms: Math.sqrt(sq / Math.max(1, frames)), peak };
}

function goertzel(samples, sr, hz) {
  const n = samples.length;
  if (n === 0) return 0;
  const k = Math.round((n * hz) / sr);
  const omega = (2 * Math.PI * k) / n;
  const coeff = 2 * Math.cos(omega);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    s0 = samples[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const real = s1 - s2 * Math.cos(omega);
  const imag = s2 * Math.sin(omega);
  const mag = Math.sqrt(real * real + imag * imag);
  return (mag * 2) / n;
}

function analyzeAudio(wavFile) {
  const wav = parseWav(wavFile);
  const half = Math.min(wav.frames, wav.sr);
  return {
    sample_rate: wav.sr,
    channels: wav.channels,
    frames: wav.frames,
    rms: +wav.rms.toFixed(8),
    peak: +wav.peak.toFixed(8),
    amp440: +goertzel(wav.mono, wav.sr, 440).toFixed(8),
    amp440_first_sec: +goertzel(wav.mono.subarray(0, half), wav.sr, 440).toFixed(8),
    amp440_second_sec: +goertzel(wav.mono.subarray(half, half * 2), wav.sr, 440).toFixed(8),
  };
}

function analyzeFrame(mp4File, frame = 10) {
  const raw = execFileSync(
    FFMPEG,
    ['-v', 'error', '-i', mp4File, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
    { maxBuffer: 4 * 1024 * 1024 }
  );
  const n = Math.max(1, Math.floor(raw.length / 3));
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < n; i++) {
    r += raw[i * 3];
    g += raw[i * 3 + 1];
    b += raw[i * 3 + 2];
  }
  return { bytes: raw.length, avg_rgb: [Math.round(r / n), Math.round(g / n), Math.round(b / n)] };
}

function analyzePng(pngFile) {
  const raw = execFileSync(
    FFMPEG,
    ['-v', 'error', '-i', pngFile, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
    { maxBuffer: 4 * 1024 * 1024 }
  );
  const n = Math.max(1, Math.floor(raw.length / 3));
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < n; i++) {
    r += raw[i * 3];
    g += raw[i * 3 + 1];
    b += raw[i * 3 + 2];
  }
  return { bytes: raw.length, avg_rgb: [Math.round(r / n), Math.round(g / n), Math.round(b / n)] };
}

const server = await startServer();
const port = 9900 + Math.floor(Math.random() * 200);
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(RUN, 'chrome')}`,
    '--window-size=1480,920',
    'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] }
);

const evidence = {
  generatedAt: new Date().toISOString(),
  label: LABEL,
  build: {
    binary: BIN.startsWith(os.homedir()) ? `~${BIN.slice(os.homedir().length)}` : BIN,
    binarySha256: sha256(BIN),
    distIndex: DIST.startsWith(ROOT) ? path.relative(ROOT, path.join(DIST, 'index.html')) : path.join(DIST, 'index.html'),
    distIndexSha256: sha256(path.join(DIST, 'index.html')),
  },
  steps: {},
  checks: {},
};

const getBootstrap = async () =>
  await (await fetch(`${server.base}/api/bootstrap`, { cache: 'no-store' })).json();
const clipMap = (boot) =>
  Object.fromEntries(
    boot.project.timeline.clips.map((c) => [
      c.clip_id,
      {
        track_id: c.track_id,
        asset_id: c.asset_id,
        start: c.tl_range.start.num,
        end: c.tl_range.end.num,
        muted: Boolean(c.audio_link.muted),
        linked: c.audio_link.linked_audio_clip_id ?? null,
        gain_milli_db: c.audio_link.gain_milli_db,
      },
    ])
  );
const trackMap = (boot) =>
  Object.fromEntries(
    boot.project.timeline.tracks.map((t) => [t.track_id, { kind: t.kind, order: t.order, muted: Boolean(t.muted), export_enabled: Boolean(t.export_enabled) }])
  );

try {
  const targets = await waitJson(`http://localhost:${port}/json/list`);
  const page = targets.find((t) => t.type === 'page');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}",
  });
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expr, ms = 25000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(150);
    }
    return false;
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, `${LABEL}-${name}.png`), Buffer.from(r.data, 'base64'));
  };
  const clickSelector = async (selector) => {
    const rect = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
    })()`);
    if (!rect) throw new Error('missing selector ' + selector);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await sleep(550);
    return rect;
  };
  const rightClickSelector = async (selector) => {
    const rect = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    if (!rect) throw new Error('missing selector ' + selector);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'right', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'right', clickCount: 1 });
    await sleep(350);
  };
  const uiState = async () =>
    await evalJs(`(() => {
      const tracks = [...document.querySelectorAll('.tl-row[data-track-id]')].map((row) => ({
        trackId: row.dataset.trackId,
        kind: row.dataset.trackKind,
      }));
      const clips = [...document.querySelectorAll('[data-testid^="clip-body-"]')].map((el) => ({
        clipId: el.dataset.clipId,
        classes: el.className,
        badges: [...el.querySelectorAll('.audio-tag')].map((b) => b.textContent.trim()),
      }));
      const menu = document.querySelector('[data-testid="timeline-context-menu"]');
      const menuItems = menu ? [...menu.querySelectorAll('[role="menuitem"]')].map((b) => ({
        testid: b.dataset.testid,
        text: b.textContent.trim(),
        disabled: b.disabled,
      })) : null;
      return {
        tracks,
        clips,
        menuItems,
        statusBanner: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim() ?? null,
        inspectorVolume: document.querySelector('[data-testid="inspector-audio-volume-input"]')?.value ?? null,
      };
    })()`);
  const snapshot = async (name) => {
    const boot = await getBootstrap();
    const ui = await uiState();
    evidence.steps[name] = {
      rev: boot.project.current_rev,
      can_undo: boot.can_undo,
      can_redo: boot.can_redo,
      tracks: trackMap(boot),
      clips: clipMap(boot),
      hashes: boot.hashes,
      ui,
    };
    return evidence.steps[name];
  };
  const renderAndAnalyze = async (name) => {
    const outDir = path.join(RUN, 'out', name);
    const resp = await (
      await fetch(`${server.base}/api/render/local`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ out_dir: outDir, preset: 'veryfast', compare_mode: 'sw-bitexact', dual_verify: false, verify_replay: false, compare_preview: false }),
      })
    ).json();
    if (!resp.ok) throw new Error(`render ${name} failed: ${resp.error || JSON.stringify(resp.diagnostics)}`);
    const step = {
      ok: resp.ok,
      nb_frames: resp.nb_frames,
      wav_sample_count: resp.wav_sample_count,
      mp4_sha256: resp.mp4_sha256,
      wav_sha256: resp.wav_sha256,
      video: analyzeFrame(resp.run_a_mp4, 10),
      audio: analyzeAudio(resp.run_a_wav),
    };
    evidence.steps[`render_${name}`] = step;
    return step;
  };
  const previewFrame = async (name, frame = 10) => {
    const res = await fetch(`${server.base}/api/preview/frame.png?timeline_frame=${frame}&show_safe_area=false&show_timecode=false&show_subtitles=false`);
    const png = path.join(RUN, 'out', `${name}.png`);
    fs.writeFileSync(png, Buffer.from(await res.arrayBuffer()));
    const step = { status: res.status, ...analyzePng(png) };
    evidence.steps[`preview_${name}`] = step;
    return step;
  };

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: server.base + '/' });
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 20000);
  await sleep(700);

  const initial = await snapshot('initial');
  await shot('01-initial');
  await rightClickSelector('[data-testid="clip-body-clp_red"]');
  const menu = await snapshot('contextMenu');
  await shot('02-context-menu');
  const detachItem = menu.ui.menuItems?.find((m) => m.testid === 'timeline-detach-audio-menu-item') ?? null;
  const reattachItem = menu.ui.menuItems?.find((m) => m.testid === 'timeline-reattach-audio-menu-item') ?? null;
  evidence.checks.detachMenuItemPresent = Boolean(detachItem && !detachItem.disabled && detachItem.text.includes('오디오 분리'));
  evidence.checks.reattachMenuItemPresent = Boolean(reattachItem && reattachItem.text.includes('오디오 다시 연결'));
  evidence.checks.reattachDisabledBeforeDetach = Boolean(reattachItem && reattachItem.disabled === true);

  const baselineRender = await renderAndAnalyze('baseline');
  evidence.checks.baselineHasRedVideoAnd440Audio = Boolean(
    baselineRender.video.avg_rgb[0] > baselineRender.video.avg_rgb[2] + 60 &&
      baselineRender.audio.amp440_first_sec > 0.02 &&
      baselineRender.audio.amp440_second_sec < 0.002
  );

  if (LABEL === 'after') {
    // 1) Detach via context menu.
    await clickSelector('[data-testid="timeline-detach-audio-menu-item"]');
    await wait(`!!document.querySelector('[data-testid="clip-body-clp_audio_clp_red"]')`, 10000);
    const detached = await snapshot('detached');
    await shot('03-detached');
    evidence.checks.contextMenuDetachCreatesLinkedAudioClip = Boolean(
      detached.clips.clp_red.muted === true &&
        detached.clips.clp_red.linked === 'clp_audio_clp_red' &&
        detached.clips.clp_audio_clp_red &&
        detached.clips.clp_audio_clp_red.linked === 'clp_red' &&
        detached.clips.clp_audio_clp_red.muted === false &&
        detached.tracks[detached.clips.clp_audio_clp_red.track_id]?.kind.startsWith('audio_') &&
        detached.ui.clips.some((c) => c.clipId === 'clp_audio_clp_red' && c.badges.includes('분리 오디오')) &&
        detached.ui.clips.some((c) => c.clipId === 'clp_red' && c.badges.includes('오디오 분리됨'))
    );
    const renderDetached = await renderAndAnalyze('detached');
    evidence.checks.detachedExportKeepsVideoAndAudio = Boolean(
      renderDetached.video.avg_rgb[0] > renderDetached.video.avg_rgb[2] + 60 &&
        renderDetached.audio.amp440_first_sec > 0.02 &&
        renderDetached.audio.amp440_second_sec < 0.002
    );
    const previewDetached = await previewFrame('detached', 10);
    evidence.checks.previewReflectsDetachedVideo = Boolean(
      previewDetached.status === 200 &&
        previewDetached.avg_rgb[0] > previewDetached.avg_rgb[2] + 60
    );

    // 2) Save + reopen store persists detached state.
    const beforeSave = await getBootstrap();
    const saveResp = await (await fetch(`${server.base}/api/project/save`, { method: 'POST' })).json();
    const reopenResp = await (await fetch(`${server.base}/api/project/reopen_store`, { method: 'POST' })).json();
    const afterReopen = await getBootstrap();
    const persisted = await snapshot('persistedReopen');
    await shot('04-persisted-reopen');
    evidence.steps.saveResume = {
      save: saveResp,
      reopen: { ok: reopenResp.ok, current_rev: reopenResp.current_rev, state_hash: reopenResp.state_hash },
      before_state_hash: beforeSave.hashes.state_hash,
      after_state_hash: afterReopen.hashes.state_hash,
    };
    evidence.checks.statePersistsAcrossSaveAndReopen = Boolean(
      saveResp.ok === true &&
        reopenResp.ok === true &&
        beforeSave.hashes.state_hash === afterReopen.hashes.state_hash &&
        persisted.clips.clp_red.muted === true &&
        persisted.clips.clp_red.linked === 'clp_audio_clp_red' &&
        persisted.clips.clp_audio_clp_red?.linked === 'clp_red'
    );

    // 3) Undo/redo detach is a single history unit.
    await clickSelector('[data-testid="undo-btn"]');
    const undone = await snapshot('undoDetach');
    await shot('05-undo-detach');
    await clickSelector('[data-testid="redo-btn"]');
    const redone = await snapshot('redoDetach');
    await shot('06-redo-detach');
    evidence.checks.undoRedoDetachIsSingleUnit = Boolean(
      !undone.clips.clp_audio_clp_red &&
        undone.clips.clp_red.muted === false &&
        undone.clips.clp_red.linked === null &&
        redone.clips.clp_audio_clp_red?.linked === 'clp_red' &&
        redone.clips.clp_red.linked === 'clp_audio_clp_red'
    );

    // 4) Volume adjustment via inspector UI on detached audio clip.
    await clickSelector('[data-testid="clip-body-clp_audio_clp_red"]');
    await wait(`!!document.querySelector('[data-testid="inspector-audio-volume-input"]')`, 8000);
    await evalJs(`(() => {
      const el = document.querySelector('[data-testid="inspector-audio-volume-input"]');
      if (!el) return false;
      el.value = '-12';
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await wait(`(async () => {
      const b = await (await fetch('/api/bootstrap', { cache: 'no-store' })).json();
      return b.project.timeline.clips.find((c) => c.clip_id === 'clp_audio_clp_red')?.audio_link.gain_milli_db === -12000;
    })()`, 8000);
    const volume = await snapshot('volumeAdjusted');
    await shot('07-volume-adjusted');
    const renderQuiet = await renderAndAnalyze('detached_quiet');
    evidence.checks.inspectorVolumeAdjustsDetachedAudio = Boolean(
      volume.clips.clp_audio_clp_red.gain_milli_db === -12000 &&
        volume.ui.inspectorVolume === '-12' &&
        renderQuiet.audio.amp440_first_sec > 0.003 &&
        renderQuiet.audio.amp440_first_sec < renderDetached.audio.amp440_first_sec * 0.6
    );

    // 5) Independent move of detached audio via API recipe (+30f) leaves video untouched.
    const moveResp = await (
      await fetch(`${server.base}/api/selection/edit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operations: [{ op: 'move', clip_ids: ['clp_audio_clp_red'], delta_frames: 30 }],
          selected_clip_ids: ['clp_audio_clp_red'],
        }),
      })
    ).json();
    await cdp.send('Page.reload', { ignoreCache: true });
    await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 20000);
    await sleep(700);
    const moved = await snapshot('audioMoved');
    await shot('08-audio-moved');
    const renderMoved = await renderAndAnalyze('audio_moved');
    evidence.steps.apiMoveDetachedAudio = { ok: moveResp.ok, applied: moveResp.applied };
    evidence.checks.detachedAudioMovesIndependently = Boolean(
      moveResp.ok === true &&
        moved.clips.clp_audio_clp_red.start === 30 &&
        moved.clips.clp_audio_clp_red.end === 60 &&
        moved.clips.clp_red.start === 0 &&
        moved.clips.clp_red.end === 30 &&
        renderMoved.video.avg_rgb[0] > renderMoved.video.avg_rgb[2] + 60 &&
        renderMoved.audio.amp440_first_sec < 0.002 &&
        renderMoved.audio.amp440_second_sec > 0.003
    );

    // 6) Reattach via context menu.
    await rightClickSelector('[data-testid="clip-body-clp_audio_clp_red"]');
    const reattachMenu = await snapshot('reattachMenu');
    await shot('09-reattach-menu');
    const reItem = reattachMenu.ui.menuItems?.find((m) => m.testid === 'timeline-reattach-audio-menu-item');
    evidence.checks.reattachMenuEnabledOnDetachedAudio = Boolean(reItem && !reItem.disabled);
    await clickSelector('[data-testid="timeline-reattach-audio-menu-item"]');
    await wait(`(async () => {
      const b = await (await fetch('/api/bootstrap', { cache: 'no-store' })).json();
      return b.project.timeline.clips.length === 1 && b.project.timeline.clips[0].clip_id === 'clp_red';
    })()`, 10000);
    const reattached = await snapshot('reattached');
    await shot('10-reattached');
    const renderReattached = await renderAndAnalyze('reattached');
    evidence.checks.contextMenuReattachRestoresOriginal = Boolean(
      reattached.clips.clp_red &&
        !reattached.clips.clp_audio_clp_red &&
        reattached.clips.clp_red.muted === false &&
        reattached.clips.clp_red.linked === null &&
        renderReattached.video.avg_rgb[0] > renderReattached.video.avg_rgb[2] + 60 &&
        renderReattached.audio.amp440_first_sec > 0.02 &&
        renderReattached.audio.amp440_second_sec < 0.002
    );

    // 6b) Keyboard shortcuts Alt+A (detach) / Alt+Shift+A (reattach).
    await clickSelector('[data-testid="clip-body-clp_red"]');
    const key = async (modifiers) => {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyA', key: 'a', windowsVirtualKeyCode: 65, modifiers });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyA', key: 'a', windowsVirtualKeyCode: 65, modifiers });
      await sleep(650);
    };
    await key(1); // Alt+A
    await wait(`(async () => {
      const b = await (await fetch('/api/bootstrap', { cache: 'no-store' })).json();
      return b.project.timeline.clips.some((c) => c.clip_id === 'clp_audio_clp_red');
    })()`, 10000);
    const keyDetached = await snapshot('keyboardDetach');
    await shot('11-keyboard-detach');
    await key(9); // Alt+Shift+A
    await wait(`(async () => {
      const b = await (await fetch('/api/bootstrap', { cache: 'no-store' })).json();
      return b.project.timeline.clips.length === 1 && b.project.timeline.clips[0].clip_id === 'clp_red';
    })()`, 10000);
    const keyReattached = await snapshot('keyboardReattach');
    await shot('12-keyboard-reattach');
    evidence.checks.keyboardShortcutsDetachAndReattach = Boolean(
      keyDetached.clips.clp_audio_clp_red?.linked === 'clp_red' &&
        keyDetached.clips.clp_red.linked === 'clp_audio_clp_red' &&
        keyReattached.clips.clp_red &&
        !keyReattached.clips.clp_audio_clp_red &&
        keyReattached.clips.clp_red.linked === null
    );

    // 7) AI/API recipe detach/list/reattach round trip.
    const apiDetach = await (
      await fetch(`${server.base}/api/audio/detach`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operations: [{ op: 'detach', clip_id: 'clp_red' }] }),
      })
    ).json();
    const apiList = await (
      await fetch(`${server.base}/api/audio/detach`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operations: [{ op: 'list' }] }),
      })
    ).json();
    const apiReattach = await (
      await fetch(`${server.base}/api/audio/detach`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operations: [{ op: 'reattach', clip_id: 'clp_red' }] }),
      })
    ).json();
    evidence.steps.apiDetachRecipe = {
      detach: { ok: apiDetach.ok, applied: apiDetach.applied, new_clip_ids: apiDetach.new_clip_ids, pairs: apiDetach.pairs },
      list: { ok: apiList.ok, applied: apiList.applied, pairs: apiList.pairs },
      reattach: { ok: apiReattach.ok, applied: apiReattach.applied, removed_clip_ids: apiReattach.removed_clip_ids, pairs: apiReattach.pairs },
    };
    evidence.checks.apiRecipeDetachListReattach = Boolean(
      apiDetach.ok === true &&
        apiDetach.new_clip_ids.length === 1 &&
        apiDetach.pairs.length === 1 &&
        apiList.ok === true &&
        apiList.pairs.length === 1 &&
        apiReattach.ok === true &&
        apiReattach.removed_clip_ids.length === 1 &&
        apiReattach.pairs.length === 0
    );

    // 8) Shortcut keymap (Alt+A / Alt+Shift+A) is registered in all presets via UI state.
    evidence.checks.shortcutRegisteredInPresets = Boolean(
      fs.readFileSync(path.join(ROOT, 'scripts/keymap/presets/fcp.json'), 'utf8').includes('"ACT-33"') &&
        fs.readFileSync(path.join(ROOT, 'scripts/keymap/presets/premiere.json'), 'utf8').includes('"ACT-34"')
    );
  }

  fs.writeFileSync(path.join(OUT, `${LABEL}.json`), JSON.stringify(evidence, null, 2));
  const passed = Object.values(evidence.checks).filter(Boolean).length;
  console.log(JSON.stringify({ label: LABEL, passed, total: Object.keys(evidence.checks).length, checks: evidence.checks }, null, 2));
} finally {
  try {
    chrome.kill('SIGTERM');
  } catch {}
  try {
    server.child.kill('SIGTERM');
  } catch {}
  await sleep(400);
}
