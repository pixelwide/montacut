import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  baseRevision,
  changedText,
  checkBatchLimit,
  checkCacheIsolation,
  checkPlaceholder,
  checkRoundtripCacheIsolation,
  checkTestFloor,
  collectedNodeCount,
  countBatchCommits,
  parseNodeTapCount,
  parsePorcelainStatusZ,
  parseRevListCount,
  parseVitestList,
  resolveRoundtripCachePaths,
} from './gate-selfcheck.mjs';

const ROUNDTRIP_SOURCE = `const RUNTIME = path.join(
  process.env.MONTACUT_RUNTIME_CACHE || '/Volumes/montacut-vol/cache/montacut-runtime-cache',
  'u02',
  'ts-roundtrip'
);
CARGO_TARGET_DIR: path.resolve(RUNTIME, '..', 'cargo-target')`;

function makeRepo(prefix, branch = 'work') {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', branch);
  git('config', 'user.name', 'gate-test');
  git('config', 'user.email', 'gate-test');
  git('config', 'commit.gpgsign', 'false');
  return { repo, git };
}

test('test collection below its floor is blocked', () => {
  assert.match(checkTestFloor({ vitest: 19, node: 6800 }), /GATE FAIL/);
  assert.match(checkTestFloor({ vitest: 20, node: 6800 }), /PASS/);
  assert.match(checkTestFloor({ vitest: null, node: 6800 }), /GATE FAIL/);
  assert.match(checkTestFloor({ vitest: 20, node: null }), /GATE FAIL/);
});

test('actual collection parsers reject malformed or missing output', () => {
  assert.equal(parseVitestList('[{"name":"a"},{"name":"b"}]'), 2);
  assert.equal(parseVitestList('not json'), null);
  assert.equal(parseNodeTapCount('1..2\nok 1 - a\nok 2 - b\n# tests 2\n# pass 2\n# fail 0\n'), 2);
  assert.equal(parseNodeTapCount('# tests 6971\n'), 6971);
  assert.equal(parseNodeTapCount('no summary'), null);
  assert.equal(parseNodeTapCount('# tests nope'), null);
  assert.equal(parseRevListCount('2\n'), 2);
  assert.equal(parseRevListCount('0\n'), 0);
  assert.equal(parseRevListCount(''), null);
  assert.equal(parseRevListCount('   \n'), null);
  assert.equal(parseRevListCount('abc'), null);
  assert.equal(parseRevListCount('-1'), null);
  assert.equal(parseRevListCount('1.5'), null);
});

