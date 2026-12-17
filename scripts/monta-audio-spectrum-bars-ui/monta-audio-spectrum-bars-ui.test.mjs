import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeBands,
  resampleBands,
  computeBarLayout,
  createPeakState,
  advancePeaks,
  serializePeakState,
  deserializePeakState,
  buildSpectrumFrame,
} from './monta-audio-spectrum-bars-ui.mjs';

test('normalizeBands: linear clamps to 0..1 and handles empty', () => {
  assert.deepEqual(normalizeBands([-0.5, 0.25, 1.5]), [0, 0.25, 1]);
  assert.deepEqual(normalizeBands([]), []);
});

test('normalizeBands: db scale maps minDb..maxDb to 0..1', () => {
  const out = normalizeBands([-90, -45, 0, -120, 6], { scale: 'db', minDb: -90, maxDb: 0 });
  assert.deepEqual(out, [0, 0.5, 1, 0, 1]);
});

test('normalizeBands: rejects invalid input and options', () => {
  assert.throws(() => normalizeBands('nope'), TypeError);
  assert.throws(() => normalizeBands([1, NaN]), TypeError);
  assert.throws(() => normalizeBands([1, '2']), TypeError);
  assert.throws(() => normalizeBands([0], { scale: 'log' }), RangeError);
  assert.throws(() => normalizeBands([0], { scale: 'db', minDb: 0, maxDb: 0 }), RangeError);
  assert.throws(() => normalizeBands([0], { minDb: Infinity }), TypeError);
});

test('resampleBands: averages buckets when downsampling', () => {
  assert.deepEqual(resampleBands([0, 1, 0, 1], 2), [0.5, 0.5]);
  assert.deepEqual(resampleBands([1, 0, 0, 0], 2), [0.5, 0]);
});

test('resampleBands: upsamples by nearest sample', () => {
  assert.deepEqual(resampleBands([0.2, 0.8], 4), [0.2, 0.2, 0.8, 0.8]);
});

test('resampleBands: empty input yields zeros; zero count yields empty', () => {
  assert.deepEqual(resampleBands([], 3), [0, 0, 0]);
  assert.deepEqual(resampleBands([0.5], 0), []);
  assert.deepEqual(resampleBands([], 0), []);
});

test('resampleBands: rejects invalid values and count', () => {
  assert.throws(() => resampleBands('x', 2), TypeError);
  assert.throws(() => resampleBands([1.2], 1), RangeError);
  assert.throws(() => resampleBands([-0.1], 1), RangeError);
  assert.throws(() => resampleBands([NaN], 1), TypeError);
  assert.throws(() => resampleBands([0.5], -1), RangeError);
  assert.throws(() => resampleBands([0.5], 1.5), RangeError);
});

test('computeBarLayout: places bars with gap and padding', () => {
  const { totalWidth, bars } = computeBarLayout({ count: 3, width: 10, gap: 4, padding: 2 });
  assert.equal(totalWidth, 2 * 2 + 3 * 10 + 2 * 4);
  assert.deepEqual(bars, [
    { index: 0, x: 2, width: 10 },
    { index: 1, x: 16, width: 10 },
    { index: 2, x: 30, width: 10 },
  ]);
});

test('computeBarLayout: zero bars keeps padding only', () => {
  const { totalWidth, bars } = computeBarLayout({ count: 0, width: 8, gap: 2, padding: 3 });
  assert.equal(totalWidth, 6);
  assert.deepEqual(bars, []);
});

test('computeBarLayout: rejects invalid geometry', () => {
  assert.throws(() => computeBarLayout({ count: -1, width: 4 }), RangeError);
  assert.throws(() => computeBarLayout({ count: 1, width: 0 }), RangeError);
  assert.throws(() => computeBarLayout({ count: 1, width: 4, gap: -1 }), RangeError);
  assert.throws(() => computeBarLayout({ count: 1, width: 4, padding: -1 }), RangeError);
  assert.throws(() => computeBarLayout({ count: 1, width: NaN }), TypeError);
});

test('advancePeaks: peak rises instantly and holds before decaying', () => {
  let state = createPeakState(1);
  state = advancePeaks(state, [0.8], 16);
  assert.equal(state.peaks[0], 0.8);
  assert.equal(state.holds[0], 250);
  state = advancePeaks(state, [0.2], 100);
  assert.equal(state.peaks[0], 0.8);
  assert.equal(state.holds[0], 150);
  state = advancePeaks(state, [0.2], 50);
  assert.equal(state.peaks[0], 0.8);
  assert.equal(state.holds[0], 100);
});

