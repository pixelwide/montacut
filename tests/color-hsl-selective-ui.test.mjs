import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BAND_NAMES, DEFAULTS, LIMITS, SCHEMA_VERSION,
  clamp, wrapHue, normalizeBandName,
  createDefaultState, normalizeSelectiveColorState, validateSelectiveColorState,
  setSelectiveColorBand, resetSelectiveColorBand, resetSelectiveColorState,
  computeBandWeights, applySelectiveColor,
  serializeSelectiveColorState, deserializeSelectiveColorState,
} from '../src/modules/color-hsl-selective-ui.mjs';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('default state has 8 bands with neutral values', () => {
  const state = createDefaultState();
  assert.deepEqual(Object.keys(state.bands), BAND_NAMES);
  assert.equal(BAND_NAMES.length, 8);
  for (const name of BAND_NAMES) assert.deepEqual(state.bands[name], DEFAULTS);
});

test('band name normalization is case/space tolerant and rejects unknown', () => {
  assert.equal(normalizeBandName('  Red '), 'red');
  assert.equal(normalizeBandName('MAGENTA'), 'magenta');
  assert.equal(normalizeBandName('cyan'), null);
  assert.equal(normalizeBandName(42), null);
});

test('normalize clamps ranges and fills missing fields', () => {
  const state = normalizeSelectiveColorState({
    bands: { red: { hue: 999, saturation: -3, lightness: 5 }, blue: { hue: -400 } },
  });
  assert.equal(state.bands.red.hue, LIMITS.hue[1]);
  assert.equal(state.bands.red.saturation, LIMITS.saturation[0]);
  assert.equal(state.bands.red.lightness, LIMITS.lightness[1]);
  assert.equal(state.bands.blue.hue, LIMITS.hue[0]);
  assert.equal(state.bands.blue.saturation, 1);
  assert.deepEqual(state.bands.green, DEFAULTS);
  assert.deepEqual(normalizeSelectiveColorState(null), createDefaultState());
  assert.deepEqual(normalizeSelectiveColorState({ bands: { red: { hue: 'x', saturation: NaN } } }).bands.red,
    { hue: 0, saturation: 1, lightness: 1 });
});

test('validate accepts default state and reports precise errors', () => {
  assert.deepEqual(validateSelectiveColorState(createDefaultState()), { valid: true, errors: [] });
  assert.equal(validateSelectiveColorState(null).errors[0].code, 'invalid_state');

  const unknown = createDefaultState();
  unknown.bands.cyan = { ...DEFAULTS };
  assert.deepEqual(validateSelectiveColorState(unknown).errors,
    [{ band: 'cyan', field: null, code: 'unknown_band' }]);

  const range = createDefaultState();
  range.bands.red.hue = 181;
  range.bands.blue.saturation = -0.1;
  range.bands.green.lightness = 2.1;
  assert.deepEqual(validateSelectiveColorState(range).errors.map((e) => `${e.band}.${e.field}:${e.code}`),
    ['red.hue:out_of_range', 'green.lightness:out_of_range', 'blue.saturation:out_of_range']);

  const bad = createDefaultState();
  bad.bands.orange.hue = Infinity;
  delete bad.bands.purple;
  assert.deepEqual(validateSelectiveColorState(bad).errors.map((e) => e.code),
    ['invalid_number', 'missing_band']);
});

test('setSelectiveColorBand clamps, is immutable, and rejects unknown bands', () => {
  const base = createDefaultState();
  const next = setSelectiveColorBand(base, 'Red', { hue: 200, saturation: 3, lightness: -1 });
  assert.deepEqual(base.bands.red, DEFAULTS);
  assert.deepEqual(next.bands.red, { hue: 180, saturation: 2, lightness: 0 });
  assert.deepEqual(next.bands.blue, DEFAULTS);
  assert.equal(setSelectiveColorBand(base, 'blue', { hue: 30 }).bands.blue.hue, 30);
  assert.throws(() => setSelectiveColorBand(base, 'cyan', { hue: 1 }), RangeError);
  assert.throws(() => setSelectiveColorBand(base, null, { hue: 1 }), RangeError);
});

test('reset band and full state restore defaults', () => {
  const changed = setSelectiveColorBand(createDefaultState(), 'green', { hue: 45, saturation: 0.5, lightness: 1.5 });
  assert.deepEqual(resetSelectiveColorBand(changed, 'green'), createDefaultState());
  assert.deepEqual(resetSelectiveColorState(changed), createDefaultState());
  assert.notEqual(resetSelectiveColorState(), resetSelectiveColorState());
});

test('clamp and wrapHue boundary helpers', () => {
  assert.equal(clamp(5, 0, 1), 1);
  assert.equal(clamp(-5, 0, 1), 0);
  assert.equal(wrapHue(360), 0);
  assert.equal(wrapHue(-30), 330);
  assert.equal(wrapHue(725), 5);
});

test('computeBandWeights peaks at centers and sums to 1', () => {
  assert.equal(Object.keys(computeBandWeights(0)).length, 8);
  for (const [name, center] of Object.entries({
    red: 0, orange: 30, yellow: 60, green: 120, aqua: 180, blue: 240, purple: 270, magenta: 300,
  })) {
    const w = computeBandWeights(center);
    assert.equal(w[name], 1);
    close(Object.values(w).reduce((a, b) => a + b, 0), 1);
  }
  assert.throws(() => computeBandWeights(NaN), TypeError);
});

