#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const [binary, outPath, projectPath, mediaRoot] = process.argv.slice(2);
const runDir = path.dirname(outPath);
const cacheDir = path.join(runDir, 'bundlecache');
const outDir = path.join(runDir, 'bundleout');
for (const d of [cacheDir, outDir]) { if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
const logPath = path.join(runDir, 'bundle-server.log');
const logFd = fs.openSync(logPath, 'w');
const server = spawn(path.resolve(binary), [
  '--headless-server', '--project', path.resolve(projectPath),
  '--media-root', path.resolve(mediaRoot), '--cache-dir', cacheDir, '--out-dir', outDir,
  '--surface', 'embedded', '--machine-tag', 'mac2',
], { cwd: '/tmp', env: { ...process.env, MONTACUT_FFMPEG_BIN: '/opt/homebrew/bin/ffmpeg', MONTACUT_FFPROBE_BIN: '/opt/homebrew/bin/ffprobe' }, stdio: ['ignore', logFd, logFd] });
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
try {
  await waitReady();
  const idxRes = await fetch(baseUrl + '/');
  const html = await idxRes.text();
  const m = html.match(/\/assets\/([^"']+\.js)/);
  const assetPath = m ? m[0] : null;
  let assetStatus = null;
  let assetBytes = 0;
  if (assetPath) {
    const ar = await fetch(baseUrl + assetPath);
    assetStatus = ar.status;
    assetBytes = (await ar.arrayBuffer()).byteLength;
  }
  const result = {
    binary: path.basename(binary),
    cwd: '/tmp',
    index_status: idxRes.status,
    index_has_app_marker: html.includes('id="app"') || html.includes('<script'),
    asset_path: assetPath,
    asset_status: assetStatus,
    asset_bytes: assetBytes,
    ok: idxRes.status === 200 && assetStatus === 200 && assetBytes > 1000,
  };
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
} finally {
  try { server.kill('SIGTERM'); } catch {}
  await new Promise((r) => { const t = setTimeout(() => { try { server.kill('SIGKILL'); } catch {} r(); }, 2000); server.once('exit', () => { clearTimeout(t); r(); }); });
  fs.closeSync(logFd);
}
