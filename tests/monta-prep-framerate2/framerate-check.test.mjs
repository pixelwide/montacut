import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeConversion,
  parseFps,
  parsePattern,
  CONVERSIONS,
  PATTERN_PRESETS,
} from '../../src/modules/monta-prep-framerate2/scripts/framerate/framerate-check.mjs';

const codes = (r) => r.reasonCodes;
const has = (r, code) => r.issues.some((i) => i.code === code);
const sev = (r, code) => r.issues.find((i) => i.code === code)?.severity;

test('parseFps: NTSC rates normalize to exact rationals', () => {
  assert.deepEqual(parseFps(23.976), { num: 24000, den: 1001, value: 24000 / 1001 });
  assert.deepEqual(parseFps(29.97), { num: 30000, den: 1001, value: 30000 / 1001 });
  assert.deepEqual(parseFps(59.94), { num: 60000, den: 1001, value: 60000 / 1001 });
  assert.deepEqual(parseFps('23.98'), { num: 24000, den: 1001, value: 24000 / 1001 });
  assert.deepEqual(parseFps('24000/1001'), { num: 24000, den: 1001, value: 24000 / 1001 });
});

test('parseFps: integer and arbitrary decimal rates', () => {
  assert.deepEqual(parseFps(24), { num: 24, den: 1, value: 24 });
  assert.deepEqual(parseFps('25'), { num: 25, den: 1, value: 25 });
  assert.deepEqual(parseFps(27.5), { num: 55, den: 2, value: 27.5 });
});

test('parseFps: invalid values throw INVALID_FPS', () => {
  for (const bad of [0, -24, NaN, Infinity, 'abc', '24/0', '', null]) {
    assert.throws(() => parseFps(bad), (e) => e.code === 'INVALID_FPS', `bad=${String(bad)}`);
  }
});

test('parsePattern: presets, custom strings, arrays', () => {
  assert.deepEqual(parsePattern('1:1:1:2').counts, [1, 1, 1, 2]);
  assert.deepEqual(parsePattern('2:3').counts, [2, 3]);
  assert.deepEqual(parsePattern('1:2:2').counts, [1, 2, 2]);
  assert.deepEqual(parsePattern([2, 2, 1]).counts, [2, 2, 1]);
  assert.equal(parsePattern(null), null);
  assert.ok(PATTERN_PRESETS['2:2:2:4']);
  assert.ok(CONVERSIONS.includes('pulldown'));
});

test('parsePattern: invalid patterns throw INVALID_PATTERN', () => {
  for (const bad of ['a:b', [1, -1], [0, 0], [], [1.5, 2], {}]) {
    assert.throws(() => parsePattern(bad), (e) => e.code === 'INVALID_PATTERN', `bad=${JSON.stringify(bad)}`);
  }
});

test('pulldown 23.976 -> 29.97 with classic 2:3 frame cadence [1,1,1,2]', () => {
  const r = analyzeConversion({
    sourceFps: 23.976,
    timelineFps: 29.97,
    conversion: 'pulldown',
    pattern: '1:1:1:2',
    durationSeconds: 1,
  });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'ok');
  assert.equal(r.frames.sourceFrameCount, 24);
  assert.equal(r.frames.outputFrameCount, 30);
  assert.equal(r.stats.cadence.matched, true);
  assert.equal(r.stats.cadence.matchedOffset, 0);
  assert.equal(r.stats.duplicateOutputFrames, 6);
  assert.equal(r.stats.judder.risk, 'low');
  assert.equal(has(r, 'PULLDOWN_RATIO_MISMATCH'), false);
  assert.equal(has(r, 'CADENCE_MISMATCH'), false);
  assert.equal(sev(r, 'DUPLICATE_FRAMES'), 'info');
});

test('pulldown 24 -> 30 with [1,1,1,2] array pattern', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 30,
    conversion: 'pulldown',
    pattern: [1, 1, 1, 2],
    durationSeconds: 1,
  });
  assert.equal(r.status, 'ok');
  assert.equal(r.frames.outputFrameCount, 30);
  assert.equal(r.stats.cadence.expectedOffset, 0);
  assert.deepEqual(r.reasonCodes, ['DUPLICATE_FRAMES']);
});

test('pulldown 24 -> 60 with 2:3 cadence produces long duplicate runs + high judder', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 60,
    conversion: 'pulldown',
    pattern: '2:3',
    durationSeconds: 1,
  });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'warning');
  assert.equal(r.frames.outputFrameCount, 60);
  assert.equal(r.stats.cadence.matched, true);
  assert.ok(r.stats.longestDuplicateRun >= 2);
  assert.equal(r.stats.judder.risk, 'high');
  assert.equal(has(r, 'LONG_DUPLICATE_RUN'), true);
  assert.equal(sev(r, 'JUDDER_RISK'), 'warning');
  assert.equal(has(r, 'PULLDOWN_RATIO_MISMATCH'), false);
});