test('computeBandWeights blends adjacent bands and wraps cyclically', () => {
  const mid = computeBandWeights(15);
  close(mid.red, 0.5);
  close(mid.orange, 0.5);
  close(Object.values(mid).reduce((a, b) => a + b, 0), 1);

  const wrap = computeBandWeights(330);
  close(wrap.magenta, 0.5);
  close(wrap.red, 0.5);

  const last = computeBandWeights(359.9);
  assert.ok(last.red > 0.99 && last.magenta > 0 && last.magenta < 0.01);
  assert.equal(computeBandWeights(360).red, 1);
  close(computeBandWeights(-30).magenta, 0.5);
  close(computeBandWeights(-30).red, 0.5);
});

test('applySelectiveColor leaves pixels unchanged with default state', () => {
  const state = createDefaultState();
  const pixel = { h: 123, s: 0.6, l: 0.4 };
  assert.deepEqual(applySelectiveColor(pixel, state), pixel);
});

test('applySelectiveColor shifts hue with wrapping and scales s/l', () => {
  const state = setSelectiveColorBand(createDefaultState(), 'red', {
    hue: -30, saturation: 0.5, lightness: 1.5,
  });
  const out = applySelectiveColor({ h: 0, s: 0.8, l: 0.4 }, state);
  close(out.h, 330);
  close(out.s, 0.4);
  close(out.l, 0.6);
  const wrapped = applySelectiveColor({ h: 360, s: 0.8, l: 0.4 }, state);
  close(wrapped.h, 330);
  close(wrapped.s, 0.4);
  close(wrapped.l, 0.6);
});

test('applySelectiveColor blends adjacent bands and clamps results', () => {
  let state = setSelectiveColorBand(createDefaultState(), 'red', { hue: 20, saturation: 2, lightness: 2 });
  state = setSelectiveColorBand(state, 'orange', { hue: 40, saturation: 0.5, lightness: 0.5 });
  const out = applySelectiveColor({ h: 15, s: 0.9, l: 0.9 }, state);
  close(out.h, 45);       // 15 + 0.5*20 + 0.5*40
  close(out.s, 1);        // 0.9 * 1.25 = 1.125 -> clamped
  close(out.l, 1);        // 0.9 * 1.25 = 1.125 -> clamped

  const low = applySelectiveColor({ h: 30, s: 0.1, l: 0.1 }, state);
  close(low.s, 0.05);
  close(low.l, 0.05);
});

test('applySelectiveColor handles achromatic, out-of-range and invalid pixels', () => {
  const state = setSelectiveColorBand(createDefaultState(), 'blue', { hue: 90, saturation: 2, lightness: 2 });
  assert.deepEqual(applySelectiveColor({ h: 240, s: 0, l: 0.5 }, state), { h: 240, s: 0, l: 0.5 });
  assert.deepEqual(applySelectiveColor({ h: 600, s: 2, l: -1 }, state), { h: 330, s: 1, l: 0 });
  assert.throws(() => applySelectiveColor({ h: 0, s: 0.5 }, state), TypeError);
  assert.throws(() => applySelectiveColor({ h: Infinity, s: 0.5, l: 0.5 }, state), TypeError);
  assert.throws(() => applySelectiveColor(null, state), TypeError);
});

test('applySelectiveColor normalizes dirty state before applying', () => {
  const dirty = { bands: { red: { hue: 999, saturation: -1, lightness: 5 } } };
  const out = applySelectiveColor({ h: 0, s: 0.5, l: 0.5 }, dirty);
  assert.deepEqual(out, { h: 180, s: 0, l: 1 });
});

test('serialize/deserialize round-trips canonical state', () => {
  let state = createDefaultState();
  state = setSelectiveColorBand(state, 'aqua', { hue: -120, saturation: 1.25, lightness: 0.75 });
  state = setSelectiveColorBand(state, 'magenta', { hue: 15.5, saturation: 0, lightness: 2 });
  const json = serializeSelectiveColorState(state);
  const parsed = JSON.parse(json);
  assert.equal(parsed.version, SCHEMA_VERSION);
  assert.deepEqual(Object.keys(parsed.bands), BAND_NAMES);
  assert.deepEqual(deserializeSelectiveColorState(json), state);
  assert.deepEqual(deserializeSelectiveColorState(serializeSelectiveColorState(createDefaultState())),
    createDefaultState());
});

test('deserialize clamps dirty payloads and rejects malformed input', () => {
  const legacy = JSON.stringify({ bands: { red: { hue: 500, saturation: 9, lightness: -2 }, cyan: {} } });
  assert.deepEqual(deserializeSelectiveColorState(legacy).bands.red,
    { hue: 180, saturation: 2, lightness: 0 });

  assert.throws(() => deserializeSelectiveColorState('{oops'), TypeError);
  assert.throws(() => deserializeSelectiveColorState('[]'), TypeError);
  assert.throws(() => deserializeSelectiveColorState(JSON.stringify({ version: 2, bands: {} })), RangeError);
  assert.throws(() => deserializeSelectiveColorState({ bands: {} }), TypeError);
});
