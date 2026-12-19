import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURVES,
  emptyFadeState,
  validateFade,
  positionToLength,
  lengthToPosition,
  snapPoints,
  snapLength,
  gainAt,
  sampleCurve,
  crossfadePair,
  serializeFade,
  deserializeFade,
  applyFadeLength,
  setFadeCurve,
  undoFade,
} from '../src/modules/audio-fade-curve-handle-ui.mjs';

test('validateFade accepts valid fade and rejects over-length', () => {
  const ok = validateFade({ fadeIn: 1, fadeOut: 2, curveIn: 'linear', curveOut: 's-curve' }, { clipDuration: 5 });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.state, { fadeIn: 1, fadeOut: 2, curveIn: 'linear', curveOut: 's-curve' });

  const tooLong = validateFade({ fadeIn: 6, fadeOut: 0 }, { clipDuration: 5 });
  assert.equal(tooLong.ok, false);
  assert.ok(tooLong.errors.some((e) => e.includes('exceeds clipDuration')));
});

test('validateFade enforces in+out sum cap and maxSumRatio', () => {
  const sum = validateFade({ fadeIn: 3, fadeOut: 3 }, { clipDuration: 5 });
  assert.equal(sum.ok, false);
  assert.ok(sum.errors.some((e) => e.includes('exceeds allowed sum')));

  const ratio = validateFade({ fadeIn: 2, fadeOut: 2 }, { clipDuration: 5, maxSumRatio: 0.5 });
  assert.equal(ratio.ok, false);
});

test('validateFade handles zero-length clip, negative values, bad curves', () => {
  assert.equal(validateFade({ fadeIn: 0, fadeOut: 0 }, { clipDuration: 0 }).ok, true);
  assert.equal(validateFade({ fadeIn: 0.1, fadeOut: 0 }, { clipDuration: 0 }).ok, false);
  assert.equal(validateFade({ fadeIn: -1, fadeOut: 0 }, { clipDuration: 3 }).ok, false);
  const badCurve = validateFade({ fadeIn: 1, fadeOut: 0, curveIn: 'bogus' }, { clipDuration: 3 });
  assert.equal(badCurve.ok, false);
  assert.equal(badCurve.state.curveIn, 'linear');
  assert.equal(validateFade(null, { clipDuration: 2 }).ok, true);
});

test('handle position <-> length roundtrip and bounds', () => {
  const len = positionToLength(60, 300, 10);
  assert.equal(len, 2);
  assert.equal(lengthToPosition(len, 10, 300), 60);
  assert.equal(positionToLength(-20, 300, 10), 0);
  assert.equal(positionToLength(999, 300, 10), 10);
  assert.equal(positionToLength(50, 0, 10), 0);
  assert.equal(positionToLength(50, 300, 0), 0);
  assert.equal(lengthToPosition(1, 0, 300), 0);
});

test('snapPoints includes 0.5s, 1s, beats and clip end', () => {
  const pts = snapPoints({ clipDuration: 3, bpm: 120 });
  // beat = 0.5s at 120bpm, so points are 0,0.5,1,1.5,2,2.5,3
  assert.deepEqual(pts, [0, 0.5, 1, 1.5, 2, 2.5, 3]);
  assert.deepEqual(snapPoints({ clipDuration: 0 }), [0]);
  const withSub = snapPoints({ clipDuration: 1, bpm: 60, beatSubdivision: 2 });
  assert.ok(withSub.includes(0.5));
  assert.ok(snapPoints({ clipDuration: 2, bpm: 0 }).includes(1));
});

test('snapLength snaps within tolerance and leaves far values alone', () => {
  const ctx = { clipDuration: 4, bpm: 120, tolerance: 0.08 };
  assert.equal(snapLength(0.52, ctx), 0.5);
  assert.equal(snapLength(0.97, ctx), 1);
  assert.equal(snapLength(0.73, ctx), 0.73);
  assert.equal(snapLength(3.97, ctx), 4);
  assert.equal(snapLength(5, ctx), 4);
});

test('curves hit start, mid, end values', () => {
  for (const curve of CURVES) {
    assert.equal(gainAt(curve, 0), 0);
    assert.equal(gainAt(curve, 1), 1);
    assert.equal(gainAt(curve, -1), 0);
    assert.equal(gainAt(curve, 2), 1);
  }
  assert.equal(gainAt('linear', 0.5), 0.5);
  assert.equal(gainAt('exponential', 0.5), 0.25);
  assert.equal(gainAt('s-curve', 0.5), 0.5);
  assert.ok(gainAt('s-curve', 0.25) < 0.25);
  assert.throws(() => gainAt('bogus', 0.5), RangeError);
});

