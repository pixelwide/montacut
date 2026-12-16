#!/usr/bin/env node
/**
 * DEV-U12a Automated Evidence Runner (Target: Mac 2 Muse)
 *
 * Enforces:
 * - /Volumes/montacut-vol >= 6 GiB free space pre-flight guard (ENOSPC_GUARD, exit 28)
 * - Watchdog timeouts on every subprocess
 * - Protected 9-file SHA-256 baseline verification against abea921
 * - Non-PII machine profile collection (never logs hostname, username, or user home paths)
 * - Honest Level 2 8-row separation (auto vs real vs human) and strict 23 PENDING_HUMAN_CHECK lock
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..');

const MIN_FREE_KB = 6291456; // 6 GiB in 1K blocks

const PROTECTED_BASELINE_SHA256 = {
  'project.yaml': 'f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699',
  'scaffold.lock.json': '2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad',
  'scripts/test-all.sh': '7aba43794797b301c16cb0ce3213b52e166781e20ac05fe55660792f534986a4',
  'package.json': 'fdfd7d79e4a0117ff574314fcc57d522fabeb45145249205ee65f239eb384eda',
  'package-lock.json': '0542e735d5a189589568244d853178ba0335450757c02c1140307b0936beca8e',
  'engine/Cargo.toml': 'a599690b2d0193505286c99c745da5b04d1a59efd5d64fa8f5f0410d897e9cec',
  'engine/Cargo.lock': '123d7796c2815bbb99ce0dbc8dda7245b2e8ec2abf7c23aa4994c123f0ce80ac',
  'desktop/Cargo.toml': '0203d50700a2c2d5aeee08ba69b494a376f8f2468ab9bd32c7e3d970cd01576d',
  'desktop/Cargo.lock': 'ed05b5df1b0aefe729dc7e9be9554865e20686a29c43da018ac0314ec31c0a0b',
};

const AXIS_KEY_MAP = [
  '1_time_input',
  '2_manual_protect',
  '3_store_recovery',
  '4_propose_review',
  '5_input_focus',
  '6_load_playback',
  '7_output_portability',
  '8_real_works',
];

function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    machineTag: process.env.MONTACUT_MACHINE_ID || 'mac2-muse',
    volRoot: process.env.MONTACUT_VOL_ROOT || '/Volumes/montacut-vol',
    outDir:
      process.env.MONTACUT_U12_OUT ||
      '/Volumes/montacut-vol/cache/montacut-runtime-cache/u12',
    workRoot: process.env.MONTACUT_U12_WORK || '',
    cacheDir: process.env.MONTACUT_U12_CACHE || '',
    desktopBin: process.env.MONTACUT_DESKTOP_BIN || '',
    u10HtpCopy: process.env.APPROVED_HTP_CHORUS_COPY || '',
    u12MvCopy: process.env.APPROVED_HTP_FULL_COPY || '',
    u12ShortsCopy: process.env.APPROVED_SHORTS_COPY || '',
    watchdogSecs: Number.parseInt(process.env.MONTACUT_WATCHDOG_SECS || '1800', 10),
    skipUi: false,
    skipCargo: false,
    skipDesktop: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--machine-tag' && i + 1 < args.length) opts.machineTag = args[++i];
    else if (a === '--vol-root' && i + 1 < args.length) opts.volRoot = args[++i];
    else if (a === '--out-dir' && i + 1 < args.length) opts.outDir = args[++i];
    else if (a === '--work-root' && i + 1 < args.length) opts.workRoot = args[++i];
    else if (a === '--cache-dir' && i + 1 < args.length) opts.cacheDir = args[++i];
    else if (a === '--desktop-bin' && i + 1 < args.length) opts.desktopBin = args[++i];
    else if (a === '--u10-htp-copy' && i + 1 < args.length) opts.u10HtpCopy = args[++i];
    else if (a === '--u12-mv-copy' && i + 1 < args.length) opts.u12MvCopy = args[++i];
    else if (a === '--u12-shorts-copy' && i + 1 < args.length) opts.u12ShortsCopy = args[++i];
    else if (a === '--watchdog-secs' && i + 1 < args.length) {
      opts.watchdogSecs = Number.parseInt(args[++i], 10);
    } else if (a === '--skip-ui') opts.skipUi = true;
    else if (a === '--skip-cargo') opts.skipCargo = true;
    else if (a === '--skip-desktop') opts.skipDesktop = true;
    else throw new Error(`Unknown or incomplete argument: ${a}`);
  }
  return opts;
}

function sha256FileSync(filePath) {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

function verifyProtectedFiles() {
  const hashes = {};
  const mismatches = [];
  for (const [rel, expected] of Object.entries(PROTECTED_BASELINE_SHA256)) {
    const abs = path.join(REPO_ROOT, rel);
    const actual = fs.existsSync(abs) ? sha256FileSync(abs) : null;
    hashes[rel] = actual;
    if (actual !== expected) {
      mismatches.push({ file: rel, expected, actual });
    }
  }
  return { intact: mismatches.length === 0, hashes, mismatches };
}

function checkVolumeFreeKb(volRoot) {
  if (!fs.existsSync(volRoot)) {
    return {
      present: false,
      mount_point: volRoot,
      free_kb: null,
      free_gb: null,
      active_worktree_copies: 0,
    };
  }
  const dfOut = execFileSync('df', ['-k', volRoot], { encoding: 'utf8' });
  const lines = dfOut.trim().split('\n');
  const fields = (lines[1] || '').trim().split(/\s+/);
  const freeKb = Number.parseInt(fields[3] || '0', 10);
  const workDir = path.join(volRoot, 'work');
  let activeCopies = 0;
  if (fs.existsSync(workDir)) {
    activeCopies = fs
      .readdirSync(workDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^u\d+/i.test(d.name)).length;
  }
  return {
    present: true,
    mount_point: volRoot,
    free_kb: Number.isFinite(freeKb) ? freeKb : 0,
    free_gb: Number(((freeKb || 0) / (1024 * 1024)).toFixed(3)),
    active_worktree_copies: activeCopies,
  };
}

function collectNonPiiMachineProfile(machineId, cacheState) {
  let osVersion = os.release();
  try {
    osVersion = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim();
  } catch {
    // non-mac fallback
  }
  const cpus = os.cpus();
  return {
    machine_id: machineId,
    arch: os.arch(),
    os_product_version: osVersion,
    cpu_cores: cpus.length,
    memory_gb: Math.round(os.totalmem() / (1024 * 1024 * 1024)),
    display_scale: null,
    display_refresh_hz: null,
    proxy_spec: '640w_h264_cfr',
    cache_state: cacheState,
  };
}

function gitHeadShort() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).trim();
  } catch {
    return 'unknown';
  }
}

function formatKstIso(date = new Date()) {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  return kst.toISOString().replace('Z', '+09:00');
}

function runStepWithWatchdog(cmd, args, { cwd = REPO_ROOT, timeoutSecs = 900, label }) {
  const startedMs = Date.now();
  console.log(`\n>>> [${label}] (timeout=${timeoutSecs}s) ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, {
    cwd,
    env: process.env,
    stdio: 'inherit',
    timeout: timeoutSecs * 1000,
    killSignal: 'SIGKILL',
  });
  const elapsedMs = Date.now() - startedMs;
  const timedOut = res.error?.code === 'ETIMEDOUT' || res.signal === 'SIGKILL';
  const ok = !res.error && res.status === 0 && !timedOut;
  return {
    label,
    cmd: [cmd, ...args].join(' '),
    ok,
    status: res.status,
    signal: res.signal || null,
    timed_out: timedOut,
    elapsed_ms: elapsedMs,
    error: res.error ? res.error.message : null,
  };
}

function resolveDesktopBinary(explicitBin, watchdogSecs) {
  const targetDir = process.env.CARGO_TARGET_DIR || path.join(REPO_ROOT, 'desktop/target');
  const candidates = [
    explicitBin,
    path.join(targetDir, 'release/montacut_desktop'),
    path.join(REPO_ROOT, 'desktop/target/release/montacut_desktop'),
    path.join(targetDir, 'debug/montacut_desktop'),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return { binPath: path.resolve(candidate), buildStep: null };
    }
  }
  const buildStep = runStepWithWatchdog(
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
    { timeoutSecs: watchdogSecs, label: 'desktop-release-build' },
  );
  const built = path.join(targetDir, 'release/montacut_desktop');
  return {
    binPath: buildStep.ok && fs.existsSync(built) ? path.resolve(built) : null,
    buildStep,
  };
}

function toSpecLevel2AxesMap(rows) {
  const out = {};
  if (!Array.isArray(rows)) return out;
  rows.forEach((row, idx) => {
    const key = AXIS_KEY_MAP[idx] || row.axis_id || `axis_${idx + 1}`;
    const autoReady = row.auto === 'PASS' && row.real !== 'PASS' && row.human !== 'PASS';
    out[key] = {
      auto: row.auto ?? 'NOT_RUN',
      real: row.real ?? 'NOT_RUN',
      human: row.human ?? 'PENDING_HUMAN_CHECK',
      overall: autoReady ? 'PARTIAL_AUTO_ONLY' : row.overall ?? 'PENDING_REAL_WORKS_AND_HUMAN_CHECK',
    };
  });
  return out;
}

function main() {
  const opts = parseArgs(process.argv);
  const volBefore = checkVolumeFreeKb(opts.volRoot);
  if (volBefore.present && volBefore.free_kb !== null && volBefore.free_kb < MIN_FREE_KB) {
    console.error(
      `ENOSPC_GUARD: free_kb=${volBefore.free_kb} (${volBefore.free_gb} GiB) < 6.0 GiB on ${volBefore.mount_point}`,
    );
    process.exit(28);
  }

  const outRoot = path.resolve(opts.outDir);
  const summaryDir = path.join(outRoot, 'summary');
  const workRoot = path.resolve(opts.workRoot || path.join(outRoot, 'work'));
  const cacheDir = path.resolve(opts.cacheDir || path.join(outRoot, 'cache'));
  fs.mkdirSync(summaryDir, { recursive: true });
  fs.mkdirSync(workRoot, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  const cacheState = fs.readdirSync(cacheDir).length > 0 ? 'warm' : 'cold';
  const protectedCheck = verifyProtectedFiles();
  const steps = [];

  if (!opts.skipUi) {
    steps.push(
      runStepWithWatchdog('npm', ['run', 'check'], {
        timeoutSecs: Math.min(300, opts.watchdogSecs),
        label: 'npm-check',
      }),
    );
    steps.push(
      runStepWithWatchdog('npm', ['test'], {
        timeoutSecs: Math.min(300, opts.watchdogSecs),
        label: 'npm-vitest',
      }),
    );
    steps.push(
      runStepWithWatchdog('npm', ['run', 'build'], {
        timeoutSecs: Math.min(450, opts.watchdogSecs),
        label: 'npm-build',
      }),
    );
  }

  if (!opts.skipCargo) {
    steps.push(
      runStepWithWatchdog(
        'cargo',
        ['test', '--manifest-path', 'desktop/Cargo.toml', '--locked', '--offline'],
        { timeoutSecs: opts.watchdogSecs, label: 'desktop-cargo-tests' },
      ),
    );
  }

  let desktopReport = null;
  if (!opts.skipDesktop) {
    const { binPath, buildStep } = resolveDesktopBinary(opts.desktopBin, opts.watchdogSecs);
    if (buildStep) steps.push(buildStep);
    if (binPath) {
      const desktopArgs = [
        '--headless-u12',
        '--machine-tag',
        opts.machineTag,
        '--media-root',
        workRoot,
        '--cache-dir',
        cacheDir,
        '--out-dir',
        outRoot,
        '--watchdog-secs',
        String(opts.watchdogSecs),
      ];
      if (opts.u10HtpCopy) desktopArgs.push('--u10-htp-copy', opts.u10HtpCopy);
      if (opts.u12MvCopy) desktopArgs.push('--u12-mv-copy', opts.u12MvCopy);
      if (opts.u12ShortsCopy) desktopArgs.push('--u12-shorts-copy', opts.u12ShortsCopy);

      const desktopStep = runStepWithWatchdog(binPath, desktopArgs, {
        timeoutSecs: opts.watchdogSecs,
        label: 'desktop-headless-u12',
      });
      steps.push(desktopStep);

      const reportPath = path.join(outRoot, 'u12_harness_report.json');
      if (fs.existsSync(reportPath)) {
        desktopReport = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
      }
    } else {
      steps.push({
        label: 'desktop-headless-u12',
        ok: false,
        error: 'montacut_desktop binary not found and build failed',
      });
    }
  }

  const volAfter = checkVolumeFreeKb(opts.volRoot);
  const desktopSummary = desktopReport?.summary || null;
  const allStepsOk = steps.every((s) => s.ok);
  const autoGates = desktopSummary?.auto_gates || {};
  const autoGatesOk =
    Object.keys(autoGates).length === 8 &&
    Object.values(autoGates).every((g) => g.status === 'PASS' && g.ok === true);
  const realWorkGates = desktopSummary?.real_work_gates || {
    'U10-A08_htp_chorus_2nd': { status: 'NOT_RUN', reason: 'MISSING_APPROVED_HTP_COPY' },
    'U12-R01_htp_full_song': { status: 'NOT_RUN', reason: 'MISSING_APPROVED_HTP_FULL_COPY' },
    'U12-R02_nakwon_shorts': { status: 'NOT_RUN', reason: 'MISSING_APPROVED_SHORTS_COPY' },
    'U12-R03_cross_work_ruleset_transfer': {
      status: 'NOT_RUN',
      reason: 'MISSING_SECOND_APPROVED_WORK',
    },
  };
  const realGatesNoFailure = Object.values(realWorkGates).every((g) => g.status !== 'FAIL');
  const requestedRealPassed =
    (!opts.u10HtpCopy || realWorkGates['U10-A08_htp_chorus_2nd']?.status === 'PASS') &&
    (!opts.u12MvCopy || realWorkGates['U12-R01_htp_full_song']?.status === 'PASS') &&
    (!opts.u12ShortsCopy || realWorkGates['U12-R02_nakwon_shorts']?.status === 'PASS') &&
    (!(opts.u12MvCopy && opts.u12ShortsCopy) ||
      realWorkGates['U12-R03_cross_work_ruleset_transfer']?.status === 'PASS');
  const automatedOk =
    protectedCheck.intact &&
    allStepsOk &&
    Boolean(desktopReport?.ok) &&
    autoGatesOk &&
    realGatesNoFailure &&
    requestedRealPassed;
  const subUnit = desktopSummary?.unit || (opts.u12MvCopy || opts.u12ShortsCopy ? 'U12b' : 'U12a');

  const summary = {
    schema_version: 'montacut.u12.evidence.v1',
    unit: 'U12',
    sub_unit: subUnit,
    commit: gitHeadShort(),
    machine_id: opts.machineTag,
    machine_profile: collectNonPiiMachineProfile(opts.machineTag, cacheState),
    volume_guard: {
      mount_point: volBefore.mount_point,
      free_gb_before: volBefore.free_gb,
      free_gb_after: volAfter.free_gb,
      min_required_gb: 6.0,
      active_worktree_copies: volAfter.active_worktree_copies,
    },
    timestamp_kst: formatKstIso(),
    watchdog_timeout_secs: opts.watchdogSecs,
    steps,
    auto_gates: autoGates,
    real_work_gates: realWorkGates,
    shorts_bgm_policy: 'ALLOW_EMPTY_BGM_FOR_DIALOGUE_SHORTS',
    level2_axes: toSpecLevel2AxesMap(desktopSummary?.level2_axes || []),
    level2_axes_rows: desktopSummary?.level2_axes || [],
    perf_warnings: desktopSummary?.perf_warnings || [],
    protected_files_intact: protectedCheck.intact,
    protected_file_hashes: protectedCheck.hashes,
    protected_file_mismatches: protectedCheck.mismatches,
    human_check_count: desktopSummary?.human_check_count ?? 23,
    human_checks: desktopSummary?.human_checks || [],
    automated_ok: automatedOk,
    level2_overall_status: automatedOk ? 'PENDING_REAL_WORKS_AND_HUMAN_CHECK' : 'FAIL',
    human_checks_status: 'PENDING_HUMAN_CHECK',
    auto_pass_prohibited: true,
  };

  const summaryPath = path.join(summaryDir, 'u12_evidence_summary.json');
  fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  console.log(`\nU12A_EVIDENCE_SUMMARY: automated_ok=${automatedOk} overall=${summary.level2_overall_status} path=${summaryPath}`);
  process.exit(automatedOk ? 0 : 1);
}

main();
