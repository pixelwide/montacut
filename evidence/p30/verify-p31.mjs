import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(outDir, '../..');
const bin = process.env.MONTACUT_DESKTOP_BIN || '/Volumes/montacut-vol/cargo-target/release/montacut_desktop';
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const mediaRoot = '/Volumes/montacut-vol/u05-cache/synthetic-media/mv';
const fixtureProject = '/Users/gudossi/cb-work/monta-clip-disable-v/evidence/clip-disable-v/live-project.json';
const runRoot = path.join(outDir, 'run-p31');
fs.rmSync(runRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
fs.mkdirSync(runRoot, { recursive: true });
const projectPath = path.join(runRoot, 'project.json');
fs.copyFileSync(fixtureProject, projectPath);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
  MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  MONTACUT_RUNTIME_CACHE: '/Volumes/montacut-vol/montacut-runtime-cache-p26',
  MONTACUT_U05_CACHE: '/Volumes/montacut-vol/u05-cache',
  CARGO_TARGET_DIR: '/Volumes/montacut-vol/cargo-target',
};
function runCmd(cmd, args, timeout = 60000, input = undefined) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', timeout, input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    return { ok: true, status: 0, out };
  } catch (e) {
    return { ok: false, status: e.status ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}
const sha256 = (file) => runCmd('/usr/bin/shasum', ['-a', '256', file]).out.trim().split(/\s+/)[0];
const rawHash = (file) => {
  const r = runCmd('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], 30000);
  return crypto.createHash('sha256').update(Buffer.from(r.out, 'binary')).digest('hex');
};

function startServer(label) {
  const dir = path.join(runRoot, label);
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const storeDir = path.join(runRoot, 'store');
  const args = [
    '--headless-server',
    '--project', projectPath,
    '--store-dir', storeDir,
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
    const timer = setTimeout(() => reject(new Error(`server timeout ${label}\n${logs}`)), 30000);
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); }
    };
    proc.stdout.on('data', check);
    proc.stderr.on('data', check);
    proc.on('exit', (code) => reject(new Error(`server exit ${code} ${label}\n${logs}`)));
  });
  return { proc, ready, getLogs: () => logs, dir };
}

