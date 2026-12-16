#!/usr/bin/env node
/**
 * DEV-U10 Automated Evidence Harness Orchestrator (Target: Mac 2 Muse)
 *
 * Strictly executes inside isolated work/output directories, verifies protected file SHA-256
 * hashes, runs UI/Engine/Desktop tests + `montacut_desktop --headless-u10`, and emits
 * `u10_evidence_summary.json` without fabricating results or altering human checks.
 *
 * Usage (Mac 2 Muse):
 *   node scripts/u10/run_u10_evidence.mjs \
 *     [--machine-tag mac2-muse] \
 *     [--out-dir /Volumes/montacut-vol/cache/montacut-runtime-cache/u10] \
 *     [--desktop-bin $CARGO_TARGET_DIR/release/montacut_desktop] \
 *     [--u10-htp-copy <optional-approved-htp-copy-dir>] \
 *     [--watchdog-secs 900]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..');

const PROTECTED_FILES_EXPECTED = {
  'project.yaml': 'f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699',
  'scaffold.lock.json': '2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad',
  'scripts/test-all.sh': '7aba43794797b301c16cb0ce3213b52e166781e20ac05fe55660792f534986a4',
  'package.json': 'fdfd7d79e4a0117ff574314fcc57d522fabeb45145249205ee65f239eb384eda',
  'package-lock.json': '0542e735d5a189589568244d853178ba0335450757c02c1140307b0936beca8e',
  'engine/Cargo.toml': 'a599690b2d0193505286c99c745da5b04d1a59efd5d64fa8f5f0410d897e9cec',
  'engine/Cargo.lock': '123d7796c2815bbb99ce0dbc8dda7245b2e8ec2abf7c23aa4994c123f0ce80ac',
};

export function resolveDefaultDesktopBin({
  desktopBin = '',
  cargoTargetDir = process.env.CARGO_TARGET_DIR || '',
  repoRoot = REPO_ROOT,
} = {}) {
  if (desktopBin && desktopBin.trim()) {
    return path.resolve(repoRoot, desktopBin.trim());
  }
  if (cargoTargetDir && cargoTargetDir.trim()) {
    return path.resolve(repoRoot, cargoTargetDir.trim(), 'release/montacut_desktop');
  }
  return path.join(repoRoot, 'desktop/target/release/montacut_desktop');
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    outDir:
      process.env.MONTACUT_U10_OUT ||
      '/Volumes/montacut-vol/cache/montacut-runtime-cache/u10',
    desktopBin: process.env.MONTACUT_DESKTOP_BIN || '',
    htpCopy: process.env.MONTACUT_U10_HTP_COPY || '',
    machineTag: process.env.MONTACUT_MACHINE_ID || 'mac2-muse',
    watchdogSecs: Number.parseInt(process.env.MONTACUT_WATCHDOG_SECS || '900', 10),
    skipUi: false,
    skipEngine: false,
    skipCargo: false,
    skipDesktop: false,
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--out-dir' && i + 1 < args.length) {
      opts.outDir = args[++i];
    } else if (a === '--desktop-bin' && i + 1 < args.length) {
      opts.desktopBin = args[++i];
    } else if ((a === '--u10-htp-copy' || a === '--htp-copy') && i + 1 < args.length) {
      opts.htpCopy = args[++i];
    } else if (a === '--machine-tag' && i + 1 < args.length) {
      opts.machineTag = args[++i];
    } else if (a === '--watchdog-secs' && i + 1 < args.length) {
      opts.watchdogSecs = Number.parseInt(args[++i], 10);
    } else if (a === '--skip-ui') {
      opts.skipUi = true;
    } else if (a === '--skip-engine') {
      opts.skipEngine = true;
    } else if (a === '--skip-cargo') {
      opts.skipCargo = true;
    } else if (a === '--skip-desktop') {
      opts.skipDesktop = true;
    } else {
      throw new Error(`Unknown/incomplete argument: ${a}`);
    }
  }
  return opts;
}

function sha256File(absPath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(absPath));
  return hash.digest('hex');
}

function verifyProtectedFiles() {
  const mismatches = [];
  const hashes = {};
  for (const [rel, expected] of Object.entries(PROTECTED_FILES_EXPECTED)) {
    const abs = path.join(REPO_ROOT, rel);
    const actual = fs.existsSync(abs) ? sha256File(abs) : 'MISSING';
    hashes[rel] = actual;
    if (actual !== expected) {
      mismatches.push({ file: rel, expected, actual });
    }
  }
  return { ok: mismatches.length === 0, hashes, mismatches };
}

function collectNonPiiMachineProfile() {
  let osVersion = os.release();
  try {
    osVersion = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim();
  } catch {
    // non-mac fallback
  }
  const cpus = os.cpus();
  return {
    machine_id: process.env.MONTACUT_MACHINE_ID || 'mac2-muse',
    platform: os.platform(),
    arch: os.arch(),
    os_product_version: osVersion,
    cpu_cores: cpus.length,
    cpu_model_class: cpus[0]?.model || 'unknown',
    mem_gb: Math.round(os.totalmem() / (1024 * 1024 * 1024)),
  };
}

function currentGitHead() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).trim();
  } catch {
    return 'unknown';
  }
}

function runStep(label, cmd, args, timeoutMs) {
  const t0 = Date.now();
  const res = spawnSync(cmd, args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  const elapsedMs = Date.now() - t0;
  const ok = res.status === 0;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label} (${elapsedMs}ms)`);
  if (!ok) {
    if (res.stdout) console.error(res.stdout.slice(-1500));
    if (res.stderr) console.error(res.stderr.slice(-1500));
  }
  return {
    label,
    cmd: [cmd, ...args].join(' '),
    ok,
    status: res.status,
    elapsed_ms: elapsedMs,
  };
}

function main() {
  const opts = parseArgs(process.argv);
  const timeoutMs = opts.watchdogSecs * 1000;
  const outRoot = path.resolve(opts.outDir);
  const workRoot = path.join(outRoot, 'work');
  const cacheDir = path.join(outRoot, 'cache');
  const summaryDir = path.join(outRoot, 'summary');
  fs.mkdirSync(workRoot, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(summaryDir, { recursive: true });

  const protBefore = verifyProtectedFiles();
  if (!protBefore.ok) {
    console.error('Protected file SHA-256 mismatch before run:', protBefore.mismatches);
    process.exit(1);
  }

  const steps = [];
  if (!opts.skipUi) {
    steps.push(runStep('npm-check', 'npm', ['run', 'check'], timeoutMs));
    steps.push(runStep('npm-test', 'npm', ['test'], timeoutMs));
    steps.push(runStep('npm-build-web', 'npm', ['run', 'build:web'], timeoutMs));
  }
  if (!opts.skipEngine) {
    steps.push(runStep('engine-test-all', 'bash', ['scripts/test-all.sh'], timeoutMs));
  }
  if (!opts.skipCargo) {
    steps.push(
      runStep(
        'desktop-cargo-test',
        'cargo',
        ['test', '--manifest-path', 'desktop/Cargo.toml', '--locked', '--offline'],
        timeoutMs,
      ),
    );
    steps.push(
      runStep(
        'desktop-cargo-build-release',
        'cargo',
        [
          'build',
          '--manifest-path',
          'desktop/Cargo.toml',
          '--release',
          '--bin',
          'montacut_desktop',
          '--locked',
          '--offline',
        ],
        timeoutMs,
      ),
    );
  }

  const resolvedBin = resolveDefaultDesktopBin({
    desktopBin: opts.desktopBin,
  });

  let desktopReport = null;
  if (!opts.skipDesktop && fs.existsSync(resolvedBin)) {
    const args = [
      '--headless-u10',
      '--autorun',
      'u10_review_e2e',
      '--machine-tag',
      opts.machineTag,
      '--media-root',
      workRoot,
      '--cache-dir',
      cacheDir,
      '--out-dir',
      outRoot,
    ];
    if (opts.htpCopy) {
      args.push('--u10-htp-copy', opts.htpCopy);
    }
    const step = runStep('desktop-headless-u10', resolvedBin, args, timeoutMs);
    steps.push(step);
    const reportPath = path.join(outRoot, 'u10_review_e2e_report.json');
    if (fs.existsSync(reportPath)) {
      desktopReport = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    }
  } else if (!opts.skipDesktop) {
    steps.push({
      label: 'desktop-headless-u10',
      cmd: resolvedBin,
      ok: false,
      status: -1,
      elapsed_ms: 0,
      error: 'desktop binary not found',
    });
  }

  const protAfter = verifyProtectedFiles();
  const gates = {};
  for (const id of [
    'U10-A01',
    'U10-A02',
    'U10-A03',
    'U10-A04',
    'U10-A05',
    'U10-A06',
    'U10-A07',
    'U10-A08',
  ]) {
    const c = desktopReport?.cases?.find((x) => x.case_id === id);
    gates[id] = c
      ? {
          status: c.status,
          ok: c.ok,
          reason: c.reason,
          detail: c.detail,
        }
      : {
          status: id === 'U10-A08' ? 'NOT_RUN' : 'FAIL',
          ok: id === 'U10-A08',
          reason: id === 'U10-A08' ? 'MISSING_APPROVED_HTP_COPY' : 'DESKTOP_REPORT_MISSING',
          detail: '',
        };
  }

  const stepsOk = steps.length > 0 && steps.every((s) => s.ok);
  const gatesOk = Object.values(gates).every((g) => g.ok);
  const overallOk = stepsOk && gatesOk && protAfter.ok;

  const summary = {
    schema_version: 'montacut.u10_evidence_summary.v1',
    generated_at: new Date().toISOString(),
    git_commit: currentGitHead(),
    ok: overallOk,
    machine_profile: {
      ...collectNonPiiMachineProfile(),
      machine_id: opts.machineTag || process.env.MONTACUT_MACHINE_ID || 'mac2-muse',
    },
    protected_files_ok: protAfter.ok,
    protected_hashes: protAfter.hashes,
    protected_mismatches: protAfter.mismatches,
    steps,
    gates,
    reopen_check: desktopReport?.reopen_check ?? null,
    human_checks_status: 'PENDING_HUMAN_CHECK',
    human_checks: desktopReport?.human_checks ?? [
      { id: 'C-01', status: 'PENDING_HUMAN_CHECK' },
      { id: 'C-02', status: 'PENDING_HUMAN_CHECK' },
      { id: 'R-01', status: 'PENDING_HUMAN_CHECK' },
      { id: 'R-02', status: 'PENDING_HUMAN_CHECK' },
      { id: 'R-03', status: 'PENDING_HUMAN_CHECK' },
    ],
  };

  const outPath = path.join(summaryDir, 'u10_evidence_summary.json');
  fs.writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  console.log(`\n=== U10 Evidence Summary written: ${outPath} (ok=${overallOk}) ===`);
  if (!overallOk) {
    process.exit(1);
  }
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  try {
    main();
  } catch (err) {
    console.error(`run_u10_evidence failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
