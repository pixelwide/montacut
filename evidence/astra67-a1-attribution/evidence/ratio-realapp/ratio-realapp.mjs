// Evidence driver: verify all Aspect Profile presets through the real packaged app UI.
// Reuses the existing bundle, fixture, Chrome/CDP flow from scripts/bundle-e2e-walkthrough.mjs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';

const ROOT = '/Users/gudossi/montacut-publish';
const OUT = '/Users/gudossi/cb-work/monta-astra67-a1-attribution/evidence/ratio-realapp';
const FIX = path.join(ROOT, 'evidence/astra60-p95-followup/fixture');
const RUN = path.join(OUT, 'run');
const BUNDLE = path.join(ROOT, 'dist/mac/Montacut.app');
const BIN = path.join(BUNDLE, 'Contents/MacOS/montacut_desktop');
const DIST = path.join(BUNDLE, 'Contents/Resources/dist/web');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFPROBE = '/opt/homebrew/bin/ffprobe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['main/media', 'main/store', 'main/cache', 'main/out', 'chrome-main']) {
  fs.mkdirSync(path.join(RUN, d), { recursive: true });
}
fs.cpSync(path.join(FIX, 'media'), path.join(RUN, 'main/media'), { recursive: true });
fs.copyFileSync(path.join(FIX, 'project.json'), path.join(RUN, 'main/project.json'));

const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
  MONTACUT_FFPROBE_BIN: FFPROBE,
  MONTACUT_RUNTIME_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache`,
  MONTACUT_U05_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache/u05`,
};

function startServer(name, extraArgs) {
  const dir = path.join(RUN, name);
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const serverCwd = path.join(dir, 'cwd');
  fs.mkdirSync(serverCwd, { recursive: true });
  const args = [
    '--headless-server', ...extraArgs,
    '--media-root', path.join(dir, 'media'),
    '--cache-dir', path.join(dir, 'cache'),
    '--out-dir', path.join(dir, 'out'),
    '--surface', 'embedded',
  ];
  const proc = spawn(BIN, args, { cwd: serverCwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  proc.stdout.on('data', (d) => (logs += d));
  proc.stderr.on('data', (d) => (logs += d));
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server timeout ${name}\n${logs}`)), 30000);
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); }
    };
    proc.stdout.on('data', check);
    proc.stderr.on('data', check);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code} ${name}\n${logs}`)); });
  });
  return { proc, ready, getLogs: () => logs, dir };
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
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

async function openChrome(port, base, profileName) {
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(RUN, profileName)}`, '--window-size=1480,920', base + '/',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });
  let page = null;
  for (let i = 0; i < 160; i++) {
    try {
      const list = await (await fetch(`http://localhost:${port}/json/list`)).json();
      page = list.find((t) => t.type === 'page' && t.url.startsWith('http'));
      if (page) break;
    } catch {}
    await sleep(150);
  }
  if (!page) throw new Error('no chrome target');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('DOM.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}" });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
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
    const dbg = await evalJs(`({ href: location.href, text: document.body?.innerText?.slice(0, 500) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const waitFor = async (fn, ms, label) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn()) return true;
      await sleep(150);
    }
    throw new Error('waitFor timeout: ' + label);
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  };
  const clickSelector = async (sel, settle = 450) => {
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 });
    if (settle > 0) await sleep(settle);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`, 30000);
  if (await evalJs(`Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await sleep(300);
  }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  await wait(`(() => { const i = document.querySelector('[data-testid="preview-stage"] img'); return !!(i && i.complete && i.naturalWidth > 0); })()`, 20000);
  await sleep(400);
  return { chrome, cdp, evalJs, wait, waitFor, shot, clickSelector };
}

const apiRaw = async (base, method, p, body) => {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text };
};
const api = async (base, method, p, body) => {
  const r = await apiRaw(base, method, p, body);
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status}: ${r.text.slice(0, 3000)}`);
  return r.json;
};
const getBootstrap = async (base) => await (await fetch(`${base}/api/bootstrap`, { cache: 'no-store' })).json();
const pngDims = (buf) => ({ width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) });

