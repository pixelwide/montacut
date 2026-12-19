import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESET_DURATIONS,
  MIN_DURATION,
  normalizeState,
  secondsFromDrag,
  snapDuration,
  maxDurationFor,
  resolveOverlap,
  dragDuration,
  applyPreset,
  serializeState,
  deserializeState,
} from '../src/modules/transition-duration-drag-ui.mjs';

const base = {
  duration: 0.5,
  leftClipDuration: 5,
  rightClipDuration: 5,
  pxPerSecond: 100,
  boundaryOffset: 0,
  mode: 'split',
};

test('secondsFromDrag respects zoom scale', () => {
  assert.equal(secondsFromDrag(100, 100), 1);
  assert.equal(secondsFromDrag(50, 200), 0.25);
  assert.equal(secondsFromDrag(-40, 100), -0.4);
});

test('secondsFromDrag handles invalid zoom/delta', () => {
  assert.equal(secondsFromDrag(100, 0), 1);
  assert.equal(secondsFromDrag(100, -50), 1);
  assert.equal(secondsFromDrag(NaN, 100), 0);
});

test('snapDuration snaps near presets only', () => {
  assert.equal(snapDuration(0.26), 0.25);
  assert.equal(snapDuration(0.48), 0.5);
  assert.equal(snapDuration(1.05), 1);
  assert.equal(snapDuration(1.93), 2);
  assert.equal(snapDuration(0.72), 0.72);
});

test('snapDuration respects custom threshold', () => {
  assert.equal(snapDuration(0.4, 0.05), 0.4);
  assert.equal(snapDuration(0.4, 0.1), 0.5);
});

test('presets list is 0.25/0.5/1/2', () => {
  assert.deepEqual([...PRESET_DURATIONS], [0.25, 0.5, 1, 2]);
});

test('maxDurationFor accounts for clip lengths and offset', () => {
  assert.equal(maxDurationFor(5, 3, 0), 3);
  assert.equal(maxDurationFor(3, 5, 0), 3);
  assert.equal(maxDurationFor(5, 5, 2), 3);
  assert.equal(maxDurationFor(5, 5, -2), 3);
  assert.equal(maxDurationFor(0, 5, 0), 0);
});

test('drag right grows duration by delta/zoom', () => {
  const res = dragDuration(base, 50, { snap: false });
  assert.equal(res.duration, 1);
  assert.equal(res.status, 'ok');
  assert.equal(res.warnings.length, 0);
});

test('drag left shrinks duration with negative delta', () => {
  const res = dragDuration(base, -30, { snap: false });
  assert.equal(res.duration, 0.2);
  assert.equal(res.status, 'ok');
});

test('negative delta clamps at minimum duration', () => {
  const res = dragDuration({ ...base, duration: 0.1 }, -500, { snap: false });
  assert.equal(res.duration, MIN_DURATION);
  assert.equal(res.clamped, true);
  assert.ok(res.warnings.includes('clamped-min'));
  assert.equal(res.status, 'warning');
});

test('drag clamps at max limited by shorter clip', () => {
  const res = dragDuration({ ...base, leftClipDuration: 1, rightClipDuration: 4 }, 500, { snap: false });
  assert.equal(res.duration, 1);
  assert.equal(res.clamped, true);
  assert.ok(res.warnings.includes('clamped-max'));
  assert.equal(res.leftUsed, 1);
  assert.equal(res.rightUsed, 1);
  assert.equal(res.leftRemaining, 0);
  assert.equal(res.rightRemaining, 3);
});

test('zero-length clip blocks transition', () => {
  const res = resolveOverlap({ ...base, leftClipDuration: 0 });
  assert.equal(res.status, 'blocked');
  assert.equal(res.duration, 0);
  assert.deepEqual(res.warnings, ['zero-clip-length']);
});

test('split mode shares overflow symmetrically', () => {
  const res = resolveOverlap({
    ...base, leftClipDuration: 10, rightClipDuration: 2, duration: 4, boundaryOffset: 0, mode: 'split',
  });
  assert.equal(res.duration, 2);
  assert.equal(res.leftUsed, 2);
  assert.equal(res.rightUsed, 2);
  assert.equal(res.corrected, true);
  assert.ok(res.warnings.includes('overlap-corrected'));
});

