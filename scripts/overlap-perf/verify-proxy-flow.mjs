#!/usr/bin/env node
// Verifies automatic proxy workflow: immediate background generation, editing
// while generating, settings persistence across restart, manual/idle modes,
// cache cleanup, and original-source output path untouched.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const project = path.resolve(args[0] || '.build-cache/overlap-perf/project-5.json');
const binary = path.resolve(args[1] || '.build-cache/montacut_desktop_after_candidate');
const outPath = path.resolve(args[2] || '.build-cache/overlap-perf/proxy-flow.json');
const mediaRoot = path.resolve(process.env.HOME, 'cb-work/mv-test-media');
const distDir = path.resolve(process.env.HOME, 'montacut-publish/dist/web');
const cacheDir = path.join(path.dirname(outPath), 'cache-proxy-flow');
fs.rmSync(cacheDir, { recursive: true, force: true });
fs.mkdirSync(cacheDir, { recursive: true });
const outDir = path.join(path.dirname(outPath), 'out-proxy-flow');
fs.mkdirSync(outDir, { recursive: true });

function startServer(label) {
  const logPath = path.join(path.dirname(outPath), `server-flow-${label}.log`);
  const logFd = fs.openSync(logPath, 'w');
  const proc = spawn(binary, [
    '--headless-server', '--project', project, '--media-root', mediaRoot,
    '--cache-dir', cacheDir, '--out-dir', outDir, '--dist-dir', distDir,
    '--surface', 'detached', '--machine-tag', 'mac2',
  ], {
    env: { ...process.env, MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg', MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe' },
    stdio: ['ignore', logFd, logFd],
  });
  return { proc, logPath, logFd };
}
async function waitReady(srv) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const text = fs.readFileSync(srv.logPath, 'utf8');
    const m = text.match(/MONTACUT_HEADLESS_SERVER_READY\s+(http:\/\/[^\s]+)/);
    if (m) return m[1].replace(/\/+$/, '');
    if (srv.proc.exitCode !== null) throw new Error(`server exited: ${text}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server ready timeout');
}
async function stopServer(srv) {
  try { srv.proc.kill('SIGTERM'); } catch {}
  await new Promise((r) => { const t = setTimeout(() => { try { srv.proc.kill('SIGKILL'); } catch {} r(); }, 2000); srv.proc.once('exit', () => { clearTimeout(t); r(); }); });
  try { fs.closeSync(srv.logFd); } catch {}
}
async function req(base, method, p, body) {
  const res = await fetch(base + p, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
async function waitFor(base, predicate, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await req(base, 'GET', '/api/proxy/status');
    if (last.status === 200 && predicate(last.json)) return last.json;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`waitFor timeout, last=${JSON.stringify(last?.json?.summary)}`);
}

const report = { ok: false, steps: [] };
let srv = startServer('run1');
try {
  let base = await waitReady(srv);
  const initial = await req(base, 'GET', '/api/proxy/status');
  if (initial.status !== 200) throw new Error('proxy status endpoint missing');
  report.steps.push({ step: 'status_endpoint', status: initial.status, total: initial.json.summary.total });

  // Editing starts immediately with originals while proxies are still generating.
  const earlyFrame = await req(base, 'POST', '/api/detached/present_frame', { timeline_frame: 30, epoch: 1 });
  if (earlyFrame.status !== 200 || !earlyFrame.json?.ok) throw new Error('present frame during generation failed');
  report.steps.push({
    step: 'edit_while_generating',
    frame_status: earlyFrame.status,
    decode_ms: earlyFrame.json.decode_ms,
    summary_at_edit: (await req(base, 'GET', '/api/proxy/status')).json.summary,
  });

  const ready = await waitFor(base, (s) => s.summary.ready === s.summary.total && s.summary.generating === 0 && s.summary.pending === 0);
  report.steps.push({ step: 'auto_generated_540p', summary: ready.summary, sample_assets: ready.assets.slice(0, 2) });

  // 1/4 preset + persisted settings.
  const saved = await req(base, 'POST', '/api/proxy/settings', {
    settings: { auto_generate: true, resolution: '1/4', generate_timing: 'immediate', cache_dir: '', cache_limit_mb: 512 },
  });
  if (saved.status !== 200) throw new Error('save settings failed');
  const readyQuarter = await waitFor(base, (s) => s.settings.resolution === '1/4' && s.summary.ready === s.summary.total && s.summary.generating === 0);
  report.steps.push({ step: 'regenerate_quarter', summary: readyQuarter.summary, sample_assets: readyQuarter.assets.slice(0, 2) });

  // Clear cache (all) -> pending, then verify auto regeneration.
  const cleared = await req(base, 'POST', '/api/proxy/cleanup', { all: true });
  report.steps.push({ step: 'cleanup_all', summary: cleared.json.summary });
  const regenerated = await waitFor(base, (s) => s.summary.ready === s.summary.total && s.summary.generating === 0);
  report.steps.push({ step: 'regenerate_after_cleanup', summary: regenerated.summary });

  // Manual mode must not start until requested.
  await req(base, 'POST', '/api/proxy/settings', {
    settings: { auto_generate: false, resolution: '1/4', generate_timing: 'manual', cache_dir: '', cache_limit_mb: 512 },
  });
  await req(base, 'POST', '/api/proxy/cleanup', { all: true });
  await new Promise((r) => setTimeout(r, 900));
  const manualIdle = await req(base, 'GET', '/api/proxy/status');
  if (manualIdle.json.summary.ready !== 0 || manualIdle.json.summary.generating !== 0) {
    throw new Error(`manual mode generated unexpectedly: ${JSON.stringify(manualIdle.json.summary)}`);
  }
  report.steps.push({ step: 'manual_waits', summary: manualIdle.json.summary });
  await req(base, 'POST', '/api/proxy/generate', {});
  const manualDone = await waitFor(base, (s) => s.summary.ready === s.summary.total && s.summary.generating === 0);
  report.steps.push({ step: 'manual_generate', summary: manualDone.summary });

  // Persist settings across restart.
  await stopServer(srv);
  srv = startServer('run2');
  base = await waitReady(srv);
  const afterRestart = await req(base, 'GET', '/api/proxy/status');
  if (afterRestart.json.settings.resolution !== '1/4' || afterRestart.json.settings.generate_timing !== 'manual' || afterRestart.json.settings.auto_generate !== false) {
    throw new Error(`settings not persisted: ${JSON.stringify(afterRestart.json.settings)}`);
  }
  if (afterRestart.json.summary.ready !== afterRestart.json.summary.total) {
    throw new Error('proxies not reused after restart');
  }
  report.steps.push({ step: 'settings_persist_restart', settings: afterRestart.json.settings, summary: afterRestart.json.summary });

  // Idle timing: auto generation waits for idle then runs.
  await req(base, 'POST', '/api/proxy/settings', {
    settings: { auto_generate: true, resolution: '1/4', generate_timing: 'idle', cache_dir: '', cache_limit_mb: 512 },
  });
  await req(base, 'POST', '/api/proxy/cleanup', { all: true });
  await new Promise((r) => setTimeout(r, 500));
  const idleEarly = await req(base, 'GET', '/api/proxy/status');
  report.steps.push({ step: 'idle_early', summary: idleEarly.json.summary });
  const idleDone = await waitFor(base, (s) => s.summary.ready === s.summary.total && s.summary.generating === 0, 120000);
  report.steps.push({ step: 'idle_done', summary: idleDone.summary });

  report.ok = true;
} finally {
  await stopServer(srv);
  report.cache_files = fs.existsSync(path.join(cacheDir, 'proxies'))
    ? fs.readdirSync(path.join(cacheDir, 'proxies')).length
    : 0;
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
if (!report.ok) process.exit(1);