const expected = {
  '16:9': { width: 320, height: 180 },
  '9:16': { width: 180, height: 320 },
  '1:1': { width: 320, height: 320 },
  '4:5': { width: 256, height: 320 },
  '21:9': { width: 320, height: 138 },
  '2.39:1': { width: 320, height: 134 },
};
const testId = (id) => id.replace(/[^0-9a-z]/gi, '-');
const renderRatios = new Set(['1:1', '4:5']);

const verification = {
  generatedAt: new Date().toISOString(),
  scope: 'Aspect Profile A1 real-app verification across all 6 popup presets',
  build: {
    gitCommit: execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    binarySha256: sha256(BIN),
    distIndexSha256: sha256(path.join(DIST, 'index.html')),
    bundleOnly: true,
  },
  ratios: {},
  checks: {},
  errors: [],
};

let server, chrome;
try {
  server = startServer('main', ['--project', path.join(RUN, 'main/project.json'), '--store-dir', path.join(RUN, 'main/store')]);
  const base = await server.ready;
  chrome = await openChrome(9722, base, 'chrome-main');
  const { evalJs, wait, waitFor, shot, clickSelector } = chrome;

  for (const aspect of Object.keys(expected)) {
    const exp = expected[aspect];
    await wait(`!!document.querySelector('[data-testid="aspect-popup-trigger"]')`, 8000);
    await clickSelector('[data-testid="aspect-popup-trigger"]', 200);
    await wait(`!!document.querySelector('[data-testid="aspect-popup"]')`, 5000);
    const popupItems = await evalJs(`[...document.querySelectorAll('[data-testid="aspect-popup"] [role="menuitemradio"]')].map((el) => ({ id: el.getAttribute('data-aspect-id'), checked: el.getAttribute('aria-checked'), text: el.textContent.trim() }))`);
    await clickSelector(`[data-testid="aspect-popup-item-${testId(aspect)}"]`, 250);
    await waitFor(async () => {
      const b = await getBootstrap(base);
      const s = b.project.timeline.sequence;
      return s.aspect_ratio === aspect && s.width === exp.width && s.height === exp.height;
    }, 10000, `aspect ${aspect}`);
    await wait(`(() => {
      const slot = document.querySelector('.preview-layers')?.getAttribute('data-active-slot');
      const img = document.querySelector('[data-testid="preview-frame-img-' + slot + '"]');
      return img && img.complete && img.naturalWidth > 0 && Math.abs(img.naturalWidth / img.naturalHeight - ${exp.width} / ${exp.height}) < 0.03 && img.getAttribute('data-frame-aspect') === ${JSON.stringify(aspect)};
    })()`, 15000);
    await sleep(250);
    const boot = await getBootstrap(base);
    const ui = await evalJs(`(() => {
      const slot = document.querySelector('.preview-layers')?.getAttribute('data-active-slot');
      const img = document.querySelector('[data-testid="preview-frame-img-' + slot + '"]');
      const stage = document.querySelector('[data-testid="preview-stage"]');
      return {
        activeSlot: slot,
        badge: document.querySelector('.spec-badges .badge.strong')?.textContent?.trim(),
        stageAspect: stage?.getAttribute('data-project-aspect'),
        stageWidth: stage?.getAttribute('data-project-width'),
        stageHeight: stage?.getAttribute('data-project-height'),
        imgNatural: img ? { w: img.naturalWidth, h: img.naturalHeight, frameAspect: img.getAttribute('data-frame-aspect') } : null,
        triggerTitle: document.querySelector('[data-testid="aspect-popup-trigger"]')?.getAttribute('title') ?? null,
      };
    })()`);
    const previewRes = await apiRaw(base, 'GET', `/api/preview/frame.png?timeline_frame=10&show_safe_area=false&show_timecode=false&show_subtitles=false&branch=&max_width=960&max_height=540&rev=proj_integrated_complete%3A0`);
    let previewDims = null;
    if (previewRes.ok) {
      const buf = Buffer.from(await (await fetch(`${base}/api/preview/frame.png?timeline_frame=10&show_safe_area=false&show_timecode=false&show_subtitles=false&branch=&max_width=960&max_height=540`)).arrayBuffer());
      previewDims = pngDims(buf);
    }
    await shot(`ratio-${testId(aspect)}.png`);

    // Export modal defaults follow the current project aspect and dimensions.
    await clickSelector('[data-testid="open-export-modal-btn"]', 250);
    await wait(`!!document.querySelector('[data-testid="export-modal"]')`, 10000);
    await sleep(300);
    if (await evalJs(`!!document.querySelector('[data-testid="export-change-settings-btn"]')`)) {
      await clickSelector('[data-testid="export-change-settings-btn"]', 250);
      await wait(`!!document.querySelector('[data-testid="export-aspect-select"]')`, 5000);
    }
    const exportDefaults = await evalJs(`({
      summary: document.querySelector('[data-testid="export-settings-summary"]')?.textContent?.replace(/\\s+/g, ' ').trim(),
      aspect: document.querySelector('[data-testid="export-aspect-select"]')?.value,
      base: document.querySelector('[data-testid="export-base-select"]')?.value,
      fps: document.querySelector('[data-testid="export-fps-select"]')?.value,
    })`);
    await shot(`export-modal-${testId(aspect)}.png`);

    let rendered = null;
    if (renderRatios.has(aspect)) {
      const outDir = path.join(RUN, 'main/out/renders', `ratio-${testId(aspect)}`);
      fs.mkdirSync(outDir, { recursive: true });
      const setField = async (selector, value) => {
        await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('missing ' + ${JSON.stringify(selector)}); el.value = ${JSON.stringify(String(value))}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await sleep(120);
      };
      await setField('[data-testid="export-modal-body"] input[type="text"]', outDir);
      await setField('[data-testid="export-settings"] input[type="number"]', '8');
      await evalJs(`(() => { const sel = document.querySelectorAll('[data-testid="export-advanced-qa"] select')[1]; if (sel) { sel.value = 'veryfast'; sel.dispatchEvent(new Event('change', { bubbles: true })); } })()`);
      await sleep(200);
      const t0 = Date.now();
      await clickSelector('[data-testid="run-local-render-btn"]', 100);
      await wait(`!!document.querySelector('[data-testid="export-result-card"]')`, 180000);
      const wallMs = Date.now() - t0;
      await sleep(400);
      await shot(`export-result-${testId(aspect)}.png`);
      let outPath = await evalJs(`document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim()`);
      if (!outPath || !fs.existsSync(outPath)) {
        const found = execFileSync('find', [outDir, '-name', '*.mp4'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
        if (found.length) outPath = found[0];
      }
      if (outPath && fs.existsSync(outPath)) {
        const probe = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath], { encoding: 'utf8', timeout: 30000 }));
        const v = probe.streams.find((s) => s.codec_type === 'video');
        const a = probe.streams.find((s) => s.codec_type === 'audio');
        const decode = (() => {
          try { execFileSync('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-i', outPath, '-f', 'null', '-'], { encoding: 'utf8', timeout: 60000 }); return { ok: true, status: 0 }; }
          catch (e) { return { ok: false, status: e.status ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }; }
        })();
        rendered = {
          path: outPath, exists: true, size: fs.statSync(outPath).size, sha256: sha256(outPath), wallMs,
          summary: {
            width: v?.width, height: v?.height, fps: v?.r_frame_rate, nb_frames: v?.nb_frames,
            duration: probe.format?.duration, video_codec: v?.codec_name, audio_codec: a?.codec_name,
            audio_rate: a?.sample_rate, audio_channels: a?.channels,
          },
          decode,
        };
      } else {
        rendered = { exists: false, outPath, wallMs };
      }
      await clickSelector('[data-testid="export-modal-footer"] button.ghost-btn', 200);
      await wait(`!document.querySelector('[data-testid="export-modal"]')`, 8000);
    } else {
      await clickSelector('[data-testid="export-modal-footer"] button.ghost-btn', 200);
      await wait(`!document.querySelector('[data-testid="export-modal"]')`, 8000);
    }

    const seq = boot.project.timeline.sequence;
    const aspectOk = seq.aspect_ratio === aspect && seq.width === exp.width && seq.height === exp.height &&
      ui.stageAspect === aspect && ui.stageWidth === String(exp.width) && ui.stageHeight === String(exp.height) &&
      ui.imgNatural && Math.abs(ui.imgNatural.w / ui.imgNatural.h - exp.width / exp.height) < 0.03 &&
      previewDims && previewDims.width === exp.width && previewDims.height === exp.height &&
      exportDefaults.aspect === aspect && exportDefaults.summary?.includes(`${exp.width}×${exp.height}`) &&
      popupItems.length === 6;
    const renderOk = !renderRatios.has(aspect) || (rendered?.exists && rendered.summary.width === exp.width && rendered.summary.height === exp.height && rendered.summary.video_codec === 'h264' && rendered.decode.ok);
    verification.ratios[aspect] = { expected: exp, popupItems, sequence: { aspect: seq.aspect_ratio, width: seq.width, height: seq.height }, ui, previewDims, exportDefaults, rendered };
    verification.checks[`${aspect}_realapp`] = Boolean(aspectOk);
    verification.checks[`${aspect}_export`] = Boolean(renderOk);
    console.log(`${aspectOk ? 'PASS' : 'FAIL'} ${aspect} realapp`, `${renderOk ? 'PASS' : 'FAIL'} ${aspect} export`);
  }

  // Switch back to 4:5 for save + snapshot + restart resume.
  await clickSelector('[data-testid="aspect-popup-trigger"]', 200);
  await wait(`!!document.querySelector('[data-testid="aspect-popup"]')`, 5000);
  await clickSelector('[data-testid="aspect-popup-item-4-5"]', 250);
  await waitFor(async () => {
    const b = await getBootstrap(base);
    const s = b.project.timeline.sequence;
    return s.aspect_ratio === '4:5' && s.width === 256 && s.height === 320;
  }, 10000, 'aspect 4:5 for save');
  await clickSelector('[data-testid="toolbar-save-btn"]', 200);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('저장 완료')`, 15000);
  const saveApi = await api(base, 'POST', '/api/project/save', {});
  const snapshotJson = JSON.parse(fs.readFileSync(saveApi.snapshot_path, 'utf8'));
  const snapSeq = snapshotJson.session?.project?.timeline?.sequence ?? snapshotJson.project?.timeline?.sequence ?? snapshotJson.timeline?.sequence;
  verification.save = {
    snapshotPath: saveApi.snapshot_path,
    snapshotSequence: snapSeq ? { aspect_ratio: snapSeq.aspect_ratio, width: snapSeq.width, height: snapSeq.height } : null,
  };
  server.proc.kill('SIGTERM');
  await sleep(500);
  const rs = startServer('resume', ['--store-dir', path.join(RUN, 'main/store')]);
  const rbase = await rs.ready;
  const rboot = await getBootstrap(rbase);
  const rseq = rboot.project.timeline.sequence;
  verification.resume = { sequence: { aspect_ratio: rseq.aspect_ratio, width: rseq.width, height: rseq.height }, rev: rboot.project.current_rev };
  verification.checks.save45Snapshot = Boolean(snapSeq && snapSeq.aspect_ratio === '4:5' && snapSeq.width === 256 && snapSeq.height === 320);
  verification.checks.resume45 = Boolean(rseq.aspect_ratio === '4:5' && rseq.width === 256 && rseq.height === 320);
  console.log(`${verification.checks.save45Snapshot ? 'PASS' : 'FAIL'} save45Snapshot`);
  console.log(`${verification.checks.resume45 ? 'PASS' : 'FAIL'} resume45`);
  rs.proc.kill('SIGTERM');
} catch (e) {
  verification.errors.push(String(e?.stack ?? e));
  console.error(e);
} finally {
  try { chrome?.chrome?.kill('SIGTERM'); } catch {}
  try { server?.proc?.kill('SIGTERM'); } catch {}
}
fs.writeFileSync(path.join(OUT, 'verification.json'), JSON.stringify(verification, null, 2));
const failed = Object.entries(verification.checks).filter(([, v]) => !v).map(([k]) => k);
console.log(JSON.stringify({ checks: Object.keys(verification.checks).length, failed, errors: verification.errors.length }));
process.exit(failed.length || verification.errors.length ? 1 : 0);
