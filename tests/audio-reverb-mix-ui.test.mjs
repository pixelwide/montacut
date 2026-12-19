import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PARAM_RANGES, DEFAULT_PARAMS, DEFAULT_PRESET, PRESETS, PARAM_KEYS,
  clampNumber, isValidPreset, normalizeParams, validateParams,
  getPreset, applyPreset, computeReverb,
  serializeParams, deserializeParams, SERIALIZATION_VERSION,
} from '../src/modules/audio-reverb-mix-ui.mjs';

test('ranges cover expected bounds', () => {
  assert.deepEqual(PARAM_RANGES.roomSize, { min: 0, max: 1, step: 0.01 });
  assert.equal(PARAM_RANGES.decayTime.min, 0.1);
  assert.equal(PARAM_RANGES.decayTime.max, 10);
  assert.equal(PARAM_RANGES.preDelayMs.min, 0);
  assert.equal(PARAM_RANGES.preDelayMs.max, 200);
  assert.deepEqual(PARAM_RANGES.mix, { min: 0, max: 1, step: 0.01 });
  assert.deepEqual(Object.keys(DEFAULT_PARAMS).sort(), [...PARAM_KEYS].sort());
});

test('clampNumber clamps and falls back on non-finite', () => {
  assert.equal(clampNumber(-5, 0, 1, 0.5), 0);
  assert.equal(clampNumber(9, 0, 1, 0.5), 1);
  assert.equal(clampNumber(0.4, 0, 1, 0.5), 0.4);
  assert.equal(clampNumber('0.7', 0, 1, 0.5), 0.7);
  assert.equal(clampNumber(NaN, 0, 1, 0.5), 0.5);
  assert.equal(clampNumber(Infinity, 0, 1, 0.5), 0.5);
  assert.equal(clampNumber(undefined, 0, 1, 0.5), 0.5);
});

test('normalizeParams fills defaults and clamps out-of-range values', () => {
  assert.deepEqual(normalizeParams(), DEFAULT_PARAMS);
  assert.deepEqual(normalizeParams({ roomSize: 2, decayTime: 0.01, preDelayMs: 999, mix: -1 }), {
    roomSize: 1, decayTime: 0.1, preDelayMs: 200, mix: 0,
  });
  assert.deepEqual(normalizeParams({ roomSize: -3, decayTime: 99, preDelayMs: -50, mix: 3 }), {
    roomSize: 0, decayTime: 10, preDelayMs: 0, mix: 1,
  });
  const withExtra = normalizeParams({ mix: 0.5, bogus: 123 });
  assert.equal(withExtra.bogus, undefined);
  assert.equal(withExtra.mix, 0.5);
});

test('normalizeParams tolerates invalid containers and non-numeric values', () => {
  for (const bad of [null, undefined, 'str', 42, []]) {
    assert.deepEqual(normalizeParams(bad), DEFAULT_PARAMS);
  }
  assert.deepEqual(normalizeParams({ decayTime: 'nope', mix: NaN }), DEFAULT_PARAMS);
});

test('normalizeParams does not mutate input', () => {
  const input = { roomSize: 5, decayTime: 2, preDelayMs: 30, mix: 0.4 };
  const copy = { ...input };
  normalizeParams(input);
  assert.deepEqual(input, copy);
});

test('validateParams reports valid and invalid fields', () => {
  const ok = validateParams({ roomSize: 0.5, decayTime: 1.2, preDelayMs: 12, mix: 0.4 });
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.value, { roomSize: 0.5, decayTime: 1.2, preDelayMs: 12, mix: 0.4 });

  const bad = validateParams({ roomSize: 1.5, decayTime: 0, preDelayMs: 500, mix: 'x' });
  assert.equal(bad.valid, false);
  assert.equal(bad.errors.length, 4);
  assert.deepEqual(bad.value, { roomSize: 1, decayTime: 0.1, preDelayMs: 200, mix: DEFAULT_PARAMS.mix });
});

test('validateParams flags missing fields', () => {
  const res = validateParams({ roomSize: 0.5 });
  assert.equal(res.valid, false);
  assert.equal(res.errors.length, 3);
  assert.ok(res.errors.every((e) => e.includes('missing')));
});

test('presets: valid names and values are within range', () => {
  for (const name of ['room', 'hall', 'plate']) {
    assert.equal(isValidPreset(name), true);
    const p = getPreset(name);
    assert.deepEqual(p, PRESETS[name]);
    const v = validateParams(p);
    assert.equal(v.valid, true, `${name} preset must be in range`);
    assert.notEqual(p, PRESETS[name], 'getPreset must return a copy');
  }
  assert.equal(isValidPreset('cathedral'), false);
  assert.equal(isValidPreset(''), false);
  assert.equal(isValidPreset(null), false);
  assert.equal(isValidPreset(1), false);
  assert.equal(isValidPreset('toString'), false);
});