test('missing main and origin/main base fails closed instead of counting zero commits', () => {
  const { repo, git } = makeRepo('gate-selfcheck-noref-');
  try {
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    git('add', 'a.txt');
    git('commit', '-q', '-m', 'first');
    assert.equal(baseRevision(repo), null);
    assert.equal(countBatchCommits(repo), null);
    assert.match(checkBatchLimit(countBatchCommits(repo)), /GATE FAIL/);
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
    git('add', 'a.txt');
    git('commit', '-q', '-m', 'second');
    assert.equal(countBatchCommits(repo), 1);
    assert.match(checkBatchLimit(countBatchCommits(repo)), /PASS merge batch commits=1\/1/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('base resolution uses full refs so a tag named main cannot shadow refs/heads/main', () => {
  const { repo, git } = makeRepo('gate-selfcheck-tag-');
  try {
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    git('add', 'a.txt');
    git('commit', '-q', '-m', 'first');
    const first = git('rev-parse', 'HEAD').trim();
    git('update-ref', 'refs/heads/main', first);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
    git('add', 'a.txt');
    git('commit', '-q', '-m', 'second');
    const second = git('rev-parse', 'HEAD').trim();
    git('tag', 'main', second);
    assert.equal(baseRevision(repo), first);
    assert.equal(countBatchCommits(repo), 1);

    const tagOnly = makeRepo('gate-selfcheck-tagonly-');
    try {
      fs.writeFileSync(path.join(tagOnly.repo, 'a.txt'), 'one\n');
      tagOnly.git('add', 'a.txt');
      tagOnly.git('commit', '-q', '-m', 'first');
      tagOnly.git('tag', 'main', 'HEAD');
      assert.equal(baseRevision(tagOnly.repo), null);
      assert.equal(countBatchCommits(tagOnly.repo), null);
      assert.match(checkBatchLimit(countBatchCommits(tagOnly.repo)), /GATE FAIL/);
    } finally {
      fs.rmSync(tagOnly.repo, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('existing base ref with merge-base error fails closed without falling back', () => {
  const { repo, git } = makeRepo('gate-selfcheck-baseerr-');
  try {
    fs.writeFileSync(path.join(repo, 'a.txt'), 'base\n');
    git('add', 'a.txt');
    git('commit', '-q', '-m', 'base');
    const base = git('rev-parse', 'HEAD').trim();
    git('update-ref', 'refs/heads/main', base);
    git('checkout', '-q', '--orphan', 'orphan');
    fs.writeFileSync(path.join(repo, 'b.txt'), 'orphan\n');
    git('add', 'b.txt');
    git('commit', '-q', '-m', 'orphan');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    assert.equal(baseRevision(repo), null);
    assert.equal(countBatchCommits(repo), null);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('conflicting or stale local and origin main bases fail closed', () => {
  const { repo, git } = makeRepo('gate-selfcheck-stale-');
  try {
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    git('add', 'a.txt');
    git('commit', '-q', '-m', 'first');
    const first = git('rev-parse', 'HEAD').trim();
    git('update-ref', 'refs/heads/main', first);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
    git('add', 'a.txt');
    git('commit', '-q', '-m', 'second');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    assert.equal(baseRevision(repo), null);
    assert.equal(countBatchCommits(repo), null);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('node collection requires a successful runner exit', () => {
  const { repo } = makeRepo('gate-selfcheck-nodefail-');
  const nested = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    fs.mkdirSync(path.join(repo, 'tests'));
    fs.writeFileSync(path.join(repo, 'tests', 'ok.test.mjs'), "import test from 'node:test';\ntest('ok', () => {});\n");
    assert.equal(collectedNodeCount(repo), 1);
    fs.writeFileSync(path.join(repo, 'tests', 'fail.test.mjs'), "import test from 'node:test';\ntest('fail', () => { throw new Error('boom'); });\n");
    assert.equal(collectedNodeCount(repo), null);
  } finally {
    if (nested !== undefined) process.env.NODE_TEST_CONTEXT = nested;
    fs.rmSync(repo, { recursive: true, force: true });
  }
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

test('placeholder scan reads NUL-delimited Korean paths and fails closed on read errors', () => {
  const { repo, git } = makeRepo('gate-selfcheck-korean-');
  try {
    fs.writeFileSync(path.join(repo, 'base.txt'), 'base\n');
    git('add', 'base.txt');
    git('commit', '-q', '-m', 'first');
    git('update-ref', 'refs/heads/main', 'HEAD');
    const korean = '테스트-한글-경로.txt';
    fs.writeFileSync(path.join(repo, korean), 'https://example.invalid/path\n');
    git('add', korean);
    git('commit', '-q', '-m', 'second');
    assert.match(checkPlaceholder(changedText(repo)), /GATE FAIL/);
    fs.rmSync(path.join(repo, korean));
    assert.throws(() => changedText(repo), /unable to read changed file/);
    assert.match(parsePorcelainStatusZ('?? path with space.txt\0')[0], /path with space/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('placeholder scan reads files inside untracked directories', () => {
  const { repo, git } = makeRepo('gate-selfcheck-untracked-dir-');
  try {
    fs.writeFileSync(path.join(repo, 'base.txt'), 'base\n');
    git('add', 'base.txt');
    git('commit', '-q', '-m', 'first');
    git('update-ref', 'refs/heads/main', 'HEAD');
    fs.mkdirSync(path.join(repo, 'src', 'effects'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'effects', 'sample.json'), '{"label":"safe"}\n');
    assert.match(changedText(repo), /"label":"safe"/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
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
