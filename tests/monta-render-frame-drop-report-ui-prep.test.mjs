import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION, DEFAULT_CONFIG, OPERATIONS,
  FrameReportError, buildFrameDropReport, serializeReport, parseReport,
  assertReport, describeOperations, applyRecipe,
} from '../src/modules/monta-render-frame-drop-report-ui-prep.mjs';

const framesOf = (list) => list.map(([frame, timestampMs]) => ({ frame, timestampMs }));
const seq = (count, step = 1000 / 30) =>
  Array.from({ length: count }, (_, frame) => ({ frame, timestampMs: Number((frame * step).toFixed(3)) }));
const code = (fn, expected) => assert.throws(fn, (e) => e instanceof FrameReportError && e.code === expected);

test('정상 시퀀스는 이슈 없이 ok', () => {
  const report = buildFrameDropReport({ frames: seq(5) });
  assert.equal(report.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(report.segments, []);
  assert.equal(report.decision, 'ok');
  assert.equal(report.rerenderRecommended, false);
  assert.equal(report.summary.missingFrames, 0);
  assert.equal(report.summary.duplicateFrames, 0);
  assert.equal(report.summary.reversalCount, 0);
  assert.equal(report.maxFrame, 4);
  assert.ok(Object.isFrozen(report));
  assert.ok(Object.isFrozen(report.segments));
});

test('누락 프레임을 구간으로 병합하고 심각도를 분류한다', () => {
  const warn = buildFrameDropReport({ frames: framesOf([[0, 0], [1, 33], [4, 133], [5, 166]]) });
  assert.deepEqual(
    warn.segments.map((s) => [s.kind, s.startFrame, s.endFrame, s.frameCount, s.severity]),
    [['missing', 2, 3, 2, 'warning']],
  );
  assert.equal(warn.decision, 'review');
  assert.equal(warn.rerenderRecommended, false);
  const crit = buildFrameDropReport({ frames: framesOf([[0, 0], [4, 133]]) });
  assert.equal(crit.segments[0].frameCount, 3);
  assert.equal(crit.segments[0].severity, 'critical');
  assert.equal(crit.decision, 'rerender');
  assert.equal(crit.rerenderRecommended, true);
  assert.equal(crit.summary.missingFrames, 3);
  const lead = buildFrameDropReport({ frames: framesOf([[2, 66], [3, 100]]) });
  assert.deepEqual([lead.segments[0].startFrame, lead.segments[0].endFrame], [0, 1]);
});

test('중복 프레임을 구간으로 병합하고 임계치로 심각도를 정한다', () => {
  const frames = framesOf([[0, 0], [1, 33], [1, 33], [2, 66], [2, 66], [3, 100]]);
  const report = buildFrameDropReport({ frames });
  assert.deepEqual(
    report.segments.map((s) => [s.kind, s.startFrame, s.endFrame, s.extraCount, s.severity]),
    [['duplicate', 1, 2, 2, 'warning']],
  );
  assert.equal(report.summary.duplicateFrames, 2);
  assert.equal(report.decision, 'review');
  const heavy = buildFrameDropReport({
    frames: framesOf([[0, 0], [0, 0], [0, 0], [0, 0]]),
    criticalDuplicateFrames: 3,
  });
  assert.equal(heavy.segments[0].extraCount, 3);
  assert.equal(heavy.segments[0].severity, 'critical');
  assert.equal(heavy.decision, 'rerender');
});

test('허용 오차 안의 지터는 무시하고 역전만 병합해 critical로 본다', () => {
  const jitter = buildFrameDropReport({
    frames: framesOf([[0, 0], [1, 33], [2, 32.5], [3, 66]]),
    toleranceMs: 1,
  });
  assert.deepEqual(jitter.segments, []);
  assert.equal(jitter.decision, 'ok');
  const rev = buildFrameDropReport({
    frames: framesOf([[0, 0], [1, 100], [2, 50], [3, 10], [4, 150]]),
    toleranceMs: 1,
  });
  assert.equal(rev.segments.length, 1);
  const s = rev.segments[0];
  assert.deepEqual(
    [s.kind, s.startIndex, s.endIndex, s.startFrame, s.endFrame, s.severity],
    ['reversal', 1, 3, 1, 3, 'critical'],
  );
  assert.equal(s.maxDropMs, 50);
  assert.equal(rev.summary.reversalCount, 1);
  assert.equal(rev.decision, 'rerender');
});

test('빈 시퀀스와 복합 이슈를 처리한다', () => {
  const empty = buildFrameDropReport({ frames: [] });
  assert.equal(empty.frameCount, 0);
  assert.equal(empty.maxFrame, null);
  assert.equal(empty.decision, 'ok');
  const mixed = buildFrameDropReport({
    frames: framesOf([[0, 0], [0, 0], [2, 66], [1, 50], [3, 100]]),
    toleranceMs: 0,
  });
  assert.deepEqual(mixed.segments.map((s) => s.kind), ['duplicate', 'reversal']);
  assert.equal(mixed.decision, 'rerender');
});

test('잘못된 입력과 설정을 거부한다', () => {
  code(() => buildFrameDropReport(null), 'INVALID_INPUT');
  code(() => buildFrameDropReport({ frames: 'x' }), 'INVALID_FRAMES');
  code(() => buildFrameDropReport({ frames: [{}] }), 'INVALID_FRAME');
  code(() => buildFrameDropReport({ frames: [{ frame: -1, timestampMs: 0 }] }), 'INVALID_FRAME');
  code(() => buildFrameDropReport({ frames: [{ frame: 0, timestampMs: -1 }] }), 'INVALID_TIMESTAMP');
  code(() => buildFrameDropReport({ frames: [{ frame: 0, timestampMs: NaN }] }), 'INVALID_TIMESTAMP');
  code(() => buildFrameDropReport({ frames: [], fps: 0 }), 'INVALID_CONFIG');
  code(() => buildFrameDropReport({ frames: [], fps: '30' }), 'INVALID_CONFIG');
  code(() => buildFrameDropReport({ frames: [], toleranceMs: -1 }), 'INVALID_CONFIG');
  code(() => buildFrameDropReport({ frames: [], toleranceMs: NaN }), 'INVALID_CONFIG');
  code(() => buildFrameDropReport({ frames: [], criticalMissingFrames: 0 }), 'INVALID_CONFIG');
  assert.equal(DEFAULT_CONFIG.fps, 30);
});

test('리포트 직렬화 왕복과 손상된 JSON 거부', () => {
  const report = buildFrameDropReport({ frames: framesOf([[0, 0], [2, 66]]) });
  const json = serializeReport(report);
  const back = parseReport(json);
  assert.deepEqual(back, report);
  assert.equal(assertReport(back), back);
  code(() => parseReport('{bad'), 'INVALID_JSON');
  code(() => parseReport('{}'), 'INVALID_REPORT');
  code(() => parseReport(JSON.stringify({ ...report, schemaVersion: 99 })), 'INVALID_REPORT');
  code(() => parseReport(JSON.stringify({ ...report, decision: 'nope' })), 'INVALID_REPORT');
  code(() => parseReport(JSON.stringify({ ...report, segments: [{ kind: 'weird' }] })), 'INVALID_REPORT');
  code(() => serializeReport({}), 'INVALID_REPORT');
});

test('AI API·레시피로 검사·직렬화·복원을 같은 연산으로 지시한다', () => {
  const ops = describeOperations();
  assert.deepEqual(Object.keys(ops).sort(), Object.keys(OPERATIONS).sort());
  assert.ok(ops.inspect.params.includes('frames'));
  const json = applyRecipe(null, [{ op: 'inspect', frames: seq(4), fps: 30 }, { op: 'serialize' }]);
  assert.equal(typeof json, 'string');
  const parsed = applyRecipe(null, [{ op: 'parse', json }]);
  assert.deepEqual(parsed, buildFrameDropReport({ frames: seq(4) }));
  assert.equal(applyRecipe(parsed, [{ op: 'reset' }]), null);
  code(() => applyRecipe(null, 'inspect'), 'INVALID_RECIPE');
  code(() => applyRecipe(null, [null]), 'INVALID_RECIPE');
  code(() => applyRecipe(null, [{ op: 'explode' }]), 'UNKNOWN_OP');
});
