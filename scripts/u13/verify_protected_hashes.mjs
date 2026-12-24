#!/usr/bin/env node
/**
 * U13-P6 protected-file hash manifest generator / verifier.
 *
 * Single source of truth for the 9 protected files (spec §0.2).
 * `--generate` recomputes and writes the manifest; default mode verifies the
 * working tree against the manifest and exits 1 on any mismatch or missing file.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
const DEFAULT_MANIFEST = path.join(SCRIPT_DIR, 'protected_hashes.json');

export const SOURCE_COMMIT = '7d93781a4541d6ed0ae5985f6a8233d0f52af230';

export const PROTECTED_FILES = [
  { path: 'project.yaml', policy: 'immutable', allowed_units: [] },
  { path: 'scaffold.lock.json', policy: 'immutable', allowed_units: [] },
  { path: 'scripts/test-all.sh', policy: 'immutable', allowed_units: [] },
  { path: 'package.json', policy: 'immutable', allowed_units: [] },
  { path: 'package-lock.json', policy: 'immutable', allowed_units: [] },
  { path: 'engine/Cargo.toml', policy: 'immutable', allowed_units: [] },
  { path: 'engine/Cargo.lock', policy: 'immutable', allowed_units: [] },
  {
    path: 'desktop/Cargo.toml',
    policy: 'u13-p4-only-target-gate-move-no-new-crates',
    allowed_units: ['U13-P4'],
  },
  {
    path: 'desktop/Cargo.lock',
    policy: 'u13-p4-only-no-new-crates',
    allowed_units: ['U13-P4'],
  },
];

export function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    root: REPO_ROOT,
    manifest: null,
    generate: false,
    json: false,
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--root' && i + 1 < args.length) opts.root = path.resolve(args[++i]);
    else if (a === '--manifest' && i + 1 < args.length) opts.manifest = path.resolve(args[++i]);
    else if (a === '--generate') opts.generate = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown or incomplete argument: ${a}`);
  }
  if (!opts.manifest) {
    opts.manifest = path.join(opts.root, 'scripts', 'u13', 'protected_hashes.json');
  }
  return opts;
}

export function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function buildManifest(root = REPO_ROOT) {
  return {
    schema_version: 1,
    unit: 'U13-P6',
    algorithm: 'sha256',
    source_commit: SOURCE_COMMIT,
    note:
      'Single source of truth for protected file hashes. U13-P4 may update desktop/Cargo.toml ' +
      '(and desktop/Cargo.lock only if unchanged crate set) and must re-freeze this manifest. ' +
      'DEV-MERGEFIX2 re-froze package.json and scripts/test-all.sh after adding test:scripts gate. ' +
      'Gate npm-test fix re-froze package.json after wiring tests/** to the node --test runner.',
    files: PROTECTED_FILES.map((entry) => {
      const fullPath = path.join(root, entry.path);
      return {
        path: entry.path,
        sha256: sha256File(fullPath),
        policy: entry.policy,
        allowed_units: entry.allowed_units,
      };
    }),
  };
}

export function writeManifest(manifest, manifestPath) {
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

export function verifyManifest({ root = REPO_ROOT, manifestPath = DEFAULT_MANIFEST } = {}) {
  const result = {
    ok: false,
    algorithm: null,
    manifest_path: manifestPath,
    checked: 0,
    matched: 0,
    mismatches: [],
    missing: [],
    errors: [],
  };

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    result.errors.push(`cannot read manifest: ${err.message}`);
    return result;
  }

  if (manifest.algorithm !== 'sha256') {
    result.errors.push(`unsupported algorithm: ${String(manifest.algorithm)}`);
    return result;
  }
  result.algorithm = manifest.algorithm;

  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    result.errors.push('manifest.files must be a non-empty array');
    return result;
  }

  const seen = new Set();
  for (const entry of manifest.files) {
    if (!entry || typeof entry.path !== 'string' || typeof entry.sha256 !== 'string') {
      result.errors.push('invalid manifest entry');
      continue;
    }
    if (seen.has(entry.path)) {
      result.errors.push(`duplicate manifest path: ${entry.path}`);
      continue;
    }
    seen.add(entry.path);
    result.checked += 1;

    const fullPath = path.join(root, entry.path);
    if (!fs.existsSync(fullPath)) {
      result.missing.push({ path: entry.path, expected: entry.sha256 });
      continue;
    }
    const actual = sha256File(fullPath);
    if (actual === entry.sha256) {
      result.matched += 1;
    } else {
      result.mismatches.push({
        path: entry.path,
        expected: entry.sha256,
        actual,
        policy: entry.policy ?? null,
        allowed_units: entry.allowed_units ?? [],
      });
    }
  }

  result.ok =
    result.errors.length === 0 && result.mismatches.length === 0 && result.missing.length === 0;
  return result;
}

export function renderVerifyText(result) {
  const lines = [];
  if (result.ok) {
    lines.push(
      `PROTECTED_HASHES_OK checked=${result.checked} matched=${result.matched} manifest=${result.manifest_path}`,
    );
  } else {
    lines.push(
      `PROTECTED_HASHES_FAIL checked=${result.checked} matched=${result.matched} ` +
        `mismatches=${result.mismatches.length} missing=${result.missing.length} ` +
        `errors=${result.errors.length}`,
    );
  }
  for (const m of result.mismatches) {
    lines.push(`MISMATCH ${m.path} expected=${m.expected} actual=${m.actual}`);
  }
  for (const m of result.missing) {
    lines.push(`MISSING ${m.path} expected=${m.expected}`);
  }
  for (const e of result.errors) lines.push(`ERROR ${e}`);
  return `${lines.join('\n')}\n`;
}

export function main(argv = process.argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(
      'usage: node scripts/u13/verify_protected_hashes.mjs [--root DIR] [--manifest FILE] [--generate] [--json]\n',
    );
    return 0;
  }

  if (opts.generate) {
    const manifest = buildManifest(opts.root);
    writeManifest(manifest, opts.manifest);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
    } else {
      process.stdout.write(
        `PROTECTED_HASHES_GENERATED files=${manifest.files.length} manifest=${opts.manifest}\n`,
      );
    }
    return 0;
  }

  const result = verifyManifest({ root: opts.root, manifestPath: opts.manifest });
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(renderVerifyText(result));
  }
  return result.ok ? 0 : 1;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (err) {
    process.stderr.write(`verify_protected_hashes: ${err.message}\n`);
    process.exitCode = 1;
  }
}
