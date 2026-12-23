#!/usr/bin/env node
// Headless audio-path probe: starts the desktop server, plays 1s, and records
// PCM + CoreAudio hardware output RMS/peak diagnostics from /api/detached/playback_status.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=');
    return [k, v.join('=')];
  })
);
const repo = path.resolve(import.meta.dirname, '..', '..');
const bin = args.bin || path.join(repo, 'desktop/target/release/montacut_desktop');
const project = args.project || path.join(repo, 'evidence/run/media-preview.project.json');
const mediaRoot = args['media-root'] || path.resolve(process.env.HOME, 'cb-work/mv-test-media');
const outPath = args.out;
const root = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'monta-p18-audio-'));
fs.mkdirSync(path.join(root, 'cache'), { recursive: true });
fs.mkdirSync(path.join(root, 'out'), { recursive: true });

const child = spawn(bin, [
  '--headless-server', '--project', project, '--media-root', mediaRoot,
  '--cache-dir', path.join(root, 'cache'), '--out-dir', path.join(root, 'out'),
  '--dist-dir', path.join(repo, 'dist/web'), '--surface', 'embedded',
], {
  cwd: repo,
  env: {
    ...process.env,
    PATH: `/opt/homebrew/bin:${process.env.PATH ?? ''}`,
    MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
    MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
child.stdout.on('data', (d) => (logs += d));
child.stderr.on('data', (d) => (logs += d));
const base = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`server timeout\n${logs}`)), 30000);
  const check = () => {
    const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
    if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); }
  };
  child.stdout.on('data', check);
  child.stderr.on('data', check);
  child.on('exit', (code) => reject(new Error(`server exit ${code}\n${logs}`)));
});
const post = async (route, body) => {
  const res = await fetch(base + route, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return res.json();
};
const get = async (route) => (await fetch(base + route)).json();
await new Promise((r) => setTimeout(r, 300));
const before = await get('/api/detached/playback_status');
await post('/api/detached/playback', { action: 'play', start_frame: 0, rate: 1.0 });
await new Promise((r) => setTimeout(r, 1200));
const after = await get('/api/detached/playback_status');
const bootstrap = await get('/api/bootstrap');
await post('/api/detached/playback', { action: 'stop' });
const result = {
  project: path.relative(repo, project),
  bin: path.basename(bin),
  playhead_after: bootstrap.view_state.playhead.num,
  before,
  after,
  logs: logs.trim().split('\n'),
};
if (outPath) fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
child.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 300));
if (child.exitCode === null) child.kill('SIGKILL');
fs.rmSync(root, { recursive: true, force: true });