test('pulldown ratio mismatch is an error', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 30,
    conversion: 'pulldown',
    pattern: '2:3',
    durationSeconds: 1,
  });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'error');
  assert.equal(sev(r, 'PULLDOWN_RATIO_MISMATCH'), 'error');
});

test('pulldown small ratio drift is a warning (24 -> 29.97 with [1,1,1,2])', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 29.97,
    conversion: 'pulldown',
    pattern: '1:1:1:2',
    durationSeconds: 1,
  });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'warning');
  assert.equal(sev(r, 'PULLDOWN_RATIO_DRIFT'), 'warning');
  assert.equal(has(r, 'PULLDOWN_RATIO_MISMATCH'), false);
});

test('pulldown long duration drift causes frame count mismatch error', () => {
  const r = analyzeConversion({
    sourceFps: 23.976,
    timelineFps: 30,
    conversion: 'pulldown',
    pattern: '1:1:1:2',
    durationSeconds: 100,
  });
  assert.equal(r.ok, false);
  assert.equal(sev(r, 'PULLDOWN_RATIO_DRIFT'), 'warning');
  assert.equal(sev(r, 'PULLDOWN_FRAME_COUNT_MISMATCH'), 'error');
});

test('pulldown tail truncation by 1 frame is a warning', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 30,
    conversion: 'pulldown',
    pattern: '1:1:1:2',
    durationSeconds: 1.3,
  });
  assert.equal(r.ok, true);
  assert.equal(sev(r, 'PULLDOWN_TAIL_TRUNCATION'), 'warning');
});

test('pulldown without pattern is an error', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 30,
    conversion: 'pulldown',
    durationSeconds: 1,
  });
  assert.equal(r.ok, false);
  assert.equal(sev(r, 'PULLDOWN_PATTERN_REQUIRED'), 'error');
});

test('pulldown phase shifts pattern and is accepted as expected offset', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 30,
    conversion: 'pulldown',
    pattern: '1:1:1:2',
    phase: 1,
    durationSeconds: 1,
  });
  assert.equal(r.ok, true);
  assert.equal(r.stats.cadence.matched, true);
  assert.equal(r.stats.cadence.matchedOffset, 1);
  assert.equal(has(r, 'CADENCE_PHASE_SHIFT'), false);
});

test('nearest 24 -> 30: periodic duplicates, low judder, no skips', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 30,
    conversion: 'nearest',
    durationSeconds: 1,
  });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'ok');
  assert.equal(r.frames.sourceFrameCount, 24);
  assert.equal(r.frames.outputFrameCount, 30);
  assert.equal(r.stats.duplicateOutputFrames, 6);
  assert.equal(r.stats.skippedSourceFrames, 0);
  assert.equal(r.stats.judder.risk, 'low');
  assert.equal(sev(r, 'DUPLICATE_FRAMES'), 'info');
  assert.equal(has(r, 'JUDDER_RISK'), false);
});

test('nearest 24 -> 30 matches [1,1,1,2] only with phase shift warning', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 30,
    conversion: 'nearest',
    pattern: '1:1:1:2',
    durationSeconds: 1,
  });
  assert.equal(r.stats.cadence.matched, true);
  assert.equal(r.stats.cadence.matchedOffset, 1);
  assert.equal(sev(r, 'CADENCE_PHASE_SHIFT'), 'warning');
  assert.equal(r.status, 'warning');
  assert.equal(has(r, 'CADENCE_MISMATCH'), false);
});

test('nearest 24 -> 30 with incompatible pattern is CADENCE_MISMATCH error', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 30,
    conversion: 'nearest',
    pattern: '1:1:1:1',
    durationSeconds: 1,
  });
  assert.equal(r.ok, false);
  assert.equal(sev(r, 'CADENCE_MISMATCH'), 'error');
});

test('nearest 25 -> 30 with [1,1,1,2] is CADENCE_MISMATCH error', () => {
  const r = analyzeConversion({
    sourceFps: 25,
    timelineFps: 30,
    conversion: 'nearest',
    pattern: '1:1:1:2',
    durationSeconds: 1,
  });
  assert.equal(r.ok, false);
  assert.equal(sev(r, 'CADENCE_MISMATCH'), 'error');
});

test('nearest 60 -> 30: periodic skipped frames, low judder, ok status', () => {
  const r = analyzeConversion({
    sourceFps: 60,
    timelineFps: 30,
    conversion: 'nearest',
    durationSeconds: 1,
  });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'ok');
  assert.equal(r.frames.sourceFrameCount, 60);
  assert.equal(r.frames.outputFrameCount, 30);
  assert.equal(r.stats.skippedSourceFrames, 30);
  assert.equal(r.stats.uniqueSourceFramesUsed, 30);
  assert.equal(sev(r, 'FRAME_SKIPPED'), 'info');
  assert.equal(r.stats.judder.risk, 'low');
});

