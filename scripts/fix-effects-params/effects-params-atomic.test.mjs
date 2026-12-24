import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
function findRepoRoot() {
  const candidates = [
    process.env.MONTACUT_REPO,
    path.resolve(HERE, '..', '..'),
    path.resolve(HERE, '..'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'desktop', 'Cargo.toml'))) return c;
  }
  throw new Error('montacut repo root not found (set MONTACUT_REPO)');
}
const REPO = findRepoRoot();
const DESKTOP_BIN =
  process.env.MONTACUT_DESKTOP_BIN ||
  path.join(REPO, 'desktop', 'target', 'debug', 'montacut_desktop');

async function waitForServer(child, timeoutMs = 20000) {
  let stdout = '';
  let stderr = '';
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`server start timeout\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      stdout += d.toString();
      const m = stdout.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1].replace(/\/$/, ''));
      }
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early code=${code}\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    });
  });
}

async function api(base, method, url, body) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text };
}

test('fractional JSON effect params 400 is atomic and decimal string params apply', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'montacut-fx-params-'));
  for (const d of ['media', 'cache', 'out', 'store']) {
    fs.mkdirSync(path.join(tmp, d), { recursive: true });
  }
  const projectPath = path.join(tmp, 'project.json');
  fs.copyFileSync(
    path.join(REPO, 'fixtures/synthetic/exchange/mv_v0.project.json'),
    projectPath
  );
  let distDir = path.join(REPO, 'dist/web');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    distDir = path.join(tmp, 'dist');
    fs.mkdirSync(distDir, { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body></body></html>');
  }
  const env = {
    ...process.env,
    PATH: `/opt/homebrew/bin:${process.env.PATH}`,
    MONTACUT_RUNTIME_CACHE: path.join(tmp, 'runtime-cache'),
    MONTACUT_U05_CACHE: path.join(tmp, 'u05-cache'),
  };
  const child = spawn(DESKTOP_BIN, [
    '--headless-server',
    '--project', projectPath,
    '--store-dir', path.join(tmp, 'store'),
    '--media-root', path.join(tmp, 'media'),
    '--cache-dir', path.join(tmp, 'cache'),
    '--out-dir', path.join(tmp, 'out'),
    '--dist-dir', distDir,
    '--surface', 'embedded',
  ], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { try { child.kill('SIGTERM'); } catch {} });
  const base = await waitForServer(child);

  const clipId = 'clp_intro_I';
  const apply = await api(base, 'POST', '/api/effects/apply', {
    clip_id: clipId,
    effect: {
      id: 'fx-atomic-test',
      kind: 'video',
      type: 'color',
      enabled: true,
      bypass: false,
      params: { brightness: '0.35', contrast: '0.1', saturation: '0.1', temperature: 0, tint: 0, lut: '' },
    },
  });
  assert.equal(apply.status, 200, apply.text);

  const bootBefore = await api(base, 'GET', '/api/bootstrap');
  const stateBefore = await api(base, 'GET', '/api/effects/state');
  const layerBefore = stateBefore.json.stacks[clipId].find((l) => l.id === 'fx-atomic-test');
  assert.equal(layerBefore.params.brightness, '0.35');
  const revBefore = bootBefore.json.project.current_rev;

  const invalid = await api(base, 'POST', '/api/effects/params', {
    clip_id: clipId,
    effect_id: 'fx-atomic-test',
    params: { brightness: 0.42, contrast: 0.1, saturation: 0.35, temperature: 0.1, tint: 0, lut: '' },
  });
  assert.equal(invalid.status, 400, invalid.text);
  assert.match(invalid.text, /non-integer number/);

  const bootAfterInvalid = await api(base, 'GET', '/api/bootstrap');
  const stateAfterInvalid = await api(base, 'GET', '/api/effects/state');
  const layerAfterInvalid = stateAfterInvalid.json.stacks[clipId].find((l) => l.id === 'fx-atomic-test');
  assert.equal(layerAfterInvalid.params.brightness, '0.35');
  assert.equal(bootAfterInvalid.json.project.current_rev, revBefore);

  const valid = await api(base, 'POST', '/api/effects/params', {
    clip_id: clipId,
    effect_id: 'fx-atomic-test',
    params: { brightness: '0.42', contrast: '0.1', saturation: '0.35', temperature: '0.1', tint: 0, lut: '' },
  });
  assert.equal(valid.status, 200, valid.text);
  const bootAfterValid = await api(base, 'GET', '/api/bootstrap');
  const stateAfterValid = await api(base, 'GET', '/api/effects/state');
  const layerAfterValid = stateAfterValid.json.stacks[clipId].find((l) => l.id === 'fx-atomic-test');
  assert.equal(layerAfterValid.params.brightness, '0.42');
  assert.equal(bootAfterValid.json.project.current_rev, revBefore + 1);
});
