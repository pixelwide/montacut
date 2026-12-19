import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DB_MIN, DB_MAX, EASINGS, clampDb, createTrack, addKeyframe, removeKeyframe, moveKeyframe,
  resizeClip, sampleDb, serialize, deserialize, applyOps,
} from '../src/modules/monta-clip-volume-keyframe-ui-prep.mjs';

const throws = (fn, type) => assert.throws(fn, (e) => (type ? e instanceof type : true));

test('clampDb: -60..+12 제한 및 잘못된 입력 거부', () => {
  assert.equal(clampDb(-100), DB_MIN);
  assert.equal(clampDb(99), DB_MAX);
  assert.equal(clampDb(-6), -6);
  for (const bad of [NaN, Infinity, -Infinity, '0', null, undefined]) throws(() => clampDb(bad), TypeError);
});

test('createTrack: 정렬·중복 시점(마지막 우선)·기본 easing·db 클램프', () => {
  const t = createTrack({ durationMs: 1000, keyframes: [
    { timeMs: 800, db: 3, easing: 'smooth' },
    { timeMs: 100, db: -120 },
    { timeMs: 500, db: -3 },
    { timeMs: 100, db: -6, easing: 'smooth' },
  ] });
  assert.deepEqual(t.keyframes, [
    { timeMs: 100, db: -6, easing: 'smooth' },
    { timeMs: 500, db: -3, easing: 'linear' },
    { timeMs: 800, db: 3, easing: 'smooth' },
  ]);
  assert.deepEqual(createTrack(), { durationMs: 0, keyframes: [] });
  assert.deepEqual(EASINGS, ['linear', 'smooth']);
});

test('createTrack: 잘못된 입력 거부', () => {
  throws(() => createTrack({ durationMs: -1 }), RangeError);
  throws(() => createTrack({ durationMs: NaN }), TypeError);
  throws(() => createTrack({ durationMs: 100, keyframes: 'x' }), TypeError);
  throws(() => createTrack({ durationMs: 100, keyframes: [null] }), TypeError);
  throws(() => createTrack({ durationMs: 100, keyframes: [{ timeMs: 101, db: 0 }] }), RangeError);
  throws(() => createTrack({ durationMs: 100, keyframes: [{ timeMs: -1, db: 0 }] }), RangeError);
  throws(() => createTrack({ durationMs: 100, keyframes: [{ timeMs: 10, db: 0, easing: 'bounce' }] }), RangeError);
});

test('add/remove/move: 추가·교체·삭제·이동 및 원본 불변', () => {
  const base = createTrack({ durationMs: 1000 });
  const a = addKeyframe(base, { timeMs: 500, db: 50 });
  assert.equal(a.keyframes[0].db, DB_MAX);
  assert.equal(base.keyframes.length, 0, '원본 불변');
  const b = addKeyframe(a, { timeMs: 500, db: -3, easing: 'smooth' });
  assert.deepEqual(b.keyframes, [{ timeMs: 500, db: -3, easing: 'smooth' }]);
  assert.equal(addKeyframe(b, { timeMs: 0, db: 0 }).keyframes[0].timeMs, 0);
  assert.equal(addKeyframe(b, { timeMs: 1000, db: 0 }).keyframes.length, 2);
  throws(() => addKeyframe(b, { timeMs: 1001, db: 0 }), RangeError);
  throws(() => addKeyframe(b, { timeMs: 100, db: 0, easing: 'exp' }), RangeError);
  throws(() => addKeyframe(b, { timeMs: 100, db: Infinity }), TypeError);
  const t = createTrack({ durationMs: 1000, keyframes: [
    { timeMs: 100, db: 0, easing: 'smooth' }, { timeMs: 400, db: -6 }, { timeMs: 700, db: -12 },
  ] });
  assert.deepEqual(removeKeyframe(t, 100).keyframes.map((k) => k.timeMs), [400, 700]);
  assert.equal(t.keyframes.length, 3);
  throws(() => removeKeyframe(t, 150), RangeError);
  throws(() => removeKeyframe(t, -5), RangeError);

  const m = moveKeyframe(t, 100, 200, { db: 6 });
  assert.deepEqual(m.keyframes[0], { timeMs: 200, db: 6, easing: 'smooth' });
  assert.deepEqual(moveKeyframe(t, 100, 400).keyframes, [
    { timeMs: 400, db: 0, easing: 'smooth' }, { timeMs: 700, db: -12, easing: 'linear' },
  ]);
  throws(() => moveKeyframe(t, 999, 0), RangeError);
  throws(() => moveKeyframe(t, 100, 1001), RangeError);
  throws(() => moveKeyframe(t, 100, 200, { db: NaN }), TypeError);
});

