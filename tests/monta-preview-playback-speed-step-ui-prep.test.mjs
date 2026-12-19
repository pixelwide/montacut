import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../src/modules/monta-preview-playback-speed-step-ui-prep.mjs';

test('단계 올리기/내리기와 경계 클램프 (0.25~4배)', () => {
  let s = m.createState();
  assert.deepEqual([...m.SPEED_STEPS], [0.25, 0.5, 1, 2, 4]);
  for (const expected of [2, 4, 4]) { s = m.stepSpeed(s, 'up'); assert.equal(s.rate, expected); }
  for (const expected of [2, 1, 0.5, 0.25, 0.25]) { s = m.stepSpeed(s, 'down'); assert.equal(s.rate, expected); }
});

test('1배 복귀와 피치 유지 플래그', () => {
  let s = m.createState({ rate: 4, pitchPreserved: false });
  s = m.stepSpeed(s, 'reset');
  assert.deepEqual([s.rate, s.pitchPreserved], [1, false]);
  s = m.setPitchPreserved(s, true);
  assert.equal(s.pitchPreserved, true);
  const rev = m.setDirection(m.createState({ rate: 2 }), 'reverse');
  assert.equal(rev.rate, -2);
  assert.equal(m.stepSpeed(rev, 'reset').rate, -1);
  assert.throws(() => m.setPitchPreserved(s, 'yes'), TypeError);
});

test('역재생 단계 분리: 부호별 사다리와 방향 전환', () => {
  let r = m.setDirection(m.createState({ rate: 1 }), -1);
  assert.equal(r.rate, -1);
  assert.deepEqual([...m.REVERSE_SPEED_STEPS], [-0.25, -0.5, -1, -2, -4]);
  r = m.stepSpeed(r, 'up');
  assert.equal(r.rate, -2);
  r = m.stepSpeed(m.stepSpeed(r, 'up'), 'up');
  assert.equal(r.rate, -4);
  r = m.stepSpeed(r, 'down');
  assert.equal(r.rate, -2);
  assert.equal(m.setDirection(r, 1).rate, 2);
  const fwd = m.stepSpeed(m.createState({ rate: 0.25 }), 'down');
  assert.equal(fwd.rate, 0.25);
  assert.equal(m.setDirection(fwd, 'reverse').rate, -0.25);
});

test('속도 변경 시 플레이헤드 위치 보정 계산', () => {
  const s = m.createState({ timelineFrames: 300, fps: 30, position: 10, rate: 1 });
  const r = m.changeSpeed(s, 'up', 0.5);
  assert.deepEqual(r.correction, {
    fromRate: 1, toRate: 2, elapsedSeconds: 0.5, positionBefore: 10, positionAfter: 25,
    deltaFrames: 15, wrapped: false, hitBoundary: false,
  });
  assert.deepEqual([r.state.position, r.state.rate, s.position], [25, 2, 10]);
  const rev = m.changeSpeed(m.createState({ position: 20, rate: -1 }), 'reset', 0.25);
  assert.deepEqual([rev.state.rate, rev.state.position], [-1, 12.5]);
  const zero = m.changeSpeed(s, 'reset');
  assert.deepEqual([zero.correction.deltaFrames, zero.state.rate], [0, 1]);
});

test('구간 반복 결합: 반열린 구간 순환과 속도 변경', () => {
  let s = m.createState({ timelineFrames: 300, fps: 30, position: 95 });
  s = m.setLoopRange(s, 60, 120);
  assert.equal(s.position, 95);
  const a = m.advancePlayhead(s, 0.1);
  assert.deepEqual([a.state.position, a.wrapped], [98, false]);
  const b = m.advancePlayhead(a.state, 0.8);
  assert.deepEqual([b.wrapped, b.state.position, b.hitBoundary], [true, 62, false]);
  const back = m.setDirection(b.state, -1);
  const c = m.advancePlayhead(back, 0.1);
  assert.equal(c.wrapped, true);
  assert.ok(c.state.position >= 60 && c.state.position < 120);
  const ch = m.changeSpeed(back, 'down', 0.5);
  assert.deepEqual([ch.correction.fromRate, ch.correction.toRate, ch.correction.wrapped], [-1, -0.5, true]);
  const wrapped = m.setLoopRange(m.createState({ timelineFrames: 100, position: 5 }), 20, 40);
  assert.equal(wrapped.position, 25);
  assert.equal(m.clearLoopRange(wrapped).loopRange, null);
});

