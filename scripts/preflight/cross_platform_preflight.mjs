#!/usr/bin/env node
/**
 * Cross-platform preflight checks for source trees.
 *
 * Usage:
 *   node scripts/preflight/cross_platform_preflight.mjs [targetDir] [--json|--text]
 *
 * Checks:
 *   1. Hard-coded absolute paths (/Volumes/, /Users/, /home/, C:\ ...)
 *   2. Path separator assumptions (Windows backslashes, split('/'), '/' joins)
 *   3. Case-insensitive file name collisions within a directory
 *   4. Mixed CRLF/LF line endings inside a file
 *   5. Executable-permission dependence (shebang script missing exec bit)
 *   6. macOS-only tool invocations (open, pbcopy, osascript, hdiutil, ...)
 *
 * Exit code: 0 when clean, 1 when issues are found (or input is invalid).
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXCLUDED_DIRS = new Set(['node_modules', '.git', 'target']);
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

const ABSOLUTE_PATH_PATTERNS = [
  { name: 'posix-abs-path', re: /\/(?:Volumes|Users|home|private\/var)\//g },
  { name: 'windows-drive-path', re: /\b[A-Za-z]:[\\/]/g },
];

const SEPARATOR_PATTERNS = [
  { name: 'split-separator', re: /\.split\(\s*['"`](?:\/|\\\\)['"`]\s*\)/g },
  { name: 'join-separator', re: /\+\s*['"`][\\/]['"`]\s*\+/g },
  { name: 'windows-backslash-literal', re: /['"`](?:[A-Za-z]:)?(?:[^'"`\n]*\\\\)+[^'"`\n]*['"`]/g },
  { name: 'windows-single-backslash-path', re: /['"`][A-Za-z]:\\[^'"`\n]*['"`]/g },
];

const MACOS_TOOL_PATTERNS = [
  { name: 'macos-tool', re: /\b(?:pbcopy|pbpaste|osascript|osacompile|hdiutil|mdls|mdfind|launchctl|sips|ditto|diskutil|sw_vers|afplay|xcrun|codesign|plutil|scutil)\b/g },
  { name: 'macos-open', re: /(?:^|[;&|]\s*)open\s+(?:-[A-Za-z]+\s+|\S+\.app\b)/gm },
  { name: 'macos-defaults', re: /\bdefaults\s+(?:read|write|delete)\b/g },
  { name: 'macos-brew', re: /\bbrew\s+(?:install|list|uninstall|upgrade)\b/g },
  { name: 'macos-security', re: /\bsecurity\s+(?:find-|add-|unlock-|dump-)\w*/g },
];

function toPosix(p) {
  return p.split(path.sep).join('/');
}

export function isProbablyBinary(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  return sample.includes(0);
}

/**
 * Detect names that collide on a case-insensitive filesystem.
 * Accepts an array of entry names (files and/or directories).
 * Returns [{ key, names }] for each colliding group.
 */
export function detectCaseCollisions(names) {
  const groups = new Map();
  for (const name of names) {
    const key = name.toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(name);
  }
  return [...groups.entries()]
    .filter(([, group]) => group.length > 1)
    .map(([key, group]) => ({ key, names: group }));
}