test('sampleCurve endpoints and monotonicity', () => {
  for (const curve of CURVES) {
    const s = sampleCurve(curve, 7);
    assert.equal(s.length, 7);
    assert.equal(s[0], 0);
    assert.equal(s[6], 1);
    for (let i = 1; i < s.length; i++) assert.ok(s[i] >= s[i - 1]);
  }
  assert.deepEqual(sampleCurve('linear', 1), [0]);
  assert.throws(() => sampleCurve('nope'), RangeError);
});

test('crossfade pair sums to constant 1 for every curve', () => {
  for (const curve of CURVES) {
    const pair = crossfadePair(curve, 11);
    assert.equal(pair.constant, true);
    assert.equal(pair.maxDeviation, 0);
    assert.equal(pair.samples[0].in, 0);
    assert.equal(pair.samples[0].out, 1);
    assert.equal(pair.samples[10].in, 1);
    assert.equal(pair.samples[10].out, 0);
    for (const s of pair.samples) assert.ok(Math.abs(s.in + s.out - 1) < 1e-12);
  }
});

test('serialize/deserialize roundtrip', () => {
  const state = { fadeIn: 0.75, fadeOut: 1.25, curveIn: 'exponential', curveOut: 's-curve' };
  const json = serializeFade(state);
  assert.equal(typeof json, 'string');
  const back = deserializeFade(json);
  assert.equal(back.ok, true);
  assert.deepEqual(back.state, state);
  assert.deepEqual(deserializeFade(state).state, state);
});

test('deserialize rejects bad input and unknown curve names', () => {
  assert.equal(deserializeFade('{not json').ok, false);
  assert.equal(deserializeFade(null).ok, false);
  assert.equal(deserializeFade(42).ok, false);
  const badCurve = deserializeFade(JSON.stringify({ fadeIn: 1, fadeOut: 0, curveIn: 'cubic', curveOut: 'linear' }));
  assert.equal(badCurve.ok, false);
  assert.equal(badCurve.state, null);
  assert.ok(badCurve.errors.some((e) => e.includes('unknown curveIn')));
  const neg = deserializeFade({ fadeIn: -1, fadeOut: 0 });
  assert.equal(neg.ok, false);
});

test('applyFadeLength clamps to clip and sum cap, returns inverse', () => {
  const start = emptyFadeState();
  const r1 = applyFadeLength(start, 'in', 2, { clipDuration: 5 });
  assert.equal(r1.state.fadeIn, 2);
  assert.deepEqual(r1.inverse, { type: 'length', handle: 'in', value: 0 });

  const r2 = applyFadeLength(r1.state, 'out', 9, { clipDuration: 5 });
  assert.equal(r2.state.fadeOut, 3);
  assert.equal(r2.state.fadeIn + r2.state.fadeOut, 5);

  const r3 = applyFadeLength(r2.state, 'in', -4, { clipDuration: 5 });
  assert.equal(r3.state.fadeIn, 0);

  assert.equal(applyFadeLength(start, 'in', 3, { clipDuration: 5, maxSumRatio: 0.5 }).state.fadeIn, 2.5);
  assert.throws(() => applyFadeLength(start, 'mid', 1, { clipDuration: 5 }), RangeError);
});

test('setFadeCurve and undo restore previous values', () => {
  const start = emptyFadeState();
  const edited = applyFadeLength(start, 'in', 1.5, { clipDuration: 4 });
  const curved = setFadeCurve(edited.state, 'out', 'exponential');
  assert.equal(curved.state.curveOut, 'exponential');
  assert.equal(curved.inverse.value, 'linear');

  const undoneCurve = undoFade(curved.state, curved.inverse);
  assert.equal(undoneCurve.curveOut, 'linear');
  const undoneLen = undoFade(undoneCurve, edited.inverse);
  assert.equal(undoneLen.fadeIn, 0);
  assert.deepEqual(undoFade(undoneLen, null), undoneLen);
  assert.throws(() => setFadeCurve(start, 'in', 'bad'), RangeError);
  assert.throws(() => setFadeCurve(start, 'both', 'linear'), RangeError);
});
