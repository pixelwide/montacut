import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TEST_FLOOR = Object.freeze({ vitest: 20, node: 5000 });
export const BATCH_COMMIT_LIMIT = 1;

export function checkTestFloor(counts) {
  return counts.vitest >= TEST_FLOOR.vitest && counts.node >= TEST_FLOOR.node
    ? `PASS test collection vitest=${counts.vitest} node=${counts.node}`
    : `GATE FAIL: test collection below floor (vitest ${counts.vitest}/${TEST_FLOOR.vitest}, node ${counts.node}/${TEST_FLOOR.node})`;
}

export function checkCacheIsolation(cachePath, tempRoot) {
  const cache = path.resolve(cachePath);
  const root = path.resolve(tempRoot);
  return cache.startsWith(`${root}${path.sep}`)
    ? `PASS isolated cache ${cache}`
    : `GATE FAIL: cache escapes isolated temporary root (${cache})`;
}

export function resolveRoundtripCachePaths(source, envCache) {
  const runtimeMatch = source.match(
    /const RUNTIME = path\.join\(\s*process\.env\.MONTACUT_RUNTIME_CACHE \|\| '([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*\);/
  );
  const cargoMatch = source.match(
    /CARGO_TARGET_DIR:\s*path\.resolve\(RUNTIME,\s*'([^']+)',\s*'([^']+)'\)/
  );
  if (!runtimeMatch || !cargoMatch) return null;
  const [, defaultCache, ...suffix] = runtimeMatch;
  const runtime = path.join(envCache || defaultCache, ...suffix);
  return {
    defaultCache,
    runtime,
    cargoTarget: path.resolve(runtime, cargoMatch[1], cargoMatch[2]),
  };
}

export function checkRoundtripCacheIsolation(source, tempCache, tempRoot, activeCache = process.env.MONTACUT_RUNTIME_CACHE) {
  const forced = resolveRoundtripCachePaths(source, tempCache);
  const active = resolveRoundtripCachePaths(source, activeCache);
  if (!forced || !active) return 'GATE FAIL: roundtrip cache path wiring missing';
  const real = (candidate) => {
    let current = path.resolve(candidate);
    const tail = [];
    while (!fs.existsSync(current)) {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(candidate);
      tail.unshift(path.basename(current));
      current = parent;
    }
    try { return path.join(fs.realpathSync(current), ...tail); } catch { return path.resolve(candidate); }
  };
  const inside = (candidate, base) => {
    const bases = new Set([path.resolve(base), real(base)]);
    const candidates = new Set([path.resolve(candidate), real(candidate)]);
    return [...candidates].some((c) => [...bases].some((b) => c === b || c.startsWith(`${b}${path.sep}`)));
  };
  if (!inside(forced.runtime, tempRoot) || !inside(forced.cargoTarget, tempRoot)) {
    return `GATE FAIL: roundtrip or Cargo cache escapes isolated temporary root (${forced.runtime}, ${forced.cargoTarget})`;
  }
  if (inside(forced.runtime, ROOT) || inside(forced.cargoTarget, ROOT)
    || inside(active.runtime, ROOT) || inside(active.cargoTarget, ROOT)) {
    return `GATE FAIL: runtime or Cargo cache points inside checkout (${forced.runtime})`;
  }
  return `PASS roundtrip and Cargo target use isolated cache override (${forced.runtime}, ${forced.cargoTarget})`;
}

export function checkBatchLimit(commitCount) {
  return Number.isInteger(commitCount) && commitCount >= 0 && commitCount <= BATCH_COMMIT_LIMIT
    ? `PASS merge batch commits=${commitCount}/${BATCH_COMMIT_LIMIT}`
    : `GATE FAIL: merge batch exceeds ${BATCH_COMMIT_LIMIT} commit(s) (got ${commitCount})`;
}

export function checkPlaceholder(text) {
  const patterns = [
    /https?:\/\/[^\s"'`<>]*example\.(?:invalid|com|org|net)(?:[/:?#][^\s"'`<>]*)?/i,
    /sha256\s*(?:[:=]\s*|\()\s*["']?example\.(?:invalid|com|org|net)/i,
    /sha256\s*(?:[:=]\s*|\()\s*["']?(?:0{64}|f{64})\b/i,
  ];
  return patterns.some((pattern) => pattern.test(text))
    ? 'GATE FAIL: placeholder URL or sha256 detected'
    : 'PASS placeholder scan';
}

function walk(dir, predicate, found = []) {
  if (!fs.existsSync(dir)) return found;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', '.git', 'dist', 'target'].includes(entry.name)) walk(full, predicate, found);
    } else if (predicate(full)) found.push(full);
  }
  return found;
}

function countTestCases(file) {
  const source = fs.readFileSync(file, 'utf8');
  return [...source.matchAll(/\b(?:it|test)\s*\(/g)].length;
}

function collectCounts() {
  const vitestFiles = walk(path.join(ROOT, 'src'), (file) => /\.test\.[cm]?[jt]sx?$/.test(file));
  const nodeFiles = walk(path.join(ROOT, 'tests'), (file) => /\.test\.[cm]?js$/.test(file));
  return {
    vitest: vitestFiles.reduce((sum, file) => sum + countTestCases(file), 0),
    node: nodeFiles.reduce((sum, file) => sum + countTestCases(file), 0),
  };
}

function baseRevision() {
  for (const ref of ['main', 'origin/main']) {
    try {
      return execFileSync('git', ['-C', ROOT, 'merge-base', 'HEAD', ref], { encoding: 'utf8' }).trim();
    } catch { /* try next */ }
  }
  return null;
}

function changedText() {
  const status = execFileSync('git', ['-C', ROOT, 'status', '--porcelain=v1', '-z'], { encoding: 'utf8' })
    .split('\0').filter(Boolean).map((line) => line.slice(3));
  let committed = [];
  const base = baseRevision();
  if (base) {
    committed = execFileSync('git', ['-C', ROOT, 'diff', '--name-only', '--diff-filter=ACMRT', `${base}..HEAD`], { encoding: 'utf8' })
      .split('\n').filter(Boolean);
  }
  return [...new Set([...committed, ...status])]
    .filter((file) => file && !file.startsWith('docs/') && !file.startsWith('evidence/') && !file.startsWith('scripts/gate-selfcheck') && file !== 'PROMPT.md')
    .map((file) => {
      try { return `${file}\n${fs.readFileSync(path.join(ROOT, file), 'utf8')}`; } catch { return ''; }
    }).join('\n');
}

function checkExistingWiring() {
  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const vitestConfig = fs.readFileSync(path.join(ROOT, 'vitest.config.ts'), 'utf8');
  const roundtrip = fs.readFileSync(path.join(ROOT, 'src/lib/ir/roundtrip.test.ts'), 'utf8');
  const lines = [];
  lines.push(/node --test\s+"tests\/\*\*\/\*\.test\.mjs"\s+"tests\/\*\*\/\*\.test\.js"/.test(packageJson.scripts.test)
    ? 'PASS tests/** routed to node --test' : 'GATE FAIL: tests/** collection wiring missing');
  lines.push(/'tests\/\*\*'/.test(vitestConfig)
    ? 'PASS vitest excludes node:test files' : 'GATE FAIL: vitest tests/** exclusion missing');
  return { lines, roundtrip };
}

function main() {
  const args = process.argv.slice(2);
  const inject = args.find((arg) => arg.startsWith('--inject='))?.slice('--inject='.length);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'montacut-gate-selfcheck-'));
  const cache = path.join(tempRoot, 'runtime-cache');
  fs.mkdirSync(cache);
  fs.writeFileSync(path.join(cache, '.gate-selfcheck-marker'), 'isolated\n');
  const counts = collectCounts();
  let commits = 0;
  try {
    const base = execFileSync('git', ['-C', ROOT, 'merge-base', 'HEAD', 'main'], { encoding: 'utf8' }).trim();
    commits = Number(execFileSync('git', ['-C', ROOT, 'rev-list', '--count', `${base}..HEAD`], { encoding: 'utf8' }).trim());
  } catch { commits = 0; }
  const { lines: wiringLines, roundtrip } = checkExistingWiring();
  const results = [
    ...wiringLines,
    checkRoundtripCacheIsolation(roundtrip, cache, tempRoot),
    checkTestFloor(inject === 'low-tests' ? { vitest: 0, node: 0 } : counts),
    checkCacheIsolation(inject === 'cache-leak' ? path.join(path.dirname(tempRoot), 'outside-gate-cache') : cache, tempRoot),
    checkBatchLimit(inject === 'batch-overflow' ? 2 : commits),
    checkPlaceholder(inject === 'placeholder' ? 'https://example.invalid sha256:example.invalid' : changedText()),
  ];
  const failed = results.some((line) => line.startsWith('GATE FAIL'));
  const output = { status: failed ? 'FAIL' : 'PASS', branch: execFileSync('git', ['-C', ROOT, 'branch', '--show-current'], { encoding: 'utf8' }).trim(), counts, batchCommitLimit: BATCH_COMMIT_LIMIT, commits, cacheRoot: tempRoot, checks: results };
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  fs.rmSync(tempRoot, { recursive: true, force: true });
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
