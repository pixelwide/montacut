import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PARAM_RANGES,
  PARAM_KEYS,
  PRESETS,
  getPresetNames,
  clampParam,
  normalizeParams,
  validateParams,
  applyPreset,
  computeGainReduction,
  computeOutputLevel,
  simulateEnvelope,
  serializeParams,
  deserializeParams,
} from '../src/modules/audio-compressor-ratio-ui.mjs';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('normalizeParams fills defaults and clamps out-of-range values', () => {
  assert.deepEqual(normalizeParams(), {
    threshold: -18, ratio: 3, knee: 6, attack: 5, release: 120, makeup: 4,
  });
  const clamped = normalizeParams({
    threshold: 99, ratio: 99, knee: 99, attack: 9999, release: 99999, makeup: 99,
  });
  for (const key of PARAM_KEYS) {
    assert.equal(clamped[key], PARAM_RANGES[key].max, key);
  }
  const low = normalizeParams({ threshold: -999, ratio: 0, knee: -5, attack: -1, release: -1, makeup: -5 });
  for (const key of PARAM_KEYS) {
    assert.equal(low[key], PARAM_RANGES[key].min, key);
  }
});

test('clampParam handles NaN and unknown keys', () => {
  assert.equal(clampParam('ratio', Number.NaN), PARAM_RANGES.ratio.default);
  assert.equal(clampParam('knee', 100), 24);
  assert.throws(() => clampParam('bogus', 1), /Unknown compressor param/);
});

test('validateParams accepts valid and rejects invalid/missing fields', () => {
  assert.equal(validateParams(normalizeParams(PRESETS.speech)).ok, true);
  const missing = validateParams({ threshold: -10 });
  assert.equal(missing.ok, false);
  assert.equal(missing.errors.length, 5);
  const bad = validateParams({ ...PRESETS.music, ratio: 50, knee: 'x' });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 2);
  assert.equal(validateParams(null).ok, false);
});

test('presets: names, application, overrides, and unknown preset error', () => {
  assert.deepEqual(getPresetNames().sort(), ['limiter', 'music', 'speech']);
  const speech = applyPreset('speech');
  assert.deepEqual(speech, normalizeParams(PRESETS.speech));
  const custom = applyPreset('music', { threshold: -24, makeup: 99 });
  assert.equal(custom.threshold, -24);
  assert.equal(custom.makeup, 24);
  assert.equal(custom.ratio, PRESETS.music.ratio);
  assert.throws(() => applyPreset('podcast'), /Unknown preset: podcast/);
  assert.throws(() => applyPreset('toString'), /Unknown preset/);
});

test('below threshold produces no gain reduction (hard knee)', () => {
  const p = { threshold: -20, ratio: 4, knee: 0, attack: 0, release: 0, makeup: 0 };
  assert.equal(computeGainReduction(-40, p), 0);
  assert.equal(computeGainReduction(-20, p), 0);
  assert.equal(computeGainReduction(-20.0001, p), 0);
});

test('above threshold applies linear ratio slope and makeup gain', () => {
  const p = { threshold: -20, ratio: 4, knee: 0, attack: 0, release: 0, makeup: 6 };
  close(computeGainReduction(-10, p), 7.5);
  close(computeOutputLevel(-10, p), -11.5);
  close(computeGainReduction(-20, p), 0);
  close(computeOutputLevel(-40, p), -34);
  assert.equal(computeGainReduction(-10, { ...p, ratio: 1 }), 0);
});

test('soft knee is continuous and bounded between the two knee edges', () => {
  const p = { threshold: -18, ratio: 4, knee: 12, attack: 0, release: 0, makeup: 0 };
  assert.equal(computeGainReduction(-24, p), 0);
  close(computeGainReduction(-12, p), 4.5);
  const atThreshold = computeGainReduction(-18, p);
  close(atThreshold, (0.75 * 6 ** 2) / 24);
  assert.ok(atThreshold > 0 && atThreshold < 4.5);
  // monotonic non-decreasing through the knee
  let prev = -1;
  for (let x = -30; x <= 0; x += 0.5) {
    const gr = computeGainReduction(x, p);
    assert.ok(gr >= prev - 1e-9, `not monotonic at ${x}`);
    prev = gr;
  }
});

