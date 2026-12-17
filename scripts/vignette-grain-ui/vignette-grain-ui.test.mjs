import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RANGES,
  PRESETS,
  PRESET_NAMES,
  DEFAULT_PARAMS,
  SCHEMA_VERSION,
  normalizeParams,
  validateParams,
  applyPreset,
  serializeParams,
  deserializeParams,
  vignetteFactor,
  grainSample,
} from './vignette-grain-ui.mjs';

test('normalize clamps every range and fills defaults', () => {
  const p = normalizeParams({
    vignette: { intensity: 5, radius: 0.1, softness: -2 },
    grain: { intensity: -1, size: 99, monochrome: 1 },
  });
  assert.deepEqual(p.vignette, { intensity: 1, radius: 0.3, softness: 0 });
  assert.deepEqual(p.grain, { intensity: 0, size: 4, monochrome: true });
  assert.deepEqual(normalizeParams({}), DEFAULT_PARAMS);
});

test('normalize handles missing, non-finite and malformed input', () => {
  assert.deepEqual(normalizeParams(null), DEFAULT_PARAMS);
  assert.deepEqual(normalizeParams({ vignette: { intensity: NaN }, grain: { size: 'x' } }), DEFAULT_PARAMS);
  assert.equal(normalizeParams({ grain: { size: '2.5' } }).grain.size, 2.5);
  assert.equal(normalizeParams({ grain: { monochrome: false } }).grain.monochrome, false);
});

