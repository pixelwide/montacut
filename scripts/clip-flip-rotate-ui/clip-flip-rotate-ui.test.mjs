import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMANDS, ROTATIONS, normalizeRotation, normalizeState, createState,
  toggleFlip, rotate, applyCommand, applyCommands,
  getDisplaySize, getStateDisplaySize, serializeState, deserializeState,
} from './clip-flip-rotate-ui.mjs';

test('normalizeRotation: valid multiples and wrap-around', () => {
  for (const r of ROTATIONS) assert.equal(normalizeRotation(r), r);
  assert.equal(normalizeRotation(360), 0);
  assert.equal(normalizeRotation(-90), 270);
  assert.equal(normalizeRotation(450), 90);
  assert.equal(normalizeRotation(-450), 270);
});

test('normalizeRotation: rejects invalid values', () => {
  assert.throws(() => normalizeRotation(45), RangeError);
  assert.throws(() => normalizeRotation(91), RangeError);
  assert.throws(() => normalizeRotation('90'), TypeError);
  assert.throws(() => normalizeRotation(NaN), TypeError);
  assert.throws(() => normalizeRotation(Infinity), TypeError);
  assert.throws(() => normalizeRotation(undefined), TypeError);
});

test('normalizeState: defaults and validation', () => {
  assert.deepEqual(createState(), { flipX: false, flipY: false, rotation: 0 });
  assert.deepEqual(createState({ rotation: -90 }), { flipX: false, flipY: false, rotation: 270 });
  assert.throws(() => normalizeState({ flipX: 1 }), TypeError);
  assert.throws(() => normalizeState({ flipY: 'yes' }), TypeError);
  assert.throws(() => normalizeState({ rotation: 30 }), RangeError);
  assert.throws(() => normalizeState(null), TypeError);
  assert.throws(() => normalizeState([]), TypeError);
});

test('toggleFlip: flips each axis independently and immutably', () => {
  const s0 = createState();
  const sx = toggleFlip(s0, 'x');
  const sy = toggleFlip(sx, 'y');
  assert.deepEqual(s0, { flipX: false, flipY: false, rotation: 0 });
  assert.deepEqual(sx, { flipX: true, flipY: false, rotation: 0 });
  assert.deepEqual(sy, { flipX: true, flipY: true, rotation: 0 });
  assert.deepEqual(toggleFlip(sy, 'x'), { flipX: false, flipY: true, rotation: 0 });
  assert.deepEqual(toggleFlip(sy, 'y'), { flipX: true, flipY: false, rotation: 0 });
  assert.throws(() => toggleFlip(s0, 'z'), RangeError);
});

test('rotate: four quarter turns return to original state', () => {
  const start = createState({ flipX: true, flipY: false, rotation: 0 });
  let s = start;
  const seen = [];
  for (let i = 0; i < 4; i++) {
    s = rotate(s, 90);
    seen.push(s.rotation);
  }
  assert.deepEqual(seen, [90, 180, 270, 0]);
  assert.deepEqual(s, start);
  assert.deepEqual(rotate(start, 360), start);
  assert.deepEqual(rotate(start, -360), start);
});

test('rotate: preserves flips and supports reverse direction', () => {
  const s = createState({ flipX: true, flipY: true, rotation: 0 });
  assert.deepEqual(rotate(s, -90), { flipX: true, flipY: true, rotation: 270 });
  assert.deepEqual(rotate(rotate(s, -90), 90), s);
  assert.throws(() => rotate(s, 45), RangeError);
  assert.throws(() => rotate(s, '90'), RangeError);
});

