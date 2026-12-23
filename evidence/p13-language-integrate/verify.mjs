import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(outDir, '../..');
const cbWork = path.resolve(repoRoot, '..');
const bin = process.env.MONTACUT_DESKTOP_BIN || '/Volumes/montacut-vol/cargo-target/release/montacut_desktop';
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const srcMediaRoot = path.join(cbWork, 'monta-integrated-complete/media');
const srcMainProject = path.join(cbWork, 'monta-integrated-complete/project-main.json');
const runRoot = path.join(outDir, 'run');
fs.rmSync(runRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
fs.mkdirSync(runRoot, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
  MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  MONTACUT_RUNTIME_CACHE: '/Volumes/montacut-vol/montacut-runtime-cache-p13',
  MONTACUT_U05_CACHE: '/Volumes/montacut-vol/u05-cache',
  CARGO_TARGET_DIR: '/Volumes/montacut-vol/cargo-target',
};

function startServer(name, extraArgs) {
  const dir = path.join(runRoot, name);
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const args = [
    '--headless-server', ...extraArgs,
    '--media-root', path.join(dir, 'media'),
    '--cache-dir', path.join(dir, 'cache'),
    '--out-dir', path.join(dir, 'out'),
    '--dist-dir', path.join(repoRoot, 'dist/web'),
    '--surface', 'embedded',
  ];
  const proc = spawn(bin, args, { cwd: repoRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  proc.stdout.on('data', (d) => (logs += d));
  proc.stderr.on('data', (d) => (logs += d));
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
    proc.on('exit', (code) => reject(new Error(`server exit ${code} ${name}\n${logs}`)));
  });
  return { proc, ready, getLogs: () => logs, dir };
}

async function openChrome(port, runName) {
  const chrome = spawn(
    chromePath,
    [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.join(runRoot, runName, 'chrome-profile')}`,
      '--window-size=1480,920', 'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore'] }
  );
  let target = null;
  for (let i = 0; i < 100; i++) {
    try {
      const list = await (await fetch(`http://localhost:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
      if (target) break;
    } catch {}
    await sleep(150);
  }
  if (!target) throw new Error('no chrome target');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  const handlers = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      return;
    }
    if (m.method && handlers.has(m.method)) {
      for (const h of handlers.get(m.method)) h(m.params);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expr, opts = {}) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, ...opts });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(outDir, name), Buffer.from(r.data, 'base64'));
  };
  const wait = async (expr, ms = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(120);
    }
    throw new Error(`wait timeout: ${expr}`);
  };
  const setViewport = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await setViewport(1480, 920);
  try { await send('Browser.grantPermissions', { origin: 'http://localhost', permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }); } catch {}
  return { chrome, send, evalJs, shot, wait, setViewport };
}

