#!/usr/bin/env node
/**
 * Mac 2 `montacut-vol` worktree/cache pruning helper.
 *
 * Keeps at most `--keep-latest N` (default 1) inspection worktree directories (`u*-*`),
 * defaulting strictly to `--dry-run` unless `--apply` is explicitly supplied.
 * Never deletes source repositories, approved read-only media copies, or non-vol paths.
 */

import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    workRoot: '/Volumes/montacut-vol/work',
    runtimeCacheDir: '/Volumes/montacut-vol/cache/montacut-runtime-cache',
    keepLatest: 1,
    apply: false,
    allowCustomRoot: false,
    json: false,
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--work-root' && i + 1 < args.length) opts.workRoot = args[++i];
    else if (a === '--runtime-cache' && i + 1 < args.length) opts.runtimeCacheDir = args[++i];
    else if (a === '--keep-latest' && i + 1 < args.length) {
      opts.keepLatest = Math.max(1, Number.parseInt(args[++i], 10));
    } else if (a === '--apply') opts.apply = true;
    else if (a === '--dry-run') opts.apply = false;
    else if (a === '--allow-custom-root') opts.allowCustomRoot = true;
    else if (a === '--json') opts.json = true;
    else throw new Error(`Unknown or incomplete argument: ${a}`);
  }
  return opts;
}

function assertSafeTarget(targetPath, allowCustomRoot) {
  const resolved = path.resolve(targetPath);
  if (
    resolved.includes('AI-Software-Factory') ||
    resolved.includes('approved-copies') ||
    resolved === '/'
  ) {
    throw new Error(`Refusing unsafe prune target: ${resolved}`);
  }
  if (!allowCustomRoot && !resolved.startsWith('/Volumes/montacut-vol/')) {
    throw new Error(
      `Refusing target outside /Volumes/montacut-vol/ without --allow-custom-root: ${resolved}`,
    );
  }
  return resolved;
}

function listWorkCopies(workRoot) {
  if (!fs.existsSync(workRoot)) return [];
  return fs
    .readdirSync(workRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^u\d+/i.test(d.name))
    .map((d) => {
      const fullPath = path.join(workRoot, d.name);
      const stat = fs.statSync(fullPath);
      return {
        name: d.name,
        path: fullPath,
        mtimeMs: stat.mtimeMs,
      };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function main() {
  const opts = parseArgs(process.argv);
  const safeWorkRoot = assertSafeTarget(opts.workRoot, opts.allowCustomRoot);
  const copies = listWorkCopies(safeWorkRoot);
  const kept = copies.slice(0, opts.keepLatest);
  const pruneCandidates = copies.slice(opts.keepLatest);

  const removed = [];
  if (opts.apply) {
    for (const entry of pruneCandidates) {
      fs.rmSync(entry.path, { recursive: true, force: true });
      removed.push(entry.path);
    }
  }

  const report = {
    mode: opts.apply ? 'apply' : 'dry-run',
    work_root: safeWorkRoot,
    runtime_cache_dir: opts.runtimeCacheDir,
    keep_latest: opts.keepLatest,
    total_found: copies.length,
    kept: kept.map((c) => c.path),
    candidates: pruneCandidates.map((c) => c.path),
    removed,
  };

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `[prune_mac2_work] mode=${report.mode} total=${report.total_found} keep=${report.kept.length} prune=${report.candidates.length}`,
    );
    for (const k of report.kept) console.log(`  KEEP: ${k}`);
    for (const c of report.candidates) {
      console.log(`  ${opts.apply ? 'REMOVED' : 'WOULD_REMOVE'}: ${c}`);
    }
  }
}

main();
