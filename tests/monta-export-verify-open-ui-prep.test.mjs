import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyExportFile, planOpenActions, buildVerifyOpenReport, serializeReport, deserializeReport, summarizeReport,
  runVerifyOpenOperation, listPlatforms, PLATFORMS, PLATFORM_ORDER, OPERATION_TYPES, STATUS_LABELS } from '../src/modules/monta-export-verify-open-ui-prep.mjs';
const path = '/out/final.mp4';
const expected = { sizeBytes: 1000, durationSec: 10 };
const okActual = { exists: true, sizeBytes: 1000, durationSec: 10 };
const byId = (checks) => Object.fromEntries(checks.map((c) => [c.id, c]));
test('all checks ok -> status ok', () => {
  const r = verifyExportFile({ outputPath: path, actual: okActual, expected });
  assert.equal(r.status, 'ok');
  assert.equal(r.statusLabel, STATUS_LABELS.ok);
  assert.equal(r.checks.length, 3);
  assert.ok(r.checks.every((c) => c.status === 'ok'));
});
test('missing file -> fail with unavailable checks', () => {
  const r = verifyExportFile({ outputPath: path, actual: { exists: false }, expected });
  assert.equal(r.status, 'fail');
  const c = byId(r.checks);
  assert.equal(c.exists.status, 'fail');
  assert.equal(c.size.status, 'warn');
  assert.equal(c.duration.status, 'warn');
});
test('size within tolerance -> warn, beyond -> fail', () => {
  const warn = verifyExportFile({ outputPath: path, actual: { ...okActual, sizeBytes: 1050 }, expected });
  assert.equal(byId(warn.checks).size.status, 'warn');
  assert.equal(warn.status, 'warn');
  const bad = verifyExportFile({ outputPath: path, actual: { ...okActual, sizeBytes: 1500 }, expected });
  assert.equal(byId(bad.checks).size.status, 'fail');
  assert.equal(bad.status, 'fail');
});
test('zero-byte and unreadable values', () => {
  assert.equal(byId(verifyExportFile({ outputPath: path, actual: { ...okActual, sizeBytes: 0 }, expected }).checks).size.status, 'fail');
  const unknown = verifyExportFile({ outputPath: path, actual: { exists: true, sizeBytes: null, durationSec: null }, expected });
  assert.equal(byId(unknown.checks).size.status, 'warn');
  assert.equal(byId(unknown.checks).duration.status, 'warn');
  assert.equal(unknown.status, 'warn');
});
test('duration ok / warn / fail boundaries', () => {
  const at = (d) => byId(verifyExportFile({ outputPath: path, actual: { ...okActual, durationSec: d }, expected }).checks).duration.status;
  assert.equal(at(10.4), 'ok');
  assert.equal(at(10.9), 'warn');
  assert.equal(at(12), 'fail');
});
test('invalid inputs are rejected', () => {
  assert.throws(() => verifyExportFile({ outputPath: '', actual: okActual }), TypeError);
  assert.throws(() => verifyExportFile({ outputPath: path, actual: { exists: 'yes' } }), TypeError);
  assert.throws(() => verifyExportFile({ outputPath: path, actual: { exists: true, sizeBytes: -1 } }), TypeError);
  assert.throws(() => verifyExportFile({ outputPath: path, actual: okActual, expected: { sizeBytes: 0 } }), TypeError);
  assert.throws(() => verifyExportFile({ outputPath: path, actual: okActual, expected: { durationToleranceSec: -1 } }), TypeError);
  assert.throws(() => verifyExportFile({ outputPath: path, actual: { exists: true, durationSec: NaN } }), TypeError);
});
test('platforms list is mac first', () => {
  const list = listPlatforms();
  assert.deepEqual(list.map((p) => p.id), ['darwin', 'win32', 'linux']);
  assert.equal(list[0].primary, true);
  assert.equal(list.filter((p) => p.primary).length, 1);
  assert.deepEqual(PLATFORM_ORDER, Object.keys(PLATFORMS));
});
test('open plan defaults to mac and builds commands', () => {
  const v = verifyExportFile({ outputPath: path, actual: okActual, expected });
  const plan = planOpenActions(v);
  assert.equal(plan.platform, 'darwin');
  const a = Object.fromEntries(plan.actions.map((x) => [x.id, x]));
  assert.equal(a.openFolder.available, true);
  assert.equal(a.openFolder.command, 'open');
  assert.deepEqual(a.openFolder.args, ['-R', path]);
  assert.equal(a.play.command, 'open');
  assert.deepEqual(a.play.args, [path]);
  assert.equal(a.copyPath.command, 'pbcopy');
  assert.equal(a.copyPath.stdin, path);
  assert.deepEqual(plan.actions.map((x) => x.id), ['openFolder', 'play', 'copyPath']);
});
test('win/linux plans keep platform commands separated', () => {
  const v = verifyExportFile({ outputPath: path, actual: okActual, expected });
  const win = planOpenActions(v, { platform: 'win32' });
  const wa = Object.fromEntries(win.actions.map((x) => [x.id, x]));
  assert.deepEqual(wa.openFolder.args, [`/select,${path}`]);
  assert.equal(wa.copyPath.command, 'clip');
  const lin = planOpenActions(v, { platform: 'linux' });
  const la = Object.fromEntries(lin.actions.map((x) => [x.id, x]));
  assert.deepEqual(la.openFolder.args, ['/out']);
  assert.equal(la.play.command, 'xdg-open');
  assert.equal(la.copyPath.command, 'xclip');
});
test('availability follows verification and playable flag', () => {
  const missing = verifyExportFile({ outputPath: path, actual: { exists: false }, expected });
  const m = Object.fromEntries(planOpenActions(missing).actions.map((x) => [x.id, x]));
  assert.equal(m.openFolder.available, false);
  assert.equal(m.openFolder.reason, '파일 없음');
  assert.equal(m.play.available, false);
  assert.equal(m.copyPath.available, true);
  const v = verifyExportFile({ outputPath: path, actual: okActual, expected });
  const noPlay = Object.fromEntries(planOpenActions(v, { playable: false }).actions.map((x) => [x.id, x]));
  assert.equal(noPlay.play.available, false);
  assert.equal(noPlay.play.reason, '재생 불가 형식');
  assert.equal(noPlay.openFolder.available, true);
});
test('unknown platform and bad verification are rejected', () => {
  const v = verifyExportFile({ outputPath: path, actual: okActual, expected });
  assert.throws(() => planOpenActions(v, { platform: 'beos' }), TypeError);
  assert.throws(() => planOpenActions({ outputPath: path }), TypeError);
  assert.throws(() => buildVerifyOpenReport({ outputPath: path, actual: okActual, expected, platform: 'beos' }), TypeError);
});
test('report serialization round-trips exactly', () => {
  const report = buildVerifyOpenReport({ outputPath: path, actual: okActual, expected, platform: 'darwin' });
  const text = serializeReport(report);
  assert.equal(typeof text, 'string');
  assert.deepEqual(deserializeReport(text), report);
  assert.deepEqual(deserializeReport(serializeReport(report)), report);
});
test('deserialization rejects invalid input', () => {
  const report = buildVerifyOpenReport({ outputPath: path, actual: okActual, expected });
  const text = serializeReport(report);
  assert.throws(() => deserializeReport('not json'), TypeError);
  assert.throws(() => deserializeReport(123), TypeError);
  assert.throws(() => deserializeReport(JSON.stringify({ ...report, version: 2 })), TypeError);
  assert.throws(() => deserializeReport(JSON.stringify({ ...report, platform: 'beos' })), TypeError);
  assert.throws(() => deserializeReport(JSON.stringify({ ...report, verification: { ...report.verification, status: 'weird' } })), TypeError);
  assert.throws(() => deserializeReport(JSON.stringify({ ...report, plan: { ...report.plan, actions: [{ id: 'x' }] } })), TypeError);
  assert.throws(() => deserializeReport(JSON.stringify({ ...report, verification: { ...report.verification, checks: [{}] } })), TypeError);
});
test('summarize and operation dispatch mirror direct calls', () => {
  const report = buildVerifyOpenReport({ outputPath: path, actual: { exists: false }, expected });
  assert.deepEqual(summarizeReport(report), {
    status: 'fail', statusLabel: STATUS_LABELS.fail, platform: 'darwin',
    canOpenFolder: false, canPlay: false, canCopyPath: true,
  });
  assert.deepEqual(runVerifyOpenOperation(report, { type: 'summarize' }), summarizeReport(report));
  assert.equal(runVerifyOpenOperation(report, { type: 'serialize' }), serializeReport(report));
  assert.deepEqual(runVerifyOpenOperation(null, { type: 'deserialize', text: serializeReport(report) }), report);
  const reverified = runVerifyOpenOperation(report, { type: 'verify', actual: okActual, expected });
  assert.equal(reverified.verification.status, 'ok');
  assert.equal(reverified.platform, 'darwin');
  const replanned = runVerifyOpenOperation(report, { type: 'plan', platform: 'win32', actual: okActual, expected });
  assert.equal(replanned.platform, 'win32');
  assert.equal(replanned.plan.actions.find((a) => a.id === 'openFolder').command, 'explorer');
  assert.throws(() => runVerifyOpenOperation(report, { type: 'nope' }), TypeError);
  assert.deepEqual(OPERATION_TYPES, ['verify', 'plan', 'serialize', 'deserialize', 'summarize']);
});
