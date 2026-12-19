import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA, WHEELS, LIMITS, PRESETS, normalizeAngle, clampWheel, validateWheel,
  createState, validateState, serializeState, deserializeState, wheelToRgb,
  rgbToWheel, copyWheel, pasteWheel, applyPreset, runCommand,
} from '../src/modules/monta-color-wheel-lgg-ui-prep.mjs';

const near = (a, b, eps = 1e-4) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);
const closeWheel = (a, b, eps = 1e-3) => {
  near(a.angle, b.angle, eps);
  near(a.strength, b.strength, eps);
  near(a.brightness, b.brightness, eps);
};

test('default state has three zeroed wheels', () => {
  const s = createState();
  assert.deepEqual(Object.keys(s), [...WHEELS]);
  for (const w of WHEELS) assert.deepEqual(s[w], { angle: 0, strength: 0, brightness: 0 });
  assert.deepEqual(validateState(s), s);
});

test('wheelToRgb maps hue directions to channels and adds brightness', () => {
  const red = wheelToRgb({ angle: 0, strength: 100, brightness: 0 });
  near(red.r, 1); near(red.g, -0.5); near(red.b, -0.5);
  const green = wheelToRgb({ angle: 120, strength: 100, brightness: 0 });
  near(green.g, 1); near(green.r, -0.5); near(green.b, -0.5);
  const blue = wheelToRgb({ angle: 240, strength: 100, brightness: 0 });
  near(blue.b, 1); near(blue.r, -0.5); near(blue.g, -0.5);
  const bright = wheelToRgb({ angle: 0, strength: 50, brightness: 40 });
  near(bright.r, 0.9); near(bright.g, 0.15); near(bright.b, 0.15);
});

test('rgbToWheel inverts wheelToRgb across wheels', () => {
  const samples = [
    { angle: 0, strength: 0, brightness: 0 },
    { angle: 30, strength: 20, brightness: 4 },
    { angle: 215, strength: 63.5, brightness: -37.25 },
    { angle: 359, strength: 100, brightness: 100 },
    { angle: 90, strength: 100, brightness: -100 },
  ];
  for (const w of samples) closeWheel(rgbToWheel(wheelToRgb(w)), w);
});

test('clampWheel clamps strength/brightness and wraps angle', () => {
  assert.deepEqual(clampWheel({ angle: -30, strength: 150, brightness: -200 }),
    { angle: 330, strength: 100, brightness: -100 });
  assert.deepEqual(clampWheel({ angle: 400, strength: -5, brightness: 150 }),
    { angle: 40, strength: 0, brightness: 100 });
  assert.deepEqual(clampWheel({}), { angle: 0, strength: 0, brightness: 0 });
  assert.equal(normalizeAngle(720), 0); assert.equal(normalizeAngle(30), 30);
});

test('validateWheel rejects NaN and out-of-range input', () => {
  assert.throws(() => validateWheel({ angle: NaN, strength: 0, brightness: 0 }), TypeError);
  assert.throws(() => validateWheel({ angle: 0, strength: Infinity, brightness: 0 }), TypeError);
  assert.throws(() => validateWheel({ angle: '10', strength: 0, brightness: 0 }), TypeError);
  assert.throws(() => validateWheel({ angle: 0, strength: 101, brightness: 0 }), RangeError);
  assert.throws(() => validateWheel({ angle: 0, strength: 0, brightness: -101 }), RangeError);
  assert.throws(() => validateWheel({ angle: 361, strength: 0, brightness: 0 }), RangeError); assert.throws(() => validateWheel(null), TypeError);
  assert.throws(() => clampWheel({ angle: NaN, strength: 0, brightness: 0 }), TypeError);
});

test('validateState rejects missing, unknown, and NaN wheels', () => {
  assert.throws(() => validateState({ lift: { angle: 0, strength: 0, brightness: 0 } }), TypeError);
  assert.throws(() => validateState(null), TypeError);
  assert.throws(() => validateState({ ...createState(), extra: { angle: 0, strength: 0, brightness: 0 } }), TypeError);
  const bad = createState();
  bad.gamma.strength = NaN;
  assert.throws(() => validateState(bad), TypeError);
});

