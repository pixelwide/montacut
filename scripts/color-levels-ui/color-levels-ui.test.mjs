import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULTS,
  PRESETS,
  applyPreset,
  deserializeSettings,
  isIdentity,
  listPresets,
  normalizeSettings,
  serializeSettings,
  transformPixel,
  transformPixels,
  validateSettings,
} from './color-levels-ui.mjs';

test('normalizeSettings returns defaults for empty input', () => {
  assert.deepEqual(normalizeSettings(), DEFAULTS);
  assert.deepEqual(normalizeSettings(null), DEFAULTS);
});

test('normalizeSettings clamps out-of-range values', () => {
  assert.deepEqual(
    normalizeSettings({ black: -20, white: 999, gamma: 10, saturation: 300, contrast: -300 }),
    { black: 0, white: 255, gamma: 3, saturation: 100, contrast: -100 },
  );
  assert.equal(normalizeSettings({ gamma: 0 }).gamma, 0.1);
});

test('normalizeSettings enforces black < white ordering', () => {
  assert.deepEqual(normalizeSettings({ black: 200, white: 100 }), {
    ...DEFAULTS,
    black: 200,
    white: 201,
  });
  assert.deepEqual(normalizeSettings({ black: 255, white: 255 }), {
    ...DEFAULTS,
    black: 254,
    white: 255,
  });
});

test('normalizeSettings replaces non-finite values with defaults', () => {
  assert.deepEqual(
    normalizeSettings({ black: NaN, white: Infinity, gamma: 'x', saturation: null }),
    DEFAULTS,
  );
});

test('validateSettings accepts a valid settings object', () => {
  assert.deepEqual(validateSettings({ ...DEFAULTS }), { ok: true, errors: [] });
});

test('validateSettings reports range, type and ordering errors', () => {
  const result = validateSettings({
    black: 100.5,
    white: 100,
    gamma: 0.05,
    saturation: 'high',
    contrast: 101,
  });
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 5);
  assert.equal(validateSettings(null).ok, false);
});

test('listPresets exposes the four supported presets', () => {
  assert.deepEqual(listPresets(), ['standard', 'vivid', 'soft', 'monochrome']);
});

test('applyPreset returns normalized preset values', () => {
  assert.deepEqual(applyPreset('standard'), DEFAULTS);
  assert.deepEqual(applyPreset('monochrome'), {
    ...DEFAULTS,
    saturation: -100,
    contrast: 8,
  });
  assert.equal(applyPreset('vivid').saturation, 25);
  assert.equal(applyPreset('soft').gamma, 1.12);
});

test('applyPreset applies overrides and clamps them', () => {
  const s = applyPreset('vivid', { saturation: 999, gamma: 0.01 });
  assert.equal(s.saturation, 100);
  assert.equal(s.gamma, 0.1);
  assert.equal(s.contrast, PRESETS.vivid.contrast);
});

test('applyPreset rejects unknown preset names', () => {
  assert.throws(() => applyPreset('neon'), RangeError);
  assert.throws(() => applyPreset('toString'), RangeError);
});

test('isIdentity detects only default settings', () => {
  assert.equal(isIdentity(DEFAULTS), true);
  assert.equal(isIdentity(applyPreset('vivid')), false);
});

test('transformPixel keeps original values for identity settings', () => {
  assert.deepEqual(transformPixel(12, 34, 56, DEFAULTS), [12, 34, 56]);
  assert.deepEqual(transformPixel(12, 34, 56, {}), [12, 34, 56]);
});

test('transformPixel maps black and white points to range edges', () => {
  const s = { black: 10, white: 245 };
  assert.deepEqual(transformPixel(10, 10, 10, s), [0, 0, 0]);
  assert.deepEqual(transformPixel(245, 245, 245, s), [255, 255, 255]);
  assert.deepEqual(transformPixel(0, 255, 127, s), [0, 255, 127]);
});

test('transformPixel applies gamma with standard direction', () => {
  const bright = transformPixel(64, 64, 64, { gamma: 2 });
  const dark = transformPixel(64, 64, 64, { gamma: 0.5 });
  assert.deepEqual(bright, [128, 128, 128]);
  assert.deepEqual(dark, [16, 16, 16]);
});

test('transformPixel applies contrast around midpoint 128', () => {
  assert.deepEqual(transformPixel(128, 128, 128, { contrast: 100 }), [128, 128, 128]);
  assert.deepEqual(transformPixel(64, 192, 0, { contrast: 100 }), [0, 255, 0]);
  assert.deepEqual(transformPixel(0, 128, 255, { contrast: -100 }), [128, 128, 128]);
});

test('transformPixel applies saturation with luma-preserving math', () => {
  assert.deepEqual(transformPixel(255, 0, 0, { saturation: -100 }), [54, 54, 54]);
  assert.deepEqual(transformPixel(255, 0, 0, { saturation: 100 }), [255, 0, 0]);
  assert.deepEqual(transformPixel(10, 20, 30, { saturation: 50 }), [6, 21, 36]);
});

test('transformPixel applies levels, gamma, contrast, saturation in order', () => {
  const s = { black: 0, white: 255, gamma: 2, contrast: 100, saturation: -100 };
  assert.deepEqual(transformPixel(64, 64, 64, s), [127, 127, 127]);
  const combo = { black: 10, white: 245, gamma: 1.5, contrast: 20, saturation: -40 };
  const out = transformPixel(200, 100, 50, combo);
  assert.equal(out.length, 3);
  for (const channel of out) assert.ok(Number.isInteger(channel) && channel >= 0 && channel <= 255);
});

test('transformPixel clamps all channels to 0..255', () => {
  assert.deepEqual(transformPixel(255, 255, 255, { contrast: 100 }), [255, 255, 255]);
  assert.deepEqual(transformPixel(0, 0, 0, { contrast: 100 }), [0, 0, 0]);
  const saturated = transformPixel(0, 255, 0, { saturation: 100 });
  assert.deepEqual(saturated, [0, 255, 0]);
});

test('transformPixels processes flat RGB buffers and no-ops on identity', () => {
  const input = [10, 20, 30, 200, 100, 50];
  assert.equal(transformPixels(input, DEFAULTS), input);
  const output = transformPixels(input, { saturation: -100 });
  assert.deepEqual(output.slice(0, 3), [19, 19, 19]);
  assert.equal(output.length, 6);
  assert.deepEqual(input, [10, 20, 30, 200, 100, 50]);
});

test('serializeSettings and deserializeSettings round-trip', () => {
  const original = applyPreset('vivid', { gamma: 1.25, black: 8, white: 240 });
  const json = serializeSettings(original);
  assert.deepEqual(deserializeSettings(json), original);
  assert.equal(JSON.parse(json).version, 1);
});

test('deserializeSettings normalizes out-of-range serialized values', () => {
  const json = JSON.stringify({ black: -5, white: 400, gamma: 99, saturation: -200, contrast: 200 });
  assert.deepEqual(deserializeSettings(json), {
    black: 0,
    white: 255,
    gamma: 3,
    saturation: -100,
    contrast: 100,
  });
});

test('deserializeSettings rejects malformed input', () => {
  assert.throws(() => deserializeSettings('{bad json'), TypeError);
  assert.throws(() => deserializeSettings('[]'), TypeError);
  assert.throws(() => deserializeSettings('null'), TypeError);
});
