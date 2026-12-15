#!/usr/bin/env node
/**
 * Montacut DEV-U07b Reproducible Desktop & Benchmark Harness CLI (Mac 2 canonical runner).
 *
 * Subcommands:
 *   prepare | parity | ux | load | manual | summarize | all
 *
 * Environment variables (Mac 2 canonical example):
 *   MONTACUT_MACHINE_TAG=mac2
 *   MONTACUT_U07_CACHE=/Volumes/montacut-vol/work/cache/u07
 *   MONTACUT_U05_CACHE=/Volumes/montacut-vol/work/cache/u05
 *   MONTACUT_U06_CACHE=/Volumes/montacut-vol/work/cache/u06
 *   CARGO_TARGET_DIR=/Volumes/montacut-vol/work/target
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function parseArgs(argv) {
  const cmd = argv[2] && !argv[2].startsWith('--') ? argv[2] : 'all';
  const flags = {
    machineTag: process.env.MONTACUT_MACHINE_TAG || 'mac2',
    outDir:
      process.env.MONTACUT_U07_CACHE ||
      process.env.MC2_RUN ||
      path.join(REPO_ROOT, '.build-cache', 'montacut-runtime-cache', 'u07'),
    u05Cache: process.env.MONTACUT_U05_CACHE || '',
    u06Cache: process.env.MONTACUT_U06_CACHE || process.env.MC2_INPUT || '',
    runtimeCache:
      process.env.MONTACUT_RUNTIME_CACHE ||
      path.join(REPO_ROOT, '.build-cache', 'montacut-runtime-cache'),
    coldRuns: '1',
    warmRuns: '3',
    watchdogSecs: 1200,
    stallSecs: 90,
    externalTimeoutSecs: 1260,
    measureUncached: true,
    surfaceMode: 'detached',
  };

  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const val = argv[i + 1];
    switch (a) {
      case '--machine-tag':
        flags.machineTag = val;
        i += 1;
        break;
      case '--out-dir':
        flags.outDir = val;
        i += 1;
        break;
      case '--u05-cache':
        flags.u05Cache = val;
        i += 1;
        break;
      case '--u06-cache':
      case '--manifest-dir':
        flags.u06Cache = val;
        i += 1;
        break;
      case '--cold-runs':
        flags.coldRuns = val;
        i += 1;
        break;
      case '--warm-runs':
        flags.warmRuns = val;
        i += 1;
        break;
      case '--watchdog-secs':
        flags.watchdogSecs = Number(val);
        i += 1;
        break;
      case '--stall-secs':
        flags.stallSecs = Number(val);
        i += 1;
        break;
      case '--external-timeout-secs':
        flags.externalTimeoutSecs = Number(val);
        i += 1;
        break;
      case '--skip-uncached-scrub':
        flags.measureUncached = false;
        break;
      case '--surface':
        flags.surfaceMode = val;
        i += 1;
        break;
      default:
        throw new Error(`Unknown flag: ${a}`);
    }
  }
  return { cmd, flags };
}

function tryExec(bin, args) {
  try {
    return execFileSync(bin, args, { encoding: 'utf8', timeout: 10000 }).trim();
  } catch {
    return 'unavailable';
  }
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function ensureLayout(outDir) {
  for (const sub of ['env', 'stores', 'raw', 'screens', 'summary', 'logs']) {
    fs.mkdirSync(path.join(outDir, sub), { recursive: true });
  }
}

function resolveDesktopBinary() {
  const targetDir =
    process.env.CARGO_TARGET_DIR || path.join(REPO_ROOT, 'desktop', 'target');
  const candidates = [
    path.join(targetDir, 'release', 'montacut_desktop'),
    path.join(targetDir, 'release', 'montacut-desktop'),
    path.join(REPO_ROOT, 'desktop', 'target', 'release', 'montacut_desktop'),
    path.join(REPO_ROOT, 'desktop', 'target', 'release', 'montacut-desktop'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error(
    `montacut_desktop release binary not found. Tried:\n  ${candidates.join('\n  ')}\nRun: npm run build:web && (cd desktop && cargo build --release --offline --locked)`,
  );
}

function resolveDistDir() {
  const dist = path.join(REPO_ROOT, 'dist', 'web');
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    throw new Error(`dist/web/index.html missing at ${dist}. Run: npm run build:web`);
  }
  return dist;
}

function resolveManifestDir(flags) {
  const candidates = [
    flags.u06Cache ? path.join(flags.u06Cache, 'inputs') : '',
    flags.u06Cache || '',
    path.join(flags.runtimeCache, 'u06', 'inputs'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'playback_manifest.json'))) {
      return dir;
    }
  }
  return null;
}

function resolveMediaRoot(flags, manifestDir) {
  const candidates = [
    flags.u05Cache || '',
    manifestDir || '',
    path.join(flags.runtimeCache, 'u05'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

async function spawnDesktopWithWatchdog(bin, args, logPath, externalTimeoutSecs) {
  return new Promise((resolve, reject) => {
    const logStream = fs.createWriteStream(logPath, { flags: 'w' });
    logStream.write(`[u07/run.mjs] cmd=${bin} ${args.join(' ')}\n`);

    const child = spawn(bin, args, {
      cwd: REPO_ROOT,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      logStream.write(
        `[u07/run.mjs] WATCHDOG TIMEOUT after ${externalTimeoutSecs}s — terminating child\n`,
      );
      child.kill('SIGTERM');
      setTimeout(() => {
        if (!child.killed) child.kill('SIGKILL');
      }, 5000);
    }, externalTimeoutSecs * 1000);

    child.stdout.on('data', (chunk) => {
      logStream.write(chunk);
      process.stdout.write(chunk);
    });
    child.stderr.on('data', (chunk) => {
      logStream.write(chunk);
      process.stderr.write(chunk);
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      logStream.end();
      reject(err);
    });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      logStream.write(`\n[u07/run.mjs] exit code=${code} signal=${signal || 'none'}\n`);
      logStream.end();
      if (timedOut) {
        reject(new Error(`Desktop autorun exceeded external watchdog (${externalTimeoutSecs}s)`));
      } else if (code !== 0) {
        reject(new Error(`Desktop process exited with code=${code} (log=${logPath})`));
      } else {
        resolve({ code, logPath });
      }
    });
  });
}

function runPrepare(flags) {
  ensureLayout(flags.outDir);
  const fixtures = [
    'fixtures/synthetic/exchange/mv_v0.project.json',
    'fixtures/synthetic/exchange/mv_v1.project.json',
    'fixtures/synthetic/exchange/shorts.project.json',
  ];
  const fixtureHashes = {};
  for (const rel of fixtures) {
    const abs = path.join(REPO_ROOT, rel);
    fixtureHashes[rel] = fs.existsSync(abs) ? sha256File(abs) : 'missing';
  }
  const manifestDir = resolveManifestDir(flags);
  const manifestHash = manifestDir
    ? sha256File(path.join(manifestDir, 'playback_manifest.json'))
    : 'not_configured';

  const profile = {
    schema: 'montacut.u07.machine_profile.v1',
    machine_tag: flags.machineTag,
    captured_at_utc: new Date().toISOString(),
    macos_product_version: tryExec('sw_vers', ['-productVersion']),
    macos_build_version: tryExec('sw_vers', ['-buildVersion']),
    uname_mr: tryExec('uname', ['-mr']),
    hw_model: tryExec('sysctl', ['-n', 'hw.model']),
    hw_memsize_bytes: Number(tryExec('sysctl', ['-n', 'hw.memsize'])) || 0,
    hw_physicalcpu: Number(tryExec('sysctl', ['-n', 'hw.physicalcpu'])) || 0,
    hw_logicalcpu: Number(tryExec('sysctl', ['-n', 'hw.logicalcpu'])) || 0,
    rustc: tryExec('rustc', ['-V']),
    cargo: tryExec('cargo', ['--version']),
    node: process.version,
    ffmpeg: tryExec('ffmpeg', ['-version']).split('\n')[0],
    manifest_dir: manifestDir,
    manifest_sha256: manifestHash,
    fixture_hashes: fixtureHashes,
  };

  const outPath = path.join(
    flags.outDir,
    'env',
    `machine_profile_${flags.machineTag}.json`,
  );
  fs.writeFileSync(outPath, JSON.stringify(profile, null, 2));
  console.log(`[u07 prepare] wrote ${outPath}`);
  return profile;
}

async function runParity(flags) {
  ensureLayout(flags.outDir);
  const bin = resolveDesktopBinary();
  const distDir = resolveDistDir();
  const cacheDir = path.join(flags.outDir, 'stores', 'desktop_parity');
  fs.mkdirSync(cacheDir, { recursive: true });
  const args = [
    '--surface',
    flags.surfaceMode,
    '--autorun',
    'parity_and_ux20',
    '--dist-dir',
    distDir,
    '--cache-dir',
    cacheDir,
    '--out-dir',
    flags.outDir,
    '--machine-tag',
    flags.machineTag,
    '--project',
    path.join(REPO_ROOT, 'fixtures/synthetic/exchange/mv_v0.project.json'),
    '--watchdog-secs',
    String(flags.watchdogSecs),
    '--stall-secs',
    String(flags.stallSecs),
  ];
  const logPath = path.join(
    flags.outDir,
    'logs',
    `parity_ux20_${flags.machineTag}.log`,
  );
  await spawnDesktopWithWatchdog(bin, args, logPath, flags.externalTimeoutSecs);
}

async function runLoad(flags) {
  ensureLayout(flags.outDir);
  const bin = resolveDesktopBinary();
  const distDir = resolveDistDir();
  const manifestDir = resolveManifestDir(flags);
  if (!manifestDir) {
    throw new Error(
      '400/500-cut playback_manifest.json not found. Set MONTACUT_U06_CACHE (pointing to u06 cache containing inputs/playback_manifest.json).',
    );
  }
  const mediaRoot = resolveMediaRoot(flags, manifestDir);
  const cacheDir = path.join(flags.outDir, 'stores', 'desktop_load');
  fs.mkdirSync(cacheDir, { recursive: true });
  const args = [
    '--surface',
    flags.surfaceMode,
    '--autorun',
    'load_400_500',
    '--dist-dir',
    distDir,
    '--cache-dir',
    cacheDir,
    '--out-dir',
    flags.outDir,
    '--machine-tag',
    flags.machineTag,
    '--manifest-dir',
    manifestDir,
    ...(mediaRoot ? ['--media-root', mediaRoot] : []),
    '--cold-runs',
    String(flags.coldRuns),
    '--warm-runs',
    String(flags.warmRuns),
    flags.measureUncached ? '--measure-uncached-scrub' : '--skip-uncached-scrub',
    '--watchdog-secs',
    String(flags.watchdogSecs),
    '--stall-secs',
    String(flags.stallSecs),
  ];
  const logPath = path.join(
    flags.outDir,
    'logs',
    `load_400_500_${flags.machineTag}.log`,
  );
  await spawnDesktopWithWatchdog(bin, args, logPath, flags.externalTimeoutSecs);
}

async function runManual(flags) {
  ensureLayout(flags.outDir);
  const bin = resolveDesktopBinary();
  const distDir = resolveDistDir();
  const manifestDir = resolveManifestDir(flags);
  const mediaRoot = resolveMediaRoot(flags, manifestDir);
  const cacheDir = path.join(flags.outDir, 'stores', 'desktop_manual');
  fs.mkdirSync(cacheDir, { recursive: true });
  const args = [
    '--surface',
    flags.surfaceMode,
    '--autorun',
    'none',
    '--dist-dir',
    distDir,
    '--cache-dir',
    cacheDir,
    '--out-dir',
    flags.outDir,
    '--machine-tag',
    flags.machineTag,
    '--project',
    path.join(REPO_ROOT, 'fixtures/synthetic/exchange/mv_v0.project.json'),
    ...(manifestDir ? ['--manifest-dir', manifestDir] : []),
    ...(mediaRoot ? ['--media-root', mediaRoot] : []),
  ];
  console.log(`[u07 manual] starting interactive host:\n  ${bin} ${args.join(' ')}`);
  const child = spawn(bin, args, { cwd: REPO_ROOT, stdio: 'inherit', env: process.env });
  await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`manual session exited code=${code}`));
    });
  });
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export function runSummarize(flags) {
  ensureLayout(flags.outDir);
  const tag = flags.machineTag;
  const profile = readJsonIfExists(
    path.join(flags.outDir, 'env', `machine_profile_${tag}.json`),
  );
  const coreParity = readJsonIfExists(
    path.join(flags.outDir, 'raw', 'core_parity_ux20.json'),
  );
  const uiParity = readJsonIfExists(
    path.join(flags.outDir, 'summary', `parity_ux20_${tag}.json`),
  );
  const loadSummary = readJsonIfExists(
    path.join(flags.outDir, 'summary', `load_400_500_${tag}.json`),
  );
  const humanPkg = readJsonIfExists(
    path.join(flags.outDir, 'summary', 'human_check_package.json'),
  );

  const summary = {
    schema: 'montacut.u07.run_summary.v1',
    machine_tag: tag,
    generated_at_utc: new Date().toISOString(),
    machine_profile: profile,
    parity_ux20_ok: Boolean(coreParity?.ok && uiParity?.core_parity_ok),
    core_parity_cases: coreParity?.cases?.length ?? 0,
    ui_parity: uiParity,
    load_400_500: loadSummary,
    human_checks_status: humanPkg?.overall_status ?? 'PENDING_HUMAN_CHECK',
    human_check_package: humanPkg,
  };

  const jsonOut = path.join(flags.outDir, 'summary', `u07_summary_${tag}.json`);
  fs.writeFileSync(jsonOut, JSON.stringify(summary, null, 2));

  const mdLines = [
    `# Montacut U07b Run Summary (${tag})`,
    '',
    `- generated_at_utc: \`${summary.generated_at_utc}\``,
    `- machine_tag: \`${tag}\` (${profile?.hw_model ?? 'unknown'}, ${profile?.macos_product_version ?? 'unknown'})`,
    `- parity_ux20_ok: \`${summary.parity_ux20_ok}\` (cases=${summary.core_parity_cases})`,
    `- load_passes_recorded: \`${loadSummary?.passes?.length ?? 0}\``,
    `- human_checks_status: \`${summary.human_checks_status}\` (H-01~H-04 never auto-passed)`,
    '',
  ];
  const mdOut = path.join(flags.outDir, 'summary', `u07_summary_${tag}.md`);
  fs.writeFileSync(mdOut, mdLines.join('\n'));
  console.log(`[u07 summarize] wrote ${jsonOut} and ${mdOut}`);
  return summary;
}

async function main() {
  const { cmd, flags } = parseArgs(process.argv);
  if (cmd === 'prepare') {
    runPrepare(flags);
  } else if (cmd === 'parity' || cmd === 'ux' || cmd === 'smoke') {
    await runParity(flags);
  } else if (cmd === 'load') {
    await runLoad(flags);
  } else if (cmd === 'manual') {
    await runManual(flags);
  } else if (cmd === 'summarize') {
    runSummarize(flags);
  } else if (cmd === 'all') {
    runPrepare(flags);
    await runParity(flags);
    await runLoad(flags);
    runSummarize(flags);
  } else {
    throw new Error(`Unknown subcommand: ${cmd}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`[u07/run.mjs] ERROR: ${err.message}`);
    process.exit(1);
  });
}
