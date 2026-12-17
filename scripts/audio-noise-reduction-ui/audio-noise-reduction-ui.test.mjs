import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BAND_IDS,
  DEFAULT_EDGES,
  DEFAULT_SETTINGS,
  LIMITS,
  PRESETS,
  applyPreset,
  bandForFrequency,
  deserializeSettings,
  estimateAttenuation,
  normalizeSettings,
  resolveRecipe,
  serializeSettings,
  validateBandEdges,
} from './audio-noise-reduction-ui.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} !== ${b}`);

test('defaults equal the medium preset and are frozen', () => {
  assert.deepEqual(normalizeSettings({}), PRESETS.medium);
  assert.deepEqual(DEFAULT_SETTINGS, PRESETS.medium);
  assert.ok(Object.isFrozen(DEFAULT_SETTINGS));
  assert.ok(Object.isFrozen(DEFAULT_SETTINGS.bands));
  assert.throws(() => { DEFAULT_SETTINGS.bands.low = 99; });
  assert.deepEqual(Object.keys(PRESETS), ['weak', 'medium', 'strong']);
});

test('out-of-range values clamp to LIMITS', () => {
  const s = normalizeSettings({ strength: 2, voicePreservation: -0.5, attackMs: 9999, releaseMs: -10, bands: { low: 100, mid: -3, high: 12.5 } });
  assert.equal(s.strength, 1);
  assert.equal(s.voicePreservation, 0);
  assert.equal(s.attackMs, LIMITS.attackMs[1]);
  assert.equal(s.releaseMs, 0);
  assert.deepEqual(s.bands, { low: 24, mid: 0, high: 12.5 });
});

test('non-numeric values fall back to base values', () => {
  const base = applyPreset('strong');
  const s = normalizeSettings(
    { strength: 'abc', voicePreservation: NaN, attackMs: Infinity, releaseMs: null, bands: { low: '', mid: true, high: undefined } },
    base,
  );
  assert.equal(s.strength, base.strength);
  assert.equal(s.voicePreservation, base.voicePreservation);
  assert.equal(s.attackMs, base.attackMs);
  assert.equal(s.releaseMs, base.releaseMs);
  assert.deepEqual(s.bands, base.bands);
  assert.deepEqual(normalizeSettings('not-an-object', base), base);
});

test('numeric strings are accepted and clamped', () => {
  const s = normalizeSettings({ strength: '0.25', attackMs: '40', bands: { low: '5' } });
  assert.equal(s.strength, 0.25);
  assert.equal(s.attackMs, 40);
  assert.equal(s.bands.low, 5);
  assert.equal(normalizeSettings({ strength: '9' }).strength, 1);
});

test('validateBandEdges accepts defaults and rejects bad edges', () => {
  assert.deepEqual(validateBandEdges(DEFAULT_EDGES), { valid: true, errors: [], edges: { ...DEFAULT_EDGES } });
  const missing = validateBandEdges({ minHz: 20, lowMaxHz: 250, midMaxHz: 4000 });
  assert.equal(missing.valid, false);
  assert.ok(missing.errors.includes('maxHz:not-a-number'));
  assert.deepEqual(missing.edges, { ...DEFAULT_EDGES });
  const order = validateBandEdges({ minHz: 20, lowMaxHz: 4000, midMaxHz: 4000, maxHz: 20000 });
  assert.equal(order.valid, false);
  assert.ok(order.errors.includes('mid:not-ascending'));
  const range = validateBandEdges({ minHz: 5, lowMaxHz: 250, midMaxHz: 4000, maxHz: 30000 });
  assert.equal(range.valid, false);
  assert.ok(range.errors.includes('minHz:out-of-range'));
  assert.ok(range.errors.includes('maxHz:out-of-range'));
  assert.equal(validateBandEdges(null).valid, false);
});

