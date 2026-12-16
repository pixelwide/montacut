import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  TARGETS,
  buildCrossCheckReport,
  parseArgs,
  renderCrossCheckText,
  writeReport,
} from './cross_check_matrix.mjs';

test('target list is the fixed 5-target matrix from spec §3.6', () => {
  assert.deepEqual(
    TARGETS.map((t) => t.id),
    [
      'aarch64-apple-darwin',
      'x86_64-apple-darwin',
      'x86_64-pc-windows-msvc',
      'x86_64-unknown-linux-gnu',
      'aarch64-unknown-linux-gnu',
    ],
  );
});

test('installed darwin target compiles engine+desktop; missing targets are UNVERIFIED', () => {
  const calls = [];
  const run = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, cwd: opts.cwd });
    return { ok: true, stdout: '', stderr: '', status: 0 };
  };
  const report = buildCrossCheckReport({
    root: '/repo',
    run,
    installedTargets: ['aarch64-apple-darwin'],
  });

  assert.equal(report.compile_only_not_runtime_verified, true);
  assert.equal(report.summary.targets, 5);
  assert.equal(report.summary.compile_pass, 1);
  assert.equal(report.summary.compile_fail, 0);
  assert.equal(report.summary.not_installed, 4);
  assert.equal(report.summary.runtime_verified, 0);

  const arm = report.targets.find((t) => t.target === 'aarch64-apple-darwin');
  assert.equal(arm.status, 'COMPILE_CHECK_PASS');
  assert.match(arm.label, /RUNTIME_UNVERIFIED/);
  assert.equal(arm.runtime_verified, false);
  assert.equal(arm.commands.length, 2);
  assert.deepEqual(arm.commands[0].args, [
    'check',
    '--workspace',
    '--locked',
    '--offline',
    '--target',
    'aarch64-apple-darwin',
  ]);
  assert.deepEqual(arm.commands[1].args, [
    'check',
    '--manifest-path',
    'desktop/Cargo.toml',
    '--locked',
    '--offline',
    '--target',
    'aarch64-apple-darwin',
  ]);

  const win = report.targets.find((t) => t.target === 'x86_64-pc-windows-msvc');
  assert.equal(win.label, 'TARGET_STD_NOT_INSTALLED (UNVERIFIED)');
  assert.equal(win.compile_attempted, false);

  const cargoCalls = calls.filter((c) => c.cmd === 'cargo');
  assert.equal(cargoCalls.length, 2);
  assert.equal(cargoCalls[0].cwd, path.join('/repo', 'engine'));
  assert.equal(cargoCalls[1].cwd, '/repo');
});

test('installed non-macOS target compiles engine only (no desktop check)', () => {
  const calls = [];
  const run = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, cwd: opts.cwd });
    return { ok: true, stdout: '', stderr: '', status: 0 };
  };
  const report = buildCrossCheckReport({
    root: '/repo',
    run,
    installedTargets: ['x86_64-pc-windows-msvc'],
  });
  const win = report.targets.find((t) => t.target === 'x86_64-pc-windows-msvc');
  assert.equal(win.status, 'COMPILE_CHECK_PASS');
  assert.equal(win.commands.length, 1);
  assert.equal(calls.filter((c) => c.cmd === 'cargo').length, 1);
  assert.equal(calls.some((c) => c.args.includes('desktop/Cargo.toml')), false);
});

test('x86_64-apple-darwin uses the spec literal runtime-unverified label', () => {
  const run = () => ({ ok: true, stdout: '', stderr: '', status: 0 });
  const report = buildCrossCheckReport({
    root: '/repo',
    run,
    installedTargets: ['x86_64-apple-darwin'],
  });
  const x64 = report.targets.find((t) => t.target === 'x86_64-apple-darwin');
  assert.equal(x64.label, 'COMPILE_CHECK_PASS (RUNTIME_UNVERIFIED_ON_X86_64)');
});

test('compile failure is reported and counted', () => {
  const run = (cmd, args) => {
    if (args.includes('desktop/Cargo.toml')) {
      return { ok: false, stdout: '', stderr: 'desktop build failed\n', status: 101 };
    }
    return { ok: true, stdout: '', stderr: '', status: 0 };
  };
  const report = buildCrossCheckReport({
    root: '/repo',
    run,
    installedTargets: ['aarch64-apple-darwin'],
  });
  const arm = report.targets.find((t) => t.target === 'aarch64-apple-darwin');
  assert.equal(arm.status, 'COMPILE_CHECK_FAIL');
  assert.equal(arm.label, 'COMPILE_CHECK_FAIL (UNVERIFIED)');
  assert.match(arm.failure.stderr_tail, /desktop build failed/);
  assert.equal(report.summary.compile_fail, 1);
});

test('skipCompile marks installed targets as skipped, not pass', () => {
  const run = () => ({ ok: true, stdout: '', stderr: '', status: 0 });
  const report = buildCrossCheckReport({
    root: '/repo',
    run,
    installedTargets: ['aarch64-apple-darwin'],
    skipCompile: true,
  });
  const arm = report.targets.find((t) => t.target === 'aarch64-apple-darwin');
  assert.equal(arm.status, 'INSTALLED_COMPILE_SKIPPED');
  assert.equal(arm.label, 'INSTALLED_COMPILE_SKIPPED (UNVERIFIED)');
  assert.equal(report.summary.compile_pass, 0);
  assert.equal(report.summary.compile_skipped, 1);
});

test('rustup unavailable yields honest not-installed UNVERIFIED report', () => {
  const run = () => ({ ok: false, stdout: '', stderr: 'rustup not found', status: 127 });
  const report = buildCrossCheckReport({ root: '/repo', run });
  assert.equal(report.rustup.available, false);
  assert.match(report.rustup.error, /rustup not found/);
  assert.equal(report.summary.not_installed, 5);
  assert.equal(report.compile_only_not_runtime_verified, true);
});

test('writeReport emits JSON and text files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'u13-cross-'));
  const run = () => ({ ok: true, stdout: '', stderr: '', status: 0 });
  const report = buildCrossCheckReport({
    root: '/repo',
    run,
    installedTargets: [],
  });
  const text = renderCrossCheckText(report);
  assert.match(text, /compile-only, NOT runtime verification/);
  const written = writeReport(report, tmp);
  assert.ok(fs.existsSync(written.jsonPath));
  assert.ok(fs.existsSync(written.txtPath));
  const parsed = JSON.parse(fs.readFileSync(written.jsonPath, 'utf8'));
  assert.equal(parsed.compile_only_not_runtime_verified, true);
  assert.equal(parsed.targets.length, 5);
  assert.match(fs.readFileSync(written.txtPath, 'utf8'), /TARGET_STD_NOT_INSTALLED \(UNVERIFIED\)/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('parseArgs supports out-dir, skip-compile and json', () => {
  const opts = parseArgs(['node', 'x', '--out-dir', '/tmp/out', '--skip-compile', '--json']);
  assert.equal(opts.outDir, '/tmp/out');
  assert.equal(opts.skipCompile, true);
  assert.equal(opts.json, true);
});