test('advancePeaks: decays after hold and never falls below current value', () => {
  let state = { peaks: [0.8], holds: [0] };
  state = advancePeaks(state, [0.2], 1000, { decayPerSecond: 0.5 });
  assert.ok(Math.abs(state.peaks[0] - 0.3) < 1e-9);
  state = advancePeaks(state, [0.2], 1000, { decayPerSecond: 0.5 });
  assert.equal(state.peaks[0], 0.2);
  state = advancePeaks(state, [0.5], 16);
  assert.equal(state.peaks[0], 0.5);
  assert.equal(state.holds[0], 250);
});

test('advancePeaks: overflow past hold decays in the same step', () => {
  const state = { peaks: [1], holds: [100] };
  const next = advancePeaks(state, [0], 600, { decayPerSecond: 1, holdMs: 100 });
  assert.ok(Math.abs(next.peaks[0] - 0.5) < 1e-9);
  assert.equal(next.holds[0], 0);
});

test('advancePeaks: rejects invalid inputs and preserves immutability', () => {
  const state = createPeakState(2);
  assert.throws(() => advancePeaks(state, [0.5], 16), RangeError);
  assert.throws(() => advancePeaks(state, [0.5, 0.5], -1), RangeError);
  assert.throws(() => advancePeaks(state, [0.5, 0.5], NaN), TypeError);
  assert.throws(() => advancePeaks(state, [1.5, 0], 16), RangeError);
  assert.throws(() => advancePeaks(state, [0.5, 0.5], 16, { holdMs: -1 }), RangeError);
  const next = advancePeaks(state, [0.5, 0.5], 16);
  assert.deepEqual(state.peaks, [0, 0]);
  assert.notEqual(next.peaks, state.peaks);
});

test('peak state serialization round-trips', () => {
  const state = advancePeaks(createPeakState(2), [0.4, 0.9], 16);
  const json = serializePeakState(state);
  assert.equal(typeof json, 'string');
  const restored = deserializePeakState(json);
  assert.deepEqual(restored, state);
  assert.deepEqual(deserializePeakState(serializePeakState(restored)), state);
});

test('deserializePeakState rejects malformed payloads', () => {
  assert.throws(() => deserializePeakState(42), TypeError);
  assert.throws(() => deserializePeakState('{bad'), TypeError);
  assert.throws(() => deserializePeakState('{"version":2,"peaks":[],"holds":[]}'), RangeError);
  assert.throws(() => deserializePeakState('{"version":1,"peaks":[0.5],"holds":[]}'), TypeError);
  assert.throws(() => deserializePeakState('{"version":1,"peaks":[2],"holds":[0]}'), RangeError);
  assert.throws(() => deserializePeakState('{"version":1,"peaks":[0.5],"holds":[-1]}'), RangeError);
});

test('buildSpectrumFrame: builds bars with peaks and carries state', () => {
  const frame = buildSpectrumFrame({
    raw: [-10, -40, -20, 0],
    normalize: { scale: 'db', minDb: -50, maxDb: 0 },
    barCount: 2,
    width: 10,
    gap: 5,
    padding: 1,
    dtMs: 16,
  });
  assert.equal(frame.totalWidth, 2 + 20 + 5);
  assert.equal(frame.bars.length, 2);
  assert.equal(frame.bars[0].x, 1);
  assert.equal(frame.bars[1].x, 16);
  assert.ok(Math.abs(frame.bars[0].value - 0.5) < 1e-9);
  assert.ok(Math.abs(frame.bars[1].value - 0.8) < 1e-9);
  assert.ok(Math.abs(frame.bars[1].peak - 0.8) < 1e-9);
  assert.equal(frame.state.peaks.length, 2);

  const next = buildSpectrumFrame({
    raw: [-50, -50, -50, -50],
    normalize: { scale: 'db', minDb: -50, maxDb: 0 },
    barCount: 2,
    state: frame.state,
    dtMs: 100,
  });
  assert.equal(next.bars[0].value, 0);
  assert.equal(next.bars[1].peak, 0.8);
  assert.equal(next.state.holds[0], 150);
});
test('buildSpectrumFrame: empty input is safe with or without barCount', () => {
  const empty = buildSpectrumFrame({ raw: [] });
  assert.equal(empty.totalWidth, 0);
  assert.deepEqual(empty.bars, []);
  const zeros = buildSpectrumFrame({ raw: [], barCount: 3, width: 4, gap: 1 });
  assert.equal(zeros.bars.length, 3);
  assert.deepEqual(zeros.bars.map((b) => b.value), [0, 0, 0]);
  assert.equal(zeros.totalWidth, 14);
});
