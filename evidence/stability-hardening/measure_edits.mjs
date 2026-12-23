#!/usr/bin/env node
// Measures 100 committed edits on a 120-clip project and RSS growth.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

const [binary, outPath, projectPath, mediaRoot, distDir] = process.argv.slice(2);
if (!binary || !outPath) throw new Error('usage: measure_edits.mjs <binary> <out> <project> <mediaRoot> <distDir>');
const runDir = path.dirname(outPath);
const cacheDir = path.join(runDir, 'editcache');
const outDir = path.join(runDir, 'editout');
for (const d of [cacheDir, outDir]) {
  if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true });
}
const logPath = path.join(runDir, 'edit-server.log');
const logFd = fs.openSync(logPath, 'w');
const server = spawn(binary, [
  '--headless-server', '--project', path.resolve(projectPath),
  '--media-root', path.resolve(mediaRoot), '--cache-dir', cacheDir,
  '--out-dir', outDir, '--dist-dir', path.resolve(distDir),
  '--surface', 'embedded', '--machine-tag', 'mac2',
], {
  env: { ...process.env, MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg', MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe', MONTACUT_TRACE_EDIT: '1' },
  stdio: ['ignore', logFd, logFd],
});
let baseUrl = null;
async function waitReady() {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const text = fs.readFileSync(logPath, 'utf8');
    const m = text.match(/MONTACUT_HEADLESS_SERVER_READY\s+(http:\/\/[^\s]+)/);
    if (m) { baseUrl = m[1].replace(/\/+$/, ''); return; }
    if (server.exitCode !== null) throw new Error(`server exited ${server.exitCode}: ${text}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server ready timeout');
}
async function post(urlPath, body) {
  const t0 = performance.now();
  const res = await fetch(baseUrl + urlPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await res.text();
  const wallMs = performance.now() - t0;
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, wallMs };
}
function rssMb(pid) {
  const out = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' });
  const rows = out.trim().split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => p.length >= 3)
    .map((p) => ({ pid: Number(p[0]), ppid: Number(p[1]), rss: Number(p[2]) }));
  let total = 0;
  for (const r of rows) if (r.pid === pid || r.ppid === pid) total += r.rss;
  return +(total / 1024).toFixed(2);
}
function pct(samples, p) {
  const s = [...samples].sort((a, b) => a - b);
  if (!s.length) return 0;
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
}
function summarize(samples) {
  const s = [...samples].sort((a, b) => a - b);
  if (!s.length) return { count: 0, p50: 0, p95: 0, p99: 0, max: 0, mean: 0 };
  return {
    count: s.length,
    p50: +pct(s, 0.5).toFixed(3),
    p95: +pct(s, 0.95).toFixed(3),
    p99: +pct(s, 0.99).toFixed(3),
    max: +s[s.length - 1].toFixed(3),
    mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(3),
  };
}
try {
  await waitReady();
  const boot = await (await fetch(baseUrl + '/api/bootstrap')).json();
  let project = boot.project;
  const clips = project.timeline.clips.filter((c) => c.track_id === 'trk_v1').sort((a, b) => a.tl_range.start.num - b.tl_range.start.num);
  const target = clips[clips.length - 1];
  const origEnd = target.tl_range.end.num;
  const httpSamples = [], coreSamples = [], serverSamples = [];
  const rssStart = rssMb(server.pid);
  for (let i = 0; i < 100; i++) {
    const delta = i % 2 === 0 ? -1 : 1;
    const res = await post('/api/session/keyboard', {
      NudgeTrimEdge: { clip_id: target.clip_id, edge: 'End', delta_frames: delta, ripple: false },
    });
    if (res.status !== 200 || !res.json?.outcome?.Committed) {
      throw new Error(`edit ${i} failed: ${res.status} ${JSON.stringify(res.json)?.slice(0, 300)}`);
    }
    httpSamples.push(res.wallMs);
    coreSamples.push(res.json.engine_core_ms ?? 0);
    project = res.json.project;
    if (i === 49) serverSamples.push(rssMb(server.pid));
  }
  const rssAfter50 = serverSamples[0];
  const rssEnd = rssMb(server.pid);
  const finalClip = project.timeline.clips.find((c) => c.clip_id === target.clip_id);
  const result = {
    binary: path.basename(binary),
    clips: project.timeline.clips.length,
    edits: 100,
    restored_end: finalClip.tl_range.end.num === origEnd,
    http_ms: summarize(httpSamples),
    engine_core_ms: summarize(coreSamples),
    rss_mb: { start: rssStart, after_50: rssAfter50, end: rssEnd, delta: +(rssEnd - rssStart).toFixed(2) },
  };
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  try { server.kill('SIGTERM'); } catch {}
  await new Promise((r) => { const t = setTimeout(() => { try { server.kill('SIGKILL'); } catch {} r(); }, 2000); server.once('exit', () => { clearTimeout(t); r(); }); });
  fs.closeSync(logFd);
}