test('validate accepts normalized params and rejects out-of-range or wrong types', () => {
  assert.deepEqual(validateParams(applyPreset('cinema')), { ok: true, errors: [] });
  const bad = validateParams({
    vignette: { intensity: 2, radius: 0.1, softness: 'x' },
    grain: { intensity: 0, size: 5, monochrome: 'yes' },
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 5);
  assert.equal(validateParams({}).ok, false);
  assert.equal(validateParams({ vignette: {}, grain: {} }).errors.length, 6);
});

test('all presets are valid and within ranges', () => {
  assert.deepEqual([...PRESET_NAMES].sort(), ['cinema', 'fine', 'vintage']);
  for (const name of PRESET_NAMES) {
    const p = applyPreset(name);
    assert.deepEqual(validateParams(p), { ok: true, errors: [] });
    assert.ok(p.vignette.radius >= RANGES.vignetteRadius[0]);
    assert.ok(p.grain.size >= RANGES.grainSize[0]);
  }
  assert.deepEqual(applyPreset('cinema'), PRESETS.cinema);
});

test('applyPreset merges overrides and clamps them', () => {
  const p = applyPreset('vintage', {
    vignette: { intensity: 9 },
    grain: { monochrome: true, size: 0 },
  });
  assert.equal(p.vignette.intensity, 1);
  assert.equal(p.vignette.radius, PRESETS.vintage.vignette.radius);
  assert.equal(p.grain.monochrome, true);
  assert.equal(p.grain.size, 0.5);
  assert.equal(applyPreset('fine', null).grain.intensity, PRESETS.fine.grain.intensity);
});

test('applyPreset rejects unknown preset names', () => {
  assert.throws(() => applyPreset('nope'), /Unknown vignette\/grain preset: nope/);
  assert.throws(() => applyPreset(''), /Unknown/);
  assert.throws(() => applyPreset('toString'), /Unknown/);
  assert.throws(() => applyPreset(undefined), /Unknown/);
});

test('vignetteFactor center is 1 and corners darken', () => {
  const p = applyPreset('cinema');
  assert.equal(vignetteFactor(p, 0.5, 0.5), 1);
  const corner = vignetteFactor(p, 0, 0);
  assert.ok(corner < 1);
  assert.ok(corner >= 1 - p.vignette.intensity - 1e-9);
  const edge = vignetteFactor(p, 0.5, 0);
  assert.ok(edge < 1 && edge > corner);
});

test('vignetteFactor falls monotonically from center to corner', () => {
  const p = applyPreset('vintage');
  let prev = vignetteFactor(p, 0.5, 0.5);
  for (let i = 1; i <= 20; i++) {
    const t = i / 20;
    const next = vignetteFactor(p, 0.5 - t * 0.5, 0.5 - t * 0.5);
    assert.ok(next <= prev + 1e-12);
    prev = next;
  }
});

test('vignetteFactor intensity 0 returns 1 everywhere', () => {
  const p = normalizeParams({ vignette: { intensity: 0, radius: 0.3, softness: 1 } });
  for (const [x, y] of [[0, 0], [0.5, 0.5], [1, 1], [-3, 4]]) {
    assert.equal(vignetteFactor(p, x, y), 1);
  }
});

test('vignetteFactor clamps coordinates outside 0..1 and handles NaN', () => {
  const p = applyPreset('vintage');
  assert.equal(vignetteFactor(p, -5, -5), vignetteFactor(p, 0, 0));
  assert.equal(vignetteFactor(p, 10, 10), vignetteFactor(p, 1, 1));
  assert.equal(vignetteFactor(p, NaN, NaN), vignetteFactor(p, 0, 0));
  assert.equal(vignetteFactor(p, Infinity, -Infinity), vignetteFactor(p, 1, 0));
});

test('larger radius keeps edges brighter than smaller radius', () => {
  const soft = normalizeParams({ vignette: { intensity: 0.8, radius: 1.5, softness: 0.5 } });
  const hard = normalizeParams({ vignette: { intensity: 0.8, radius: 0.3, softness: 0.5 } });
  assert.ok(vignetteFactor(soft, 0, 0) > vignetteFactor(hard, 0, 0));
});

test('grainSample is deterministic for the same seed and frame', () => {
  const p = applyPreset('vintage');
  const a = grainSample(p, 0.25, 0.75, 42, 7);
  const b = grainSample(p, 0.25, 0.75, 42, 7);
  assert.deepEqual(a, b);
  assert.notDeepEqual(grainSample(p, 0.25, 0.75, 42, 8), a);
  assert.notDeepEqual(grainSample(p, 0.25, 0.75, 43, 7), a);
  for (const ch of ['r', 'g', 'b']) {
    assert.ok(a[ch] >= -1 && a[ch] <= 1);
  }
});

test('grainSample monochrome shares channels and color differs', () => {
  const mono = normalizeParams({ grain: { intensity: 0.7, size: 1.5, monochrome: true } });
  const m = grainSample(mono, 0.3, 0.6, 5, 1);
  assert.equal(m.r, m.g);
  assert.equal(m.g, m.b);
  const color = normalizeParams({ grain: { intensity: 0.7, size: 1.5, monochrome: false } });
  const c = grainSample(color, 0.3, 0.6, 5, 1);
  assert.ok(c.r !== c.g || c.g !== c.b);
});

test('grainSample intensity 0 yields zeros', () => {
  const p = normalizeParams({ grain: { intensity: 0, size: 2, monochrome: false } });
  assert.deepEqual(grainSample(p, 0.1, 0.9, 123, 9), { r: 0, g: 0, b: 0 });
});

test('grainSample clamps coords and coarsens by particle size', () => {
  const p = normalizeParams({ grain: { intensity: 0.5, size: 4, monochrome: true } });
  assert.deepEqual(grainSample(p, -1, 2, 1, 1), grainSample(p, 0, 1, 1, 1));
  assert.equal(grainSample(p, 0.01, 0.01, 1, 1).r, grainSample(p, 0.02, 0.02, 1, 1).r);
  const fine = normalizeParams({ grain: { intensity: 0.5, size: 0.5, monochrome: true } });
  assert.notEqual(grainSample(fine, 0.01, 0.01, 1, 1).r, grainSample(fine, 0.02, 0.02, 1, 1).r);
});

test('serialize/deserialize round-trips and normalizes', () => {
  const p = applyPreset('vintage', { grain: { intensity: 0.33 } });
  const text = serializeParams(p);
  assert.equal(JSON.parse(text).version, SCHEMA_VERSION);
  assert.deepEqual(deserializeParams(text), p);
  const loose = deserializeParams(JSON.stringify({
    version: SCHEMA_VERSION,
    vignette: { intensity: 9, radius: 1, softness: 0.5 },
    grain: { intensity: 0.2, size: 1, monochrome: false },
  }));
  assert.equal(loose.vignette.intensity, 1);
  assert.equal(loose.grain.monochrome, false);
});

test('deserialize rejects malformed or wrong-version payloads', () => {
  assert.throws(() => deserializeParams('{'), /not valid JSON/);
  assert.throws(() => deserializeParams('null'), /unsupported version/);
  assert.throws(() => deserializeParams(JSON.stringify({ version: 2 })), /unsupported version/);
});