test('rgbToWheel rejects invalid input', () => {
  assert.throws(() => rgbToWheel({ r: NaN, g: 0, b: 0 }), TypeError);
  assert.throws(() => rgbToWheel({ r: 5, g: 0, b: 0 }), RangeError); assert.throws(() => rgbToWheel(null), TypeError);
});

test('serializeState round-trips and validates schema', () => {
  const s = applyPreset(createState(), 'warm');
  const json = serializeState(s);
  assert.equal(JSON.parse(json).schema, SCHEMA);
  assert.deepEqual(deserializeState(json), s);
  assert.throws(() => deserializeState('not json'), TypeError);
  assert.throws(() => deserializeState(JSON.stringify({ schema: 'other/v1', wheels: s })), TypeError);
  const broken = JSON.parse(json);
  broken.wheels.lift.strength = null;
  assert.throws(() => deserializeState(JSON.stringify(broken)), TypeError);
});

test('copy and paste commands transfer a wheel payload', () => {
  const warm = applyPreset(createState(), 'warm');
  const copied = runCommand(warm, { op: 'copy', wheel: 'lift' });
  assert.deepEqual(copied.state, warm);
  assert.equal(JSON.parse(copied.clipboard).wheel, 'lift');

  const pasted = runCommand(createState(), { op: 'paste', wheel: 'gain' }, copied.clipboard);
  assert.deepEqual(pasted.state.gain, warm.lift); assert.deepEqual(pasted.state.lift, { angle: 0, strength: 0, brightness: 0 });

  const direct = pasteWheel(createState(), 'gamma', copyWheel(warm, 'gamma'));
  assert.deepEqual(direct.gamma, warm.gamma); assert.deepEqual(Object.keys(PRESETS), ['warm', 'cool']);
  assert.throws(() => pasteWheel(createState(), 'gamma', '{bad'), TypeError);
  assert.throws(() => pasteWheel(createState(), 'gamma', JSON.stringify({ schema: SCHEMA, values: { angle: NaN } })), TypeError);
  assert.throws(() => runCommand(createState(), { op: 'paste', wheel: 'lift' }), TypeError);
});

test('reset, set, preset, and full reset commands', () => {
  let s = runCommand(createState(), { op: 'preset', name: 'cool' }).state;
  assert.deepEqual(s, applyPreset(createState(), 'cool'));
  assert.deepEqual(s, validateState(PRESETS.cool));

  s = runCommand(s, { op: 'set', wheel: 'lift', angle: 45, strength: 10, brightness: 2 }).state;
  assert.deepEqual(s.lift, { angle: 45, strength: 10, brightness: 2 });
  assert.deepEqual(s.gamma, PRESETS.cool.gamma);

  s = runCommand(s, { op: 'reset', wheel: 'lift' }).state;
  assert.deepEqual(s.lift, { angle: 0, strength: 0, brightness: 0 });
  assert.deepEqual(s.gamma, PRESETS.cool.gamma);

  s = runCommand(s, { op: 'reset' }).state;
  assert.deepEqual(s, createState());

  assert.throws(() => runCommand(createState(), { op: 'set', wheel: 'lift', strength: 999 }), RangeError);
  assert.throws(() => runCommand(createState(), { op: 'set', wheel: 'lift', angle: NaN }), TypeError);
  assert.throws(() => runCommand(createState(), { op: 'preset', name: 'vivid' }), RangeError);
  assert.throws(() => runCommand(createState(), { op: 'nope' }), RangeError);
  assert.throws(() => runCommand(createState(), { op: 'set', wheel: 'shadows', strength: 1 }), RangeError);
});

test('limits and presets stay within declared ranges', () => {
  for (const p of Object.values(PRESETS)) {
    for (const w of WHEELS) {
      assert.ok(w in p);
      const v = validateWheel(p[w]);
      assert.ok(v.angle >= LIMITS.angle.min && v.angle <= LIMITS.angle.max);
    }
  }
  assert.ok(PRESETS.warm.lift.angle > 0 && PRESETS.warm.lift.angle < 90);
  assert.ok(PRESETS.cool.lift.angle > 180 && PRESETS.cool.lift.angle < 270);
  assert.throws(() => validateWheel({ angle: 0, strength: 0, brightness: NaN }), TypeError);
});