test('sampleDb: 빈 트랙 0dB, 구간 밖 유지, 선형/부드러운 보간', () => {
  assert.equal(sampleDb(createTrack({ durationMs: 1000 }), 500), 0);
  const t = createTrack({ durationMs: 1000, keyframes: [
    { timeMs: 200, db: -12, easing: 'linear' },
    { timeMs: 600, db: 0, easing: 'smooth' },
    { timeMs: 800, db: 6, easing: 'linear' },
  ] });
  assert.equal(sampleDb(t, 0), -12);
  assert.equal(sampleDb(t, 200), -12);
  assert.equal(sampleDb(t, 400), -6);
  assert.equal(sampleDb(t, 600), 0);
  assert.equal(sampleDb(t, 650), 0.9375); // smoothstep(0.25)=0.15625, *6
  assert.equal(sampleDb(t, 700), 3);
  assert.equal(sampleDb(t, 900), 6);
  assert.equal(sampleDb(t, 5000), 6);
  throws(() => sampleDb(t, NaN), TypeError);
});

test('resizeClip: 유지·잘라내기·경계 포함·연장', () => {
  const t = createTrack({ durationMs: 1000, keyframes: [
    { timeMs: 0, db: 0 }, { timeMs: 400, db: -6 }, { timeMs: 800, db: -12 },
  ] });
  assert.equal(resizeClip(t, 800).durationMs, 800);
  assert.deepEqual(resizeClip(t, 800).keyframes.map((k) => k.timeMs), [0, 400, 800]);
  assert.deepEqual(resizeClip(t, 799).keyframes.map((k) => k.timeMs), [0, 400]);
  assert.deepEqual(resizeClip(t, 2000).keyframes.map((k) => k.timeMs), [0, 400, 800]);
  assert.deepEqual(resizeClip(t, 0).keyframes.map((k) => k.timeMs), [0]);
  throws(() => resizeClip(t, -1), RangeError);
  throws(() => resizeClip(t, NaN), TypeError);
});

test('serialize/deserialize: 왕복 동일 및 잘못된 입력 거부', () => {
  const t = createTrack({ durationMs: 1000, keyframes: [
    { timeMs: 0, db: -3 }, { timeMs: 500, db: 0, easing: 'smooth' },
  ] });
  const json = serialize(t);
  assert.deepEqual(deserialize(json), t);
  assert.deepEqual(deserialize(JSON.parse(json)), t);
  throws(() => deserialize('{bad'), SyntaxError);
  throws(() => deserialize(null), TypeError);
  throws(() => deserialize({ version: 2, durationMs: 0, keyframes: [] }), RangeError);
  throws(() => deserialize({ version: 1, durationMs: -1, keyframes: [] }), RangeError);
  throws(() => deserialize({ version: 1, durationMs: 100, keyframes: 'x' }), TypeError);
  throws(() => deserialize({ version: 1, durationMs: 100, keyframes: [[0, 0]] }), TypeError);
  throws(() => deserialize({ version: 1, durationMs: 100, keyframes: [[101, 0, 'linear']] }), RangeError);
  throws(() => deserialize({ version: 1, durationMs: 100, keyframes: [[10, 13, 'linear']] }), RangeError);
  throws(() => deserialize({ version: 1, durationMs: 100, keyframes: [[10, -61, 'linear']] }), RangeError);
  throws(() => deserialize({ version: 1, durationMs: 100, keyframes: [[10, 0, 'x']] }), RangeError);
});

test('applyOps: AI/레시피 연산 순차 적용 및 원본 불변', () => {
  const start = createTrack({ durationMs: 1000 });
  const ops = [
    { op: 'add', timeMs: 0, db: 0 },
    { op: 'add', timeMs: 500, db: -10, easing: 'smooth' },
    { op: 'move', timeMs: 500, toTimeMs: 600, db: -12 },
    { op: 'remove', timeMs: 0 },
    { op: 'resize', durationMs: 550 },
  ];
  assert.deepEqual(applyOps(start, ops), { durationMs: 550, keyframes: [] });
  assert.deepEqual(start, { durationMs: 1000, keyframes: [] });
  const one = applyOps(start, [{ op: 'add', timeMs: 100, db: 3 }]);
  assert.equal(one.keyframes[0].db, 3);
  throws(() => applyOps(start, 'nope'), TypeError);
  throws(() => applyOps(start, [null]), TypeError);
  throws(() => applyOps(start, [{ op: 'explode' }]), RangeError);
  assert.deepEqual(applyOps(one, []), one);
});
