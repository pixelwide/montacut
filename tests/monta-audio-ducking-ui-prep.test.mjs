import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS, DEFAULTS, dbToGain, validateSettings, mergeIntervals, buildRegions,
  buildEnvelope, applyRecipe, serializeConfig, deserializeConfig,
} from '../src/modules/monta-audio-ducking-ui-prep.mjs';

const approx = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
test('defaults and validateSettings accept valid settings', () => {
  const s = validateSettings(DEFAULTS);
  assert.deepEqual(s, DEFAULTS);
  assert.deepEqual(validateSettings({ duckDb: -6 }), { ...DEFAULTS, duckDb: -6 });
  assert.deepEqual(validateSettings({}, { duckDb: -20, attackMs: 0, releaseMs: 0, holdMs: 0 }),
    { duckDb: -20, attackMs: 0, releaseMs: 0, holdMs: 0 });
});
test('validateSettings rejects out-of-range, wrong types and unknown keys', () => {
  assert.throws(() => validateSettings({ duckDb: 1 }), RangeError);
  assert.throws(() => validateSettings({ duckDb: LIMITS.duckDb.min - 1 }), RangeError);
  assert.throws(() => validateSettings({ attackMs: -1 }), RangeError);
  assert.throws(() => validateSettings({ releaseMs: 3001 }), RangeError);
  assert.throws(() => validateSettings({ holdMs: 5001 }), RangeError);
  assert.throws(() => validateSettings({ duckDb: NaN }), TypeError);
  assert.throws(() => validateSettings({ attackMs: '100' }), TypeError);
  assert.throws(() => validateSettings(null), TypeError);
  assert.throws(() => validateSettings({ nope: 1 }), RangeError);
});
test('mergeIntervals sorts and merges overlapping or touching intervals', () => {
  const merged = mergeIntervals([
    { start: 3, end: 4 }, { start: 0, end: 1 }, { start: 0.5, end: 1.2 }, { start: 1.2, end: 2 },
  ]);
  assert.deepEqual(merged, [{ start: 0, end: 2 }, { start: 3, end: 4 }]);
});
test('mergeIntervals rejects invalid and out-of-range intervals', () => {
  assert.throws(() => mergeIntervals([{ start: -1, end: 1 }]), RangeError);
  assert.throws(() => mergeIntervals([{ start: 1, end: 1 }]), RangeError);
  assert.throws(() => mergeIntervals([{ start: 2, end: 1 }]), RangeError);
  assert.throws(() => mergeIntervals([{ start: 0, end: Infinity }]), TypeError);
  assert.throws(() => mergeIntervals([{ start: 0, end: 2 }], { duration: 1 }), RangeError);
  assert.throws(() => mergeIntervals('x'), TypeError);
  assert.throws(() => mergeIntervals([], { duration: 0 }), RangeError);
});
test('buildRegions applies attack, hold and release timing', () => {
  const settings = { duckDb: -12, attackMs: 200, releaseMs: 400, holdMs: 500 };
  const [r] = buildRegions([{ start: 1, end: 2 }], settings, { duration: 5 });
  assert.equal(r.start, 1);
  assert.equal(r.end, 2);
  approx(r.attackEnd, 1.2);
  approx(r.holdEnd, 2.5);
  approx(r.releaseEnd, 2.9);
  assert.equal(r.duckDb, -12);
  approx(r.gain, dbToGain(-12));
});
test('buildRegions merges overlapping duck envelopes into one region', () => {
  const settings = { duckDb: -10, attackMs: 100, releaseMs: 200, holdMs: 300 };
  const regions = buildRegions([{ start: 0, end: 1 }, { start: 1.5, end: 2 }], settings);
  assert.equal(regions.length, 1);
  approx(regions[0].start, 0);
  approx(regions[0].end, 2);
  approx(regions[0].releaseEnd, 2.5);
});
test('buildRegions clamps release to duration and keeps zero-length fades valid', () => {
  const s = { duckDb: -6, attackMs: 0, releaseMs: 0, holdMs: 0 };
  const [r] = buildRegions([{ start: 0.5, end: 0.8 }], s, { duration: 1 });
  assert.equal(r.attackEnd, 0.5);
  assert.equal(r.holdEnd, 0.8);
  assert.equal(r.releaseEnd, 0.8);
  const [clamped] = buildRegions([{ start: 0, end: 0.9 }], { ...s, releaseMs: 1000 }, { duration: 1 });
  assert.equal(clamped.releaseEnd, 1);
});
test('buildEnvelope emits time/gain pairs including boundaries', () => {
  const s = { duckDb: -6, attackMs: 100, releaseMs: 200, holdMs: 0 };
  const regions = buildRegions([{ start: 1, end: 2 }], s, { duration: 3 });
  const env = buildEnvelope(regions, { duration: 3 });
  assert.deepEqual(env.map((p) => p.time), [0, 1, 1.1, 2, 2.2, 3]);
  assert.equal(env[0].gain, 1);
  assert.equal(env[5].gain, 1);
  approx(env[2].gain, dbToGain(-6));
  approx(env[3].gain, dbToGain(-6));
});
test('buildEnvelope handles no voice intervals and validates input', () => {
  assert.deepEqual(buildEnvelope([], { duration: 4 }), [
    { time: 0, gain: 1 }, { time: 4, gain: 1 },
  ]);
  assert.throws(() => buildEnvelope('x'), TypeError);
  assert.throws(() => buildEnvelope([], { duration: -1 }), RangeError);
});
test('buildEnvelope collapses zero-length attack to ducked gain', () => {
  const s = { duckDb: -12, attackMs: 0, releaseMs: 400, holdMs: 500 };
  const regions = buildRegions([{ start: 0, end: 1 }], s, { duration: 3 });
  const env = buildEnvelope(regions, { duration: 3 });
  approx(env.find((p) => p.time === 0).gain, dbToGain(-12));
  assert.equal(env[env.length - 1].gain, 1);
  approx(regions[0].releaseEnd, 1.9);
});
test('applyRecipe applies object and JSON string recipes', () => {
  const base = validateSettings({ duckDb: -10 });
  const out = applyRecipe(base, { duckDb: -18, attackMs: 50, intervals: [{ start: 2, end: 3 }, { start: 0, end: 1 }] });
  assert.equal(out.settings.duckDb, -18);
  assert.equal(out.settings.attackMs, 50);
  assert.equal(out.settings.releaseMs, base.releaseMs);
  assert.deepEqual(out.intervals, [{ start: 0, end: 1 }, { start: 2, end: 3 }]);
  const viaJson = applyRecipe(base, JSON.stringify({ holdMs: 0 }));
  assert.deepEqual(viaJson, { settings: { ...base, holdMs: 0 } });
});
test('applyRecipe rejects bad recipes', () => {
  assert.throws(() => applyRecipe(DEFAULTS, { duckDb: 5 }), RangeError);
  assert.throws(() => applyRecipe(DEFAULTS, { bogus: 1 }), RangeError);
  assert.throws(() => applyRecipe(DEFAULTS, '{bad'), SyntaxError);
  assert.throws(() => applyRecipe(DEFAULTS, 42), TypeError);
});
test('serializeConfig / deserializeConfig round-trip', () => {
  const config = {
    settings: { duckDb: -15, attackMs: 150, releaseMs: 350, holdMs: 250 },
    intervals: [{ start: 4, end: 5 }, { start: 0, end: 1.5 }, { start: 1, end: 2 }],
  };
  const json = serializeConfig(config);
  assert.equal(typeof json, 'string');
  const back = deserializeConfig(json);
  assert.deepEqual(back.settings, config.settings);
  assert.deepEqual(back.intervals, [{ start: 0, end: 2 }, { start: 4, end: 5 }]);
  assert.deepEqual(deserializeConfig(JSON.parse(json)), back);
  assert.throws(() => deserializeConfig('{bad'), SyntaxError);
  assert.throws(() => deserializeConfig(JSON.stringify({ version: 2, settings: config.settings })), RangeError);
  assert.throws(() => serializeConfig({ settings: { duckDb: 3 } }), RangeError);
});
test('out-of-range interval rejects during envelope pipeline', () => {
  assert.throws(() => buildRegions([{ start: 0, end: 2 }], DEFAULTS, { duration: 1 }), RangeError);
  assert.throws(() => serializeConfig({ settings: DEFAULTS, intervals: [{ start: 0, end: -1 }] }), RangeError);
});