test('타임라인 경계 정지와 seek 클램프', () => {
  const fwd = m.advancePlayhead(m.createState({ position: 290, rate: 1 }), 1);
  assert.deepEqual([fwd.state.position, fwd.hitBoundary, fwd.boundary], [300, true, 'end']);
  const rev = m.advancePlayhead(m.createState({ position: 5, rate: -1 }), 1);
  assert.deepEqual([rev.state.position, rev.boundary], [0, 'start']);
  assert.equal(m.advancePlayhead(m.createState({ position: 5, rate: -1 }), 0).hitBoundary, false);
  const s = m.createState({ timelineFrames: 100, position: 5 });
  assert.deepEqual([m.seek(s, 500).position, m.seek(s, -5).position, m.seek(s, 42.5).position], [100, 0, 42.5]);
});

test('직렬화 왕복과 잘못된 입력 거부', () => {
  const s = m.setLoopRange(
    m.setPitchPreserved(m.setDirection(m.createState({ position: 50, rate: 2 }), -1), false), 10, 80);
  const json = m.toJSON(s);
  assert.equal(typeof json, 'string');
  assert.deepEqual(m.fromJSON(json), s);
  assert.deepEqual(m.fromJSON(JSON.parse(json)), s);
  assert.equal(JSON.parse(json).version, m.SCHEMA_VERSION);
  assert.throws(() => m.fromJSON('{bad'), TypeError);
  assert.throws(() => m.fromJSON(JSON.stringify({ ...JSON.parse(json), version: 2 })), RangeError);
  assert.throws(() => m.fromJSON('null'), TypeError);
  assert.throws(() => m.createState({ rate: 3 }), RangeError);
  assert.throws(() => m.createState({ position: -1 }), RangeError);
  assert.throws(() => m.createState({ timelineFrames: 0 }), RangeError);
  assert.throws(() => m.createState({ fps: 0 }), RangeError);
  assert.throws(() => m.stepSpeed(s, 'sideways'), RangeError);
  assert.throws(() => m.setLoopRange(s, 50, 50), RangeError);
  assert.throws(() => m.setLoopRange(s, 0, 999), RangeError);
  assert.throws(() => m.setLoopRange(s, 1.5, 20), RangeError);
  assert.throws(() => m.setDirection(s, 0), RangeError);
  assert.throws(() => m.advancePlayhead(s, -1), RangeError);
  assert.throws(() => m.advancePlayhead(s, Infinity), RangeError);
  assert.throws(() => m.seek(s, NaN), RangeError);
  assert.throws(() => m.validateState({ ...s, pitchPreserved: 1 }), TypeError);
  assert.throws(() => m.validateState({ ...s, loopRange: undefined }), TypeError);
});

test('AI 레시피 실행이 API 호출과 동일한 상태를 만든다', () => {
  const start = m.createState({ timelineFrames: 300, fps: 30, position: 10 });
  const recipe = [
    { type: 'speed', action: 'up' }, { type: 'setPitchPreserved', value: false },
    { type: 'advance', deltaSeconds: 0.5 }, { type: 'setLoopRange', inFrame: 60, outFrame: 120 },
    { type: 'setDirection', direction: 'reverse' },
    { type: 'changeSpeed', action: 'up', deltaSeconds: 0.5 },
    { type: 'seek', frame: 500 }, { type: 'clearLoopRange' },
  ];
  const states = m.runRecipe(start, recipe);
  let s = start;
  s = m.stepSpeed(s, 'up');
  s = m.setPitchPreserved(s, false);
  s = m.advancePlayhead(s, 0.5).state;
  s = m.setLoopRange(s, 60, 120);
  s = m.setDirection(s, 'reverse');
  s = m.changeSpeed(s, 'up', 0.5).state;
  s = m.seek(s, 500);
  s = m.clearLoopRange(s);
  assert.equal(states.length, recipe.length);
  assert.deepEqual(states.at(-1), s);
  assert.deepEqual([states[0].rate, states.at(-1).position], [2, 300]);
  assert.throws(() => m.runRecipe(start, [{ type: 'bogus' }]), RangeError);
  assert.throws(() => m.runRecipe(start, 'nope'), TypeError);
  assert.throws(() => m.runRecipe(start, [null]), TypeError);
});