test('applyCommand: all commands and unknown command error', () => {
  const s0 = createState();
  assert.deepEqual(applyCommand(s0, COMMANDS.FLIP_X), { flipX: true, flipY: false, rotation: 0 });
  assert.deepEqual(applyCommand(s0, COMMANDS.FLIP_Y), { flipX: false, flipY: true, rotation: 0 });
  assert.deepEqual(applyCommand(s0, COMMANDS.ROTATE_CW), { flipX: false, flipY: false, rotation: 90 });
  assert.deepEqual(applyCommand(s0, COMMANDS.ROTATE_CCW), { flipX: false, flipY: false, rotation: 270 });
  assert.throws(() => applyCommand(s0, 'rotate'), RangeError);
  assert.throws(() => applyCommand(s0, 'FLIP_X'), RangeError);
  assert.throws(() => applyCommand(s0, ''), RangeError);
  assert.throws(() => applyCommand(s0, undefined), RangeError);
});

test('applyCommands: sequence equals manual transitions', () => {
  const seq = [COMMANDS.FLIP_X, COMMANDS.ROTATE_CW, COMMANDS.ROTATE_CW, COMMANDS.FLIP_Y, COMMANDS.ROTATE_CCW];
  const s = applyCommands(createState(), seq);
  assert.deepEqual(s, { flipX: true, flipY: true, rotation: 90 });
  assert.throws(() => applyCommands(createState(), 'flipX'), TypeError);
  assert.throws(() => applyCommands(createState(), [COMMANDS.FLIP_X, 'nope']), RangeError);
});

test('getDisplaySize: swaps on 90/270, keeps on 0/180', () => {
  const size = { width: 1920, height: 1080 };
  assert.deepEqual(getDisplaySize(size, 0), { width: 1920, height: 1080 });
  assert.deepEqual(getDisplaySize(size, 90), { width: 1080, height: 1920 });
  assert.deepEqual(getDisplaySize(size, 180), { width: 1920, height: 1080 });
  assert.deepEqual(getDisplaySize(size, 270), { width: 1080, height: 1920 });
  assert.deepEqual(getDisplaySize(size, 450), { width: 1080, height: 1920 });
  const out = getDisplaySize(size, 90);
  assert.ok(Math.abs((out.width / out.height) * (size.width / size.height) - 1) < 1e-12, 'aspect ratio preserved');
  assert.throws(() => getDisplaySize(size, 45), RangeError);
  assert.throws(() => getDisplaySize({ width: -1, height: 10 }, 0), RangeError);
  assert.throws(() => getDisplaySize(null, 0), TypeError);
});

test('getStateDisplaySize: flip does not change size', () => {
  const size = { width: 1280, height: 720 };
  for (const flipX of [false, true]) {
    for (const flipY of [false, true]) {
      for (const rotation of ROTATIONS) {
        const state = createState({ flipX, flipY, rotation });
        const plain = createState({ rotation });
        assert.deepEqual(getStateDisplaySize(state, size), getStateDisplaySize(plain, size));
      }
    }
  }
  assert.deepEqual(
    getStateDisplaySize(createState({ flipX: true, rotation: 90 }), size),
    { width: 720, height: 1280 },
  );
});

test('serialize/deserialize: round-trip for all states', () => {
  for (const flipX of [false, true]) {
    for (const flipY of [false, true]) {
      for (const rotation of ROTATIONS) {
        const s = createState({ flipX, flipY, rotation });
        const obj = serializeState(s);
        assert.deepEqual(obj, { version: 1, flipX, flipY, rotation });
        assert.deepEqual(deserializeState(obj), s);
        assert.deepEqual(deserializeState(JSON.stringify(obj)), s);
      }
    }
  }
});

test('deserializeState: boundary errors', () => {
  assert.deepEqual(deserializeState({ flipX: true, rotation: 450 }), {
    flipX: true, flipY: false, rotation: 90,
  });
  assert.throws(() => deserializeState('{bad json'), SyntaxError);
  assert.throws(() => deserializeState({ version: 2, rotation: 0 }), RangeError);
  assert.throws(() => deserializeState({ version: 1, rotation: 45 }), RangeError);
  assert.throws(() => deserializeState({ flipX: 'true' }), TypeError);
  assert.throws(() => deserializeState(null), TypeError);
  assert.throws(() => deserializeState(42), TypeError);
});
