import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  PROTECTED_FILES,
  buildManifest,
  main,
  renderVerifyText,
  sha256File,
  verifyManifest,
  writeManifest,
} from './verify_protected_hashes.mjs';

const SCRIPT = fileURLToPath(new URL('./verify_protected_hashes.mjs', import.meta.url));

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'u13-hashes-'));
  for (const entry of PROTECTED_FILES) {
    const fullPath = path.join(root, entry.path);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, `fixture:${entry.path}\n`, 'utf8');
  }
  const manifestPath = path.join(root, 'scripts', 'u13', 'protected_hashes.json');
  return { root, manifestPath };
}

test('manifest covers exactly the 9 protected files', () => {
  assert.equal(PROTECTED_FILES.length, 9);
  assert.deepEqual(
    PROTECTED_FILES.map((f) => f.path),
    [
      'project.yaml',
      'scaffold.lock.json',
      'scripts/test-all.sh',
      'package.json',
      'package-lock.json',
      'engine/Cargo.toml',
      'engine/Cargo.lock',
      'desktop/Cargo.toml',
      'desktop/Cargo.lock',
    ],
  );
  const desktopToml = PROTECTED_FILES.find((f) => f.path === 'desktop/Cargo.toml');
  assert.deepEqual(desktopToml.allowed_units, ['U13-P4']);
});

test('buildManifest computes current hashes and verify passes', () => {
  const { root, manifestPath } = makeFixture();
  const manifest = buildManifest(root);
  assert.equal(manifest.algorithm, 'sha256');
  assert.equal(manifest.files.length, 9);
  assert.equal(
    manifest.files.find((f) => f.path === 'project.yaml').sha256,
    sha256File(path.join(root, 'project.yaml')),
  );
  writeManifest(manifest, manifestPath);
  const result = verifyManifest({ root, manifestPath });
  assert.equal(result.ok, true);
  assert.equal(result.checked, 9);
  assert.equal(result.matched, 9);
  assert.match(renderVerifyText(result), /PROTECTED_HASHES_OK/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('mismatch and missing files fail verification', () => {
  const { root, manifestPath } = makeFixture();
  writeManifest(buildManifest(root), manifestPath);

  fs.appendFileSync(path.join(root, 'package.json'), 'tampered\n');
  fs.rmSync(path.join(root, 'project.yaml'));
  const result = verifyManifest({ root, manifestPath });
  assert.equal(result.ok, false);
  assert.equal(result.checked, 9);
  assert.equal(result.mismatches.length, 1);
  assert.equal(result.mismatches[0].path, 'package.json');
  assert.equal(result.missing.length, 1);
  assert.equal(result.missing[0].path, 'project.yaml');
  assert.match(renderVerifyText(result), /PROTECTED_HASHES_FAIL/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('corrupt or unsupported manifest fails closed', () => {
  const { root, manifestPath } = makeFixture();
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, '{not json', 'utf8');
  const corrupt = verifyManifest({ root, manifestPath });
  assert.equal(corrupt.ok, false);
  assert.match(corrupt.errors[0], /cannot read manifest/);

  fs.writeFileSync(manifestPath, JSON.stringify({ algorithm: 'md5', files: [] }), 'utf8');
  const unsupported = verifyManifest({ root, manifestPath });
  assert.equal(unsupported.ok, false);
  assert.match(unsupported.errors[0], /unsupported algorithm/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('CLI generate -> verify exit 0, tamper exit 1', () => {
  const { root, manifestPath } = makeFixture();
  const gen = spawnSync(process.execPath, [SCRIPT, '--root', root, '--generate'], {
    encoding: 'utf8',
  });
  assert.equal(gen.status, 0, gen.stderr);
  assert.match(gen.stdout, /PROTECTED_HASHES_GENERATED files=9/);

  const ok = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /PROTECTED_HASHES_OK/);

  fs.appendFileSync(path.join(root, 'engine', 'Cargo.lock'), 'changed\n');
  const fail = spawnSync(process.execPath, [SCRIPT, '--root', root, '--json'], {
    encoding: 'utf8',
  });
  assert.equal(fail.status, 1);
  const parsed = JSON.parse(fail.stdout);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.mismatches[0].path, 'engine/Cargo.lock');
  assert.ok(fs.existsSync(manifestPath));
  fs.rmSync(root, { recursive: true, force: true });
});

test('main returns 0 on help', () => {
  assert.equal(main(['node', 'x', '--help']), 0);
});