test('nearest 23.976 -> 30 over 10s: irregular cadence triggers JUDDER_RISK', () => {
  const r = analyzeConversion({
    sourceFps: 23.976,
    timelineFps: 30,
    conversion: 'nearest',
    durationSeconds: 10,
  });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'warning');
  assert.ok(r.stats.cadence.irregularGapCount > 0);
  assert.ok(['medium', 'high'].includes(r.stats.judder.risk));
  assert.equal(sev(r, 'JUDDER_RISK'), 'warning');
  assert.ok(r.stats.judder.segments.length > 0);
  assert.equal(r.stats.judder.segments[0].startOutputFrame >= 0, true);
});

test('nearest same fps: identity, no duplicates/skips/judder', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 24,
    conversion: 'nearest',
    durationSeconds: 1,
  });
  assert.equal(r.status, 'ok');
  assert.equal(r.stats.duplicateOutputFrames, 0);
  assert.equal(r.stats.skippedSourceFrames, 0);
  assert.equal(r.stats.judder.risk, 'none');
  assert.deepEqual(r.reasonCodes, []);
});

test('blend 24 -> 30: blends near 50/50 flagged as GHOSTING_RISK', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 30,
    conversion: 'blend',
    durationSeconds: 1,
  });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'warning');
  assert.ok(r.stats.blendedFrames > 0);
  assert.equal(r.stats.duplicateOutputFrames, 0);
  assert.equal(sev(r, 'GHOSTING_RISK'), 'warning');
  assert.ok(r.stats.judder.segments.length > 0);
  assert.ok(['medium', 'high'].includes(r.stats.judder.risk));
});

test('blend 60 -> 30: integer positions, all single, no warnings', () => {
  const r = analyzeConversion({
    sourceFps: 60,
    timelineFps: 30,
    conversion: 'blend',
    durationSeconds: 1,
  });
  assert.equal(r.status, 'ok');
  assert.equal(r.stats.blendedFrames, 0);
  assert.equal(r.stats.singleFrames, 30);
  assert.equal(r.stats.judder.risk, 'none');
});

test('optical-flow 24 -> 30: interpolation near mid weight flagged', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 30,
    conversion: 'optical-flow',
    durationSeconds: 1,
  });
  assert.equal(r.ok, true);
  assert.ok(r.stats.interpolatedFrames > 0);
  assert.equal(r.stats.duplicateOutputFrames, 0);
  assert.equal(sev(r, 'INTERPOLATION_ARTIFACT_RISK'), 'warning');
});

test('invalid inputs return structured error issues', () => {
  assert.equal(analyzeConversion(null).reasonCodes.includes('INVALID_INPUT'), true);
  assert.equal(
    analyzeConversion({ sourceFps: 0, timelineFps: 30, conversion: 'nearest' }).issues[0].code,
    'INVALID_FPS',
  );
  assert.equal(
    analyzeConversion({ sourceFps: 24, timelineFps: 'x', conversion: 'nearest' }).issues[0].code,
    'INVALID_FPS',
  );
  assert.equal(
    analyzeConversion({ sourceFps: 24, timelineFps: 30, conversion: 'magic' }).issues[0].code,
    'INVALID_CONVERSION',
  );
  assert.equal(
    analyzeConversion({ sourceFps: 24, timelineFps: 30, conversion: 'nearest', durationSeconds: -1 }).issues[0].code,
    'INVALID_DURATION',
  );
  assert.equal(
    analyzeConversion({ sourceFps: 24, timelineFps: 30, conversion: 'nearest', phase: 1.5 }).issues[0].code,
    'INVALID_PHASE',
  );
  assert.equal(
    analyzeConversion({ sourceFps: 24, timelineFps: 30, conversion: 'nearest', pattern: 'a:b' }).issues[0].code,
    'INVALID_PATTERN',
  );
});

test('deterministic and does not mutate frozen input', () => {
  const input = Object.freeze({
    sourceFps: 23.976,
    timelineFps: 29.97,
    conversion: 'pulldown',
    pattern: '1:1:1:2',
    durationSeconds: 2,
  });
  const a = analyzeConversion(input);
  const b = analyzeConversion(input);
  assert.deepEqual(a, b);
  assert.deepEqual(input.pattern, '1:1:1:2');
});

test('explicit frame count overrides are respected', () => {
  const r = analyzeConversion({
    sourceFps: 24,
    timelineFps: 30,
    conversion: 'nearest',
    sourceFrameCount: 12,
    outputFrameCount: 15,
  });
  assert.equal(r.frames.sourceFrameCount, 12);
  assert.equal(r.frames.outputFrameCount, 15);
  assert.equal(r.mapping.length, 15);
  assert.equal(r.mapping[0].sourceIndex, 0);
  assert.equal(r.mapping[14].sourceIndex, 11);
});
