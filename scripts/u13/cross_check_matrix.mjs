#!/usr/bin/env node
/**
 * U13-P6 cross-compile matrix checker.
 *
 * Reads installed rustup targets (offline), runs `cargo check --locked --offline`
 * only for installed targets, and records everything else as
 * `TARGET_STD_NOT_INSTALLED (UNVERIFIED)` without touching the network.
 *
 * Compile success is NEVER runtime verification: the top-level invariant
 * `compile_only_not_runtime_verified` is always `true`.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TARGETS = [
  {
    id: 'aarch64-apple-darwin',
    os: 'macos',
    arch: 'aarch64',
    desktop_supported: true,
  },
  {
    id: 'x86_64-apple-darwin',
    os: 'macos',
    arch: 'x86_64',
    desktop_supported: true,
  },
  {
    id: 'x86_64-pc-windows-msvc',
    os: 'windows',
    arch: 'x86_64',
    desktop_supported: false,
  },
  {
    id: 'x86_64-unknown-linux-gnu',
    os: 'linux',
    arch: 'x86_64',
    desktop_supported: false,
  },
  {
    id: 'aarch64-unknown-linux-gnu',
    os: 'linux',
    arch: 'aarch64',
    desktop_supported: false,
  },
];

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..', '..');

export function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    root: DEFAULT_ROOT,
    outDir: null,
    skipCompile: false,
    json: false,
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--root' && i + 1 < args.length) opts.root = path.resolve(args[++i]);
    else if (a === '--out-dir' && i + 1 < args.length) opts.outDir = path.resolve(args[++i]);
    else if (a === '--skip-compile') opts.skipCompile = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') {
      opts.help = true;
    } else {
      throw new Error(`Unknown or incomplete argument: ${a}`);
    }
  }
  return opts;
}

export function defaultRunner(cmd, args, options = {}) {
  try {
    const stdout = execFileSync(cmd, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    });
    return { ok: true, stdout: stdout ?? '', stderr: '', status: 0 };
  } catch (err) {
    return {
      ok: false,
      stdout: typeof err.stdout === 'string' ? err.stdout : '',
      stderr: typeof err.stderr === 'string' ? err.stderr : String(err.message ?? err),
      status: typeof err.status === 'number' ? err.status : 1,
    };
  }
}

export function readInstalledTargets(run = defaultRunner) {
  const result = run('rustup', ['target', 'list', '--installed']);
  if (!result.ok) {
    return {
      installed: [],
      rustup_available: false,
      error: (result.stderr || result.stdout || 'rustup failed').trim().split('\n')[0],
    };
  }
  const installed = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .sort();
  return { installed, rustup_available: true, error: null };
}

function tail(text, maxLines = 8) {
  const lines = String(text ?? '')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  return lines.slice(-maxLines).join('\n');
}

function compileLabel(targetId) {
  if (targetId === 'x86_64-apple-darwin') {
    return 'COMPILE_CHECK_PASS (RUNTIME_UNVERIFIED_ON_X86_64)';
  }
  return 'COMPILE_CHECK_PASS (COMPILE_ONLY; RUNTIME_UNVERIFIED)';
}

export function checkTarget(target, options) {
  const { root, installed, run = defaultRunner, skipCompile = false } = options;
  const base = {
    target: target.id,
    os: target.os,
    arch: target.arch,
    desktop_supported: target.desktop_supported,
    runtime_verified: false,
  };

  if (!installed.includes(target.id)) {
    return {
      ...base,
      installed: false,
      compile_attempted: false,
      status: 'TARGET_STD_NOT_INSTALLED',
      label: 'TARGET_STD_NOT_INSTALLED (UNVERIFIED)',
      commands: [],
    };
  }

  if (skipCompile) {
    return {
      ...base,
      installed: true,
      compile_attempted: false,
      status: 'INSTALLED_COMPILE_SKIPPED',
      label: 'INSTALLED_COMPILE_SKIPPED (UNVERIFIED)',
      commands: [],
    };
  }

  const commands = [];
  const engineArgs = ['check', '--workspace', '--locked', '--offline', '--target', target.id];
  const engine = run('cargo', engineArgs, { cwd: path.join(root, 'engine') });
  commands.push({
    name: 'engine_workspace_check',
    cmd: 'cargo',
    args: engineArgs,
    cwd: 'engine',
    ok: engine.ok,
    status: engine.status,
  });

  if (!engine.ok) {
    return {
      ...base,
      installed: true,
      compile_attempted: true,
      status: 'COMPILE_CHECK_FAIL',
      label: 'COMPILE_CHECK_FAIL (UNVERIFIED)',
      commands,
      failure: {
        step: 'engine_workspace_check',
        stderr_tail: tail(engine.stderr || engine.stdout),
      },
    };
  }

  if (target.desktop_supported) {
    const desktopArgs = [
      'check',
      '--manifest-path',
      'desktop/Cargo.toml',
      '--locked',
      '--offline',
      '--target',
      target.id,
    ];
    const desktop = run('cargo', desktopArgs, { cwd: root });
    commands.push({
      name: 'desktop_check',
      cmd: 'cargo',
      args: desktopArgs,
      cwd: '.',
      ok: desktop.ok,
      status: desktop.status,
    });
    if (!desktop.ok) {
      return {
        ...base,
        installed: true,
        compile_attempted: true,
        status: 'COMPILE_CHECK_FAIL',
        label: 'COMPILE_CHECK_FAIL (UNVERIFIED)',
        commands,
        failure: {
          step: 'desktop_check',
          stderr_tail: tail(desktop.stderr || desktop.stdout),
        },
      };
    }
  }

  return {
    ...base,
    installed: true,
    compile_attempted: true,
    status: 'COMPILE_CHECK_PASS',
    label: compileLabel(target.id),
    commands,
  };
}

export function buildCrossCheckReport(options = {}) {
  const {
    root = DEFAULT_ROOT,
    run = defaultRunner,
    skipCompile = false,
    installedTargets = null,
  } = options;
  const rustupInfo = installedTargets
    ? { installed: [...installedTargets].sort(), rustup_available: true, error: null }
    : readInstalledTargets(run);

  const targets = TARGETS.map((target) =>
    checkTarget(target, {
      root,
      installed: rustupInfo.installed,
      run,
      skipCompile,
    }),
  );

  const summary = {
    targets: targets.length,
    compile_pass: targets.filter((t) => t.status === 'COMPILE_CHECK_PASS').length,
    compile_fail: targets.filter((t) => t.status === 'COMPILE_CHECK_FAIL').length,
    not_installed: targets.filter((t) => t.status === 'TARGET_STD_NOT_INSTALLED').length,
    compile_skipped: targets.filter((t) => t.status === 'INSTALLED_COMPILE_SKIPPED').length,
    runtime_verified: targets.filter((t) => t.runtime_verified).length,
  };

  return {
    schema_version: 1,
    unit: 'U13-P6',
    compile_only_not_runtime_verified: true,
    offline_only: true,
    host: { platform: process.platform, arch: process.arch },
    rustup: {
      available: rustupInfo.rustup_available,
      installed_targets: rustupInfo.installed,
      error: rustupInfo.error,
    },
    targets,
    summary,
  };
}

export function renderCrossCheckText(report) {
  const lines = [];
  lines.push('U13-P6 cross-compile matrix (offline; compile-only, NOT runtime verification)');
  lines.push(`host: ${report.host.platform}/${report.host.arch}`);
  lines.push(
    `rustup installed: ${
      report.rustup.installed_targets.length > 0
        ? report.rustup.installed_targets.join(', ')
        : '(none)'
    }`,
  );
  if (report.rustup.error) lines.push(`rustup error: ${report.rustup.error}`);
  lines.push('');
  for (const t of report.targets) {
    lines.push(`- ${t.target}: ${t.label}`);
  }
  lines.push('');
  lines.push(
    `summary: pass=${report.summary.compile_pass} fail=${report.summary.compile_fail} ` +
      `not_installed=${report.summary.not_installed} skipped=${report.summary.compile_skipped} ` +
      `runtime_verified=${report.summary.runtime_verified}`,
  );
  lines.push(`compile_only_not_runtime_verified=${report.compile_only_not_runtime_verified}`);
  return `${lines.join('\n')}\n`;
}

export function writeReport(report, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'cross_check_matrix.json');
  const txtPath = path.join(outDir, 'cross_check_matrix.txt');
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  fs.writeFileSync(txtPath, renderCrossCheckText(report), 'utf8');
  return { jsonPath, txtPath };
}

export function main(argv = process.argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(
      'usage: node scripts/u13/cross_check_matrix.mjs [--root DIR] [--out-dir DIR] [--skip-compile] [--json]\n',
    );
    return 0;
  }
  const report = buildCrossCheckReport({
    root: opts.root,
    skipCompile: opts.skipCompile,
  });
  const text = renderCrossCheckText(report);
  if (opts.outDir) {
    const written = writeReport(report, opts.outDir);
    process.stdout.write(`${text}json: ${written.jsonPath}\ntext: ${written.txtPath}\n`);
  } else if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(text);
  }
  return report.summary.compile_fail > 0 ? 1 : 0;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (err) {
    process.stderr.write(`cross_check_matrix: ${err.message}\n`);
    process.exitCode = 1;
  }
}
