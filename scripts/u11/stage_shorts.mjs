#!/usr/bin/env node
/**
 * DEV-U11a Vertical Shorts Read-Only Audit & Isolated Staging Tool
 *
 * Strictly read-only on original source media (zero mutation guarantee via before/after SHA-256).
 * Subcommands:
 *   inspect      [--manifest <path>] [--out-json <path>]
 *   stage        --manifest <path> --stage-dir <dir> [--out-project <path>] [--out-json <path>]
 *   verify-source --manifest <path> [--staged-report <path>] [--out-json <path>]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..');
const DEFAULT_SHORTS_FIXTURE = path.join(REPO_ROOT, 'fixtures/synthetic/exchange/shorts.project.json');

export function sha256FileSync(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    while (true) {
      const read = fs.readSync(fd, buf, 0, buf.length, null);
      if (read <= 0) break;
      hash.update(buf.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

export function assertSafeRelPath(relPath) {
  if (!relPath || typeof relPath !== 'string') {
    throw new Error(`Invalid rel_path: ${String(relPath)}`);
  }
  if (path.isAbsolute(relPath)) {
    throw new Error(`Absolute rel_path forbidden: ${relPath}`);
  }
  const normalized = path.posix.normalize(relPath.replaceAll('\\', '/'));
  if (normalized.startsWith('..') || normalized === '.' || normalized.includes('/../')) {
    throw new Error(`Path traversal forbidden in rel_path: ${relPath}`);
  }
  return normalized;
}

function parseArgs(argv) {
  const args = argv.slice(2);
  let subcmd = 'inspect';
  let positionalConsumed = false;
  const opts = {
    manifest: process.env.MONTACUT_U11_MANIFEST || '',
    stageDir: process.env.MONTACUT_U11_STAGE_DIR || '',
    outProject: '',
    outJson: '',
    stagedReport: '',
  };

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--manifest' && i + 1 < args.length) {
      opts.manifest = args[++i];
    } else if (a === '--stage-dir' && i + 1 < args.length) {
      opts.stageDir = args[++i];
    } else if (a === '--out-project' && i + 1 < args.length) {
      opts.outProject = args[++i];
    } else if (a === '--out-json' && i + 1 < args.length) {
      opts.outJson = args[++i];
    } else if (a === '--staged-report' && i + 1 < args.length) {
      opts.stagedReport = args[++i];
    } else if (!a.startsWith('-') && !positionalConsumed) {
      subcmd = a;
      positionalConsumed = true;
    } else {
      throw new Error(`Unknown/incomplete argument: ${a}`);
    }
  }
  return { subcmd, opts };
}

function writeJsonIfRequested(outJsonPath, payload) {
  if (!outJsonPath) return;
  fs.mkdirSync(path.dirname(outJsonPath), { recursive: true });
  fs.writeFileSync(outJsonPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function inspectManifest(manifestPath) {
  if (!manifestPath || !fs.existsSync(manifestPath)) {
    return {
      ok: true,
      real_shorts_status: 'MISSING_APPROVED_SHORTS_COPY',
      manifest_path: manifestPath || null,
      note: '승인된 실제 낙원당구장 쇼츠 원본/사본 매니페스트가 없어 U11a는 합성 E2E만 수행합니다. U11b 실작업 시 --manifest <shorts-manifest.json> 으로 격리 스테이징하십시오.',
      staged_files: [],
      source_hash_diff_count: 0,
      human_check_status: 'PENDING_HUMAN_CHECK',
    };
  }
  const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const entries = Array.isArray(raw.files) ? raw.files : [];
  const audited = [];
  let missingCount = 0;
  let approvedCount = 0;
  for (const item of entries) {
    const safeRel = assertSafeRelPath(item.rel_path);
    const exists = Boolean(item.source_path && fs.existsSync(item.source_path));
    if (!exists) missingCount += 1;
    if (item.approved === true) approvedCount += 1;
    const sha256 = exists ? sha256FileSync(item.source_path) : null;
    audited.push({
      asset_id: item.asset_id,
      rel_path: safeRel,
      role: item.role || 'unknown',
      media_kind: item.media_kind || 'video',
      approved: Boolean(item.approved),
      exists,
      sha256,
    });
  }
  const status =
    entries.length === 0 || approvedCount === 0 || missingCount > 0
      ? 'MISSING_APPROVED_SHORTS_COPY'
      : 'READY_FOR_ISOLATED_STAGING';
  return {
    ok: true,
    real_shorts_status: status,
    manifest_path: path.resolve(manifestPath),
    entry_count: entries.length,
    approved_count: approvedCount,
    missing_count: missingCount,
    files: audited,
    source_hash_diff_count: 0,
    human_check_status: 'PENDING_HUMAN_CHECK',
  };
}

function stageApprovedManifest(opts) {
  if (!opts.manifest || !fs.existsSync(opts.manifest)) {
    const missing = inspectManifest(opts.manifest);
    writeJsonIfRequested(opts.outJson, missing);
    return missing;
  }
  if (!opts.stageDir) {
    throw new Error('--stage-dir is required for subcommand "stage"');
  }
  const stageRoot = path.resolve(opts.stageDir);
  fs.mkdirSync(stageRoot, { recursive: true });

  const raw = JSON.parse(fs.readFileSync(opts.manifest, 'utf8'));
  const entries = Array.isArray(raw.files) ? raw.files : [];
  if (entries.length === 0) {
    throw new Error(`Manifest has no files: ${opts.manifest}`);
  }

  const beforeHashes = [];
  for (const item of entries) {
    const safeRel = assertSafeRelPath(item.rel_path);
    const src = path.resolve(item.source_path);
    const stat = fs.lstatSync(src);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`Source must be a regular non-symlink file: ${src}`);
    }
    const dst = path.resolve(stageRoot, safeRel);
    if (!dst.startsWith(stageRoot + path.sep) && dst !== stageRoot) {
      throw new Error(`Destination escaped stageDir: ${dst}`);
    }
    if (dst === src) {
      throw new Error(`Destination must differ from original source: ${src}`);
    }
    const shaBefore = sha256FileSync(src);
    beforeHashes.push({ item, safeRel, src, dst, shaBefore, bytes: stat.size });
  }

  const stagedFiles = [];
  for (const rec of beforeHashes) {
    fs.mkdirSync(path.dirname(rec.dst), { recursive: true });
    fs.copyFileSync(rec.src, rec.dst);
    const copySha = sha256FileSync(rec.dst);
    const srcAfter = sha256FileSync(rec.src);
    if (copySha !== rec.shaBefore) {
      throw new Error(`Copy checksum mismatch for ${rec.dst}`);
    }
    if (srcAfter !== rec.shaBefore) {
      throw new Error(`CRITICAL: Original source hash changed during staging: ${rec.src}`);
    }
    stagedFiles.push({
      asset_id: rec.item.asset_id,
      rel_path: rec.safeRel,
      role: rec.item.role || 'unknown',
      media_kind: rec.item.media_kind || 'video',
      approved: Boolean(rec.item.approved),
      pool_status: rec.item.approved === true ? 'active_valid' : 'unusable_quarantined',
      bytes: rec.bytes,
      source_sha256_before: rec.shaBefore,
      source_sha256_after: srcAfter,
      staged_sha256: copySha,
      staged_path: rec.dst,
    });
  }

  const outProjectPath = opts.outProject
    ? path.resolve(opts.outProject)
    : path.join(stageRoot, 'shorts.staged.project.json');
  const templateProject = JSON.parse(fs.readFileSync(DEFAULT_SHORTS_FIXTURE, 'utf8'));
  const stagedById = new Map(stagedFiles.map((f) => [f.asset_id, f]));
  for (const asset of templateProject.media_assets || []) {
    const staged = stagedById.get(asset.asset_id);
    if (staged) {
      asset.rel_path = staged.rel_path;
      asset.content_sha256 = staged.staged_sha256;
      asset.pool_status = staged.pool_status;
      asset.quarantine_reason = staged.approved ? null : 'U11 staging: unapproved in manifest';
    }
  }
  fs.mkdirSync(path.dirname(outProjectPath), { recursive: true });
  fs.writeFileSync(outProjectPath, `${JSON.stringify(templateProject, null, 2)}\n`, 'utf8');

  const receipt = {
    ok: true,
    real_shorts_status: stagedFiles.some((f) => f.approved)
      ? 'STAGED_ISOLATED_COPY'
      : 'QUARANTINED_NO_APPROVED_FILES',
    manifest_path: path.resolve(opts.manifest),
    stage_dir: stageRoot,
    staged_project_path: outProjectPath,
    staged_count: stagedFiles.length,
    source_hash_diff_count: 0,
    staged_files: stagedFiles,
    human_check_status: 'PENDING_HUMAN_CHECK',
  };
  const receiptPath = path.join(stageRoot, 'staged_manifest.json');
  fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  writeJsonIfRequested(opts.outJson, receipt);
  return receipt;
}

function verifySourceUnchanged(opts) {
  if (!opts.stagedReport || !fs.existsSync(opts.stagedReport)) {
    throw new Error(`--staged-report JSON not found: ${opts.stagedReport}`);
  }
  const prev = JSON.parse(fs.readFileSync(opts.stagedReport, 'utf8'));
  const manifestRaw = opts.manifest ? JSON.parse(fs.readFileSync(opts.manifest, 'utf8')) : null;
  const srcById = new Map((manifestRaw?.files || []).map((f) => [f.asset_id, f.source_path]));
  let diffCount = 0;
  const results = [];
  for (const entry of prev.staged_files || []) {
    const srcPath = srcById.get(entry.asset_id);
    if (!srcPath || !fs.existsSync(srcPath)) {
      diffCount += 1;
      results.push({ asset_id: entry.asset_id, unchanged: false, reason: 'missing_source' });
      continue;
    }
    const nowSha = sha256FileSync(srcPath);
    const unchanged = nowSha === entry.source_sha256_before;
    if (!unchanged) diffCount += 1;
    results.push({
      asset_id: entry.asset_id,
      expected: entry.source_sha256_before,
      actual: nowSha,
      unchanged,
    });
  }
  const rep = {
    ok: diffCount === 0,
    source_hash_diff_count: diffCount,
    checked: results.length,
    results,
  };
  writeJsonIfRequested(opts.outJson, rep);
  if (!rep.ok) {
    process.exitCode = 1;
  }
  return rep;
}

function main() {
  const { subcmd, opts } = parseArgs(process.argv);
  let output;
  if (subcmd === 'inspect') {
    output = inspectManifest(opts.manifest);
    writeJsonIfRequested(opts.outJson, output);
  } else if (subcmd === 'stage') {
    output = stageApprovedManifest(opts);
  } else if (subcmd === 'verify-source') {
    output = verifySourceUnchanged(opts);
  } else {
    throw new Error(`Unknown subcommand: ${subcmd} (expected inspect | stage | verify-source)`);
  }
  console.log(JSON.stringify(output, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`stage_shorts failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
