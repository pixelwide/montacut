import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_BUCKETS,
  DEFAULT_FLOOR_DB,
  amplitudeToDb,
  computePeaks,
  normalizePeaks,
  peaksToDb,
} from './peaks.mjs';

test('empty input returns no peaks', () => {
  assert.deepEqual(computePeaks([]), []);
  assert.deepEqual(computePeaks(new Float32Array(0)), []);
  assert.deepEqual(computePeaks([], { buckets: 12 }), []);
});

test('computePeaks downsamples by bucketSize with min/max and indices', () => {
  const samples = [0.2, -0.5, 0.8, 0.1, -0.25, 0.25];
  const peaks = computePeaks(samples, { bucketSize: 3 });

  assert.deepEqual(peaks, [
    { start: 0, end: 3, min: -0.5, max: 0.8 },
    { start: 3, end: 6, min: -0.25, max: 0.25 },
  ]);
});

test('computePeaks splits into requested buckets using ceiling bucket size', () => {
  const samples = Float32Array.from([0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 1]);
  const peaks = computePeaks(samples, { buckets: 3 });

  // ceil(7 / 3) = 3 samples per bucket -> [0,3), [3,6), [6,7)
  assert.deepEqual(peaks, [
    { start: 0, end: 3, min: -0.25, max: 0.5 },
    { start: 3, end: 6, min: -0.75, max: 0.75 },
    { start: 6, end: 7, min: 1, max: 1 },
  ]);
});

test('computePeaks caps bucket count at sample length and uses default buckets', () => {
  assert.deepEqual(computePeaks([-1, 1], { buckets: 10 }), [
    { start: 0, end: 1, min: -1, max: -1 },
    { start: 1, end: 2, min: 1, max: 1 },
  ]);

  const samples = Array.from({ length: DEFAULT_BUCKETS }, (_, i) => i / DEFAULT_BUCKETS);
  const peaks = computePeaks(samples);
  assert.equal(peaks.length, DEFAULT_BUCKETS);
  assert.equal(peaks[0].start, 0);
  assert.equal(peaks.at(-1).end, samples.length);

  // Ceiling bucket size can produce fewer buckets than requested.
  const uneven = computePeaks(new Array(DEFAULT_BUCKETS + 1).fill(0.5));
  assert.equal(uneven.length, 51);
});

test('computePeaks validates inputs and options', () => {
  assert.throws(() => computePeaks(null), TypeError);
  assert.throws(() => computePeaks('nope'), TypeError);
  assert.throws(() => computePeaks(new DataView(new ArrayBuffer(8))), TypeError);
  assert.throws(() => computePeaks([0.1, Number.NaN]), RangeError);
  assert.throws(() => computePeaks([0.1, Infinity]), RangeError);
  assert.throws(() => computePeaks([0.1], { buckets: 0 }), RangeError);
  assert.throws(() => computePeaks([0.1], { buckets: 1.5 }), RangeError);
  assert.throws(() => computePeaks([0.1], { bucketSize: -1 }), RangeError);
  assert.throws(() => computePeaks([0.1], { buckets: 2, bucketSize: 2 }), RangeError);
  assert.throws(() => computePeaks([0.1], { buckets: '2' }), RangeError);
});

test('normalizePeaks scales to target without mutating input', () => {
  const peaks = [
    { start: 0, end: 2, min: -0.25, max: 0.5 },
    { start: 2, end: 4, min: -0.1, max: 0.2 },
  ];
  const snapshot = structuredClone(peaks);

  assert.deepEqual(normalizePeaks(peaks), [
    { start: 0, end: 2, min: -0.5, max: 1 },
    { start: 2, end: 4, min: -0.2, max: 0.4 },
  ]);
  assert.deepEqual(normalizePeaks(peaks, { target: 0.5 }), [
    { start: 0, end: 2, min: -0.25, max: 0.5 },
    { start: 2, end: 4, min: -0.1, max: 0.2 },
  ]);
  assert.deepEqual(peaks, snapshot);
});

test('normalizePeaks keeps silence at zero and validates input', () => {
  assert.deepEqual(normalizePeaks([{ start: 0, end: 2, min: 0, max: 0 }]), [
    { start: 0, end: 2, min: 0, max: 0 },
  ]);
  assert.deepEqual(normalizePeaks([]), []);
  assert.throws(() => normalizePeaks(null), TypeError);
  assert.throws(() => normalizePeaks([{ min: 0, max: 1 }], { target: 0 }), RangeError);
  assert.throws(() => normalizePeaks([{ min: 0, max: Number.NaN }]), RangeError);
});

test('amplitudeToDb converts linear amplitude and clamps to floor', () => {
  assert.equal(amplitudeToDb(1), 0);
  assert.ok(Math.abs(amplitudeToDb(0.5) - 20 * Math.log10(0.5)) < 1e-12);
  assert.ok(Math.abs(amplitudeToDb(-0.5) - 20 * Math.log10(0.5)) < 1e-12);
  assert.equal(amplitudeToDb(0), DEFAULT_FLOOR_DB);
  assert.equal(amplitudeToDb(1e-9), DEFAULT_FLOOR_DB);
  assert.equal(amplitudeToDb(1e-9, { floorDb: -100 }), -100);
  assert.ok(Math.abs(amplitudeToDb(0.1, { floorDb: -40 }) - -20) < 1e-12);
});

test('amplitudeToDb validates amplitude and floor', () => {
  assert.throws(() => amplitudeToDb(Number.NaN), RangeError);
  assert.throws(() => amplitudeToDb('0.5'), RangeError);
  assert.throws(() => amplitudeToDb(0.5, { floorDb: 1 }), RangeError);
  assert.throws(() => amplitudeToDb(0.5, { floorDb: -Infinity }), RangeError);
});

test('peaksToDb maps min/max amplitudes to dB', () => {
  const peaks = [
    { start: 0, end: 2, min: -0.5, max: 0.5 },
    { start: 2, end: 4, min: 0, max: 1 },
  ];
  const result = peaksToDb(peaks, { floorDb: -60 });

  assert.equal(result.length, 2);
  assert.deepEqual(result[0], {
    start: 0,
    end: 2,
    minDb: amplitudeToDb(-0.5, { floorDb: -60 }),
    maxDb: amplitudeToDb(0.5, { floorDb: -60 }),
  });
  assert.deepEqual(result[1], { start: 2, end: 4, minDb: -60, maxDb: 0 });
  assert.deepEqual(peaksToDb([]), []);
});

test('pipeline handles empty and non-empty audio end to end', () => {
  const empty = computePeaks(new Float32Array(0), { buckets: 4 });
  assert.deepEqual(peaksToDb(normalizePeaks(empty)), []);

  const samples = new Float32Array([0, 0.25, -0.5, 0.5, -0.125, 0.125]);
  const raw = computePeaks(samples, { bucketSize: 2 });
  const normalized = normalizePeaks(raw);
  const db = peaksToDb(normalized);

  assert.equal(normalized.length, 3);
  assert.equal(Math.max(...normalized.flatMap((p) => [Math.abs(p.min), Math.abs(p.max)])), 1);
  assert.equal(db.length, 3);
  for (const peak of db) {
    assert.ok(peak.minDb <= 0 && peak.maxDb <= 0);
    assert.ok(peak.minDb >= DEFAULT_FLOOR_DB && peak.maxDb >= DEFAULT_FLOOR_DB);
  }
});
