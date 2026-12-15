#!/usr/bin/env node
/**
 * DEV-U11a Automated Evidence Harness Orchestrator (Target: Mac 2 Muse)
 *
 * Strictly executes only within isolated synthetic workspaces & reports protected SHA-256
 * hashes + honest status without fabricating pass values when checks are skipped or fail.
 *
 * Usage (Mac 2 Muse):
 *   node scripts/u11/run_u11_evidence.mjs \
 *     [--out-dir /Volumes/montacut-vol/cache/montacut-runtime-cache/u11] \
 *     [--desktop-bin desktop/target/release/montacut_desktop] \
 *     [--manifest <optional-real-shorts-manifest.json>] \
 *     [--watchdog-secs 900]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sha256FileSync } from './stage_shorts.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..');

const PROTECTED_FILES = [
  'project.yaml',
  'scaffold.lock.json',
  'scripts/test-all.sh',
  'package.json',
  'package-lock.json',
  'engine/Cargo.toml',
  'engine/Cargo.lock',
  'desktop/Cargo.toml',
  'desktop/Cargo.lock',
  'fixtures/synthetic/exchange/shorts.project.json',
];

function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    outDir:
      process.env.MONTACUT_U11_OUT ||
      '/Volumes/montacut-vol/cache/montacut-runtime-cache/u11',
    desktopBin: process.env.MONTACUT_DESKTOP_BIN || '',
    manifest: process.env.MONTACUT_U11_MANIFEST || '',
    watchdogSecs: Number.parseInt(process.env.MONTACUT_WATCHDOG_SECS || '900', 10),
    skipUi: false,
    skipCargo: false,
    skipDesktop: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--out-dir' && i + 1 < args.length) {
      opts.outDir = args[++i];
    } else if (a === '--desktop-bin' && i + 1 < args.length) {
      opts.desktopBin = args[++i];
    } else if (a === '--manifest' && i + 1 < args.length) {
      opts.manifest = args[++i];
    } else if (a === '--watchdog-secs' && i + 1 < args.length) {
      opts.watchdogSecs = Number.parseInt(args[++i], 10);
    } else if (a === '--skip-ui') {
      opts.skipUi = true;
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

function snapshotProtectedHashes() {
  const map = {};
  for (const rel of PROTECTED_FILES) {
    const abs = path.join(REPO_ROOT, rel);
    map[rel] = fs.existsSync(abs) ? sha256FileSync(abs) : null;
  }
  return map;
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
  const candidates = [
    explicitBin,
    path.join(REPO_ROOT, 'desktop/target/release/montacut_desktop'),
    path.join(REPO_ROOT, 'desktop/target/debug/montacut_desktop'),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return { binPath: path.resolve(candidate), buildStep: null };
    }
  }
  const buildStep = runStepWithWatchdog(
    'cargo',
    ['build', '--manifest-path', 'desktop/Cargo.toml', '--release', '--bin', 'montacut_desktop'],
    { timeoutSecs: watchdogSecs, label: 'desktop-release-build' },
  );
  const built = path.join(REPO_ROOT, 'desktop/target/release/montacut_desktop');
  return {
    binPath: buildStep.ok && fs.existsSync(built) ? built : null,
    buildStep,
  };
}

function main() {
  const opts = parseArgs(process.argv);
  const outRoot = path.resolve(opts.outDir);
  fs.mkdirSync(outRoot, { recursive: true });

  const hashesBefore = snapshotProtectedHashes();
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
      runStepWithWatchdog('npm', ['run', 'build:web'], {
        timeoutSecs: Math.min(300, opts.watchdogSecs),
        label: 'npm-build-web',
      }),
    );
  }

  if (!opts.skipCargo) {
    steps.push(
      runStepWithWatchdog(
        'cargo',
        [
          'test',
          '--manifest-path',
          'engine/Cargo.toml',
          '-p',
          'montacut-core',
          '--test',
          'shorts_cases',
          '--test',
          'shorts_manual_mix_transform',
          '--test',
          'mv_normal_flow',
        ],
        { timeoutSecs: opts.watchdogSecs, label: 'cargo-montacut-core-u11' },
      ),
    );
    steps.push(
      runStepWithWatchdog(
        'cargo',
        [
          'test',
          '--manifest-path',
          'engine/Cargo.toml',
          '-p',
          'montacut-media',
          'subtitle_png',
        ],
        { timeoutSecs: opts.watchdogSecs, label: 'cargo-montacut-media-subtitle-unit' },
      ),
    );
    steps.push(
      runStepWithWatchdog(
        'cargo',
        [
          'test',
          '--manifest-path',
          'engine/Cargo.toml',
          '-p',
          'montacut-media',
          '--test',
          'shorts_916_render_and_mix',
          '--test',
          'render_and_verify_dual',
        ],
        { timeoutSecs: opts.watchdogSecs, label: 'cargo-montacut-media-e2e' },
      ),
    );
    steps.push(
      runStepWithWatchdog(
        'cargo',
        ['test', '--manifest-path', 'desktop/Cargo.toml', '--lib', 'u11_harness'],
        { timeoutSecs: opts.watchdogSecs, label: 'cargo-desktop-u11-unit' },
      ),
    );
  }

  let desktopReport = null;
  let humanTemplate = null;
  if (!opts.skipDesktop) {
    const { binPath, buildStep } = resolveDesktopBinary(opts.desktopBin, opts.watchdogSecs);
    if (buildStep) steps.push(buildStep);
    if (binPath) {
      const headlessOut = path.join(outRoot, 'headless');
      fs.mkdirSync(headlessOut, { recursive: true });
      const desktopStep = runStepWithWatchdog(
        binPath,
        [
          '--headless-u11',
          '--autorun',
          'u11_shorts_e2e',
          '--cache-dir',
          path.join(outRoot, 'cache'),
          '--media-root',
          path.join(outRoot, 'work'),
          '--out-dir',
          headlessOut,
        ],
        { timeoutSecs: opts.watchdogSecs, label: 'desktop-headless-u11-e2e' },
      );
      steps.push(desktopStep);

      const repPath = path.join(headlessOut, 'u11_shorts_e2e_report.json');
      if (fs.existsSync(repPath)) {
        desktopReport = JSON.parse(fs.readFileSync(repPath, 'utf8'));
      }
    } else {
      steps.push({
        label: 'desktop-headless-u11-e2e',
        cmd: 'montacut_desktop --headless-u11',
        ok: false,
        status: null,
        signal: null,
        timed_out: false,
        elapsed_ms: 0,
        error: 'montacut_desktop binary not found after build',
      });
    }
  }

  const stagingJsonPath = path.join(outRoot, 'u11_staging_audit.json');
  const stagingArgs = opts.manifest
    ? [
        'scripts/u11/stage_shorts.mjs',
        'stage',
        '--manifest',
        opts.manifest,
        '--stage-dir',
        path.join(outRoot, 'staged_shorts'),
        '--out-json',
        stagingJsonPath,
      ]
    : ['scripts/u11/stage_shorts.mjs', 'inspect', '--out-json', stagingJsonPath];
  steps.push(
    runStepWithWatchdog('node', stagingArgs, {
      timeoutSecs: 120,
      label: 'u11-staging-audit',
    }),
  );
  const stagingAudit = fs.existsSync(stagingJsonPath)
    ? JSON.parse(fs.readFileSync(stagingJsonPath, 'utf8'))
    : null;

  const hashesAfter = snapshotProtectedHashes();
  const protectedDiffs = [];
  for (const rel of PROTECTED_FILES) {
    if (hashesBefore[rel] !== hashesAfter[rel]) {
      protectedDiffs.push({ file: rel, before: hashesBefore[rel], after: hashesAfter[rel] });
    }
  }

  const sw = desktopReport?.sw_render;
  const hw = desktopReport?.hw_render;
  const neg = desktopReport?.edit_and_negatives;
  const cargoMediaE2eOk = Boolean(
    steps.find((s) => s.label === 'cargo-montacut-media-e2e')?.ok,
  );
  const cargoCoreU11Ok = Boolean(
    steps.find((s) => s.label === 'cargo-montacut-core-u11')?.ok,
  );

  const evidenceGates = {
    'U11-A01_reframe_916_fit_and_fill': Boolean(
      desktopReport?.ok &&
        desktopReport?.fit_top_bar_luma < 20 &&
        desktopReport?.fill_top_bar_red > 120 &&
        desktopReport?.fill_bottom_bar_red > 120,
    ),
    'U11-A02_korean_subtitle_safe_area_and_pre_render_gate': Boolean(
      desktopReport?.ok &&
        desktopReport?.subtitle_white_pixels_with >
          (desktopReport?.subtitle_white_pixels_without ?? 0) + 150 &&
        cargoMediaE2eOk,
    ),
    'U11-A03_multitrack_mix_and_forbidden_guide_silence': Boolean(
      desktopReport?.ok &&
        desktopReport?.master_wav_is_none &&
        desktopReport?.dialogue_330hz_amp > 0.02 &&
        desktopReport?.sfx_1000hz_amp > 0.01 &&
        desktopReport?.bgm_165hz_amp > 0.01 &&
        Array.isArray(desktopReport?.forbidden_tones_hz) &&
        desktopReport.forbidden_tones_hz.length >= 2 &&
        desktopReport.forbidden_tones_hz.every((f) => f.clean),
    ),
    'U11-A04_lock05_4negatives_and_undo_redo': Boolean(
      neg?.ok &&
        neg?.undo_redo_roundtrip_ok &&
        neg?.reopen_check?.ok &&
        Array.isArray(neg?.negative_cases) &&
        neg.negative_cases.length >= 4 &&
        cargoCoreU11Ok,
    ),
    'U11-A05_sw_bitexact_1080x1920_450f': Boolean(
      sw?.ok && sw?.nb_frames === 450 && sw?.mp4_bytes_equal && sw?.wav_bytes_equal,
    ),
    'U11-A06_hw_decode_exact_1080x1920_450f': Boolean(
      hw?.ok && hw?.nb_frames === 450 && hw?.decoded_video_framemd5_equal && hw?.decoded_audio_pcm_equal,
    ),
    'U11-A07_preview_vs_render_cut_parity_0f': Boolean(
      sw?.preview_vs_output?.all_zero_frame_aligned && hw?.preview_vs_output?.all_zero_frame_aligned,
    ),
    'U11-A08_protected_hashes_and_staging_immutability':
      protectedDiffs.length === 0 && (stagingAudit?.source_hash_diff_count ?? -1) === 0,
  };

  const stepsOk = steps.length > 0 && steps.every((s) => s.ok);
  const gatesOk = Object.values(evidenceGates).every(Boolean);
  const overallOk = stepsOk && gatesOk && protectedDiffs.length === 0;

  const finalReport = {
    schema: 'montacut.u11_evidence.v1',
    generated_at: new Date().toISOString(),
    ok: overallOk,
    machine_profile: collectNonPiiMachineProfile(),
    real_shorts_status: stagingAudit?.real_shorts_status ?? 'UNKNOWN',
    evidence_gates: evidenceGates,
    steps,
    protected_hashes_after: hashesAfter,
    protected_hash_diffs: protectedDiffs,
    desktop_e2e_summary: desktopReport
      ? {
          ok: desktopReport.ok,
          out_dir: desktopReport.out_dir,
          sw_nb_frames: sw?.nb_frames ?? null,
          hw_nb_frames: hw?.nb_frames ?? null,
          fit_top_bar_luma: desktopReport.fit_top_bar_luma,
          fill_top_bar_red: desktopReport.fill_top_bar_red,
          fill_bottom_bar_red: desktopReport.fill_bottom_bar_red,
          subtitle_white_pixels_with: desktopReport.subtitle_white_pixels_with,
          dialogue_330hz_amp: desktopReport.dialogue_330hz_amp,
          sfx_1000hz_amp: desktopReport.sfx_1000hz_amp,
          bgm_165hz_amp: desktopReport.bgm_165hz_amp,
          forbidden_tones_hz: desktopReport.forbidden_tones_hz,
        }
      : null,
    human_check_summary: {
      u11b_status: 'PENDING_HUMAN_CHECK',
      s01_to_s05: desktopReport?.human_checks ?? humanTemplate?.items ?? [
        { id: 'S-01', status: 'PENDING_HUMAN_CHECK' },
        { id: 'S-02', status: 'PENDING_HUMAN_CHECK' },
        { id: 'S-03', status: 'PENDING_HUMAN_CHECK' },
        { id: 'S-04', status: 'PENDING_HUMAN_CHECK' },
        { id: 'S-05', status: 'PENDING_HUMAN_CHECK' },
      ],
      carried_over_pending: ['H-01..H-04', 'M-01..M-05', 'C-01..C-02'],
    },
  };

  const reportPath = path.join(outRoot, 'u11-evidence-report.json');
  fs.writeFileSync(reportPath, `${JSON.stringify(finalReport, null, 2)}\n`, 'utf8');
  console.log(`\n=== U11 Evidence Report written: ${reportPath} (ok=${overallOk}) ===`);
  if (!overallOk) {
    process.exit(1);
  }
}

try {
  main();
} catch (err) {
  console.error(`run_u11_evidence failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
