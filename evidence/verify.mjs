import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(outDir, '..');
const cbWork = path.resolve(repoRoot, '..');
const bin = process.env.MONTACUT_DESKTOP_BIN || '/Volumes/montacut-vol/cargo-target/release/montacut_desktop';
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const mediaRoot = path.join(cbWork, 'monta-integrated-complete/media');
const projectPath = path.join(cbWork, 'monta-integrated-complete/project-main.json');
const runRoot = path.join(outDir, 'run', 'main');
fs.rmSync(runRoot, { recursive: true, force: true });
fs.mkdirSync(runRoot, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
  MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  MONTACUT_RUNTIME_CACHE: '/Volumes/montacut-vol/montacut-runtime-cache-p14',
  MONTACUT_U05_CACHE: '/Volumes/montacut-vol/u05-cache',
  CARGO_TARGET_DIR: '/Volumes/montacut-vol/cargo-target',
};

function startServer() {
  const dir = runRoot;
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const args = [
    '--headless-server',
    '--project', projectPath,
    '--media-root', mediaRoot,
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
    const timer = setTimeout(() => reject(new Error(`server timeout\n${logs}`)), 30000);
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1].replace(/\/$/, ''));
      }
    };
    proc.stdout.on('data', check);
    proc.stderr.on('data', check);
    proc.on('exit', (code) => reject(new Error(`server exit ${code}\n${logs}`)));
  });
  return { proc, ready, getLogs: () => logs };
}