test('invalid preset name falls back to default preset', () => {
  assert.deepEqual(getPreset('unknown'), PRESETS[DEFAULT_PRESET]);
  assert.deepEqual(getPreset(), PRESETS[DEFAULT_PRESET]);
  const applied = applyPreset('nope');
  assert.equal(applied.preset, DEFAULT_PRESET);
  assert.deepEqual({ ...applied, preset: undefined }, { ...PRESETS[DEFAULT_PRESET], preset: undefined });
});

test('applyPreset merges overrides, clamps them, and sets preset name', () => {
  const p = applyPreset('hall', { mix: 0.8, preDelayMs: 999 });
  assert.equal(p.preset, 'hall');
  assert.equal(p.mix, 0.8);
  assert.equal(p.preDelayMs, 200);
  assert.equal(p.decayTime, PRESETS.hall.decayTime);
  const preset = applyPreset('plate', { preset: 'hacked' });
  assert.equal(preset.preset, 'plate');
});

test('computeReverb: RT60 decay coefficient reaches -60 dB after decayTime', () => {
  const sampleRate = 48000;
  const decayTime = 2;
  const out = computeReverb({ decayTime, mix: 0.3 }, { sampleRate });
  assert.equal(out.sampleRate, sampleRate);
  assert.equal(out.decaySamples, decayTime * sampleRate);
  assert.equal(out.decayDbPerSecond, -30);
  const remaining = Math.pow(out.decayCoefficient, out.decaySamples);
  assert.ok(Math.abs(remaining - 0.001) < 1e-12, `expected 1e-3, got ${remaining}`);
  assert.ok(out.decayCoefficient < 1 && out.decayCoefficient > 0.99);
});

test('computeReverb: equal-power dry/wet gains across mix range', () => {
  for (const mix of [0, 0.25, 0.5, 0.75, 1]) {
    const { dryGain, wetGain } = computeReverb({ mix });
    assert.ok(Math.abs(dryGain ** 2 + wetGain ** 2 - 1) < 1e-12);
    assert.ok(dryGain >= 0 && wetGain >= 0);
  }
  const dryOnly = computeReverb({ mix: 0 });
  assert.ok(Math.abs(dryOnly.dryGain - 1) < 1e-12);
  assert.ok(Math.abs(dryOnly.wetGain) < 1e-12);
  const wetOnly = computeReverb({ mix: 1 });
  assert.ok(Math.abs(wetOnly.dryGain) < 1e-12);
  assert.ok(Math.abs(wetOnly.wetGain - 1) < 1e-12);
});

test('computeReverb: sample counts and sampleRate clamping', () => {
  const out = computeReverb({ preDelayMs: 200, roomSize: 1 }, { sampleRate: 48000 });
  assert.equal(out.preDelaySamples, 9600);
  assert.equal(out.roomDelaySamples, Math.round((100 * 48000) / 1000));
  const zero = computeReverb({ preDelayMs: 0, roomSize: 0 });
  assert.equal(zero.preDelaySamples, 0);
  assert.equal(zero.roomDelaySamples, Math.round((20 * 48000) / 1000));
  assert.equal(computeReverb({}, { sampleRate: 1 }).sampleRate, 8000);
  assert.equal(computeReverb({}, { sampleRate: 999999 }).sampleRate, 192000);
  assert.equal(computeReverb({}, { sampleRate: 'bad' }).sampleRate, 48000);
});

test('computeReverb clamps params before deriving values', () => {
  const out = computeReverb({ decayTime: 999, mix: 5, preDelayMs: -10, roomSize: 3 });
  assert.equal(out.params.decayTime, 10);
  assert.equal(out.params.mix, 1);
  assert.equal(out.params.preDelayMs, 0);
  assert.equal(out.params.roomSize, 1);
  assert.equal(out.preDelaySamples, 0);
});

test('serialize/deserialize round-trip preserves normalized params', () => {
  const src = { roomSize: 0.42, decayTime: 2.75, preDelayMs: 45, mix: 0.65 };
  const text = serializeParams(src);
  const parsed = JSON.parse(text);
  assert.equal(parsed.version, SERIALIZATION_VERSION);
  assert.deepEqual(deserializeParams(text), src);
  assert.deepEqual(deserializeParams(parsed), src);
});

test('serialize clamps and deserialize handles malformed input', () => {
  const text = serializeParams({ roomSize: 9, decayTime: 0, preDelayMs: 500, mix: -2 });
  assert.deepEqual(deserializeParams(text), { roomSize: 1, decayTime: 0.1, preDelayMs: 200, mix: 0 });
  for (const bad of ['not json', '', '{', 'null', '[]', '42', null, undefined, 7]) {
    assert.deepEqual(deserializeParams(bad), DEFAULT_PARAMS);
  }
  assert.deepEqual(deserializeParams({ roomSize: 0.5 }), { ...DEFAULT_PARAMS, roomSize: 0.5 });
});
