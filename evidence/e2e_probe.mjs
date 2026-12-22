#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const repo = process.cwd();
const bin = path.join(repo, 'desktop/target/release/montacut_desktop');
const root = path.join(repo, 'evidence/run/api');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(root, 'cache'), { recursive: true });
fs.mkdirSync(path.join(root, 'out'), { recursive: true });
const project = path.join(repo, 'evidence/run/media-preview.project.json');
const mediaRoot = path.resolve(process.env.HOME, 'cb-work/mv-test-media');
const child = spawn(bin, [
  '--headless-server', '--project', project, '--media-root', mediaRoot,
  '--cache-dir', path.join(root, 'cache'), '--out-dir', path.join(root, 'out'),
  '--dist-dir', path.join(repo, 'dist/web'), '--surface', 'embedded',
], {
  cwd: repo,
  env: {
    ...process.env,
    PATH: `/opt/homebrew/bin:${process.env.PATH}`,
    MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg',
    MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
child.stdout.on('data', (d) => (logs += d));
child.stderr.on('data', (d) => (logs += d));
const base = await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('server ready timeout\n' + logs)), 30000);
  const check = () => {
    const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
    if (m) { clearTimeout(t); resolve(m[1].replace(/\/$/, '')); }
  };
  child.stdout.on('data', check);
  child.stderr.on('data', check);
  child.on('exit', (c) => reject(new Error('server exited ' + c + '\n' + logs)));
});
const get = async (route) => {
  const t0 = performance.now();
  const res = await fetch(base + route);
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), buf, wallMs: +(performance.now() - t0).toFixed(2) };
};
const getJson = async (route) => {
  const r = await get(route);
  let json = null;
  try { json = JSON.parse(r.buf.toString('utf8')); } catch { /* text */ }
  return { ...r, json };
};
const boot = await getJson('/api/bootstrap');
const videoInfo = await getJson('/api/media/preview_info?asset_id=ast_clip_1');
const audioInfo = await getJson('/api/media/preview_info?asset_id=ast_master');
const unknownInfo = await getJson('/api/media/preview_info?asset_id=ast_missing');
const videoThumb1 = await get('/api/media/thumbnail?asset_id=ast_clip_1');
const videoThumb2 = await get('/api/media/thumbnail?asset_id=ast_clip_1');
const audioThumb = await get('/api/media/thumbnail?asset_id=ast_master');
const videoInfoAfter = await getJson('/api/media/preview_info?asset_id=ast_clip_1');
const previewUrl = videoInfo.json?.preview_url || '';
const rangeResp = await fetch(base + previewUrl, { headers: { Range: 'bytes=0-1023' } });
const rangeBuf = Buffer.from(await rangeResp.arrayBuffer());
const cacheDir = path.join(root, 'cache/thumbnails');
const cacheFiles = fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir).sort() : [];
const pngMagic = (buf) => buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const result = {
  server_ready: true,
  bootstrap_assets: boot.json?.project?.assets?.length,
  video_preview_info: videoInfo.json,
  audio_preview_info: audioInfo.json,
  unknown_status: unknownInfo.status,
  video_thumbnail: {
    status: videoThumb1.status,
    content_type: videoThumb1.headers['content-type'],
    bytes: videoThumb1.buf.length,
    png_magic: pngMagic(videoThumb1.buf),
    first_ms: videoThumb1.wallMs,
    second_ms: videoThumb2.wallMs,
    cached_second: videoThumb2.status === 200 && videoThumb2.buf.equals(videoThumb1.buf),
  },
  audio_thumbnail: {
    status: audioThumb.status,
    content_type: audioThumb.headers['content-type'],
    bytes: audioThumb.buf.length,
    png_magic: pngMagic(audioThumb.buf),
  },
  video_info_after_thumbnail_cached: videoInfoAfter.json?.thumbnail_cached,
  media_range: {
    status: rangeResp.status,
    content_range: rangeResp.headers.get('content-range'),
    content_type: rangeResp.headers.get('content-type'),
    bytes: rangeBuf.length,
  },
  thumbnail_cache_files: cacheFiles,
  thumbnail_cache_count: cacheFiles.length,
};
fs.writeFileSync(path.join(repo, 'evidence/api-e2e.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
child.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 300));
if (child.exitCode === null) child.kill('SIGKILL');