test('invalid edges fall back to base edges; valid custom edges are kept', () => {
  const custom = { minHz: 30, lowMaxHz: 200, midMaxHz: 3000, maxHz: 16000 };
  const s = normalizeSettings({ edges: custom });
  assert.deepEqual(s.edges, custom);
  assert.deepEqual(normalizeSettings({ edges: { ...custom, midMaxHz: 100 } }).edges, { ...DEFAULT_EDGES });
  const base = normalizeSettings({ edges: custom });
  assert.deepEqual(normalizeSettings({ edges: 'bad' }, base).edges, custom);
});

test('bandForFrequency maps half-open bands and clamps input', () => {
  const e = DEFAULT_EDGES;
  assert.equal(bandForFrequency(e.minHz), 'low');
  assert.equal(bandForFrequency(e.lowMaxHz - 1), 'low');
  assert.equal(bandForFrequency(e.lowMaxHz), 'mid');
  assert.equal(bandForFrequency(e.midMaxHz - 1), 'mid');
  assert.equal(bandForFrequency(e.midMaxHz), 'high');
  assert.equal(bandForFrequency(e.maxHz), 'high');
  assert.equal(bandForFrequency(50000), 'high');
  assert.equal(bandForFrequency(1), 'low');
  assert.equal(bandForFrequency('abc'), 'mid');
  assert.equal(bandForFrequency(150, { minHz: 30, lowMaxHz: 100, midMaxHz: 3000, maxHz: 16000 }), 'mid');
});

test('presets apply, are ordered by strength, and reject unknown names', () => {
  assert.ok(PRESETS.weak.strength < PRESETS.medium.strength);
  assert.ok(PRESETS.medium.strength < PRESETS.strong.strength);
  assert.ok(PRESETS.weak.voicePreservation > PRESETS.strong.voicePreservation);
  assert.deepEqual(applyPreset('strong'), PRESETS.strong);
  assert.deepEqual(applyPreset(' STRONG '), PRESETS.strong);
  assert.deepEqual(applyPreset('turbo'), PRESETS.medium);
  assert.deepEqual(applyPreset(undefined), PRESETS.medium);
  assert.deepEqual(applyPreset('toString'), PRESETS.medium);
  const merged = applyPreset('strong', { strength: 0.4, bands: { low: 8 } });
  assert.equal(merged.strength, 0.4);
  assert.equal(merged.bands.low, 8);
  assert.equal(merged.bands.mid, PRESETS.strong.bands.mid);
  assert.equal(merged.attackMs, PRESETS.strong.attackMs);
  const copy = applyPreset('weak');
  copy.bands.low = 999;
  assert.equal(PRESETS.weak.bands.low, 6);
});

test('resolveRecipe combines preset and overrides safely', () => {
  const r = resolveRecipe({ preset: 'strong', voicePreservation: 0.9, bands: { high: 3 } });
  assert.equal(r.strength, PRESETS.strong.strength);
  assert.equal(r.voicePreservation, 0.9);
  assert.equal(r.bands.high, 3);
  assert.equal(r.bands.low, PRESETS.strong.bands.low);
  assert.deepEqual(resolveRecipe({ preset: 'nope' }), PRESETS.medium);
  assert.deepEqual(resolveRecipe(null), PRESETS.medium);
  assert.deepEqual(resolveRecipe('strong'), PRESETS.medium);
  assert.deepEqual(resolveRecipe({ strength: 0.2 }), { ...PRESETS.medium, strength: 0.2 });
});

