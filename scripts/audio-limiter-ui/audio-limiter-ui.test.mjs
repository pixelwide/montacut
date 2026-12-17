import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITER_LIMITS,
  LIMITER_PRESETS,
  DEFAULT_LIMITER_SETTINGS,
  normalizeSettings,
  validateSettings,
  listPresets,
  isPresetName,
  applyPreset,
  getPreset,
  estimateLimiter,
  serializeSettings,
  deserializeSettings,
} from './audio-limiter-ui.mjs';

test('defaults and limits are exposed', () => {
  assert.deepEqual(DEFAULT_LIMITER_SETTINGS, { ceilingDb: -1, releaseMs: 100, inputGainDb: 0 });
  assert.equal(LIMITER_LIMITS.ceilingDb.min, -12);
  assert.equal(LIMITER_LIMITS.releaseMs.max, 1000);
  assert.equal(LIMITER_LIMITS.inputGainDb.min, -24);
});

test('normalize clamps out-of-range values on both sides', () => {
  assert.deepEqual(
    normalizeSettings({ ceilingDb: -99, releaseMs: 1, inputGainDb: -100 }),
    { ceilingDb: -12, releaseMs: 10, inputGainDb: -24 },
  );
  assert.deepEqual(
    normalizeSettings({ ceilingDb: 5, releaseMs: 9999, inputGainDb: 99 }),
    { ceilingDb: 0, releaseMs: 1000, inputGainDb: 24 },
  );
});

test('normalize accepts in-range numeric strings and trims extra keys', () => {
  assert.deepEqual(
    normalizeSettings({ ceilingDb: '-3.5', releaseMs: '150', inputGainDb: '6', extra: 1 }),
    { ceilingDb: -3.5, releaseMs: 150, inputGainDb: 6 },
  );
});

test('non-numeric and missing values fall back per field', () => {
  assert.deepEqual(
    normalizeSettings({ ceilingDb: 'loud', releaseMs: NaN, inputGainDb: undefined }),
    { ceilingDb: -1, releaseMs: 200, inputGainDb: 0 },
  );
  assert.deepEqual(normalizeSettings(null), { ceilingDb: -1, releaseMs: 200, inputGainDb: 0 });
  assert.deepEqual(normalizeSettings('nope'), { ceilingDb: -1, releaseMs: 200, inputGainDb: 0 });
  assert.deepEqual(normalizeSettings({ releaseMs: '' }), { ceilingDb: -1, releaseMs: 200, inputGainDb: 0 });
});

test('normalize never mutates input and returns fresh objects', () => {
  const input = { ceilingDb: -2, releaseMs: 120, inputGainDb: 3 };
  const a = normalizeSettings(input);
  const b = normalizeSettings(input);
  assert.notEqual(a, b);
  assert.deepEqual(a, input);
  a.ceilingDb = -6;
  assert.equal(input.ceilingDb, -2);
});

test('validateSettings reports valid, non-numeric, and out-of-range issues', () => {
  assert.equal(validateSettings({ ceilingDb: -1, releaseMs: 100, inputGainDb: 0 }).valid, true);
  const result = validateSettings({ ceilingDb: 2, releaseMs: 'fast', inputGainDb: -30 });
  assert.equal(result.valid, false);
  assert.deepEqual(result.issues.map((i) => [i.field, i.reason]), [
    ['ceilingDb', 'out-of-range'],
    ['releaseMs', 'not-a-number'],
    ['inputGainDb', 'out-of-range'],
  ]);
});

test('presets: list, membership, apply and get', () => {
  assert.deepEqual(listPresets(), ['broadcast', 'youtube', 'music']);
  assert.equal(isPresetName('music'), true);
  assert.equal(isPresetName('toString'), false);
  assert.equal(isPresetName('unknown'), false);
  for (const name of listPresets()) {
    const applied = applyPreset(name);
    assert.deepEqual(applied, LIMITER_PRESETS[name]);
    assert.deepEqual(getPreset(name), { name, settings: LIMITER_PRESETS[name] });
    assert.equal(validateSettings(applied).valid, true);
  }
});

