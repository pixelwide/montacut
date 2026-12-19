import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION, LIMITS, createEnvelope, normalizeEnvelope,
  dbToLinear, linearToDb, sampleGainDb, sampleLinearGain,
  addPoint, movePoint, removePoint, setCurve, shiftPoints,
  applyGainOffset, resizeClip, serializeEnvelope, deserializeEnvelope,
  runCommand, runRecipe,
} from '../src/modules/clip-gain-envelope-ui.mjs';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !~= ${b}`);
const base = () => createEnvelope({
  clipDuration: 10,
  points: [{ time: 0, gainDb: -6 }, { time: 10, gainDb: 0 }],
});
test('dB ↔ linear 변환과 경계', () => {
  assert.equal(dbToLinear(0), 1);
  near(dbToLinear(-6.0206), 0.5, 1e-4);
  near(linearToDb(dbToLinear(-12)), -12);
  assert.equal(linearToDb(0), -Infinity);
  assert.throws(() => dbToLinear(NaN), TypeError);
  assert.throws(() => linearToDb(-1), RangeError);
  assert.throws(() => linearToDb(Infinity), TypeError);
});
test('포인트 정렬·중복 병합·범위 클램프', () => {
  const env = createEnvelope({
    clipDuration: 5,
    points: [
      { time: 3, gainDb: 100 },
      { time: -1, gainDb: -100, curve: 'smooth' },
      { time: 3, gainDb: 6, curve: 'smooth' },
      { time: 9, gainDb: 2 },
    ],
  });
  assert.deepEqual(env.points.map((p) => p.time), [0, 3, 5]);
  assert.deepEqual(env.points.map((p) => p.gainDb), [LIMITS.gainDb[0], 6, 2]);
  assert.equal(env.points[0].curve, 'smooth');
  assert.equal(env.points[1].curve, 'smooth');
  assert.equal(env.points[2].curve, undefined);
  assert.equal(env.version, SCHEMA_VERSION);
  assert.deepEqual(normalizeEnvelope(env), env);
  assert.throws(() => createEnvelope({ curve: 'bezier' }), RangeError);
  assert.throws(() => createEnvelope({ clipDuration: -1 }), RangeError);
  assert.throws(() => createEnvelope({ points: [{ time: '1', gainDb: 0 }] }), TypeError);
  const many = Array.from({ length: LIMITS.maxPoints + 1 }, (_, i) => ({ time: i, gainDb: 0 }));
  assert.throws(() => createEnvelope({ points: many }), RangeError);
});
test('선형 보간과 클립 경계', () => {
  const env = base();
  near(sampleGainDb(env, 0), -6);
  near(sampleGainDb(env, 5), -3);
  near(sampleGainDb(env, 10), 0);
  near(sampleGainDb(env, -3), -6);
  near(sampleGainDb(env, 99), 0);
  near(sampleLinearGain(env, 5), dbToLinear(-3));
  assert.equal(sampleGainDb(createEnvelope({ clipDuration: 10 }), 4), 0);
});
test('부드러운 보간과 포인트별 곡선', () => {
  const env = createEnvelope({
    clipDuration: 10,
    curve: 'smooth',
    points: [{ time: 0, gainDb: -6 }, { time: 10, gainDb: 0 }],
  });
  near(sampleGainDb(env, 5), -3);
  near(sampleGainDb(env, 2.5), -6 + 6 * 0.15625);
  near(sampleGainDb(env, 0), -6);
  near(sampleGainDb(env, 10), 0);
  const mixed = createEnvelope({
    clipDuration: 10,
    points: [
      { time: 0, gainDb: -6, curve: 'smooth' },
      { time: 5, gainDb: 0, curve: 'linear' },
      { time: 10, gainDb: 6 },
    ],
  });
  near(sampleGainDb(mixed, 1.25), -6 + 6 * 0.15625);
  near(sampleGainDb(mixed, 7.5), 3);
  near(sampleGainDb(setCurve(mixed, 'linear'), 1.25), -6 + 6 * 0.15625);
  near(sampleGainDb(setCurve(env, 'linear'), 2.5), -4.5);
});
test('포인트 추가·이동·삭제와 중복 시간 병합', () => {
  let env = createEnvelope({ clipDuration: 10 });
  env = addPoint(env, { time: 4, gainDb: -6 });
  env = addPoint(env, { time: 1, gainDb: -2 });
  assert.deepEqual(env.points.map((p) => p.time), [1, 4]);
  env = addPoint(env, { time: 4, gainDb: 3 });
  assert.deepEqual(env.points, [{ time: 1, gainDb: -2 }, { time: 4, gainDb: 3 }]);
  env = movePoint(env, 0, { time: 4, gainDb: 5 });
  assert.deepEqual(env.points, [{ time: 4, gainDb: 5 }]);
  env = addPoint(env, { time: 8, gainDb: 0 });
  env = movePoint(env, 0, { time: 20, gainDb: 99 });
  assert.deepEqual(env.points, [{ time: 8, gainDb: 0 }, { time: 10, gainDb: 24 }]);
  env = removePoint(env, 1);
  assert.deepEqual(env.points, [{ time: 8, gainDb: 0 }]);
  assert.throws(() => removePoint(env, 5), RangeError);
  assert.throws(() => movePoint(env, -1, { time: 1 }), RangeError);
  assert.throws(() => movePoint(env, 0, null), TypeError);
});
test('일괄 이동·게인 오프셋과 경계 클램프', () => {
  let env = createEnvelope({
    clipDuration: 10,
    points: [{ time: 1, gainDb: -10 }, { time: 5, gainDb: 0 }, { time: 9, gainDb: 10 }],
  });
  env = shiftPoints(env, 3);
  assert.deepEqual(env.points.map((p) => p.time), [4, 8, 10]);
  env = shiftPoints(env, -2, { indices: [1] });
  assert.deepEqual(env.points.map((p) => p.time), [4, 6, 10]);
  const merged = shiftPoints(env, 2, { indices: [0] });
  assert.deepEqual(merged.points.map((p) => p.time), [6, 10]);
  env = applyGainOffset(env, 100, { indices: [2] });
  assert.equal(env.points[2].gainDb, 24);
  env = applyGainOffset(env, -100);
  assert.ok(env.points.every((p) => p.gainDb === LIMITS.gainDb[0]));
  assert.throws(() => shiftPoints(env, NaN), TypeError);
  assert.throws(() => applyGainOffset(env, 1, { indices: [9] }), RangeError);
});
test('클립 길이 변경 시 포인트 재조정 판정', () => {
  const env = createEnvelope({
    clipDuration: 10,
    points: [{ time: 0, gainDb: -6 }, { time: 5, gainDb: 0 }, { time: 10, gainDb: 6 }],
  });
  const grow = resizeClip(env, 20);
  assert.equal(grow.action, 'keep');
  assert.equal(grow.changed, false);
  assert.equal(grow.envelope.clipDuration, 20);
  const shrink = resizeClip(env, 6);
  assert.equal(shrink.action, 'clamp');
  assert.equal(shrink.changed, true);
  assert.equal(shrink.movedCount, 1);
  assert.deepEqual(shrink.envelope.points.map((p) => p.time), [0, 5, 6]);
  assert.equal(shrink.envelope.points[2].gainDb, 6);
  const merged = resizeClip(createEnvelope({
    clipDuration: 10,
    points: [{ time: 4, gainDb: 0 }, { time: 10, gainDb: 6 }],
  }), 4);
  assert.equal(merged.action, 'clamp');
  assert.deepEqual(merged.envelope.points.map((p) => p.time), [4]);
  assert.equal(merged.mergedCount, 1);
  const scaled = resizeClip(env, 5, { mode: 'scale' });
  assert.equal(scaled.action, 'scale');
  assert.deepEqual(scaled.envelope.points.map((p) => p.time), [0, 2.5, 5]);
  assert.throws(() => resizeClip(env, 5, { mode: 'stretch' }), RangeError);
  assert.throws(() => resizeClip(env, -1), RangeError);
});
test('직렬화 왕복과 역직렬화 경계', () => {
  const env = createEnvelope({
    clipDuration: 12,
    curve: 'smooth',
    points: [{ time: 0, gainDb: -3, curve: 'linear' }, { time: 6, gainDb: 2 }],
  });
  const json = serializeEnvelope(env);
  assert.deepEqual(deserializeEnvelope(json), env);
  assert.deepEqual(deserializeEnvelope(env), env);
  const clamped = deserializeEnvelope(JSON.stringify({
    version: SCHEMA_VERSION,
    clipDuration: 5,
    curve: 'linear',
    points: [{ time: 99, gainDb: 999 }, { time: -4, gainDb: -999 }],
  }));
  assert.deepEqual(clamped.points.map((p) => [p.time, p.gainDb]), [[0, -60], [5, 24]]);
  assert.throws(() => deserializeEnvelope('{bad'), TypeError);
  assert.throws(() => deserializeEnvelope({ version: 2, clipDuration: 1, points: [] }), RangeError);
  assert.throws(() => deserializeEnvelope({ clipDuration: 1, curve: 'x', points: [] }), RangeError);
  assert.throws(() => deserializeEnvelope({ clipDuration: 1, points: [null] }), TypeError);
});
test('AI 명령·레시피 직렬 실행', () => {
  const env = createEnvelope({ clipDuration: 10 });
  const next = runRecipe(env, [
    { type: 'addPoint', time: 2, gainDb: -6 },
    { type: 'addPoint', time: 8, gainDb: 0, curve: 'smooth' },
    { type: 'gainOffset', deltaDb: 2, indices: [0] },
    { type: 'movePoint', index: 1, time: 9 },
    { type: 'setCurve', curve: 'smooth' },
  ]);
  assert.deepEqual(next.points, [
    { time: 2, gainDb: -4 },
    { time: 9, gainDb: 0, curve: 'smooth' },
  ]);
  assert.equal(next.curve, 'smooth');
  const resized = runCommand(next, { type: 'resizeClip', clipDuration: 4, mode: 'clamp' });
  assert.deepEqual(resized.points.map((p) => p.time), [2, 4]);
  const cleared = runCommand(resized, { type: 'clear' });
  assert.deepEqual(cleared.points, []);
  assert.equal(sampleGainDb(cleared, 3), 0);
  assert.throws(() => runCommand(env, { type: 'bogus' }), RangeError);
  assert.throws(() => runRecipe(env, 'nope'), TypeError);
});
test('입력 상태 불변', () => {
  const env = base();
  const snapshot = structuredClone(env);
  addPoint(env, { time: 5, gainDb: 3 });
  movePoint(env, 0, { gainDb: 0 });
  removePoint(env, 0);
  shiftPoints(env, 1);
  applyGainOffset(env, 2);
  resizeClip(env, 4);
  serializeEnvelope(env);
  assert.deepEqual(env, snapshot);
});
