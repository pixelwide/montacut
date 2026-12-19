import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURVES, createFadeState, clampFadeLength, normalizeFadeState, applyFadeEdit,
  applyFadeRecipe, gainAt, sampleFadeGains, fadeGainAt,
  serializeFadeState, deserializeFadeState,
} from '../src/modules/monta-audio-fade-curve-ui-prep.mjs';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const base = () => createFadeState({
  clipDuration: 4,
  in: { length: 1, curve: 'linear' },
  out: { length: 1, curve: 'exponential' },
});
test('clampFadeLength clamps or rejects clip-length overflow', () => {
  assert.deepEqual(clampFadeLength(2, 4), { length: 2, requested: 2, clamped: false });
  assert.deepEqual(clampFadeLength(6, 4), { length: 4, requested: 6, clamped: true });
  assert.throws(() => clampFadeLength(6, 4, { onOverflow: 'reject' }), RangeError);
  assert.throws(() => clampFadeLength(-1, 4), RangeError);
  assert.throws(() => clampFadeLength(1, -4), RangeError);
  assert.throws(() => clampFadeLength(1, 4, { onOverflow: 'x' }), RangeError);
});
test('normalizeFadeState clamps over-length sides and scales overlap proportionally', () => {
  const clamped = normalizeFadeState({
    clipDuration: 2, in: { length: 5, curve: 'linear' }, out: { length: 0, curve: 'linear' },
  });
  near(clamped.in.length, 2);
  assert.equal(clamped.out.length, 0);
  assert.ok(Object.isFrozen(clamped) && Object.isFrozen(clamped.in));
  const scaled = normalizeFadeState({
    clipDuration: 4, in: { length: 3, curve: 's-curve' }, out: { length: 3, curve: 'exponential' },
  });
  near(scaled.in.length, 2);
  near(scaled.out.length, 2);
  assert.equal(scaled.in.curve, 's-curve');
  assert.throws(() => normalizeFadeState({
    clipDuration: 3, in: { length: 2, curve: 'linear' }, out: { length: 2, curve: 'linear' },
  }, { onOverflow: 'reject' }), RangeError);
});
test('zero-length fades and zero-duration clips are handled', () => {
  const empty = createFadeState({ clipDuration: 4 });
  assert.deepEqual(empty.in, { length: 0, curve: 'linear' });
  assert.deepEqual(empty.out, { length: 0, curve: 'linear' });
  assert.equal(fadeGainAt(empty, 'in', 0), 1);
  assert.equal(fadeGainAt(empty, 'out', 4), 1);
  const zeroClip = normalizeFadeState({
    clipDuration: 0, in: { length: 1, curve: 'linear' }, out: { length: 1, curve: 'linear' },
  });
  assert.equal(zeroClip.in.length, 0);
  assert.equal(zeroClip.out.length, 0);
  const cleared = applyFadeEdit(base(), { in: { length: 0 } });
  assert.equal(cleared.in.length, 0);
  assert.equal(cleared.in.curve, 'linear');
  assert.equal(cleared.out.length, 1);
});
test('curve gains: endpoints, monotonicity, shape, and invalid input', () => {
  const grid = Array.from({ length: 101 }, (_, i) => i / 100);
  for (const curve of CURVES) {
    for (const t of grid) {
      const g = gainAt(curve, t);
      assert.ok(g >= 0 && g <= 1);
      assert.ok(g >= (t === 0 ? 0 : gainAt(curve, t - 0.01)) - 1e-12);
    }
    assert.equal(gainAt(curve, 0), 0); assert.equal(gainAt(curve, 1), 1);
  }
  near(gainAt('linear', 0.3), 0.3);
  near(gainAt('exponential', 0.5), 0.25);
  near(gainAt('s-curve', 0.5), 0.5);
  assert.ok(gainAt('s-curve', 0.1) < gainAt('linear', 0.1));
  assert.throws(() => gainAt('cubic', 0.5), RangeError);
  assert.throws(() => gainAt('linear', 1.5), RangeError);
  assert.throws(() => gainAt('linear', NaN), RangeError);
});
test('sampleFadeGains returns mirrored in/out samples per curve', () => {
  for (const curve of CURVES) {
    const samples = sampleFadeGains(curve, 5);
    assert.equal(samples.length, 5);
    assert.equal(samples[0].t, 0); assert.equal(samples[4].t, 1);
    near(samples[0].in, 0);
    near(samples[0].out, 1);
    near(samples[4].in, 1);
    near(samples[4].out, 0);
    for (const s of samples) near(s.out, gainAt(curve, 1 - s.t));
  }
  assert.throws(() => sampleFadeGains('linear', 1), RangeError);
  assert.throws(() => sampleFadeGains('linear', 2.5), RangeError);
  assert.throws(() => sampleFadeGains('bogus', 3), RangeError);
});
test('fadeGainAt follows curve envelopes inside fade regions only', () => {
  const s = createFadeState({
    clipDuration: 10, in: { length: 2, curve: 'exponential' }, out: { length: 4, curve: 'linear' },
  });
  near(fadeGainAt(s, 'in', 1), 0.25);
  assert.equal(fadeGainAt(s, 'in', 3), 1);
  assert.equal(fadeGainAt(s, 'out', 5), 1);
  near(fadeGainAt(s, 'out', 8), 0.5);
  near(fadeGainAt(s, 'out', 10), 0);
  assert.throws(() => fadeGainAt(s, 'middle', 1), RangeError);
  assert.throws(() => fadeGainAt(s, 'in', NaN), RangeError);
});
test('applyFadeEdit merges partial edits, shrinks overlap, and stays immutable', () => {
  const start = base();
  const next = applyFadeEdit(start, { in: { length: 4, curve: 's-curve' } });
  near(next.in.length, 3.2);
  near(next.out.length, 0.8);
  assert.equal(next.in.curve, 's-curve');
  assert.equal(next.out.curve, 'exponential');
  assert.equal(start.in.length, 1);
  assert.throws(() => { next.in.length = 9; }, TypeError);
  assert.throws(() => applyFadeEdit(start, { in: { length: 4 } }, { onOverflow: 'reject' }), RangeError);
  assert.throws(() => applyFadeEdit(start, { middle: {} }), RangeError);
  assert.throws(() => applyFadeEdit(start, { out: { curve: 'nope' } }), RangeError);
});
test('applyFadeRecipe accepts the same edit object or JSON string', () => {
  const recipe = { in: { length: 0.5, curve: 'exponential' }, out: { curve: 's-curve' } };
  const fromObject = applyFadeRecipe(base(), recipe);
  const fromJson = applyFadeRecipe(base(), JSON.stringify(recipe));
  assert.deepEqual(fromObject, fromJson);
  assert.equal(fromObject.in.curve, 'exponential');
  assert.equal(fromObject.out.curve, 's-curve');
  assert.equal(fromObject.in.length, 0.5);
  assert.equal(fromObject.out.length, 1);
  assert.throws(() => applyFadeRecipe(base(), '{bad'), TypeError);
});
test('serialization round-trips and rejects malformed input', () => {
  const s = base();
  const json = serializeFadeState(s);
  assert.deepEqual(deserializeFadeState(json), s);
  const parsed = JSON.parse(json);
  assert.equal(parsed.version, 1);
  assert.throws(() => deserializeFadeState('{bad'), TypeError);
  assert.throws(() => deserializeFadeState(123), TypeError);
  assert.throws(() => deserializeFadeState(JSON.stringify({ ...parsed, version: 2 })), RangeError);
  assert.throws(() => deserializeFadeState(JSON.stringify({ ...parsed, extra: true })), RangeError);
  for (const bad of [
    { ...parsed, in: { length: 3, curve: 'linear' }, out: { length: 3, curve: 'linear' } },
    { ...parsed, in: { length: 1, curve: 'unknown' } },
    { ...parsed, in: { length: -1, curve: 'linear' } },
  ]) assert.throws(() => deserializeFadeState(JSON.stringify(bad)), RangeError);
});
