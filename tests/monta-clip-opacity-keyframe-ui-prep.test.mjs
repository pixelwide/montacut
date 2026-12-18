import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OPACITY_MIN, OPACITY_MAX, INTERPOLATIONS, PRESETS, SERIAL_VERSION, createTrack, addKeyframe,
  moveKeyframe, removeKeyframe, setInterpolation, presetKeyframes, applyPreset, evaluateAt,
  serializeTrack, deserializeTrack, applyRecipe,
} from '../src/modules/monta-clip-opacity-keyframe-ui-prep.mjs';

const base = () => createTrack({ duration: 10, keyframes: [{ time: 0, opacity: 1 }, { time: 10, opacity: 1 }] });
const approx = (a, b) => assert.ok(Math.abs(a - b) <= 1e-9, `expected ${a} ≈ ${b}`);

test('constants and createTrack defaults/validation', () => {
  assert.deepEqual(INTERPOLATIONS, ['linear', 'hold']);
  assert.deepEqual(PRESETS, ['fade-in', 'fade-out']);
  assert.equal(SERIAL_VERSION, 1);
  const t = createTrack({ duration: 5 });
  assert.deepEqual(t.keyframes, [{ time: 0, opacity: 1 }]);
  assert.equal(t.interpolation, 'linear');
  assert.throws(() => createTrack({ duration: 0 }), RangeError);
  assert.throws(() => createTrack({ duration: 5, keyframes: [] }), RangeError);
  assert.throws(() => createTrack({ duration: 5, interpolation: 'cubic' }), RangeError);
  assert.throws(() => createTrack({ duration: 5, keyframes: [{ time: 6, opacity: 0 }] }), RangeError);
  assert.throws(() => createTrack({ duration: 5, keyframes: [{ time: 1, opacity: NaN }] }), TypeError);
  assert.throws(() => createTrack({ duration: 5, keyframes: [{ time: '1', opacity: 1 }] }), TypeError);
});

test('createTrack sorts, clamps opacity to 0..1, and merges duplicate times', () => {
  const t = createTrack({
    duration: 10,
    keyframes: [
      { time: 8, opacity: 0.5 },
      { time: 0, opacity: -2 },
      { time: 8.0000001, opacity: 3 },
      { time: 4, opacity: 0.25 },
    ],
  });
  assert.deepEqual(t.keyframes.map((k) => k.time), [0, 4, 8]);
  assert.equal(t.keyframes[0].opacity, OPACITY_MIN);
  assert.equal(t.keyframes[2].opacity, OPACITY_MAX);
});

test('addKeyframe merges same time and rejects out-of-range', () => {
  const t = addKeyframe(base(), { time: 5, opacity: 0.4 });
  assert.deepEqual(t.keyframes.map((k) => k.time), [0, 5, 10]);
  const merged = addKeyframe(t, { time: 5.0000001, opacity: 0.8 });
  assert.equal(merged.keyframes.length, 3);
  assert.equal(merged.keyframes[1].opacity, 0.8);
  assert.throws(() => addKeyframe(base(), { time: -1, opacity: 0 }), RangeError);
  assert.throws(() => addKeyframe(base(), { time: 11, opacity: 0 }), RangeError);
  assert.throws(() => addKeyframe(base(), { time: 1, opacity: 'x' }), TypeError);
});

test('moveKeyframe clamps time between neighbors and opacity to 0..1', () => {
  const t = createTrack({
    duration: 10,
    keyframes: [{ time: 0, opacity: 1 }, { time: 3, opacity: 0.5 }, { time: 6, opacity: 0.5 }, { time: 10, opacity: 1 }],
  });
  const right = moveKeyframe(t, 1, { time: 9, opacity: 5 });
  assert.equal(right.keyframes[1].time, 6);
  assert.equal(right.keyframes[1].opacity, 1);
  const left = moveKeyframe(t, 2, { time: 1, opacity: -5 });
  assert.equal(left.keyframes[2].time, 3);
  assert.equal(left.keyframes[2].opacity, 0);
  assert.equal(moveKeyframe(t, 0, { time: -5 }).keyframes[0].time, 0);
  assert.equal(moveKeyframe(t, 3, { time: 50 }).keyframes[3].time, 10);
  assert.throws(() => moveKeyframe(t, 9, { time: 1 }), RangeError);
  assert.throws(() => moveKeyframe(t, 0, { time: NaN }), TypeError);
  assert.throws(() => moveKeyframe(t, 0, { opacity: Infinity }), TypeError);
});

