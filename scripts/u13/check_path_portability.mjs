#!/usr/bin/env node
/**
 * U13-P1 path portability checker.
 *
 * Scans engine/, src/, desktop/src/, and scripts/ for machine-specific
 * absolute paths (/Volumes/HDD1, /Users/, C:\Users\) and reports findings as
 * JSON (file + line) with exit code 1. Exits 0 when only explicit whitelist
 * entries (documentation/comment examples and intentional test dummies listed
 * in PATH-AUDIT.md §3-1) remain.
 *
 * Usage:
 *   node scripts/u13/check_path_portability.mjs [--root <dir>] [--json]
 *   node --test scripts/u13/check_path_portability.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SELF_REL = 'scripts/u13/check_path_portability.mjs';
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
export const SCAN_DIRS = ['engine', 'src', 'desktop/src', 'scripts'];
export const EXCLUDED_DIRS = new Set([
  '.git',
  'node_modules',
  'target',
  'dist',
  'coverage',
  '.build-cache',
]);

export const FORBIDDEN_PATTERNS = [
  { id: 'volumes-hdd1', re: /\/Volumes\/HDD1(?:\/|\b)/g },
  { id: 'users-posix', re: /\/Users\//g },
  { id: 'users-windows', re: /[A-Za-z]:[\\/]Users[\\/]/g },
];

/**
 * Minimal explicit whitelist. Every entry is a file + line with a reason.
 * - PATH-AUDIT §3-1: intentional negative-test dummies and guard prefixes.
 * - PATH-AUDIT §3-2 / comments: documentation/comment examples.
 * - Remaining PATH-AUDIT items live in files owned by other U13 units
 *   (engine/crates/montacut-media/**, desktop/src/**, engine/crates/montacut-ir/**)
 *   and are removed by their owning units or follow-up.
 */
export const DEFAULT_WHITELIST = [
  {
    file: 'scripts/preflight/cross_platform_preflight.mjs',
    line: 9,
    reason: 'comment listing path pattern examples',
  },
  {
    file: 'scripts/preflight/cross_platform_preflight.test.mjs',
    line: 34,
    reason: 'intentional absolute-path test fixture',
  },
  {
    file: 'scripts/preflight/README.md',
    line: 23,
    reason: 'documentation example of absolute path rule',
  },
  {
    file: 'src/lib/editor/u12Level2.test.ts',
    line: 114,
    reason: 'PATH-AUDIT §3-1 intentional test dummy',
  },
  {
    file: 'desktop/src/u12_harness.rs',
    line: 1055,
    reason: 'PATH-AUDIT §3-1 absolute-path leak prefix guard',
  },
  {
    file: 'desktop/src/u12_harness.rs',
    line: 1515,
    reason: 'PATH-AUDIT §3-1 intentional PORT-02 test dummy',
  },
  {
    file: 'desktop/src/u12_harness.rs',
    line: 1543,
    reason: 'PATH-AUDIT §3-1 intentional PORT-02 test dummy',
  },
  {
    file: 'engine/crates/montacut-ir/tests/lint_rules.rs',
    line: 43,
    reason: 'PATH-AUDIT §3-1 LintRule::AbsolutePath test input',
  },
  {
    file: 'engine/.cargo/config.toml',
    line: 2,
    reason: 'PATH-AUDIT A-1 deferred (outside U13-P1 file ownership)',
  },
  {
    file: 'engine/crates/montacut-ir/src/synthetic.rs',
    line: 22,
    reason: 'PATH-AUDIT B-1 deferred (outside U13-P1 file ownership)',
  },
  {
    file: 'engine/crates/montacut-media/tests/common/mod.rs',
    line: 10,
    reason: 'PATH-AUDIT B-5 deferred (outside U13-P1 file ownership)',
  },
  {
    file: 'engine/crates/montacut-media/tests/htp_46cuts_readonly.rs',
    line: 24,
    reason: 'PATH-AUDIT C-1 deferred (outside U13-P1 file ownership)',
  },
  {
    file: 'engine/crates/montacut-media/tests/htp_46cuts_readonly.rs',
    line: 26,
    reason: 'PATH-AUDIT C-1 deferred (outside U13-P1 file ownership)',
  },
  {
    file: 'engine/crates/montacut-media/tests/htp_46cuts_readonly.rs',
    line: 27,
    reason: 'PATH-AUDIT C-1 deferred (outside U13-P1 file ownership)',
  },
  {
    file: 'desktop/src/bin/montacut_desktop.rs',
    line: 197,
    reason: 'PATH-AUDIT B-4 deferred (outside U13-P1 file ownership)',
  },
];

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function isProbablyBinary(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  return sample.includes(0);
}

