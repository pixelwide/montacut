import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAN_MIN,
  PAN_MAX,
  MODES,
  LAWS,
  createPanBalance,
  assertFinite,
  clampPan,
  gainsFor,
  samplePan,
  sampleGains,
  panPointsInRange,
  setPan,
  centerPan,
  setMode,
  setLaw,
  setKeyframes,
  resetPanBalance,
  applyInverse,
  serializePanBalance,
  deserializePanBalance,
} from './pan-balance-ui.mjs';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~= ${b}`);

test('defaults and constants', () => {
  assert.deepEqual(createPanBalance(), {
    mode: 'pan', law: 'constant-power', value: 0, keyframes: [],
  });
  assert.equal(PAN_MIN, -1);
  assert.equal(PAN_MAX, 1);
  assert.deepEqual(MODES, ['pan', 'balance']);
  assert.deepEqual(LAWS, ['constant-power', 'linear', 'minus3db', 'minus6db']);
});

test('clampPan clamps out-of-range and rejects non-finite', () => {
  assert.equal(clampPan(5), 1);
  assert.equal(clampPan(-9), -1);
  assert.equal(clampPan(0.25), 0.25);
  for (const bad of [NaN, Infinity, -Infinity, '0.5', null, undefined]) {
    assert.throws(() => clampPan(bad), TypeError);
    assert.throws(() => assertFinite(bad), TypeError);
  }
});

test('createPanBalance validates enums and clamps value/keyframes', () => {
  assert.throws(() => createPanBalance({ mode: 'wide' }), RangeError);
  assert.throws(() => createPanBalance({ law: 'bogus' }), RangeError);
  assert.throws(() => createPanBalance({ value: NaN }), TypeError);
  assert.throws(() => createPanBalance(null), TypeError);
  const s = createPanBalance({
    value: 3,
    keyframes: [{ time: 2, value: -4 }, { time: 0, value: 0.5 }, { time: 0, value: -0.5 }],
  });
  assert.equal(s.value, 1);
  assert.deepEqual(s.keyframes, [{ time: 0, value: -0.5 }, { time: 2, value: -1 }]);
});

test('constant-power law and minus3db alias', () => {
  const c = gainsFor(0, { law: 'constant-power' });
  near(c.left, Math.SQRT1_2);
  near(c.right, Math.SQRT1_2);
  near(c.left ** 2 + c.right ** 2, 1);
  const hardL = gainsFor(-1, { law: 'constant-power' });
  near(hardL.left, 1);
  near(hardL.right, 0);
  const hardR = gainsFor(1, { law: 'constant-power' });
  near(hardR.left, 0);
  near(hardR.right, 1);
  assert.deepEqual(gainsFor(0.3, { law: 'minus3db' }), gainsFor(0.3, { law: 'constant-power' }));
});

test('linear and minus6db laws', () => {
  assert.deepEqual(gainsFor(0, { law: 'linear' }), { left: 1, right: 1 });
  assert.deepEqual(gainsFor(0.4, { law: 'linear' }), { left: 0.6, right: 1 });
  assert.deepEqual(gainsFor(-0.4, { law: 'linear' }), { left: 1, right: 0.6 });
  assert.deepEqual(gainsFor(0, { law: 'minus6db' }), { left: 0.5, right: 0.5 });
  assert.deepEqual(gainsFor(1, { law: 'minus6db' }), { left: 0, right: 1 });
  assert.deepEqual(gainsFor(-1, { law: 'minus6db' }), { left: 1, right: 0 });
});

test('balance mode attenuates stereo source without boost', () => {
  assert.deepEqual(gainsFor(0, { mode: 'balance' }), { left: 1, right: 1 });
  assert.deepEqual(gainsFor(0.5, { mode: 'balance' }), { left: 0.5, right: 1 });
  assert.deepEqual(gainsFor(-0.5, { mode: 'balance' }), { left: 1, right: 0.5 });
  assert.deepEqual(gainsFor(2, { mode: 'balance' }), { left: 0, right: 1 });
  // law does not change balance attenuation
  assert.deepEqual(
    gainsFor(0.5, { mode: 'balance', law: 'minus6db' }),
    gainsFor(0.5, { mode: 'balance', law: 'linear' }),
  );
  assert.throws(() => gainsFor(0, { mode: 'nope' }), RangeError);
  assert.throws(() => gainsFor(0, { law: 'nope' }), RangeError);
  assert.throws(() => gainsFor(NaN), TypeError);
});

test('static value without keyframes', () => {
  const s = createPanBalance({ value: -0.5, mode: 'pan', law: 'linear' });
  assert.equal(samplePan(s, 0), -0.5);
  assert.equal(samplePan(s, 999), -0.5);
  const g = sampleGains(s, 12);
  assert.equal(g.pan, -0.5);
  near(g.left, 1);
  near(g.right, 0.5);
});

test('keyframe interpolation clamps ends and rejects NaN time', () => {
  const s = createPanBalance({
    keyframes: [{ time: 0, value: -1 }, { time: 2, value: 1 }, { time: 4, value: 0 }],
  });
  assert.equal(samplePan(s, -5), -1);
  assert.equal(samplePan(s, 0), -1);
  assert.equal(samplePan(s, 1), 0);
  assert.equal(samplePan(s, 2), 1);
  assert.equal(samplePan(s, 3), 0.5);
  assert.equal(samplePan(s, 10), 0);
  assert.throws(() => samplePan(s, NaN), TypeError);
  assert.throws(() => createPanBalance({ keyframes: [{ time: NaN, value: 0 }] }), TypeError);
  assert.throws(() => createPanBalance({ keyframes: 'bad' }), TypeError);
});

test('panPointsInRange returns interpolated sample points including end', () => {
  const s = createPanBalance({
    law: 'linear',
    keyframes: [{ time: 0, value: -1 }, { time: 1, value: 1 }],
  });
  const pts = panPointsInRange(s, 0, 1, 0.5);
  assert.equal(pts.length, 3);
  assert.deepEqual(pts.map((p) => p.time), [0, 0.5, 1]);
  assert.deepEqual(pts.map((p) => p.pan), [-1, 0, 1]);
  near(pts[1].left, 1);
  near(pts[1].right, 1);
  const partial = panPointsInRange(s, 0, 0.8, 0.5);
  assert.deepEqual(partial.map((p) => p.time), [0, 0.5, 0.8]);
  assert.throws(() => panPointsInRange(s, 0, 1, 0), RangeError);
  assert.throws(() => panPointsInRange(s, 2, 1, 0.5), RangeError);
  assert.throws(() => panPointsInRange(s, 0, NaN, 0.5), TypeError);
});

test('setPan clamps, centerPan returns to zero, inverse restores', () => {
  const base = createPanBalance({ value: 0.3 });
  const loud = setPan(base, 7);
  assert.equal(loud.state.value, 1);
  assert.deepEqual(loud.inverse, { field: 'value', previous: 0.3 });
  assert.deepEqual(applyInverse(loud.state, loud.inverse), base);
  assert.equal(base.value, 0.3); // immutable

  const centered = centerPan(loud.state);
  assert.equal(centered.state.value, 0);
  assert.equal(applyInverse(centered.state, centered.inverse).value, 1);

  assert.throws(() => setPan(base, NaN), TypeError);
  assert.throws(() => applyInverse(base, null), TypeError);
  assert.throws(() => applyInverse(base, { field: 'unknown' }), RangeError);
});

test('mode, law, keyframe edits and reset round-trip through inverse', () => {
  const base = createPanBalance();
  const m = setMode(base, 'balance');
  assert.equal(m.state.mode, 'balance');
  assert.equal(applyInverse(m.state, m.inverse).mode, 'pan');
  assert.throws(() => setMode(base, 'x'), RangeError);

  const l = setLaw(base, 'minus6db');
  assert.equal(l.state.law, 'minus6db');
  assert.equal(applyInverse(l.state, l.inverse).law, 'constant-power');
  assert.throws(() => setLaw(base, 'x'), RangeError);

  const k = setKeyframes(base, [{ time: 1, value: 0.2 }]);
  assert.equal(k.state.keyframes.length, 1);
  assert.deepEqual(applyInverse(k.state, k.inverse).keyframes, []);
  assert.throws(() => setKeyframes(base, [{ time: NaN, value: 0 }]), TypeError);

  const edited = setPan(setMode(setLaw(base, 'linear').state, 'balance').state, 0.8).state;
  const r = resetPanBalance(edited);
  assert.deepEqual(r.state, base);
  assert.deepEqual(applyInverse(r.state, r.inverse), edited);
  assert.deepEqual(r.inverse, { field: 'state', previous: edited });
});

test('serialize/deserialize round-trip and validation', () => {
  const s = createPanBalance({
    mode: 'balance',
    law: 'minus6db',
    value: -0.25,
    keyframes: [{ time: 0, value: 1 }, { time: 1, value: -1 }],
  });
  const json = serializePanBalance(s);
  assert.equal(json, serializePanBalance(s));
  assert.deepEqual(deserializePanBalance(json), s);
  assert.throws(() => deserializePanBalance('{bad'), SyntaxError);
  assert.throws(() => deserializePanBalance('{"version":2}'), RangeError);
  assert.throws(() => deserializePanBalance('{"version":1,"value":null}'), TypeError);
  assert.throws(() => deserializePanBalance('{"version":1,"mode":"x"}'), RangeError);
  assert.throws(() => deserializePanBalance(42), TypeError);
  assert.throws(() => deserializePanBalance('{"version":1,"law":"x"}'), RangeError);
  assert.throws(() => deserializePanBalance('{"version":1,"keyframes":[{"time":1,"value":"a"}]}'), TypeError);
});