test('knee=0 equals soft-knee limit at the edges and handles NaN input', () => {
  const hard = { threshold: -12, ratio: 8, knee: 0, attack: 0, release: 0, makeup: 0 };
  const soft = { ...hard, knee: 0.0001 };
  close(computeGainReduction(-6, hard), computeGainReduction(-6, soft), 1e-4);
  assert.equal(computeGainReduction(Number.NaN, hard), 0);
  assert.equal(computeOutputLevel(Number.NaN, hard), 0);
});

test('simulateEnvelope on empty series returns empty arrays and zero max', () => {
  const res = simulateEnvelope([], PRESETS.speech);
  assert.deepEqual(res.gainReductionDb, []);
  assert.deepEqual(res.outputDb, []);
  assert.equal(res.maxGainReductionDb, 0);
  assert.equal(simulateEnvelope(undefined, PRESETS.speech).gainReductionDb.length, 0);
});

test('simulateEnvelope attack rises slower than release falls', () => {
  const p = { threshold: -20, ratio: 4, knee: 0, attack: 10, release: 100, makeup: 0 };
  const levels = Array(200).fill(-10); // 10 dB over threshold -> target 7.5 dB GR
  const fast = simulateEnvelope(levels, { ...p, attack: 1 }, { blockMs: 1 });
  const slow = simulateEnvelope(levels, { ...p, attack: 50 }, { blockMs: 1 });
  assert.ok(slow.gainReductionDb[5] < fast.gainReductionDb[5]);
  const settled = simulateEnvelope(Array(5000).fill(-10), p, { blockMs: 1 });
  close(settled.gainReductionDb.at(-1), 7.5, 1e-3);
  assert.ok(settled.maxGainReductionDb <= 7.5 + 1e-9);
  // release tail decays toward zero
  const tail = simulateEnvelope([...Array(5000).fill(-10), ...Array(4000).fill(-60)], p, { blockMs: 1 });
  assert.ok(tail.gainReductionDb.at(-1) < 0.05);
  assert.ok(tail.gainReductionDb.at(-1) >= 0);
});

test('simulateEnvelope output equals input + makeup - smoothed GR', () => {
  const p = { threshold: -18, ratio: 3, knee: 6, attack: 5, release: 120, makeup: 4 };
  const res = simulateEnvelope([-30, -6, -6, -6, -40], p, { blockMs: 1 });
  for (let i = 0; i < 5; i++) {
    close(res.outputDb[i], [-30, -6, -6, -6, -40][i] + p.makeup - res.gainReductionDb[i]);
  }
  assert.ok(res.outputDb.every(Number.isFinite));
  // 1:1 ratio never reduces
  const flat = simulateEnvelope([-6, -6], { ...p, ratio: 1 }, { blockMs: 1 });
  assert.equal(flat.maxGainReductionDb, 0);
});

test('serialization round-trips and rejects corrupt payloads', () => {
  const original = applyPreset('limiter', { threshold: -3.5, makeup: 1.2 });
  const json = serializeParams(original);
  assert.deepEqual(deserializeParams(json), original);
  // partial input gets normalized before serialization
  assert.deepEqual(deserializeParams(serializeParams({ threshold: -10 })), normalizeParams({ threshold: -10 }));
  assert.throws(() => deserializeParams('{not json'), /Invalid compressor params JSON/);
  assert.throws(() => deserializeParams(JSON.stringify({ version: 99, params: original })), /Unsupported schema version/);
  assert.throws(() => deserializeParams(JSON.stringify({ version: 1, params: { ...original, ratio: 99 } })), /Invalid compressor params/);
  assert.throws(() => deserializeParams(JSON.stringify({ version: 1, params: null })), /Invalid compressor params/);
  assert.throws(() => deserializeParams('null'), /must be an object/);
});