test('invalid preset names fall back to default preset', () => {
  assert.deepEqual(applyPreset('podcast'), LIMITER_PRESETS.broadcast);
  assert.deepEqual(applyPreset(undefined), DEFAULT_LIMITER_SETTINGS);
  assert.deepEqual(applyPreset('toString'), DEFAULT_LIMITER_SETTINGS);
  assert.deepEqual(getPreset('missing'), { name: 'broadcast', settings: DEFAULT_LIMITER_SETTINGS });
});

test('estimateLimiter leaves peaks under ceiling untouched', () => {
  const res = estimateLimiter(-12, { ceilingDb: -1, releaseMs: 100, inputGainDb: 0 });
  assert.equal(res.outputPeakDb, -12);
  assert.equal(res.gainReductionDb, 0);
  assert.equal(res.effectivePeakDb, -12);
});

test('estimateLimiter attenuates only the excess above ceiling', () => {
  const res = estimateLimiter(6, { ceilingDb: -1, releaseMs: 100, inputGainDb: 0 });
  assert.equal(res.effectivePeakDb, 6);
  assert.equal(res.outputPeakDb, -1);
  assert.equal(res.gainReductionDb, 7);
});

test('estimateLimiter applies input gain before limiting', () => {
  const boosted = estimateLimiter(-6, { ceilingDb: -2, releaseMs: 100, inputGainDb: 6 });
  assert.equal(boosted.effectivePeakDb, 0);
  assert.equal(boosted.outputPeakDb, -2);
  assert.equal(boosted.gainReductionDb, 2);

  const cut = estimateLimiter(-2, { ceilingDb: -1, releaseMs: 100, inputGainDb: -6 });
  assert.equal(cut.effectivePeakDb, -8);
  assert.equal(cut.outputPeakDb, -8);
  assert.equal(cut.gainReductionDb, 0);
});

test('estimateLimiter handles exact ceiling, silence, and bad input', () => {
  const exact = estimateLimiter(-1, { ceilingDb: -1 });
  assert.equal(exact.outputPeakDb, -1);
  assert.equal(exact.gainReductionDb, 0);

  const silence = estimateLimiter(-Infinity, { ceilingDb: -1 });
  assert.equal(silence.outputPeakDb, -Infinity);
  assert.equal(silence.gainReductionDb, 0);

  const bad = estimateLimiter('not-a-number', { ceilingDb: -1, inputGainDb: 3 });
  assert.equal(bad.inputPeakDb, 0);
  assert.equal(bad.effectivePeakDb, 3);
  assert.equal(bad.outputPeakDb, -1);
  assert.equal(bad.gainReductionDb, 4);
});

test('estimateLimiter clamps out-of-range settings before computing', () => {
  const res = estimateLimiter(10, { ceilingDb: 12, releaseMs: 0, inputGainDb: 100 });
  assert.equal(res.ceilingDb, 0);
  assert.equal(res.effectivePeakDb, 34);
  assert.equal(res.outputPeakDb, 0);
  assert.equal(res.gainReductionDb, 34);
});

test('serialize/deserialize round-trips normalized settings', () => {
  const raw = { ceilingDb: -3, releaseMs: 250, inputGainDb: 4 };
  const json = serializeSettings(raw);
  assert.equal(typeof json, 'string');
  assert.deepEqual(deserializeSettings(json), raw);
  assert.deepEqual(JSON.parse(json), raw);

  const clamped = serializeSettings({ ceilingDb: 9, releaseMs: 5, inputGainDb: -99 });
  assert.deepEqual(deserializeSettings(clamped), { ceilingDb: 0, releaseMs: 10, inputGainDb: -24 });
});

test('deserialize falls back on invalid JSON, non-objects, and non-strings', () => {
  const expected = { ceilingDb: -1, releaseMs: 100, inputGainDb: 0 };
  for (const bad of ['{oops', 'null', '[]', '"text"', '42', '', null, undefined, 123]) {
    assert.deepEqual(deserializeSettings(bad), expected, `input: ${String(bad)}`);
  }
});

test('serialized output contains only the three limiter fields', () => {
  const json = serializeSettings({ ceilingDb: -4, releaseMs: 400, inputGainDb: 2, junk: true });
  assert.deepEqual(Object.keys(JSON.parse(json)).sort(), ['ceilingDb', 'inputGainDb', 'releaseMs']);
});