async function openChrome(port) {
  const chrome = spawn(
    chromePath,
    [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.join(runRoot, 'chrome-profile')}`,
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
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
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
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  try { await send('Browser.grantPermissions', { origin: 'http://localhost', permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }); } catch {}
  return { chrome, send, evalJs, shot, wait };
}

function runCmd(cmd, args) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, status: 0, out };
  } catch (e) {
    return { ok: false, status: e.status ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const verification = { generatedAt: new Date().toISOString(), viewport: { width: 1480, height: 920 }, steps: {} };

async function main() {
  const { proc, ready, getLogs } = startServer();
  const base = await ready;
  const c = await openChrome(9441);
  try {
    await c.send('Page.navigate', { url: base + '/' });
    try { await c.send('Browser.grantPermissions', { origin: new URL(base).origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }); } catch {}
    await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
    await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
    await sleep(600);
    verification.steps.bootstrap = await c.evalJs(`({
      status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
      assets: document.querySelectorAll('[data-testid="asset-card"]').length,
      clips: document.querySelectorAll('[data-clip-id]').length
    })`);

    // Open export modal
    await c.evalJs(`document.querySelector('[data-testid="open-export-modal-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-modal"]')`);
    await sleep(250);
    await c.shot('08-export-modal-idle.png');

    verification.steps.idle = await c.evalJs(`(() => {
      const modal = document.querySelector('[data-testid="export-modal"]');
      const body = document.querySelector('[data-testid="export-modal-body"]');
      const footer = document.querySelector('[data-testid="export-modal-footer"]');
      const footerActions = footer?.querySelector('.footer-actions');
      const qa = document.querySelector('[data-testid="export-advanced-qa"]');
      const fps = document.querySelector('[data-testid="export-fps-select"]');
      const folderBtn = document.querySelector('[data-testid="export-folder-select-btn"]');
      const mr = modal.getBoundingClientRect();
      const br = body.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      const far = footerActions.getBoundingClientRect();
      const cs = getComputedStyle(modal);
      const amber = getComputedStyle(document.documentElement).getPropertyValue('--mc-tungsten-amber').trim();
      const neutral = getComputedStyle(document.documentElement).getPropertyValue('--mc-neutral-900').trim();
      return {
        modalRect: { x: Math.round(mr.x), y: Math.round(mr.y), w: Math.round(mr.width), h: Math.round(mr.height), bottom: Math.round(mr.bottom) },
        withinViewport: mr.x >= 0 && mr.y >= 0 && mr.right <= innerWidth && mr.bottom <= innerHeight,
        bodyRect: { h: Math.round(br.height), scrollH: body.scrollHeight, clientH: body.clientHeight },
        footerRect: { y: Math.round(fr.y), h: Math.round(fr.height), bottom: Math.round(fr.bottom) },
        footerActionsRightAligned: Math.abs(far.right - (fr.right - 24)) <= 2,
        advancedQaOpenByDefault: qa?.open ?? null,
        fpsValue: fps?.value,
        fpsHint: document.querySelector('[data-testid="export-fps-project-hint"]')?.textContent?.trim(),
        settingsSummary: document.querySelector('[data-testid="export-settings-summary"]')?.textContent?.replace(/\\s+/g, ' ').trim(),
        folderSelectBtn: folderBtn?.textContent?.trim(),
        modalBg: cs.backgroundColor,
        tokens: { amber, neutral },
        stateBadge: document.querySelector('[data-testid="export-state-badge"]')?.textContent?.trim(),
        footerButtons: [...footer.querySelectorAll('button')].map((b) => b.textContent.trim()),
        hasClipChecklistHint: body.textContent.includes('출력 설정'),
      };
    })()`);

    // Open advanced QA
    await c.evalJs(`document.querySelector('[data-testid="export-advanced-qa"] summary').click()`);
    await sleep(200);
    await c.shot('08-export-modal-advanced.png');
    verification.steps.advanced = await c.evalJs(`({
      open: document.querySelector('[data-testid="export-advanced-qa"]')?.open,
      hasCompareMode: !!document.querySelector('[data-testid="export-advanced-qa"] select'),
      hasPreset: document.querySelector('[data-testid="export-advanced-qa"]')?.textContent.includes('표준 품질 (medium)'),
      checkboxes: document.querySelectorAll('[data-testid="export-advanced-qa"] input[type=checkbox]').length
    })`);

    const setField = async (selector, value, kind = 'select') => {
      await c.evalJs(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('missing ' + ${JSON.stringify(selector)});
        el.value = ${JSON.stringify(String(value))};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await sleep(120);
    };

    // Failure -> retry -> running -> cancel
    const outInputSel = '[data-testid="export-modal-body"] input[type="text"]';
    await setField(outInputSel, '/tmp/montacut-p14-not-allowed-out', 'input');
    await c.evalJs(`document.querySelector('[data-testid="run-local-render-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-failure-card"]')`, 15000);
    await c.shot('08-export-failure.png');
    verification.steps.failure = await c.evalJs(`({
      state: document.querySelector('[data-testid="export-modal"]')?.getAttribute('data-render-state'),
      text: document.querySelector('[data-testid="export-failure-card"]')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 200),
      retryBtn: document.querySelector('[data-testid="export-retry-btn"]')?.textContent?.trim(),
    })`);

    await setField(outInputSel, path.join(runRoot, 'out', 'renders'), 'input');
    await c.evalJs(`document.querySelector('[data-testid="export-retry-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-progress"]')`, 5000);
    await sleep(350);
    await c.shot('08-export-running.png');
    verification.steps.running = await c.evalJs(`({
      state: document.querySelector('[data-testid="export-modal"]')?.getAttribute('data-render-state'),
      progressText: document.querySelector('[data-testid="export-progress"]')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 180),
      cancelBtn: document.querySelector('[data-testid="export-cancel-btn"]')?.textContent?.trim(),
      badge: document.querySelector('[data-testid="export-state-badge"]')?.textContent?.trim(),
    })`);
    await c.evalJs(`document.querySelector('[data-testid="export-cancel-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-cancelled-card"]')`, 15000);
    await c.shot('08-export-cancelled.png');
    verification.steps.cancelled = await c.evalJs(`(async () => {
      const st = await (await fetch('/api/render/status')).json();
      return {
        state: document.querySelector('[data-testid="export-modal"]')?.getAttribute('data-render-state'),
        card: document.querySelector('[data-testid="export-cancelled-card"]')?.textContent?.replace(/\\s+/g, ' ').trim(),
        retryBtn: document.querySelector('[data-testid="export-retry-btn"]')?.textContent?.trim(),
        jobPhase: st.phase,
        jobError: st.last_error,
      };
    })()`);

    // Success with explicit output settings: MP4, 9:16, 1280 base (720x1280), 24fps project sync, 8 Mbps
    await setField('[data-testid="export-settings"] select', 'mp4');
    const selects = await c.evalJs(`[...document.querySelectorAll('[data-testid="export-settings"] select')].length`);
    // set by label order: format, aspect, base, fps
    const setSelectAt = async (idx, value) => {
      await c.evalJs(`(() => {
        const el = document.querySelectorAll('[data-testid="export-settings"] select')[${idx}];
        el.value = ${JSON.stringify(String(value))};
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await sleep(120);
    };
    await setSelectAt(0, 'mp4');
    await setSelectAt(1, '9:16');
    await setSelectAt(2, '1280');
    await setSelectAt(3, '24');
    await setField('[data-testid="export-settings"] input[type="number"]', '8', 'input');
    // veryfast preset in advanced QA
    await c.evalJs(`(() => {
      const sel = document.querySelectorAll('[data-testid="export-advanced-qa"] select')[1];
      sel.value = 'veryfast';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(150);
    verification.steps.successSettingsBeforeRun = await c.evalJs(`({
      summary: document.querySelector('[data-testid="export-settings-summary"]')?.textContent?.replace(/\\s+/g, ' ').trim(),
      fps: document.querySelector('[data-testid="export-fps-select"]')?.value,
      format: document.querySelectorAll('[data-testid="export-settings"] select')[0]?.value,
      aspect: document.querySelectorAll('[data-testid="export-settings"] select')[1]?.value,
      base: document.querySelectorAll('[data-testid="export-settings"] select')[2]?.value,
      bitrate: document.querySelector('[data-testid="export-settings"] input[type="number"]')?.value,
      preset: document.querySelectorAll('[data-testid="export-advanced-qa"] select')[1]?.value,
    })`);

    const t0 = Date.now();
    await c.evalJs(`document.querySelector('[data-testid="export-retry-btn"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="export-result-card"]')`, 180000);
    const elapsed = Date.now() - t0;
    await sleep(350);
    await c.shot('09-export-result-success.png');
    verification.steps.success = await c.evalJs(`(() => {
      const card = document.querySelector('[data-testid="export-result-card"]');
      const modal = document.querySelector('[data-testid="export-modal"]');
      const body = document.querySelector('[data-testid="export-modal-body"]');
      const footer = document.querySelector('[data-testid="export-modal-footer"]');
      const cr = card.getBoundingClientRect();
      const mr = modal.getBoundingClientRect();
      const br = body.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      const qa = document.querySelector('[data-testid="export-result-qa-details"]');
      const btn = (id) => {
        const el = document.querySelector('[data-testid="' + id + '"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { text: el.textContent.trim(), visible: r.width > 0 && r.height > 0, inViewport: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth };
      };
      return {
        state: modal.getAttribute('data-render-state'),
        title: card.querySelector('.result-title')?.textContent?.trim(),
        outputPath: document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim(),
        summarySub: card.querySelector('.summary-sub')?.textContent?.trim(),
        resultCardInViewport: cr.top >= 0 && cr.bottom <= innerHeight,
        resultCardBottomVsFooter: Math.round(cr.bottom) + ' <= ' + Math.round(fr.top),
        modalInViewport: mr.top >= 0 && mr.bottom <= innerHeight,
        bodyScrollable: body.scrollHeight > body.clientHeight + 1,
        bodyMetrics: { scrollH: body.scrollHeight, clientH: body.clientHeight, scrollTop: body.scrollTop, cardTop: Math.round(cr.top), cardBottom: Math.round(cr.bottom), bodyTop: Math.round(br.top), bodyBottom: Math.round(br.bottom) },
        qaClosedByDefault: qa ? !qa.open : null,
        buttons: {
          play: btn('export-result-play-btn'),
          reveal: btn('export-result-reveal-btn'),
          copy: btn('export-result-copy-btn'),
        },
        checkRows: [...document.querySelectorAll('[data-testid="export-check-summary"] .check-row')].map((r) => r.getAttribute('data-check-key') + ':' + r.getAttribute('data-check-status')),
        metrics: [...document.querySelectorAll('.result-metrics > div')].map((d) => d.textContent.replace(/\\s+/g, ' ').trim()),
      };
    })()`);
    verification.steps.success.wallMs = elapsed;

    // Open QA details (collapsed by default)
    await c.evalJs(`document.querySelector('[data-testid="export-result-qa-details"] summary').click()`);
    await sleep(200);
    await c.shot('09-export-result-qa-expanded.png');
    verification.steps.qaExpanded = await c.evalJs(`({
      open: document.querySelector('[data-testid="export-result-qa-details"]')?.open,
      text: document.querySelector('[data-testid="export-result-qa-details"]')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 200),
    })`);

    // Copy path
    await c.send('Page.bringToFront');
    await c.evalJs(`window.focus()`);
    const copyRect = await c.evalJs(`(() => { const r = document.querySelector('[data-testid="export-result-copy-btn"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: copyRect.x, y: copyRect.y, button: 'left', buttons: 1, clickCount: 1 });
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: copyRect.x, y: copyRect.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(350);
    verification.steps.copyPath = await c.evalJs(`(async () => {
      let clip = null;
      try { clip = await navigator.clipboard.readText(); } catch (e) { clip = 'read-error:' + e; }
      return {
        feedback: document.querySelector('[data-testid="export-action-feedback"]')?.textContent?.trim(),
        clipboard: clip,
        focused: document.hasFocus(),
      };
    })()`, { userGesture: true });

    // Reveal folder + play output via native open (best effort, feedback recorded)
    await c.evalJs(`document.querySelector('[data-testid="export-result-reveal-btn"]').click()`);
    await sleep(700);
    verification.steps.reveal = await c.evalJs(`({ feedback: document.querySelector('[data-testid="export-action-feedback"]')?.textContent?.trim() })`);
    await c.evalJs(`document.querySelector('[data-testid="export-result-play-btn"]').click()`);
    await sleep(900);
    verification.steps.play = await c.evalJs(`({ feedback: document.querySelector('[data-testid="export-action-feedback"]')?.textContent?.trim() })`);

    const outPath = verification.steps.success.outputPath;
    verification.steps.outputFile = { path: outPath, exists: fs.existsSync(outPath), size: fs.existsSync(outPath) ? fs.statSync(outPath).size : 0 };
    if (outPath && fs.existsSync(outPath)) {
      const ffprobe = runCmd('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath]);
      let probe = null;
      try { probe = JSON.parse(ffprobe.out); } catch {}
      verification.steps.outputFile.ffprobe = probe;
      verification.steps.outputFile.ffprobeOk = ffprobe.ok;
      const v = probe?.streams?.find((s) => s.codec_type === 'video');
      const a = probe?.streams?.find((s) => s.codec_type === 'audio');
      verification.steps.outputFile.summary = {
        format: probe?.format?.format_name,
        width: v?.width,
        height: v?.height,
        fps: v?.r_frame_rate,
        nb_frames: v?.nb_frames,
        duration: probe?.format?.duration,
        video_codec: v?.codec_name,
        audio_codec: a?.codec_name,
        audio_rate: a?.sample_rate,
        audio_channels: a?.channels,
      };
      verification.steps.outputFile.matchesSettings = {
        formatMp4: String(probe?.format?.format_name ?? '').includes('mp4'),
        width720: v?.width === 720,
        height1280: v?.height === 1280,
        fps24: v?.r_frame_rate === '24/1',
        audioAac48kStereo: a?.codec_name === 'aac' && a?.sample_rate === '48000' && a?.channels === 2,
      };
      verification.steps.outputFile.decode = runCmd('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-i', outPath, '-f', 'null', '-']);
      verification.steps.outputFile.afplay = runCmd('/usr/bin/afplay', ['-t', '1', outPath]);
      verification.steps.outputFile.ffplay = runCmd('/opt/homebrew/bin/ffplay', ['-nodisp', '-autoexit', '-t', '1', outPath]);
      verification.steps.outputFile.sha256 = runCmd('/usr/bin/shasum', ['-a', '256', outPath]).out.trim().split(/\s+/)[0];
    }

    // Close export modal and verify sound-align modal (M-01) dark/amber button unification
    await c.evalJs(`document.querySelector('[data-testid="export-modal"] .close-btn').click()`);
    await c.wait(`!document.querySelector('[data-testid="export-modal"]')`, 5000);
    await c.evalJs(`document.querySelector('[data-clip-id="clp_video"]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 420, clientY: 690 }))`);
    await c.wait(`!!document.querySelector('[data-testid="timeline-sound-align-menu-item"]')`, 5000);
    await c.evalJs(`document.querySelector('[data-testid="timeline-sound-align-menu-item"]').click()`);
    await c.wait(`!!document.querySelector('[data-testid="audio-align-modal"]')`, 20000);
    await sleep(350);
    await c.shot('08-audio-align-modal.png');
    verification.steps.audioAlign = await c.evalJs(`(() => {
      const modal = document.querySelector('[data-testid="audio-align-modal"]');
      const buttons = [...modal.querySelectorAll('button')].map((b) => ({ text: b.textContent.trim(), bg: getComputedStyle(b).backgroundColor, color: getComputedStyle(b).color, border: getComputedStyle(b).borderColor }));
      const primary = modal.querySelector('.primary-btn');
      return {
        modalBg: getComputedStyle(modal).backgroundColor,
        buttons,
        primaryBg: primary ? getComputedStyle(primary).backgroundColor : null,
        primaryColor: primary ? getComputedStyle(primary).color : null,
        text: modal.textContent.replace(/\\s+/g, ' ').trim().slice(0, 180),
      };
    })()`);
  } finally {
    c.chrome.kill();
    proc.kill();
    fs.writeFileSync(path.join(outDir, 'server.log'), getLogs());
  }
  fs.writeFileSync(path.join(outDir, 'verification.json'), JSON.stringify(verification, null, 2));
  console.log(JSON.stringify(verification, null, 2));
}

main().catch((e) => {
  console.error(e);
  fs.writeFileSync(path.join(outDir, 'verification.json'), JSON.stringify({ error: String(e), verification }, null, 2));
  process.exit(1);
});