async function openChrome(port) {
  const chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(runRoot, 'chrome-profile')}`,
    '--window-size=1480,920', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });
  let target = null;
  for (let i = 0; i < 120; i++) {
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
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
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
  const clickAt = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  };
  const key = async (key, code, vk, modifiers = 0) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}" });
  await send('Emulation.setDeviceMetricsOverride', { width: 1480, height: 920, deviceScaleFactor: 1, mobile: false });
  return { chrome, send, evalJs, shot, wait, clickAt, key };
}

async function req(base, method, route, body) {
  const res = await fetch(base + route, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
const clipState = (proj, id) => proj.timeline.clips.find((c) => c.clip_id === id)?.enabled;

const verification = {
  generatedAt: new Date().toISOString(),
  baseCommit: runCmd('git', ['-C', repoRoot, 'rev-parse', 'HEAD']).out.trim(),
  build: {
    binarySha256: sha256(bin),
    webIndexSha256: sha256(path.join(repoRoot, 'dist/web/index.html')),
  },
  steps: {},
};
const saveJson = (name, obj) => fs.writeFileSync(path.join(outDir, name), JSON.stringify(obj, null, 2));
let srv;
let c;
try {
  srv = startServer('run1');
  let base = await srv.ready;
  const boot0 = await req(base, 'GET', '/api/bootstrap');
  verification.steps.initial = {
    rev: boot0.json.project.current_rev,
    introEnabled: clipState(boot0.json.project, 'clp_intro_I'),
    danceEnabled: clipState(boot0.json.project, 'clp_dance_D'),
    clips: boot0.json.project.timeline.clips.length,
  };
  const pngBeforeRes = await fetch(base + '/api/preview/frame.png?timeline_frame=30');
  const pngBefore = Buffer.from(await pngBeforeRes.arrayBuffer());
  fs.writeFileSync(path.join(outDir, 'p31-preview-before.png'), pngBefore);
  const beforeHash = rawHash(path.join(outDir, 'p31-preview-before.png'));

  c = await openChrome(9561);
  await c.send('Page.navigate', { url: base + '/' });
  await c.wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await c.wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  await c.wait(`!!document.querySelector('[data-clip-id="clp_intro_I"]')`, 20000);
  await sleep(500);

  const rect = await c.evalJs(`(() => { const el = document.querySelector('[data-clip-id="clp_intro_I"]'); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`);
  await c.clickAt(rect.x, rect.y);
  await sleep(350);
  const bootSel = await req(base, 'GET', '/api/bootstrap');
  verification.steps.selection = {
    selectedClipIds: bootSel.json.view_state?.selected_clip_ids ?? [],
    selectedIntro: (bootSel.json.view_state?.selected_clip_ids ?? []).includes('clp_intro_I'),
    clipRect: rect,
  };

  // UI V toggle.
  await c.key('v', 'KeyV', 86);
  await c.wait(`(() => { const el = document.querySelector('[data-clip-id="clp_intro_I"]'); return el && el.getAttribute('data-enabled') === 'false'; })()`, 10000);
  await sleep(350);
  const bootDisabled = await req(base, 'GET', '/api/bootstrap');
  verification.steps.uiToggle = await c.evalJs(`(() => {
    const el = document.querySelector('[data-clip-id="clp_intro_I"]');
    const r = el.getBoundingClientRect();
    return {
      dataEnabled: el.getAttribute('data-enabled'),
      hasDisabledClass: el.classList.contains('clip-disabled'),
      opacity: getComputedStyle(el).opacity,
      offBadge: [...el.querySelectorAll('*')].some((n) => n.textContent?.trim() === 'OFF'),
      label: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? null,
      status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim() ?? null,
      rev: document.querySelector('[data-testid="rev-indicator"]')?.textContent?.trim() ?? null,
    };
  })()`);
  verification.steps.uiToggle.revApi = bootDisabled.json.project.current_rev;
  verification.steps.uiToggle.introEnabledApi = clipState(bootDisabled.json.project, 'clp_intro_I');
  await c.shot('p31-after-toggle.png');
  const pngAfterRes = await fetch(base + '/api/preview/frame.png?timeline_frame=30');
  const pngAfter = Buffer.from(await pngAfterRes.arrayBuffer());
  fs.writeFileSync(path.join(outDir, 'p31-preview-disabled.png'), pngAfter);
  const afterHash = rawHash(path.join(outDir, 'p31-preview-disabled.png'));
  verification.steps.previewExclusion = { beforeHash, afterHash, changed: beforeHash !== afterHash, beforeBytes: pngBefore.length, afterBytes: pngAfter.length };

  // UI Cmd+Z undo and Cmd+Shift+Z redo.
  await c.key('z', 'KeyZ', 90, 4);
  await c.wait(`(() => { const el = document.querySelector('[data-clip-id="clp_intro_I"]'); return el && el.getAttribute('data-enabled') === 'true'; })()`, 10000);
  await sleep(300);
  const bootUndo = await req(base, 'GET', '/api/bootstrap');
  const undoPngRes = await fetch(base + '/api/preview/frame.png?timeline_frame=30');
  const undoPng = Buffer.from(await undoPngRes.arrayBuffer());
  fs.writeFileSync(path.join(outDir, 'p31-preview-undo.png'), undoPng);
  const undoHash = rawHash(path.join(outDir, 'p31-preview-undo.png'));
  verification.steps.uiUndo = {
    dataEnabled: await c.evalJs(`document.querySelector('[data-clip-id="clp_intro_I"]').getAttribute('data-enabled')`),
    revApi: bootUndo.json.project.current_rev,
    introEnabledApi: clipState(bootUndo.json.project, 'clp_intro_I'),
    previewMatchesBefore: undoHash === beforeHash,
  };
  await c.key('z', 'KeyZ', 90, 12);
  await c.wait(`(() => { const el = document.querySelector('[data-clip-id="clp_intro_I"]'); return el && el.getAttribute('data-enabled') === 'false'; })()`, 10000);
  await sleep(300);
  const bootRedo = await req(base, 'GET', '/api/bootstrap');
  const redoPngRes = await fetch(base + '/api/preview/frame.png?timeline_frame=30');
  const redoPng = Buffer.from(await redoPngRes.arrayBuffer());
  fs.writeFileSync(path.join(outDir, 'p31-preview-redo.png'), redoPng);
  const redoHash = rawHash(path.join(outDir, 'p31-preview-redo.png'));
  verification.steps.uiRedo = {
    dataEnabled: await c.evalJs(`document.querySelector('[data-clip-id="clp_intro_I"]').getAttribute('data-enabled')`),
    revApi: bootRedo.json.project.current_rev,
    introEnabledApi: clipState(bootRedo.json.project, 'clp_intro_I'),
    previewMatchesDisabled: redoHash === afterHash,
  };

  // Save generation, then restart from store.
  const saveResp = await req(base, 'POST', '/api/project/save', {});
  saveJson('p31-api-save.json', saveResp.json);
  verification.steps.save = { status: saveResp.status, generation: saveResp.json?.generation, ok: saveResp.json?.ok, dirty: saveResp.json?.dirty };
  try { c.chrome.kill('SIGKILL'); } catch {}
  c = null;
  try { srv.proc.kill('SIGKILL'); } catch {}
  srv = startServer('run2');
  base = await srv.ready;
  const bootReopen = await req(base, 'GET', '/api/bootstrap');
  verification.steps.reopen = {
    status: bootReopen.status,
    rev: bootReopen.json.project.current_rev,
    introEnabled: clipState(bootReopen.json.project, 'clp_intro_I'),
    danceEnabled: clipState(bootReopen.json.project, 'clp_dance_D'),
    persisted: clipState(bootReopen.json.project, 'clp_intro_I') === false,
  };

  // AI/API edit path: multi enable -> undo -> redo -> disable one.
  const editEnableTwo = await req(base, 'POST', '/api/session/edit', { SetClipEnabled: { clip_ids: ['clp_intro_I', 'clp_dance_D'], enabled: true } });
  saveJson('p31-api-edit-enable-two.json', editEnableTwo.json);
  const projEnableTwo = editEnableTwo.json.project;
  const undoResp = await req(base, 'POST', '/api/session/undo', {});
  saveJson('p31-api-undo.json', undoResp.json);
  const redoResp = await req(base, 'POST', '/api/session/redo', {});
  saveJson('p31-api-redo.json', redoResp.json);
  const disableOne = await req(base, 'POST', '/api/session/edit', { SetClipEnabled: { clip_ids: ['clp_intro_I'], enabled: false } });
  saveJson('p31-api-edit-disable-one.json', disableOne.json);
  const projFinal = disableOne.json.project;
  verification.steps.api = {
    enableTwoStatus: editEnableTwo.status,
    enableTwoIntro: clipState(projEnableTwo, 'clp_intro_I'),
    enableTwoDance: clipState(projEnableTwo, 'clp_dance_D'),
    undoIntro: clipState(undoResp.json.project, 'clp_intro_I'),
    undoDance: clipState(undoResp.json.project, 'clp_dance_D'),
    redoIntro: clipState(redoResp.json.project, 'clp_intro_I'),
    redoDance: clipState(redoResp.json.project, 'clp_dance_D'),
    disableOneStatus: disableOne.status,
    finalIntro: clipState(projFinal, 'clp_intro_I'),
    finalDance: clipState(projFinal, 'clp_dance_D'),
    finalRev: projFinal.current_rev,
  };
  const gate = await req(base, 'GET', '/api/pre_render_gate');
  saveJson('p31-api-pre-render-gate.json', gate.json);
  verification.steps.preRenderGate = { status: gate.status, ok: gate.json?.ok, diagnostics: gate.json?.diagnostics };

  // Recipe / render path uses same disabled state.
  const renderOut = path.join(srv.dir, 'out', 'renders');
  const renderResp = await req(base, 'POST', '/api/render/local', {
    compare_mode: 'sw-bitexact', preset: 'medium', out_dir: renderOut,
    dual_verify: false, verify_replay: false, compare_preview: false,
  });
  const recipePath = renderResp.json?.recipe_path;
  let recipe = null;
  if (recipePath && fs.existsSync(recipePath)) {
    recipe = JSON.parse(fs.readFileSync(recipePath, 'utf8'));
    fs.copyFileSync(recipePath, path.join(outDir, 'p31-disabled.recipe.json'));
  }
  const boundaries = recipe?.boundaries ?? [];
  const videoBoundaries = boundaries.filter((b) => b.track_id === 'trk_v1');
  const outMp4 = renderResp.json?.run_a_mp4;
  const outWav = renderResp.json?.run_a_wav;
  verification.steps.render = {
    status: renderResp.status,
    ok: renderResp.json?.ok,
    blocked: renderResp.json?.blocked,
    recipePath,
    recipeHash: renderResp.json?.recipe_hash,
    mp4Sha256: renderResp.json?.mp4_sha256,
    wavSha256: renderResp.json?.wav_sha256,
    hasDisabledIntro: boundaries.some((b) => b.clip_id === 'clp_intro_I'),
    hasUnderClip: boundaries.some((b) => b.clip_id === 'clp_under'),
    hasDanceClip: boundaries.some((b) => b.clip_id === 'clp_dance_D'),
    videoClipIds: [...new Set(videoBoundaries.map((b) => b.clip_id))],
    mp4Exists: outMp4 ? fs.existsSync(outMp4) : false,
    wavExists: outWav ? fs.existsSync(outWav) : false,
    decodeOk: outMp4 && fs.existsSync(outMp4) ? runCmd('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-i', outMp4, '-f', 'null', '-'], 60000).ok : false,
  };
  fs.writeFileSync(path.join(outDir, 'p31-server-run1.log'), srv.getLogs());
  saveJson('p31-verification.json', verification);
  console.log(JSON.stringify(verification.steps, null, 2));
} finally {
  try { c?.chrome?.kill('SIGKILL'); } catch {}
  try { srv?.proc?.kill('SIGKILL'); } catch {}
}