test('fixed-left keeps left usage and caps right', () => {
  const res = resolveOverlap({
    ...base, leftClipDuration: 10, rightClipDuration: 2, duration: 4, boundaryOffset: 0, mode: 'fixed-left',
  });
  assert.equal(res.leftUsed, 4);
  assert.equal(res.rightUsed, 2);
  assert.equal(res.duration, 3);
  assert.equal(res.corrected, true);
});

test('fixed-right keeps right usage and caps left', () => {
  const res = resolveOverlap({
    ...base, leftClipDuration: 10, rightClipDuration: 2, duration: 4, boundaryOffset: 0, mode: 'fixed-right',
  });
  assert.equal(res.rightUsed, 2);
  assert.equal(res.leftUsed, 6);
  assert.equal(res.duration, 4);
  assert.equal(res.corrected, true);
});

test('boundary overflow with offset is corrected in split mode', () => {
  const res = resolveOverlap({
    ...base, leftClipDuration: 5, rightClipDuration: 5, duration: 4, boundaryOffset: 3, mode: 'split',
  });
  assert.ok(res.leftUsed <= 5);
  assert.ok(res.rightUsed <= 5);
  assert.equal(res.leftUsed + res.rightUsed, 2 * res.duration);
  assert.equal(res.status, 'warning');
});

test('offset beyond duration is normalized', () => {
  const res = resolveOverlap({ ...base, duration: 1, boundaryOffset: 10 });
  assert.ok(Math.abs(res.boundaryOffset) <= res.duration);
  assert.ok(res.rightUsed >= 0);
  assert.equal(res.corrected, true);
});

test('drag snap snaps to nearest preset', () => {
  const res = dragDuration({ ...base, duration: 0.25, snap: true }, 26, { snap: true });
  assert.equal(res.duration, 0.5);
  assert.equal(res.snapped, true);
  assert.ok(res.warnings.includes('snapped'));
});

test('applyPreset sets preset duration and rejects unknown preset', () => {
  const res = applyPreset(base, 1);
  assert.equal(res.duration, 1);
  assert.equal(res.snapped, true);
  assert.throws(() => applyPreset(base, 0.33), RangeError);
});

test('applyPreset clamps preset larger than clip capacity', () => {
  const res = applyPreset({ ...base, leftClipDuration: 0.5, rightClipDuration: 0.5 }, 2);
  assert.equal(res.duration, 0.5);
  assert.equal(res.snapped, false);
  assert.equal(res.status, 'warning');
});

test('serialization roundtrip preserves state', () => {
  const state = {
    ...base, duration: 0.75, boundaryOffset: -0.25, mode: 'fixed-right', snap: true, snapThreshold: 0.05,
  };
  const round = deserializeState(serializeState(state));
  assert.deepEqual(round, normalizeState(state));
});

test('deserialize fills defaults and rejects bad input', () => {
  assert.deepEqual(deserializeState('{"duration":1}'), normalizeState({ duration: 1 }));
  assert.throws(() => deserializeState('not json'));
  assert.throws(() => deserializeState(123), TypeError);
});

test('normalizeState sanitizes invalid values', () => {
  const s = normalizeState({ duration: -2, leftClipDuration: 'x', mode: 'weird', pxPerSecond: Infinity });
  assert.equal(s.duration, 0);
  assert.equal(s.leftClipDuration, 1);
  assert.equal(s.mode, 'split');
  assert.equal(s.pxPerSecond, 100);
});

test('drag with tiny clips still resolves cleanly', () => {
  const res = dragDuration({ ...base, duration: 0.01, leftClipDuration: 0.01, rightClipDuration: 0.02 }, 100, { snap: false });
  assert.ok(res.duration <= 0.01 + 1e-9);
  assert.ok(res.leftUsed <= 0.01 + 1e-9);
  assert.ok(res.rightUsed <= 0.02 + 1e-9);
});
