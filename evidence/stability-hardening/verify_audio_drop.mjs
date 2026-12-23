#!/usr/bin/env node
// Verifies that dropping a media clip and immediately playing in the same session is audible,
// and that concurrent same-name imports get distinct copied targets.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const [binary, outPath, projectPath, mediaRoot, distDir] = process.argv.slice(2);
const runDir = path.dirname(outPath);
const cacheDir = path.join(runDir, 'dropcache');
const outDir = path.join(runDir, 'dropout');
const workMedia = path.join(runDir, 'dropmedia');
for (const d of [cacheDir, outDir, workMedia]) {
  if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true });
}
const logPath = path.join(runDir, 'drop-server.log');
const logFd = fs.openSync(logPath, 'w');
const server = spawn(binary, [
  '--headless-server', '--project', path.resolve(projectPath),
  '--media-root', workMedia, '--cache-dir', cacheDir,
  '--out-dir', outDir, '--dist-dir', path.resolve(distDir),
  '--surface', 'embedded', '--machine-tag', 'mac2',
], {
  env: { ...process.env, MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg', MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe' },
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
async function req(method, urlPath, body) {
  const res = await fetch(baseUrl + urlPath, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
const rt = (num, timebase = 30, rate_den = 1) => ({ num, timebase, rate_den });
const range = (s, e) => ({ start: rt(s), end: rt(e) });
try {
  await waitReady();
  const boot = await req('GET', '/api/bootstrap');
  const clipName = fs.readdirSync(path.join(mediaRoot, 'clips/part-167')).find((n) => n.endsWith('.mp4'));
  const srcAbs = path.join(mediaRoot, 'clips/part-167', clipName);
  const imported = await req('POST', '/api/media/import', { paths: [srcAbs] });
  if (imported.status !== 200 || !imported.json.assets?.length) throw new Error(`import failed: ${imported.text.slice(0, 300)}`);
  const asset = imported.json.assets[0];
  const statusBefore = await req('GET', '/api/detached/playback_status');
  const placed = await req('POST', '/api/session/pointer', {
    DropAssetOverwrite: {
      track_id: 'trk_v1',
      target_time: rt(0),
      duration: rt(195),
      asset_id: asset.asset_id,
      src_range: range(0, 195),
      new_clip_id: 'clp_audio_drop_test',
      role_hint: null,
      snap_targets: [],
    },
  });
  if (placed.status !== 200 || !placed.json?.outcome?.Committed) throw new Error(`place failed: ${placed.text.slice(0, 300)}`);
  const play = await req('POST', '/api/detached/playback', { action: 'play', start_frame: 0, rate: 1.0, duration_frames: 30 });
  if (play.status !== 200) throw new Error(`play failed: ${play.text.slice(0, 200)}`);
  await new Promise((r) => setTimeout(r, 200));
  const statusPlaying = await req('GET', '/api/detached/playback_status');
  await req('POST', '/api/detached/playback', { action: 'stop' });

  // Concurrent same-name import from two different folders.
  const dirA = path.join(runDir, 'same_a');
  const dirB = path.join(runDir, 'same_b');
  fs.mkdirSync(dirA, { recursive: true });
  fs.mkdirSync(dirB, { recursive: true });
  fs.copyFileSync(srcAbs, path.join(dirA, 'same.mp4'));
  fs.copyFileSync(srcAbs, path.join(dirB, 'same.mp4'));
  const [impA, impB] = await Promise.all([
    req('POST', '/api/media/import', { paths: [path.join(dirA, 'same.mp4')] }),
    req('POST', '/api/media/import', { paths: [path.join(dirB, 'same.mp4')] }),
  ]);
  const sameNames = [impA, impB].flatMap((r) => (r.json?.assets ?? []).map((a) => a.rel_path));
  const importedDir = path.join(workMedia, 'imported');
  const tmpLeftovers = fs.existsSync(importedDir)
    ? fs.readdirSync(importedDir).filter((n) => n.endsWith('.tmp'))
    : [];
  const result = {
    binary: path.basename(binary),
    before_audio_rms: statusBefore.json?.audio?.pcm_rms ?? null,
    after_drop_play_audio_rms: statusPlaying.json?.audio?.pcm_rms ?? null,
    after_drop_play_pcm_frames: statusPlaying.json?.audio?.pcm_frames ?? null,
    same_name_import_statuses: [impA.status, impB.status],
    same_name_rel_paths: sameNames,
    same_name_distinct: new Set(sameNames).size === sameNames.length && sameNames.length === 2,
    tmp_leftovers: tmpLeftovers,
    ok: (statusPlaying.json?.audio?.pcm_rms ?? 0) > 0.0001
      && new Set(sameNames).size === sameNames.length
      && sameNames.length === 2
      && tmpLeftovers.length === 0,
  };
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
} finally {
  try { server.kill('SIGTERM'); } catch {}
  await new Promise((r) => { const t = setTimeout(() => { try { server.kill('SIGKILL'); } catch {} r(); }, 2000); server.once('exit', () => { clearTimeout(t); r(); }); });
  fs.closeSync(logFd);
}