test('removeKeyframe deletes a point but keeps at least one', () => {
  const t = createTrack({
    duration: 5,
    keyframes: [{ time: 0, opacity: 0 }, { time: 2, opacity: 0.5 }, { time: 5, opacity: 1 }],
  });
  assert.deepEqual(removeKeyframe(t, 1).keyframes.map((k) => k.time), [0, 5]);
  assert.throws(() => removeKeyframe(createTrack({ duration: 5 }), 0), RangeError);
  assert.throws(() => removeKeyframe(t, 5), RangeError);
});

test('evaluateAt interpolates linearly and holds, with edge clamping', () => {
  const t = createTrack({ duration: 10, keyframes: [{ time: 2, opacity: 0 }, { time: 8, opacity: 1 }] });
  assert.equal(evaluateAt(t, 0), 0);
  approx(evaluateAt(t, 5), 0.5);
  assert.equal(evaluateAt(t, 8), 1);
  assert.equal(evaluateAt(t, 20), 1);
  const hold = setInterpolation(t, 'hold');
  assert.equal(evaluateAt(hold, 4.9), 0);
  assert.equal(evaluateAt(hold, 8), 1);
  assert.equal(evaluateAt(hold, 10), 1);
  assert.throws(() => evaluateAt(t, NaN), TypeError);
  assert.throws(() => setInterpolation(t, 'smooth'), RangeError);
});

test('fade presets generate clamped keyframes and applyPreset replaces them', () => {
  assert.deepEqual(presetKeyframes('fade-in', 10, 2), [{ time: 0, opacity: 0 }, { time: 2, opacity: 1 }]);
  assert.deepEqual(presetKeyframes('fade-out', 10, 2), [{ time: 8, opacity: 1 }, { time: 10, opacity: 0 }]);
  assert.throws(() => presetKeyframes('fade-in', 10, 0), RangeError);
  assert.throws(() => presetKeyframes('fade-out', 10, 11), RangeError);
  assert.throws(() => presetKeyframes('wipe', 10, 1), RangeError);
  const fadeOut = applyPreset(base(), 'fade-out', 2.5);
  assert.deepEqual(fadeOut.keyframes, [{ time: 7.5, opacity: 1 }, { time: 10, opacity: 0 }]);
  approx(evaluateAt(fadeOut, 8.75), 0.5);
});

test('serializeTrack/deserializeTrack round-trips and rejects bad input', () => {
  const t = setInterpolation(
    addKeyframe(createTrack({ duration: 8, keyframes: [{ time: 0, opacity: 1 }] }), { time: 4, opacity: 0.25 }),
    'hold',
  );
  const json = serializeTrack(t);
  assert.equal(JSON.parse(json).version, SERIAL_VERSION);
  assert.deepEqual(deserializeTrack(json), t);
  assert.throws(() => deserializeTrack('null'), TypeError);
  assert.throws(() => deserializeTrack('{bad'), SyntaxError);
  assert.throws(() => deserializeTrack(JSON.stringify({ ...JSON.parse(json), version: 2 })), RangeError);
  assert.throws(() => deserializeTrack(JSON.stringify({ ...JSON.parse(json), keyframes: [{ time: 1 }] })), TypeError);
});

test('applyRecipe applies AI-style operation sequences', () => {
  const recipe = [
    { op: 'add', time: 5, opacity: 0.2 },
    { op: 'move', index: 1, time: 4, opacity: 0.3 },
    { op: 'interpolation', value: 'hold' },
    { op: 'preset', name: 'fade-in', fadeDuration: 2 },
    { op: 'remove', index: 0 },
  ];
  const t = applyRecipe(base(), recipe);
  assert.equal(t.interpolation, 'hold');
  assert.deepEqual(t.keyframes, [{ time: 2, opacity: 1 }]);
  assert.throws(() => applyRecipe(base(), [{ op: 'nope' }]), RangeError);
  assert.throws(() => applyRecipe(base(), 'add'), TypeError);
  assert.throws(() => applyRecipe(base(), [null]), TypeError);
});
