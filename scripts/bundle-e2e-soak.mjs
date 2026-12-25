#!/usr/bin/env node
/**
 * bundle-e2e-soak: run the real-app 18/18 walkthrough 3 consecutive times
 * against the packaged Montacut.app only (no repo dist, no dev server, no retry).
 *
 * Any single failure marks the soak as FLAKY and exits non-zero.
 *
 * Usage:
 *   node scripts/bundle-e2e-soak.mjs [--runs 3] [--bundle <Montacut.app>] [--out <dir>]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const RUNS = Number(arg('--runs', '3'));
const BUNDLE = path.resolve(arg('--bundle', process.env.MONTACUT_BUNDLE || path.join(ROOT, 'dist/mac/Montacut.app')));
const OUT = path.resolve(arg('--out', process.env.MONTACUT_SOAK_OUT || path.join(ROOT, 'evidence/bundle-e2e-soak')));
const FIXTURE = path.join(ROOT, 'evidence/astra60-p95-followup/fixture');
const WALKTHROUGH = path.join(ROOT, 'scripts/bundle-e2e-walkthrough.mjs');
const BIN = path.join(BUNDLE, 'Contents/MacOS/montacut_desktop');
const DIST = path.join(BUNDLE, 'Contents/Resources/dist/web');
const ICON = path.join(BUNDLE, 'Contents/Resources/Montacut.icns');
const PLIST = path.join(BUNDLE, 'Contents/Info.plist');

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const listFiles = (dir, rel = '') => {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(dir, next));
    else if (entry.isFile()) out.push(next);
  }
  return out;
};
const git = (...gitArgs) => execFileSync('git', ['-C', ROOT, ...gitArgs], { encoding: 'utf8' }).trim();
const normalizeHome = (text) => text.replaceAll(process.env.HOME || '', '~');

for (const [label, file] of [
  ['bundle binary', BIN],
  ['bundle Info.plist', PLIST],
  ['bundle icon', ICON],
  ['bundle dist/web/index.html', path.join(DIST, 'index.html')],
  ['walkthrough script', WALKTHROUGH],
]) {
  if (!fs.existsSync(file)) {
    console.error(`bundle-e2e-soak: missing ${label}: ${file}`);
    process.exit(2);
  }
}

fs.mkdirSync(OUT, { recursive: true });
const webAssets = listFiles(DIST).map((rel) => ({
  path: rel,
  bytes: fs.statSync(path.join(DIST, rel)).size,
  sha256: sha256(path.join(DIST, rel)),
}));
const bundleInfo = {
  appPath: BUNDLE,
  binaryPath: BIN,
  binarySha256: sha256(BIN),
  infoPlistSha256: sha256(PLIST),
  iconPath: ICON,
  iconSha256: sha256(ICON),
  distWebDir: DIST,
  containsIndexHtml: fs.existsSync(path.join(DIST, 'index.html')),
  distIndexSha256: sha256(path.join(DIST, 'index.html')),
  webAssets,
  bundleOnlyLaunch: true,
  serverCwd: 'per-run cwd outside repo',
  devServerUsed: false,
  distDirOverrideUsed: false,
};
const candidate = {
  gitCommit: git('rev-parse', 'HEAD'),
  gitSubject: git('log', '-1', '--format=%s'),
  branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
  remoteMain: git('ls-remote', 'https://github.com/pixelwide/montacut.git', 'refs/heads/main').split(/\s+/)[0],
  dirty: git('status', '--porcelain').length > 0,
};

const runs = [];
for (let i = 1; i <= RUNS; i += 1) {
  const runDir = path.join(OUT, `run-${i}`);
  fs.rmSync(runDir, { recursive: true, force: true });
  fs.mkdirSync(runDir, { recursive: true });
  const logPath = path.join(runDir, 'run.log');
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const child = spawnSync(process.execPath, [WALKTHROUGH], {
    cwd: runDir,
    env: {
      ...process.env,
      MONTACUT_BUNDLE: BUNDLE,
      MONTACUT_BIN: BIN,
      MONTACUT_DIST_DIR: DIST,
      MONTACUT_SOAK_BUNDLE_ONLY: '1',
      MONTACUT_WALKTHROUGH_OUT: runDir,
      MONTACUT_WALKTHROUGH_FIXTURE: FIXTURE,
    },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 15 * 60 * 1000,
  });
  const durationMs = Date.now() - t0;
  const finishedAt = new Date().toISOString();
  const log = `${child.stdout || ''}${child.stderr || ''}${child.error ? `\nSPAWN_ERROR: ${child.error.message}\n` : ''}`;
  fs.writeFileSync(logPath, normalizeHome(log));
  const verificationPath = path.join(runDir, 'verification.json');
  let verification = null;
  if (fs.existsSync(verificationPath)) {
    verification = JSON.parse(fs.readFileSync(verificationPath, 'utf8'));
  }
  const checks = verification?.checks || {};
  const passed = Object.values(checks).filter(Boolean).length;
  const total = Object.keys(checks).length;
  const allPass = child.status === 0 && Boolean(verification?.summary?.allPass) && passed === total && total === 18;
  const finalExport = verification?.steps?.finalExport || null;
  const run = {
    run: i,
    status: allPass ? 'PASS' : 'FAIL',
    attempts: 1,
    retries: 0,
    exitCode: child.status,
    signal: child.signal || null,
    startedAt,
    finishedAt,
    durationMs,
    verificationPath: normalizeHome(verificationPath),
    logPath: normalizeHome(logPath),
    checksPassed: passed,
    checksTotal: total,
    allPass,
    stepTimings: verification?.stepTimings || [],
    totalDurationMs: verification?.totalDurationMs ?? durationMs,
    multiMouse: verification?.steps?.multiMouse || null,
    finalMp4: finalExport
      ? {
          path: finalExport.evidenceCopy || finalExport.path,
          exists: Boolean(finalExport.exists),
          size: finalExport.size,
          sha256: finalExport.sha256,
          evidenceCopySha256: finalExport.evidenceCopySha256,
          ffprobe: finalExport.ffprobe || null,
          summary: finalExport.summary || null,
        }
      : null,
  };
  runs.push(run);
  console.log(`RUN ${i}/${RUNS}: ${run.status} checks=${passed}/${total} durationMs=${durationMs}${allPass ? '' : ` exit=${child.status}`}`);
}

const completedRuns = runs.length;
const consecutivePasses = runs.findIndex((r) => !r.allPass) === -1 ? runs.length : runs.findIndex((r) => !r.allPass);
const allPass = runs.length === RUNS && runs.every((r) => r.allPass);
const report = {
  generatedAt: new Date().toISOString(),
  scope: 'bundle-e2e-soak: packaged Montacut.app only, real-app 18/18 walkthrough x3 consecutive, zero retries',
  status: allPass ? 'PASS' : 'FLAKY',
  gate: {
    requiredRuns: RUNS,
    completedRuns,
    retries: 0,
    consecutivePasses,
    allPass,
    flaky: !allPass,
    blockReason: allPass ? null : `FLAKY: run ${runs.find((r) => !r.allPass)?.run ?? '?'} failed`,
  },
  candidate,
  bundle: bundleInfo,
  runs,
  firstRun: runs[0] || null,
};
fs.writeFileSync(path.join(OUT, 'report.json'), normalizeHome(JSON.stringify(report, null, 2)));
fs.writeFileSync(
  path.join(OUT, 'first-run.json'),
  normalizeHome(JSON.stringify({
    generatedAt: report.generatedAt,
    status: report.firstRun?.status || 'FAIL',
    attempts: report.firstRun?.attempts ?? 0,
    retries: 0,
    candidate,
    bundle: bundleInfo,
    firstRun: report.firstRun,
  }, null, 2)),
);
console.log(JSON.stringify({
  status: report.status,
  gate: report.gate,
  candidate: report.candidate.gitCommit,
  binarySha256: report.bundle.binarySha256,
  distIndexSha256: report.bundle.distIndexSha256,
  runs: report.runs.map((r) => ({
    run: r.run,
    status: r.status,
    checks: `${r.checksPassed}/${r.checksTotal}`,
    durationMs: r.durationMs,
    mp4Sha256: r.finalMp4?.sha256 ?? null,
  })),
}, null, 2));
process.exit(allPass ? 0 : 1);