test('estimateAttenuation reflects strength, band, voice preservation and level', () => {
  const base = { inputLevelDb: -12, frequencyHz: 120, settings: PRESETS.medium };
  const low = estimateAttenuation(base);
  assert.equal(low.band, 'low');
  assert.equal(low.bandAttenuationDb, PRESETS.medium.bands.low);
  assert.ok(low.effectiveAttenuationDb > 0);
  assert.ok(low.effectiveAttenuationDb <= low.bandAttenuationDb);
  near(low.outputLevelDb, low.inputLevelDb - low.effectiveAttenuationDb);
  const stronger = estimateAttenuation({ ...base, settings: applyPreset('medium', { strength: 1 }) });
  assert.ok(stronger.effectiveAttenuationDb > low.effectiveAttenuationDb);
  const louder = estimateAttenuation({ ...base, inputLevelDb: -3 });
  assert.ok(louder.effectiveAttenuationDb > low.effectiveAttenuationDb);
  const quiet = estimateAttenuation({ ...base, inputLevelDb: -60 });
  const clampedQuiet = estimateAttenuation({ ...base, inputLevelDb: -200 });
  assert.equal(clampedQuiet.inputLevelDb, -60);
  near(clampedQuiet.effectiveAttenuationDb, quiet.effectiveAttenuationDb);
  assert.ok(quiet.effectiveAttenuationDb > 0);

  const mid = estimateAttenuation({ ...base, frequencyHz: 1000, settings: PRESETS.strong });
  const midPreserved = estimateAttenuation({ ...base, frequencyHz: 1000, settings: applyPreset('strong', { voicePreservation: 1 }) });
  assert.equal(mid.band, 'mid');
  assert.ok(midPreserved.effectiveAttenuationDb < mid.effectiveAttenuationDb);
  const zero = estimateAttenuation({ ...base, settings: applyPreset('medium', { strength: 0 }) });
  assert.equal(zero.effectiveAttenuationDb, 0);
  near(zero.outputLevelDb, -12);
});

test('estimateAttenuation handles fallbacks, clamping and purity', () => {
  const fallback = estimateAttenuation({ inputLevelDb: 'abc', frequencyHz: 'abc', settings: 'bad' });
  assert.equal(fallback.inputLevelDb, -30);
  assert.equal(fallback.band, 'mid');
  assert.equal(fallback.strength, PRESETS.medium.strength);
  assert.equal(estimateAttenuation().inputLevelDb, -30);
  assert.equal(estimateAttenuation({ inputLevelDb: 20, settings: PRESETS.strong }).inputLevelDb, 0);
  const settings = applyPreset('strong');
  const snapshot = JSON.stringify(settings);
  const res = estimateAttenuation({ inputLevelDb: -10, frequencyHz: 8000, settings });
  assert.equal(JSON.stringify(settings), snapshot);
  assert.ok(res.effectiveAttenuationDb <= LIMITS.attenuationDb[1]);
  assert.ok(res.effectiveAttenuationDb >= 0);
  assert.equal(res.band, 'high');
});

test('serialization round-trips and deserializes garbage to defaults', () => {
  const custom = normalizeSettings({
    strength: 0.42,
    voicePreservation: 0.77,
    attackMs: 33,
    releaseMs: 222,
    bands: { low: 7.5, mid: 4, high: 11 },
    edges: { minHz: 30, lowMaxHz: 180, midMaxHz: 3600, maxHz: 18000 },
  });
  const json = serializeSettings(custom);
  assert.equal(typeof json, 'string');
  assert.deepEqual(JSON.parse(json), custom);
  assert.deepEqual(deserializeSettings(json), custom);
  assert.deepEqual(deserializeSettings(serializeSettings(applyPreset('weak'))), PRESETS.weak);
  for (const bad of ['', '   ', '{', 'null', '[]', '42', '"str"', null, undefined, 7, {}]) {
    assert.deepEqual(deserializeSettings(bad), DEFAULT_SETTINGS);
  }
  const dirty = deserializeSettings(JSON.stringify({ strength: 5, bands: { low: 'x' }, edges: { minHz: 1 } }));
  assert.equal(dirty.strength, 1);
  assert.equal(dirty.bands.low, PRESETS.medium.bands.low);
  assert.deepEqual(dirty.edges, { ...DEFAULT_EDGES });
  assert.ok(BAND_IDS.every((id) => typeof custom.bands[id] === 'number'));
});
