import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TEST_FLOOR = Object.freeze({ vitest: 20, node: 5000 });
export const BATCH_COMMIT_LIMIT = 1;
export const BASE_REFS = Object.freeze(['refs/heads/main', 'refs/remotes/origin/main']);
const FULL_SHA = /^[0-9a-f]{40,64}$/i;

export function checkTestFloor(counts) {
  const vitest = counts?.vitest;
  const node = counts?.node;
  return Number.isInteger(vitest) && Number.isInteger(node)
    && vitest >= TEST_FLOOR.vitest && node >= TEST_FLOOR.node
    ? `PASS test collection vitest=${vitest} node=${node}`
    : `GATE FAIL: test collection below floor or unavailable (vitest ${vitest}/${TEST_FLOOR.vitest}, node ${node}/${TEST_FLOOR.node})`;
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
  if (!Number.isInteger(commitCount) || commitCount < 0) {
    return `GATE FAIL: merge batch base unavailable (${BASE_REFS.join(', ')}) or invalid commit count (got ${commitCount})`;
  }
  return commitCount <= BATCH_COMMIT_LIMIT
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

export function parseVitestList(output) {
  try {
    const parsed = JSON.parse(output);
    return Array.isArray(parsed) ? parsed.length : null;
  } catch {
    return null;
  }
}

export function collectedVitestCount(root = ROOT) {
  const bin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'vitest.cmd' : 'vitest');
  try {
    const output = execFileSync(bin, ['list', '--json'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return parseVitestList(output);
  } catch {
    return null;
  }
}

export function parseNodeTapCount(output) {
  if (typeof output !== 'string') return null;
  const match = output.match(/^# tests (\d+)\s*$/m);
  if (!match) return null;
  const count = Number(match[1]);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

export function collectedNodeCount(root = ROOT) {
  try {
    const output = execFileSync(process.execPath, [
      '--test',
      '--test-reporter=tap',
      'tests/**/*.test.mjs',
      'tests/**/*.test.js',
    ], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 128 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return parseNodeTapCount(output);
  } catch {
    // Abnormal runner exit is not a valid collection result; fail closed.
    return null;
  }
}

export function collectCounts(root = ROOT) {
  return {
    vitest: collectedVitestCount(root),
    node: collectedNodeCount(root),
  };
}

export function existingBaseRefs(root = ROOT) {
  const refs = [];
  for (const ref of BASE_REFS) {
    try {
      execFileSync('git', ['-C', root, 'show-ref', '--verify', '--quiet', ref], {
        encoding: 'utf8',
        stdio: ['ignore', 'ignore', 'pipe'],
      });
    } catch (error) {
      if (error?.status === 1) continue;
      return null;
    }
    try {
      const commit = execFileSync('git', ['-C', root, 'rev-parse', '--verify', `${ref}^{commit}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      if (!FULL_SHA.test(commit)) return null;
      refs.push({ ref, commit });
    } catch {
      return null;
    }
  }
  return refs;
}

export function baseRevision(root = ROOT) {
  const refs = existingBaseRefs(root);
  if (!refs || refs.length === 0) return null;
  const bases = new Set();
  for (const { ref } of refs) {
    let base;
    try {
      base = execFileSync('git', ['-C', root, 'merge-base', 'HEAD', ref], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    } catch {
      // An existing ref whose merge-base fails is an error, not a missing ref.
      return null;
    }
    if (!FULL_SHA.test(base)) return null;
    bases.add(base);
  }
  // Conflicting/stale base refs must not silently select the first valid one.
  return bases.size === 1 ? [...bases][0] : null;
}

export function parseRevListCount(output) {
  if (typeof output !== 'string') return null;
  const trimmed = output.trim();
  if (!/^(?:0|[1-9]\d*)$/.test(trimmed)) return null;
  const count = Number(trimmed);
  return Number.isSafeInteger(count) ? count : null;
}

export function countBatchCommits(root = ROOT, base = baseRevision(root)) {
  if (!base) return null;
  try {
    return parseRevListCount(execFileSync('git', ['-C', root, 'rev-list', '--count', `${base}..HEAD`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }));
  } catch {
    return null;
  }
}

export function parsePorcelainStatusZ(output) {
  if (typeof output !== 'string') throw new Error('git status output unavailable');
  const tokens = output.split('\0');
  const files = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    const xy = entry.slice(0, 2);
    const file = entry.slice(3);
    if (file) files.push(file);
    if (xy.includes('R') || xy.includes('C')) i++;
  }
  return files;
}

export function changedText(root = ROOT, base = baseRevision(root)) {
  if (!base) throw new Error('base revision unavailable for changed file scan');
  const status = parsePorcelainStatusZ(execFileSync('git', ['-C', root, 'status', '--porcelain=v1', '-z'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }));
  const committed = execFileSync('git', [
    '-C', root, 'diff', '--name-only', '-z', '--no-renames', '--diff-filter=ACMRT', `${base}..HEAD`,
  ], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).split('\0').filter(Boolean);
  const changed = [...new Set([...committed, ...status])]
    .filter((file) => file && !file.startsWith('docs/') && !file.startsWith('evidence/') && !file.startsWith('scripts/gate-selfcheck') && file !== 'PROMPT.md');
  const files = [];
  for (const file of changed) {
    const fullPath = path.join(root, file);
    try {
      if (fs.statSync(fullPath).isDirectory()) {
        files.push(...walk(fullPath, () => true).map((nested) => path.relative(root, nested)));
      } else files.push(file);
    } catch (error) {
      throw new Error(`unable to read changed file ${file}: ${error?.message || error}`);
    }
  }
  return files.map((file) => {
    try {
      return `${file}\n${fs.readFileSync(path.join(root, file), 'utf8')}`;
    } catch (error) {
      throw new Error(`unable to read changed file ${file}: ${error?.message || error}`);
    }
  }).join('\n');
}

function checkExistingWiring(root = ROOT) {
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const vitestConfig = fs.readFileSync(path.join(root, 'vitest.config.ts'), 'utf8');
  const roundtrip = fs.readFileSync(path.join(root, 'src/lib/ir/roundtrip.test.ts'), 'utf8');
  const lines = [];
  lines.push(/node --test\s+"tests\/\*\*\/\*\.test\.mjs"\s+"tests\/\*\*\/\*\.test\.js"/.test(packageJson.scripts.test)
    ? 'PASS tests/** routed to node --test' : 'GATE FAIL: tests/** collection wiring missing');
  lines.push(/'tests\/\*\*'/.test(vitestConfig)
    ? 'PASS vitest excludes node:test files' : 'GATE FAIL: vitest tests/** exclusion missing');
  const gateWired = /&&\s*npm run gate:selfcheck(?:\s|$)/.test(packageJson.scripts.test)
    || /\bnpm run gate:selfcheck\b/.test(packageJson.scripts.pretest || '');
  lines.push(gateWired
    ? 'PASS gate:selfcheck wired into npm test' : 'GATE FAIL: gate:selfcheck not wired into npm test');
  return { lines, roundtrip };
}

function main() {
  const args = process.argv.slice(2);
  const inject = args.find((arg) => arg.startsWith('--inject='))?.slice('--inject='.length);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'montacut-gate-selfcheck-'));
  const cache = path.join(tempRoot, 'runtime-cache');
  fs.mkdirSync(cache);
  fs.writeFileSync(path.join(cache, '.gate-selfcheck-marker'), 'isolated\n');
  const collected = collectCounts();
  const counts = inject === 'low-tests'
    ? { vitest: 0, node: 0 }
    : inject === 'node-collection-fail'
      ? { ...collected, node: null }
      : collected;
  const base = baseRevision();
  const commits = inject === 'missing-base'
    ? null
    : inject === 'batch-overflow'
      ? 2
      : inject === 'empty-rev-list'
        ? parseRevListCount('')
        : countBatchCommits(ROOT, base);
  const { lines: wiringLines, roundtrip } = checkExistingWiring();
  let placeholderLine;
  if (inject === 'placeholder') {
    placeholderLine = checkPlaceholder('https://example.invalid sha256:example.invalid');
  } else if (inject === 'changed-read-fail') {
    placeholderLine = 'GATE FAIL: placeholder scan failed to read changed files (injected read failure)';
  } else {
    try {
      placeholderLine = checkPlaceholder(changedText(ROOT, base));
    } catch (error) {
      placeholderLine = `GATE FAIL: placeholder scan failed to read changed files (${error?.message || error})`;
    }
  }
  const results = [
    ...wiringLines,
    checkRoundtripCacheIsolation(roundtrip, cache, tempRoot),
    checkTestFloor(counts),
    checkCacheIsolation(inject === 'cache-leak' ? path.join(path.dirname(tempRoot), 'outside-gate-cache') : cache, tempRoot),
    checkBatchLimit(commits),
    placeholderLine,
  ];
  const failed = results.some((line) => line.startsWith('GATE FAIL'));
  const output = { status: failed ? 'FAIL' : 'PASS', branch: execFileSync('git', ['-C', ROOT, 'branch', '--show-current'], { encoding: 'utf8' }).trim(), counts, batchCommitLimit: BATCH_COMMIT_LIMIT, commits, cacheRoot: tempRoot, checks: results };
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  fs.rmSync(tempRoot, { recursive: true, force: true });
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
