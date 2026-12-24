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
if (LABEL === 'before') {
  // Pre-feature builds use the strict IR schema without a `solo` track member.
  const legacy = JSON.parse(fs.readFileSync(path.join(OUT, 'project-main.json'), 'utf8'));
  for (const t of legacy.timeline.tracks) delete t.solo;
  fs.writeFileSync(projectPath, JSON.stringify(legacy));
} else {
  fs.copyFileSync(path.join(OUT, 'project-main.json'), projectPath);
}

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
  return {
    sample_rate: wav.sr,
    channels: wav.channels,
    frames: wav.frames,
    rms: +wav.rms.toFixed(8),
    peak: +wav.peak.toFixed(8),
    amp440: +goertzel(wav.mono, wav.sr, 440).toFixed(8),
    amp880: +goertzel(wav.mono, wav.sr, 880).toFixed(8),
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
  return {
    bytes: raw.length,
    avg_rgb: [Math.round(r / n), Math.round(g / n), Math.round(b / n)],
  };
}

const server = await startServer();
const port = 9700 + Math.floor(Math.random() * 200);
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
const trackMap = (boot) =>
  Object.fromEntries(
    boot.project.timeline.tracks.map((t) => [
      t.track_id,
      {
        muted: Boolean(t.muted),
        solo: Boolean(t.solo),
        export_enabled: Boolean(t.export_enabled),
      },
    ])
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
    const r = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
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
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: rect.x,
      y: rect.y,
      button: 'left',
      clickCount: 1,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: rect.x,
      y: rect.y,
      button: 'left',
      clickCount: 1,
    });
    await sleep(550);
    return rect;
  };
  const uiState = async () =>
    await evalJs(`(() => {
      const rows = [...document.querySelectorAll('.tl-row[data-track-id]')].map((row) => {
        const id = row.dataset.trackId;
        const solo = row.querySelector('[data-testid="track-solo-toggle-' + id + '"]');
        const mute = row.querySelector('[data-testid="track-mute-toggle-' + id + '"]');
        const info = (btn) => btn ? {
          text: btn.textContent.trim(),
          ariaLabel: btn.getAttribute('aria-label'),
          title: btn.getAttribute('title'),
          pressed: btn.getAttribute('aria-pressed'),
          icon: btn.querySelector('svg') ? 'svg' : null,
          w: +btn.getBoundingClientRect().width.toFixed(1),
          h: +btn.getBoundingClientRect().height.toFixed(1),
        } : null;
        return {
          trackId: id,
          rowClasses: row.className,
          solo: info(solo),
          mute: info(mute),
        };
      });
      return {
        rows,
        statusBanner: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim() ?? null,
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
        body: JSON.stringify({
          out_dir: outDir,
          preset: 'veryfast',
          compare_mode: 'sw-bitexact',
          dual_verify: false,
          verify_replay: false,
          compare_preview: false,
        }),
      })
    ).json();
    if (!resp.ok) {
      throw new Error(`render ${name} failed: ${resp.error || JSON.stringify(resp.diagnostics)}`);
    }
    const video = analyzeFrame(resp.run_a_mp4, 10);
    const audio = analyzeAudio(resp.run_a_wav);
    evidence.steps[`render_${name}`] = {
      ok: resp.ok,
      nb_frames: resp.nb_frames,
      wav_sample_count: resp.wav_sample_count,
      mp4_sha256: resp.mp4_sha256,
      wav_sha256: resp.wav_sha256,
      video,
      audio,
    };
    return evidence.steps[`render_${name}`];
  };

  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1480,
    height: 920,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send('Page.navigate', { url: server.base + '/' });
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(
    `document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`,
    20000
  );
  await sleep(700);
  const initial = await snapshot('initial');
  await shot('01-initial');

  const hasButtons = initial.ui.rows.length === 2 && initial.ui.rows.every((r) => r.solo && r.mute);
  evidence.checks.soloMuteIconButtonsPresent = hasButtons;
  if (!hasButtons) {
    evidence.checks.iconOnlyWithTooltips = false;
    fs.writeFileSync(path.join(OUT, `${LABEL}.json`), JSON.stringify(evidence, null, 2));
    const passed = Object.values(evidence.checks).filter(Boolean).length;
    console.log(JSON.stringify({ label: LABEL, passed, total: Object.keys(evidence.checks).length, checks: evidence.checks }, null, 2));
  } else {
    evidence.checks.iconOnlyWithTooltips = Boolean(
      initial.ui.rows.every(
        (r) =>
          r.solo.text === '' &&
          r.mute.text === '' &&
          r.solo.icon === 'svg' &&
          r.mute.icon === 'svg' &&
          r.solo.title.includes('(S)') &&
          r.mute.title.includes('(M)')
      )
    );

    // 1) Mute top track via UI icon click.
    await clickSelector('[data-testid="track-mute-toggle-trk_v1"]');
    const mutedV1 = await snapshot('mutedV1');
    await shot('02-muted-v1');
    evidence.checks.uiMuteToggleUpdatesProject = Boolean(
      mutedV1.tracks.trk_v1.muted === true &&
        mutedV1.tracks.trk_v2.muted === false &&
        mutedV1.ui.rows.find((r) => r.trackId === 'trk_v1').mute.pressed === 'true'
    );
    const renderMutedV1 = await renderAndAnalyze('muted_v1');
    evidence.checks.mutedTrackExcludedFromMp4VideoAndAudio = Boolean(
      renderMutedV1.video.avg_rgb[2] > renderMutedV1.video.avg_rgb[0] + 60 &&
        renderMutedV1.audio.amp880 > 0.02 &&
        renderMutedV1.audio.amp440 < 0.002
    );

    // 2) Undo/Redo through toolbar buttons.
    await clickSelector('[data-testid="undo-btn"]');
    const undoMute = await snapshot('undoMute');
    await clickSelector('[data-testid="redo-btn"]');
    const redoMute = await snapshot('redoMute');
    evidence.checks.undoRedoRestoresMute = Boolean(
      undoMute.tracks.trk_v1.muted === false &&
        redoMute.tracks.trk_v1.muted === true
    );
    await clickSelector('[data-testid="undo-btn"]');

    // 3) Solo top track via UI icon click.
    await clickSelector('[data-testid="track-solo-toggle-trk_v1"]');
    const soloV1 = await snapshot('soloV1');
    await shot('03-solo-v1');
    evidence.checks.uiSoloToggleUpdatesProject = Boolean(
      soloV1.tracks.trk_v1.solo === true &&
        soloV1.ui.rows.find((r) => r.trackId === 'trk_v1').solo.pressed === 'true' &&
        soloV1.ui.rows.find((r) => r.trackId === 'trk_v2').rowClasses.includes('track-solo-masked')
    );
    const renderSoloV1 = await renderAndAnalyze('solo_v1');
    evidence.checks.soloTrackOnlyInMp4VideoAndAudio = Boolean(
      renderSoloV1.video.avg_rgb[0] > renderSoloV1.video.avg_rgb[2] + 60 &&
        renderSoloV1.audio.amp440 > 0.02 &&
        renderSoloV1.audio.amp880 < 0.002
    );
    await clickSelector('[data-testid="track-solo-toggle-trk_v1"]');

    // 4) AI/API recipe: mute both tracks -> black video + silent WAV.
    const apiMute = await (
      await fetch(`${server.base}/api/tracks/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operations: [{ op: 'mute', track_ids: ['trk_v1', 'trk_v2'] }],
        }),
      })
    ).json();
    const mutedAll = await snapshot('apiMutedAll');
    await shot('04-muted-all');
    const renderMutedAll = await renderAndAnalyze('muted_all');
    evidence.steps.apiMuteRecipe = {
      ok: apiMute.ok,
      applied: apiMute.applied,
      track_output_state: apiMute.track_output_state,
    };
    evidence.checks.mutedAllOutputsBlackAndSilent = Boolean(
      renderMutedAll.video.avg_rgb.every((v) => v < 8) &&
        renderMutedAll.audio.rms < 0.0001 &&
        renderMutedAll.audio.peak === 0 &&
        mutedAll.tracks.trk_v1.muted === true &&
        mutedAll.tracks.trk_v2.muted === true
    );
    evidence.checks.apiRecipeReturnsEffectiveOutputState = Boolean(
      apiMute.ok === true &&
        apiMute.applied.length === 2 &&
        apiMute.track_output_state.every((s) => s.output_active === false)
    );

    // 5) API recipe: solo lower track only -> single track output.
    const apiSolo = await (
      await fetch(`${server.base}/api/tracks/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operations: [
            { op: 'unmute', track_ids: ['trk_v1', 'trk_v2'] },
            { op: 'solo', track_id: 'trk_v2' },
          ],
        }),
      })
    ).json();
    const soloV2 = await snapshot('apiSoloV2');
    await shot('05-solo-v2');
    const renderSoloV2 = await renderAndAnalyze('solo_v2');
    evidence.steps.apiSoloRecipe = {
      ok: apiSolo.ok,
      applied: apiSolo.applied,
      track_output_state: apiSolo.track_output_state,
    };
    evidence.checks.apiSoloLeavesSingleActiveTrack = Boolean(
      apiSolo.ok === true &&
        apiSolo.track_output_state.filter((s) => s.output_active).length === 1 &&
        apiSolo.track_output_state.find((s) => s.track_id === 'trk_v2').output_active === true &&
        soloV2.tracks.trk_v2.solo === true
    );
    evidence.checks.apiSoloOutputsOnlyLowerTrack = Boolean(
      renderSoloV2.video.avg_rgb[2] > renderSoloV2.video.avg_rgb[0] + 60 &&
        renderSoloV2.audio.amp880 > 0.02 &&
        renderSoloV2.audio.amp440 < 0.002
    );

    // 6) Project save + reopen from disk keeps solo/mute state.
    const beforeSave = await getBootstrap();
    const saveResp = await (await fetch(`${server.base}/api/project/save`, { method: 'POST' })).json();
    const reopenResp = await (
      await fetch(`${server.base}/api/project/reopen_store`, { method: 'POST' })
    ).json();
    const afterReopen = await getBootstrap();
    const persisted = await snapshot('persistedReopen');
    await shot('06-persisted-reopen');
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
        persisted.tracks.trk_v2.solo === true &&
        persisted.tracks.trk_v1.muted === false &&
        persisted.tracks.trk_v2.muted === false
    );

    // 7) API Undo/Redo restores persisted solo state.
    const undoResp = await (await fetch(`${server.base}/api/session/undo`, { method: 'POST' })).json();
    const redoResp = await (await fetch(`${server.base}/api/session/redo`, { method: 'POST' })).json();
    evidence.steps.apiUndoRedo = {
      undo_changed: undoResp.changed,
      undo_solo_v2: undoResp.project?.timeline?.tracks?.find((t) => t.track_id === 'trk_v2')?.solo,
      redo_changed: redoResp.changed,
      redo_solo_v2: redoResp.project?.timeline?.tracks?.find((t) => t.track_id === 'trk_v2')?.solo,
    };
    evidence.checks.apiUndoRedoRestoresSolo = Boolean(
      undoResp.changed === true &&
        undoResp.project.timeline.tracks.find((t) => t.track_id === 'trk_v2').solo === false &&
        redoResp.changed === true &&
        redoResp.project.timeline.tracks.find((t) => t.track_id === 'trk_v2').solo === true
    );

    fs.writeFileSync(path.join(OUT, `${LABEL}.json`), JSON.stringify(evidence, null, 2));
    const passed = Object.values(evidence.checks).filter(Boolean).length;
    console.log(JSON.stringify({ label: LABEL, passed, total: Object.keys(evidence.checks).length, checks: evidence.checks }, null, 2));
  }
} finally {
  try {
    chrome.kill('SIGTERM');
  } catch {}
  try {
    server.child.kill('SIGTERM');
  } catch {}
  await sleep(400);
}