function lineNumberAt(content, index) {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function scanContentForPatterns(content, patterns, type, relFile, issues) {
  for (const { name, re } of patterns) {
    re.lastIndex = 0;
    const match = re.exec(content);
    if (!match) continue;
    const line = lineNumberAt(content, match.index);
    issues.push({
      type,
      rule: name,
      severity: 'error',
      file: relFile,
      line,
      message: `${name}: ${JSON.stringify(match[0].trim())}`,
    });
  }
}

function checkLineEndings(content, relFile, issues) {
  const hasCRLF = content.includes('\r\n');
  const hasBareLF = /(^|[^\r])\n/.test(content);
  const hasBareCR = /\r(?!\n)/.test(content);
  const kinds = [hasCRLF && 'CRLF', hasBareLF && 'LF', hasBareCR && 'CR'].filter(Boolean);
  if (kinds.length > 1) {
    let index = 0;
    const crlfIdx = content.indexOf('\r\n');
    const lfMatch = /(^|[^\r])\n/.exec(content);
    const crMatch = /\r(?!\n)/.exec(content);
    const candidates = [crlfIdx, lfMatch?.index, crMatch?.index].filter((v) => typeof v === 'number' && v >= 0);
    if (candidates.length) index = Math.min(...candidates);
    issues.push({
      type: 'line-ending',
      rule: 'mixed-line-endings',
      severity: 'error',
      file: relFile,
      line: lineNumberAt(content, index),
      message: `mixed line endings: ${kinds.join(' + ')}`,
    });
  }
}

export async function analyzeDirectory(targetDir) {
  const root = path.resolve(targetDir);
  const issues = [];
  const stats = { filesScanned: 0, directoriesScanned: 0 };
  const issuesByType = {};

  async function walk(dirAbs) {
    let entries;
    try {
      entries = await readdir(dirAbs, { withFileTypes: true });
    } catch (err) {
      issues.push({
        type: 'io',
        rule: 'readdir-failed',
        severity: 'error',
        file: toPosix(path.relative(root, dirAbs)) || '.',
        line: null,
        message: `cannot read directory: ${err.message}`,
      });
      return;
    }

    stats.directoriesScanned += 1;

    const collisions = detectCaseCollisions(entries.map((e) => e.name));
    for (const collision of collisions) {
      issues.push({
        type: 'case-collision',
        rule: 'case-insensitive-name-collision',
        severity: 'error',
        file: toPosix(path.join(path.relative(root, dirAbs), collision.names[0])),
        line: null,
        message: `names collide on case-insensitive filesystems: ${collision.names.join(', ')}`,
        detail: { names: collision.names },
      });
    }

    for (const entry of entries) {
      const abs = path.join(dirAbs, entry.name);
      const rel = toPosix(path.relative(root, abs));

      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name)) continue;
        await walk(abs);
        continue;
      }
      if (!entry.isFile()) continue;

      stats.filesScanned += 1;
      let buffer;
      let st;
      try {
        [buffer, st] = await Promise.all([readFile(abs), stat(abs)]);
      } catch (err) {
        issues.push({
          type: 'io',
          rule: 'read-failed',
          severity: 'error',
          file: rel,
          line: null,
          message: `cannot read file: ${err.message}`,
        });
        continue;
      }

      if (buffer.length > MAX_TEXT_BYTES || isProbablyBinary(buffer)) continue;
      const content = buffer.toString('utf8');

      scanContentForPatterns(content, ABSOLUTE_PATH_PATTERNS, 'absolute-path', rel, issues);
      scanContentForPatterns(content, SEPARATOR_PATTERNS, 'separator-assumption', rel, issues);
      scanContentForPatterns(content, MACOS_TOOL_PATTERNS, 'macos-tool', rel, issues);
      checkLineEndings(content, rel, issues);

      if (content.startsWith('#!') && (st.mode & 0o111) === 0) {
        issues.push({
          type: 'exec-permission',
          rule: 'shebang-without-exec-bit',
          severity: 'error',
          file: rel,
          line: 1,
          message: 'script has a shebang but is not executable (relies on interpreter or permission bit)',
        });
      }
    }
  }

  await walk(root);

  for (const issue of issues) {
    issuesByType[issue.type] = (issuesByType[issue.type] || 0) + 1;
  }

  return {
    target: root,
    summary: {
      filesScanned: stats.filesScanned,
      directoriesScanned: stats.directoriesScanned,
      issueCount: issues.length,
      issuesByType,
      ok: issues.length === 0,
    },
    issues,
  };
}

export function formatTextReport(report) {
  const lines = [];
  lines.push(`Cross-platform preflight: ${report.target}`);
  lines.push(`Scanned ${report.summary.filesScanned} file(s), ${report.summary.directoriesScanned} director(ies).`);
  if (report.issues.length === 0) {
    lines.push('OK: no cross-platform issues found.');
  } else {
    lines.push(`Found ${report.issues.length} issue(s):`);
    for (const issue of report.issues) {
      const loc = issue.line ? `${issue.file}:${issue.line}` : issue.file;
      lines.push(`  [${issue.type}] ${loc} - ${issue.message}`);
    }
  }
  return lines.join('\n');
}

export function parseArgs(argv) {
  let target = process.cwd();
  let format = 'both';
  for (const arg of argv) {
    if (arg === '--json') format = 'json';
    else if (arg === '--text') format = 'text';
    else if (arg === '--both') format = 'both';
    else if (arg.startsWith('-')) throw new Error(`unknown option: ${arg}`);
    else target = arg;
  }
  return { target, format };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  let st;
  try {
    st = await stat(opts.target);
  } catch (err) {
    console.error(`Target not found: ${opts.target} (${err.message})`);
    process.exit(1);
  }
  if (!st.isDirectory()) {
    console.error(`Target is not a directory: ${opts.target}`);
    process.exit(1);
  }

  const report = await analyzeDirectory(opts.target);
  const text = formatTextReport(report);

  if (opts.format === 'json') {
    console.log(JSON.stringify(report, null, 2));
  } else if (opts.format === 'text') {
    console.log(text);
  } else {
    console.log(text);
    console.log('');
    console.log('--- JSON ---');
    console.log(JSON.stringify(report, null, 2));
  }

  process.exit(report.issues.length === 0 ? 0 : 1);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  await main();
}