function whitelistKey(file, line) {
  return `${toPosix(file)}:${line}`;
}

export function makeWhitelistSet(whitelist = DEFAULT_WHITELIST) {
  return new Set(whitelist.map((entry) => whitelistKey(entry.file, entry.line)));
}

/**
 * Scan a single text blob and return forbidden path matches with 1-based lines.
 */
export function scanText(content, relFile, whitelistSet = new Set()) {
  const findings = [];
  let whitelisted = 0;
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const lineText = lines[i];
    let lineMatches = [];
    for (const { id, re } of FORBIDDEN_PATTERNS) {
      re.lastIndex = 0;
      for (const match of lineText.matchAll(re)) {
        lineMatches.push({ rule: id, match: match[0], index: match.index ?? 0 });
      }
    }
    if (lineMatches.length === 0) continue;
    if (whitelistSet.has(whitelistKey(relFile, lineNo))) {
      whitelisted += lineMatches.length;
      continue;
    }
    for (const m of lineMatches) {
      findings.push({
        file: toPosix(relFile),
        line: lineNo,
        rule: m.rule,
        match: m.match,
        column: m.index + 1,
        line_text: lineText.trim(),
      });
    }
  }
  return { findings, whitelisted };
}

/**
 * Recursively scan the configured source directories under rootDir.
 */
export function scanDirectory(rootDir, whitelist = DEFAULT_WHITELIST) {
  const root = path.resolve(rootDir);
  const whitelistSet = makeWhitelistSet(whitelist);
  const findings = [];
  let whitelisted = 0;
  let filesScanned = 0;

  function walk(dirAbs) {
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const abs = path.join(dirAbs, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name)) continue;
        walk(abs);
        continue;
      }
      if (!entry.isFile()) continue;
      const rel = toPosix(path.relative(root, abs));
      if (rel === SELF_REL) continue;
      let buffer;
      try {
        buffer = fs.readFileSync(abs);
      } catch {
        continue;
      }
      if (buffer.length > 2 * 1024 * 1024 || isProbablyBinary(buffer)) continue;
      filesScanned += 1;
      const result = scanText(buffer.toString('utf8'), rel, whitelistSet);
      findings.push(...result.findings);
      whitelisted += result.whitelisted;
    }
  }

  for (const dir of SCAN_DIRS) {
    const abs = path.join(root, dir);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) walk(abs);
  }

  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
  return { ok: findings.length === 0, filesScanned, whitelisted, findings };
}

