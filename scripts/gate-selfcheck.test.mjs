import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  checkBatchLimit,
  checkCacheIsolation,
  checkPlaceholder,
  checkRoundtripCacheIsolation,
  checkTestFloor,
  resolveRoundtripCachePaths,
} from './gate-selfcheck.mjs';

const ROUNDTRIP_SOURCE = `const RUNTIME = path.join(
  process.env.MONTACUT_RUNTIME_CACHE || '/Volumes/montacut-vol/cache/montacut-runtime-cache',
  'u02',
  'ts-roundtrip'
);
CARGO_TARGET_DIR: path.resolve(RUNTIME, '..', 'cargo-target')`;

test('test collection below its floor is blocked', () => {
  assert.match(checkTestFloor({ vitest: 19, node: 6800 }), /GATE FAIL/);
  assert.match(checkTestFloor({ vitest: 20, node: 6800 }), /PASS/);
});

test('cache outside the isolated temporary root is blocked', () => {
  assert.match(checkCacheIsolation('/repo/cache', '/tmp/gate-selfcheck-123'), /GATE FAIL/);
  assert.match(checkCacheIsolation('/tmp/gate-selfcheck-123/cache', '/tmp/gate-selfcheck-123'), /PASS/);
});

test('more than one commit in a merge batch is blocked', () => {
  assert.match(checkBatchLimit(2), /GATE FAIL/);
  assert.match(checkBatchLimit(1), /PASS/);
});

test('placeholder URLs and hashes are blocked', () => {
  assert.match(checkPlaceholder('https://example.invalid/path'), /GATE FAIL/);
  assert.match(checkPlaceholder('sha256:example.invalid'), /GATE FAIL/);
  assert.match(checkPlaceholder('sha256(example.invalid)'), /GATE FAIL/);
  assert.match(checkPlaceholder('https://montacut.example/path'), /PASS/);
});

test('roundtrip runtime and Cargo target resolve inside the forced temp cache', () => {
  const tempRoot = '/tmp/gate-selfcheck-123';
  const tempCache = `${tempRoot}/runtime-cache`;
  const paths = resolveRoundtripCachePaths(ROUNDTRIP_SOURCE, tempCache);
  assert.equal(paths.runtime, `${tempCache}/u02/ts-roundtrip`);
  assert.equal(paths.cargoTarget, `${tempCache}/u02/cargo-target`);
  assert.match(checkRoundtripCacheIsolation(ROUNDTRIP_SOURCE, tempCache, tempRoot, undefined), /PASS/);
  assert.match(checkRoundtripCacheIsolation(ROUNDTRIP_SOURCE, tempCache, tempRoot, `${process.cwd()}/.montacut-cache`), /GATE FAIL/);
  const repoTemp = `${process.cwd()}/.tmp-gate`;
  assert.match(checkRoundtripCacheIsolation(ROUNDTRIP_SOURCE, `${repoTemp}/cache`, repoTemp, undefined), /GATE FAIL/);
  const symlinkRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-selfcheck-symlink-'));
  try {
    fs.symlinkSync(process.cwd(), path.join(symlinkRoot, 'checkout-link'), 'dir');
    const linkedCache = path.join(symlinkRoot, 'checkout-link', 'missing', 'cache');
    assert.match(checkRoundtripCacheIsolation(ROUNDTRIP_SOURCE, linkedCache, symlinkRoot, undefined), /GATE FAIL/);
    const directCache = path.join(symlinkRoot, 'direct-cache');
    fs.mkdirSync(path.join(directCache, 'u02'), { recursive: true });
    fs.symlinkSync(process.cwd(), path.join(directCache, 'u02', 'ts-roundtrip'), 'dir');
    assert.match(checkRoundtripCacheIsolation(ROUNDTRIP_SOURCE, directCache, symlinkRoot, undefined), /GATE FAIL/);
  } finally {
    fs.rmSync(symlinkRoot, { recursive: true, force: true });
  }
});