function runCmd(cmd, args, timeout = 30000) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, status: 0, out };
  } catch (e) {
    return { ok: false, status: e.status ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

function prepareMainDir() {
  const dir = path.join(runRoot, 'main');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(srcMediaRoot, path.join(dir, 'media'), { recursive: true });
  fs.copyFileSync(srcMainProject, path.join(dir, 'project.json'));
  return {
    dir,
    project: path.join(dir, 'project.json'),
    store: path.join(dir, 'store'),
    outRenders: path.join(dir, 'out', 'renders'),
  };
}

const verification = {
  generatedAt: new Date().toISOString(),
  viewport: { width: 1480, height: 920 },
  binary: bin,
  webIndexSha256: runCmd('/usr/bin/shasum', ['-a', '256', path.join(repoRoot, 'dist/web/index.html')]).out.trim().split(/\s+/)[0],
  steps: {},
};

async function main() {
  const m = prepareMainDir();
  const { proc, ready, getLogs } = startServer('main', ['--project', m.project, '--store-dir', m.store]);
  const base = await ready;
  const c = await openChrome(9521, 'main');
  try {
    // 1. First-run language selection screen.
    await c.send('Page.navigate', { url: base + '/' });
    await c.wait(`!!document.querySelector('[data-testid="language-select-screen"]')`, 30000);
    await sleep(350);
    await c.shot('checklist-11-first-run-language-select.png');
    verification.steps.firstRun = await c.evalJs(`(() => {
      const opts = [...document.querySelectorAll('.language-option')].map((b) => b.textContent.replace(/\\s+/g, ' ').trim());
      return {
        screenVisible: !!document.querySelector('[data-testid="language-select-screen"]'),
        editorVisible: !!document.querySelector('[data-testid="montacut-editor-shell"]'),
        options: opts,
        stored: localStorage.getItem('montacut.language.v1'),
        docLang: document.documentElement.lang,
      };
    })()`);

    // 2. Select English -> editor in English mode.
    await c.evalJs(`document.querySelector('[data-testid="language-option-en"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await c.wait(`document.querySelectorAll('[data-testid="asset-card"]').length === 32`, 20000);
    await sleep(700);
    await c.shot('checklist-04-main-editor-en.png');
    verification.steps.englishEditor = await c.evalJs(`(async () => {
      const toggle = document.querySelector('[data-testid="language-toggle-btn"]');
      const tr = toggle?.getBoundingClientRect();
      const save = document.querySelector('[data-testid="toolbar-save-btn"]');
      const out = document.querySelector('[data-testid="open-export-modal-btn"]');
      const play = document.querySelector('[data-testid="transport-play-btn"]');
      const overlays = ['safe', 'tc', 'sub'].map((k) => document.querySelector('[data-testid="preview-overlay-' + k + '"]')?.checked);
      const img = document.querySelector('[data-testid="preview-stage"] img');
      const boot = await (await fetch('/api/bootstrap')).json();
      return {
        stored: localStorage.getItem('montacut.language.v1'),
        docLang: document.documentElement.lang,
        toggleText: toggle?.textContent?.trim(),
        toggleRect: tr ? { x: Math.round(tr.x), y: Math.round(tr.y), w: Math.round(tr.width), h: Math.round(tr.height), rightGap: Math.round(innerWidth - tr.right) } : null,
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        revPill: [...document.querySelectorAll('.brand-group .pill')].map((p) => p.textContent.trim()),
        saveClass: save?.className,
        outClass: out?.className,
        saveBg: save ? getComputedStyle(save).backgroundColor : null,
        outBg: out ? getComputedStyle(out).backgroundColor : null,
        outColor: out ? getComputedStyle(out).color : null,
        playBg: play ? getComputedStyle(play).backgroundColor : null,
        overlaysChecked: overlays,
        previewSrc: img?.getAttribute('src'),
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth,
        stateHash: boot.hashes?.state_hash,
      };
    })()`);

    // 3. Shortcut help English (single language).
    await c.evalJs(`document.querySelector('[data-testid="shortcut-help-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="shortcut-help-overlay"]')`, 10000);
    await sleep(250);
    await c.shot('checklist-11-shortcut-help-en.png');
    verification.steps.shortcutHelpEn = await c.evalJs(`(() => {
      const overlay = document.querySelector('[data-testid="shortcut-help-overlay"]');
      const rows = [...document.querySelectorAll('[data-testid="shortcut-help-list"] .help-row')];
      const text = overlay?.innerText ?? '';
      const rect = overlay?.getBoundingClientRect();
      return {
        title: document.querySelector('#shortcut-help-title')?.textContent?.trim(),
        rows: rows.length,
        firstRow: rows[0]?.innerText?.replace(/\\s+/g, ' ').trim(),
        hangulRows: rows.filter((r) => /[\\uac00-\\ud7a3]/.test(r.innerText)).length,
        coreIds: /Transport\\(|DeleteSelected|SplitAtPlayhead/.test(text),
        withinViewport: rect ? rect.top >= 0 && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight : null,
        noHorizontalOverflow: (() => { const list = document.querySelector('[data-testid="shortcut-help-list"]'); return list ? list.scrollWidth <= list.clientWidth + 1 : null; })(),
      };
    })()`);
    await c.evalJs(`document.querySelector('[data-testid="shortcut-help-close"]').click()`);
    await c.wait(`!document.querySelector('[data-testid="shortcut-help-overlay"]')`, 5000);

    // 4. Export modal English (p14 new strings).
    await c.evalJs(`document.querySelector('[data-testid="open-export-modal-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-modal"]')`, 10000);
    await sleep(300);
    await c.shot('checklist-11-export-modal-en.png');
    verification.steps.exportModalEn = await c.evalJs(`(() => {
      const modal = document.querySelector('[data-testid="export-modal"]');
      const mr = modal.getBoundingClientRect();
      const text = modal.innerText;
      return {
        title: document.querySelector('#export-modal-title')?.textContent?.replace(/\\s+/g, ' ').trim(),
        settingsTitle: [...modal.querySelectorAll('h4')].map((h) => h.textContent.trim()),
        stateBadge: document.querySelector('[data-testid="export-state-badge"]')?.textContent?.trim(),
        fpsHint: document.querySelector('[data-testid="export-fps-project-hint"]')?.textContent?.trim(),
        advancedOpen: document.querySelector('[data-testid="export-advanced-qa"]')?.open,
        hangulChars: (text.match(/[\\uac00-\\ud7a3]/g) ?? []).length,
        withinViewport: mr.top >= 0 && mr.left >= 0 && mr.right <= innerWidth && mr.bottom <= innerHeight,
        modalRect: { w: Math.round(mr.width), h: Math.round(mr.height) },
        primaryBg: (() => { const b = document.querySelector('[data-testid="run-local-render-btn"]'); return b ? getComputedStyle(b).backgroundColor : null; })(),
      };
    })()`);
    await c.evalJs(`document.querySelector('[data-testid="export-modal"] .close-btn').click()`);
    await c.wait(`!document.querySelector('[data-testid="export-modal"]')`, 5000);

    // 5. Toggle to Korean -> shortcut help and export modal Korean.
    await c.evalJs(`document.querySelector('[data-testid="language-toggle-btn"]').click()`);
    await c.wait(`document.documentElement.lang === 'ko'`, 5000);
    await sleep(250);
    await c.shot('checklist-04-main-editor-ko.png');
    verification.steps.koreanToggle = await c.evalJs(`({
      stored: localStorage.getItem('montacut.language.v1'),
      docLang: document.documentElement.lang,
      toggleText: document.querySelector('[data-testid="language-toggle-btn"]')?.textContent?.trim(),
    })`);
    await c.evalJs(`document.querySelector('[data-testid="shortcut-help-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="shortcut-help-overlay"]')`, 10000);
    await sleep(250);
    await c.shot('checklist-11-shortcut-help-ko.png');
    verification.steps.shortcutHelpKo = await c.evalJs(`(() => {
      const rows = [...document.querySelectorAll('[data-testid="shortcut-help-list"] .help-row')];
      return {
        title: document.querySelector('#shortcut-help-title')?.textContent?.trim(),
        rows: rows.length,
        firstRow: rows[0]?.innerText?.replace(/\\s+/g, ' ').trim(),
        coreIds: /Transport\\(|DeleteSelected|SplitAtPlayhead/.test(document.querySelector('[data-testid="shortcut-help-overlay"]')?.innerText ?? ''),
      };
    })()`);
    await c.evalJs(`document.querySelector('[data-testid="shortcut-help-close"]').click()`);
    await c.wait(`!document.querySelector('[data-testid="shortcut-help-overlay"]')`, 5000);
    await c.evalJs(`document.querySelector('[data-testid="open-export-modal-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-modal"]')`, 10000);
    await sleep(250);
    await c.shot('checklist-11-export-modal-ko.png');
    verification.steps.exportModalKo = await c.evalJs(`(() => ({
      title: document.querySelector('#export-modal-title')?.textContent?.replace(/\\s+/g, ' ').trim(),
      settingsTitle: [...document.querySelectorAll('[data-testid="export-modal"] h4')].map((h) => h.textContent.trim()),
      stateBadge: document.querySelector('[data-testid="export-state-badge"]')?.textContent?.trim(),
    }))()`);
    await c.evalJs(`document.querySelector('[data-testid="export-modal"] .close-btn').click()`);
    await c.wait(`!document.querySelector('[data-testid="export-modal"]')`, 5000);

    // 6. Toggle back to English and reload -> persistence.
    await c.evalJs(`document.querySelector('[data-testid="language-toggle-btn"]').click()`);
    await c.wait(`document.documentElement.lang === 'en'`, 5000);
    const stateHashBeforeReload = await c.evalJs(`(async () => (await (await fetch('/api/bootstrap')).json()).hashes?.state_hash)()`);
    await c.send('Page.reload');
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await sleep(600);
    await c.shot('checklist-11-reload-persist-en.png');
    verification.steps.reloadPersist = await c.evalJs(`(async () => {
      const boot = await (await fetch('/api/bootstrap')).json();
      return {
        firstRunScreen: !!document.querySelector('[data-testid="language-select-screen"]'),
        stored: localStorage.getItem('montacut.language.v1'),
        docLang: document.documentElement.lang,
        toggleText: document.querySelector('[data-testid="language-toggle-btn"]')?.textContent?.trim(),
        stateHash: boot.hashes?.state_hash,
      };
    })()`);
    verification.steps.reloadPersist.stateHashUnchanged = verification.steps.reloadPersist.stateHash === stateHashBeforeReload;

    // 7. Preview overlays toggle and playback pause icon (I-03).
    await c.evalJs(`document.querySelector('[data-testid="preview-overlay-safe"]').click()`);
    await sleep(250);
    verification.steps.overlayToggleOn = await c.evalJs(`(() => {
      const img = document.querySelector('[data-testid="preview-stage"] img');
      return { checked: document.querySelector('[data-testid="preview-overlay-safe"]')?.checked, previewSrc: img?.getAttribute('src') };
    })()`);
    await c.evalJs(`document.querySelector('[data-testid="preview-overlay-safe"]').click()`);
    await sleep(200);
    await c.evalJs(`document.querySelector('[data-testid="transport-play-btn"]').click()`);
    await c.wait(`document.querySelector('[data-testid="transport-play-btn"]')?.getAttribute('data-play-icon') === 'pause'`, 8000);
    await sleep(450);
    await c.shot('checklist-04-timeline-playing-pause.png');
    verification.steps.playbackPause = await c.evalJs(`(() => {
      const btn = document.querySelector('[data-testid="transport-play-btn"]');
      return {
        playIcon: btn?.getAttribute('data-play-icon'),
        playingAttr: btn?.getAttribute('data-playing'),
        ariaLabel: btn?.getAttribute('aria-label'),
        playhead: document.querySelector('[data-testid="viewer-panel"] .badge.tc')?.textContent?.trim(),
      };
    })()`);
    await c.evalJs(`document.querySelector('[data-testid="transport-play-btn"]').click()`);
    await sleep(300);
    verification.steps.playbackPause.afterStopIcon = await c.evalJs(`document.querySelector('[data-testid="transport-play-btn"]')?.getAttribute('data-play-icon')`);

    // 8. Edit regression: pointer drag move clip (same as astra40), status now concise.
    const revBefore = await c.evalJs(`(async () => (await (await fetch('/api/bootstrap')).json()).project.current_rev)()`);
    const clipRect = await c.evalJs(`(() => {
      const r = document.querySelector('[data-clip-id="clp_video"]').getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    })()`);
    const sx = clipRect.x + Math.min(120, clipRect.w / 2);
    const sy = clipRect.y + clipRect.h / 2;
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sx, y: sy, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 6; i++) {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sx - (24 * i) / 6, y: sy, button: 'left', buttons: 1 });
      await sleep(30);
    }
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sx - 24, y: sy, button: 'left', buttons: 0, clickCount: 1 });
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('커밋 완료')`, 10000);
    await c.wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.getAttribute('src')?.includes('rev=') && i.complete && i.naturalWidth > 0); })()`, 10000);
    await sleep(300);
    await c.shot('checklist-04-after-edit-move.png');
    verification.steps.editRegression = await c.evalJs(`(async () => {
      const boot = await (await fetch('/api/bootstrap')).json();
      const img = document.querySelector('[data-testid="preview-stage"] img');
      return {
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        revBefore: ${revBefore},
        revAfter: boot.project.current_rev,
        clipLeft: document.querySelector('[data-clip-id="clp_video"]')?.style.left,
        previewSrc: img?.getAttribute('src'),
        previewLoaded: !!(img && img.complete && img.naturalWidth > 0),
        revPill: [...document.querySelectorAll('.brand-group .pill')].map((p) => p.textContent.trim()),
        statusHasRevOrCore: /rev=|core=/.test(document.querySelector('[data-testid="status-banner"]')?.textContent ?? ''),
      };
    })()`);

    // 9. Output regression via modal (fast settings) + API/recipe evidence.
    await c.evalJs(`document.querySelector('[data-testid="open-export-modal-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-modal"]')`, 10000);
    await sleep(250);
    const setField = async (selector, value) => {
      await c.evalJs(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('missing ' + ${JSON.stringify(selector)});
        el.value = ${JSON.stringify(String(value))};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await sleep(100);
    };
    const setSelectAt = async (idx, value) => {
      await c.evalJs(`(() => {
        const el = document.querySelectorAll('[data-testid="export-settings"] select')[${idx}];
        el.value = ${JSON.stringify(String(value))};
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await sleep(100);
    };
    await setSelectAt(0, 'mp4');
    await setSelectAt(1, '9:16');
    await setSelectAt(2, '1280');
    await setSelectAt(3, '24');
    await setField('[data-testid="export-settings"] input[type="number"]', '8');
    await c.evalJs(`(() => {
      const sel = document.querySelectorAll('[data-testid="export-advanced-qa"] select')[1];
      sel.value = 'veryfast';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(150);
    const t0 = Date.now();
    await c.evalJs(`document.querySelector('[data-testid="run-local-render-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-result-card"]')`, 180000);
    const elapsed = Date.now() - t0;
    await sleep(350);
    await c.shot('checklist-11-export-result-en.png');
    verification.steps.exportRegression = await c.evalJs(`(() => {
      const card = document.querySelector('[data-testid="export-result-card"]');
      const modal = document.querySelector('[data-testid="export-modal"]');
      const body = document.querySelector('[data-testid="export-modal-body"]');
      const footer = document.querySelector('[data-testid="export-modal-footer"]');
      const cr = card.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      const qa = document.querySelector('[data-testid="export-result-qa-details"]');
      return {
        state: modal?.getAttribute('data-render-state'),
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        outputPath: document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim(),
        resultCardInViewport: cr.top >= 0 && cr.bottom <= innerHeight,
        resultCardBottomVsFooter: Math.round(cr.bottom) + ' <= ' + Math.round(fr.top),
        bodyScrollable: body.scrollHeight > body.clientHeight + 1,
        qaClosedByDefault: qa ? !qa.open : null,
        textHasHangul: /[\\uac00-\\ud7a3]/.test(card?.innerText ?? ''),
        buttons: ['export-result-play-btn', 'export-result-reveal-btn', 'export-result-copy-btn'].map((id) => document.querySelector('[data-testid="' + id + '"]')?.textContent?.trim()),
      };
    })()`);
    verification.steps.exportRegression.wallMs = elapsed;
    const outPath = verification.steps.exportRegression.outputPath;
    verification.steps.outputFile = { path: outPath, exists: !!(outPath && fs.existsSync(outPath)), size: outPath && fs.existsSync(outPath) ? fs.statSync(outPath).size : 0 };
    if (outPath && fs.existsSync(outPath)) {
      const ffprobe = runCmd('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath]);
      let probe = null;
      try { probe = JSON.parse(ffprobe.out); } catch {}
      const v = probe?.streams?.find((s) => s.codec_type === 'video');
      const a = probe?.streams?.find((s) => s.codec_type === 'audio');
      verification.steps.outputFile.ffprobeOk = ffprobe.ok;
      verification.steps.outputFile.summary = {
        format: probe?.format?.format_name, width: v?.width, height: v?.height, fps: v?.r_frame_rate,
        nb_frames: v?.nb_frames, duration: probe?.format?.duration, video_codec: v?.codec_name,
        audio_codec: a?.codec_name, audio_rate: a?.sample_rate, audio_channels: a?.channels,
      };
      verification.steps.outputFile.matchesSettings = {
        formatMp4: String(probe?.format?.format_name ?? '').includes('mp4'),
        width720: v?.width === 720,
        height1280: v?.height === 1280,
        fps24: v?.r_frame_rate === '24/1',
        audioAac48kStereo: a?.codec_name === 'aac' && a?.sample_rate === '48000' && a?.channels === 2,
      };
      verification.steps.outputFile.decode = runCmd('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-i', outPath, '-f', 'null', '-'], 60000);
      verification.steps.outputFile.afplay = runCmd('/usr/bin/afplay', ['-t', '1', outPath], 15000);
      verification.steps.outputFile.sha256 = runCmd('/usr/bin/shasum', ['-a', '256', outPath]).out.trim().split(/\s+/)[0];
      let recipePath = outPath.replace(/\.mp4$/i, '.recipe.json');
      if (!fs.existsSync(recipePath)) {
        const dir = path.dirname(outPath);
        const found = fs.readdirSync(dir).find((f) => f.endsWith('.recipe.json'));
        if (found) recipePath = path.join(dir, found);
      }
      verification.steps.recipe = { path: recipePath, exists: fs.existsSync(recipePath) };
      if (fs.existsSync(recipePath)) {
        const recipe = JSON.parse(fs.readFileSync(recipePath, 'utf8'));
        verification.steps.recipe.recipeHash = recipe.recipe_hash ?? recipe.hash ?? null;
        verification.steps.recipe.keys = Object.keys(recipe).slice(0, 20);
        verification.steps.recipe.containsMasterAsset = JSON.stringify(recipe).includes('ast_master');
        verification.steps.recipe.guideTrackExcluded = !JSON.stringify(recipe).includes('clp_guide');
      }
    }
    await c.evalJs(`document.querySelector('[data-testid="export-modal"] .close-btn').click()`);
    await c.wait(`!document.querySelector('[data-testid="export-modal"]')`, 5000);

    // 10. Save regression.
    await c.evalJs(`document.querySelector('[data-testid="toolbar-save-btn"]').click()`);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('저장 완료')`, 15000);
    await sleep(300);
    verification.steps.saveRegression = await c.evalJs(`(async () => {
      const boot = await (await fetch('/api/bootstrap')).json();
      return {
        status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
        rev: boot.project?.current_rev,
        dirty: boot.dirty,
        saveState: document.querySelector('[data-testid="save-state-pill"]')?.textContent?.trim(),
        stateHash: boot.hashes?.state_hash,
      };
    })()`);

    // 11. Invalid stored language -> fallback/first-run path.
    await c.evalJs(`localStorage.setItem('montacut.language.v1', 'fr')`);
    await c.send('Page.reload');
    await c.wait(`!!document.querySelector('[data-testid="language-select-screen"]')`, 30000);
    await sleep(250);
    await c.shot('checklist-11-invalid-language-fallback.png');
    verification.steps.invalidLanguageFallback = await c.evalJs(`({
      firstRunScreen: !!document.querySelector('[data-testid="language-select-screen"]'),
      docLang: document.documentElement.lang,
      stored: localStorage.getItem('montacut.language.v1'),
      editorVisible: !!document.querySelector('[data-testid="montacut-editor-shell"]'),
    })`);
    await c.evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await sleep(400);

    // 12. Layout regression 900x700.
    await c.setViewport(900, 700);
    await sleep(300);
    await c.shot('checklist-04-layout-900x700.png');
    verification.steps.layout900 = await c.evalJs(`(() => {
      const toggle = document.querySelector('[data-testid="language-toggle-btn"]');
      const tr = toggle?.getBoundingClientRect();
      return {
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth,
        noHorizontalOverflow: document.documentElement.scrollWidth <= innerWidth,
        toggleVisible: !!toggle && tr.width > 0 && tr.height > 0,
        toggleRect: tr ? { x: Math.round(tr.x), y: Math.round(tr.y), w: Math.round(tr.width), h: Math.round(tr.height) } : null,
        toolbarHeight: Math.round(document.querySelector('.top-toolbar')?.getBoundingClientRect().height ?? 0),
      };
    })()`);
    await c.evalJs(`document.querySelector('[data-testid="shortcut-help-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="shortcut-help-overlay"]')`, 10000);
    await sleep(250);
    verification.steps.layout900.help = await c.evalJs(`(() => {
      const o = document.querySelector('[data-testid="shortcut-help-overlay"]');
      const r = o.getBoundingClientRect();
      return { withinViewport: r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, rect: { w: Math.round(r.width), h: Math.round(r.height) } };
    })()`);
    await c.evalJs(`document.querySelector('[data-testid="shortcut-help-close"]').click()`);
    await c.setViewport(1480, 920);

    // 13. /reference route keeps language toggle.
    await c.send('Page.navigate', { url: base + '/reference' });
    await c.wait(`!!document.querySelector('.shell')`, 30000);
    await sleep(300);
    verification.steps.reference = await c.evalJs(`({
      togglePresent: !!document.querySelector('[data-testid="language-toggle-btn-reference"]'),
      toggleText: document.querySelector('[data-testid="language-toggle-btn-reference"]')?.textContent?.trim(),
      docLang: document.documentElement.lang,
    })`);
  } finally {
    c.chrome.kill();
    proc.kill();
    await sleep(400);
    fs.writeFileSync(path.join(outDir, 'main-server.log'), getLogs());
  }
  fs.writeFileSync(path.join(outDir, 'verification.json'), JSON.stringify(verification, null, 2));
  console.log(JSON.stringify(verification, null, 2));
}

main().catch((e) => {
  console.error(e);
  verification.error = String(e?.stack || e);
  fs.writeFileSync(path.join(outDir, 'verification.json'), JSON.stringify(verification, null, 2));
  process.exit(1);
});