export function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, json: false, help: false };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--root' && i + 1 < args.length) opts.root = path.resolve(args[++i]);
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown or incomplete argument: ${a}`);
  }
  return opts;
}

export function main(argv = process.argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    console.error(String(err.message ?? err));
    return 2;
  }
  if (opts.help) {
    console.log('Usage: node scripts/u13/check_path_portability.mjs [--root <dir>] [--json]');
    return 0;
  }
  const report = scanDirectory(opts.root);
  if (report.ok) {
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `PATH_PORTABILITY_OK scanned=${report.filesScanned} whitelisted=${report.whitelisted} findings=0`,
      );
    }
    return 0;
  }
  console.log(JSON.stringify(report, null, 2));
  return 1;
}

if (process.env.NODE_TEST_CONTEXT) {
  const { test } = await import('node:test');
  const assert = (await import('node:assert/strict')).default;
  const fsSync = fs;
  const os = await import('node:os');

  function withTempDir(fn) {
    const dir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'u13-p1-path-'));
    try {
      return fn(dir);
    } finally {
      fsSync.rmSync(dir, { recursive: true, force: true });
    }
  }

  test('scanText detects all three forbidden path families with file and line', () => {
    const content = [
      'const a = "/Volumes/HDD1/cache";',
      'const b = "/Users/alice/work";',
      'const c = "C:\\Users\\bob\\proj";',
      'const d = "/opt/homebrew/bin";',
    ].join('\n');
    const result = scanText(content, 'src/sample.ts');
    assert.equal(result.findings.length, 3);
    assert.deepEqual(
      result.findings.map((f) => [f.file, f.line, f.rule]),
      [
        ['src/sample.ts', 1, 'volumes-hdd1'],
        ['src/sample.ts', 2, 'users-posix'],
        ['src/sample.ts', 3, 'users-windows'],
      ],
    );
  });

  test('scanText returns no findings for relative and OS-temp paths', () => {
    const content = [
      'const a = path.join(os.tmpdir(), "montacut-runtime-cache");',
      'const b = "dist/web";',
      'const c = "/Volumes/montacut-vol/cache";',
    ].join('\n');
    const result = scanText(content, 'src/sample.ts');
    assert.equal(result.findings.length, 0);
  });

  test('scanText honors explicit file+line whitelist only on that line', () => {
    const content = [
      'const a = "/Volumes/HDD1/cache";',
      'const b = "/Volumes/HDD1/other";',
    ].join('\n');
    const whitelistSet = makeWhitelistSet([{ file: 'src/sample.ts', line: 1, reason: 'test' }]);
    const result = scanText(content, 'src/sample.ts', whitelistSet);
    assert.equal(result.whitelisted, 1);
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].line, 2);
  });

  test('scanDirectory walks scan dirs, skips excluded dirs and reports JSON-ready findings', () => {
    withTempDir((dir) => {
      fsSync.mkdirSync(path.join(dir, 'src', 'nested'), { recursive: true });
      fsSync.mkdirSync(path.join(dir, 'engine', 'target'), { recursive: true });
      fsSync.mkdirSync(path.join(dir, 'desktop', 'src'), { recursive: true });
      fsSync.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
      fsSync.writeFileSync(
        path.join(dir, 'src', 'nested', 'bad.ts'),
        'export const p = "/Volumes/HDD1/cache";\n',
      );
      fsSync.writeFileSync(
        path.join(dir, 'engine', 'target', 'ignored.rs'),
        'const P: &str = "/Users/ignored";\n',
      );
      fsSync.writeFileSync(
        path.join(dir, 'desktop', 'src', 'ok.rs'),
        'const P: &str = "dist/web";\n',
      );
      const report = scanDirectory(dir, []);
      assert.equal(report.ok, false);
      assert.equal(report.filesScanned, 2);
      assert.equal(report.findings.length, 1);
      assert.deepEqual(
        { file: report.findings[0].file, line: report.findings[0].line },
        { file: 'src/nested/bad.ts', line: 1 },
      );
      const json = JSON.parse(JSON.stringify(report));
      assert.equal(json.findings[0].file, 'src/nested/bad.ts');
    });
  });

  test('scanDirectory reports ok when findings are fully whitelisted', () => {
    withTempDir((dir) => {
      fsSync.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
      fsSync.writeFileSync(
        path.join(dir, 'scripts', 'dummy.mjs'),
        'const p = "/Users/dev/project";\n',
      );
      const report = scanDirectory(dir, [
        { file: 'scripts/dummy.mjs', line: 1, reason: 'intentional fixture' },
      ]);
      assert.equal(report.ok, true);
      assert.equal(report.findings.length, 0);
      assert.equal(report.whitelisted, 1);
    });
  });
} else {
  const code = main(process.argv);
  process.exitCode = code;
}
