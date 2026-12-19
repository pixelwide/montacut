import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCOPE_KINDS, DEFAULT_THRESHOLDS, SKIN_TONE_ANGLE_DEG,
  createScopeState, resetScopeState, normalizeState,
  setScopes, setScopeOption, setScopeThresholds,
  applyScopeAction, applyScopeRecipe,
  serializeScopeState, deserializeScopeState,
  samplePixels, analyzePixels,
} from '../src/modules/scope-histogram-ui.mjs';

const sum = (arr) => arr.reduce((a, b) => a + b, 0);
test('default state and normalization', () => {
  const s = createScopeState();
  assert.deepEqual(s.scopes, ['histogram-rgb', 'waveform']);
  assert.equal(s.intensity, 1);
  assert.equal(s.grid, true);
  assert.equal(s.safeLines, true);
  assert.equal(s.stride, 1);
  assert.equal(s.columns, 32);
  assert.deepEqual(s.thresholds, DEFAULT_THRESHOLDS);
  const n = normalizeState({ scopes: ['waveform', 'waveform', 'bogus'], intensity: 3, stride: 0, columns: 999, grid: 0 });
  assert.deepEqual(n.scopes, ['waveform']);
  assert.equal(n.intensity, 1);
  assert.equal(n.stride, 1);
  assert.equal(n.columns, 256);
  assert.equal(n.grid, true);
});
test('scope selection: combinations, order, validation', () => {
  const s = createScopeState();
  const combo = setScopes(s, ['vectorscope', 'histogram-luma', 'waveform']);
  assert.deepEqual(combo.scopes, ['vectorscope', 'histogram-luma', 'waveform']);
  assert.deepEqual(setScopes(s, ['histogram-luma']).scopes, ['histogram-luma']);
  assert.deepEqual(setScopes(s, []).scopes, []);
  assert.throws(() => setScopes(s, ['nope']), RangeError);
  assert.throws(() => setScopes(s, 'waveform'), TypeError);
  assert.equal(SCOPE_KINDS.length, 4);
});
test('options: toggles, intensity, sampling clamps', () => {
  let s = createScopeState();
  s = setScopeOption(s, 'intensity', 0.4);
  s = setScopeOption(s, 'grid', false);
  s = setScopeOption(s, 'safeLines', false);
  s = setScopeOption(s, 'stride', 3.4);
  s = setScopeOption(s, 'columns', 64);
  assert.equal(s.intensity, 0.4);
  assert.equal(s.grid, false);
  assert.equal(s.safeLines, false);
  assert.equal(s.stride, 3);
  assert.equal(s.columns, 64);
  assert.equal(setScopeOption(s, 'intensity', -1).intensity, 0);
  assert.equal(setScopeOption(s, 'columns', 0).columns, 1);
  assert.throws(() => setScopeOption(s, 'hue', 1), RangeError);
  const t = setScopeThresholds(s, { highlight: 0.5, shadow: 9 });
  assert.equal(t.thresholds.highlight, 0.5);
  assert.equal(t.thresholds.shadow, 1);
});
test('actions expose inverse; recipe inverses undo in reverse', () => {
  const start = createScopeState();
  const a = applyScopeAction(start, { type: 'setScopes', scopes: ['waveform'] });
  assert.deepEqual(a.state.scopes, ['waveform']);
  assert.deepEqual(applyScopeAction(a.state, a.inverse).state, start);

  const recipe = [
    { type: 'setScopes', scopes: ['vectorscope', 'histogram-rgb'] },
    { type: 'setOption', key: 'intensity', value: 0.25 },
    { type: 'setOption', key: 'grid', value: false },
    { type: 'setThresholds', thresholds: { skinTone: 0.2 } },
  ];
  const r = applyScopeRecipe(start, recipe);
  assert.deepEqual(r.state.scopes, ['vectorscope', 'histogram-rgb']);
  assert.equal(r.state.intensity, 0.25);
  let undone = r.state;
  for (const inv of [...r.inverses].reverse()) undone = applyScopeAction(undone, inv).state;
  assert.deepEqual(undone, start);
  const reset = applyScopeAction(r.state, { type: 'reset' });
  assert.deepEqual(reset.state, createScopeState());
  assert.deepEqual(applyScopeAction(reset.state, reset.inverse).state, r.state);
  assert.throws(() => applyScopeAction(start, { type: 'bogus' }), RangeError);
});
test('serialize/deserialize round trip and version guard', () => {
  const s = applyScopeRecipe(createScopeState(), [
    { type: 'setScopes', scopes: ['histogram-luma', 'vectorscope'] },
    { type: 'setOption', key: 'stride', value: 2 },
    { type: 'setOption', key: 'safeLines', value: false },
  ]).state;
  const json = serializeScopeState(s);
  assert.equal(typeof json, 'string');
  assert.deepEqual(deserializeScopeState(json), s);
  assert.deepEqual(deserializeScopeState(JSON.parse(json)), s);
  assert.throws(() => deserializeScopeState('{"version":2}'), RangeError);
  assert.throws(() => deserializeScopeState('not json'), SyntaxError);
  assert.deepEqual(resetScopeState(), createScopeState());
});
test('samplePixels boundary rules: clamping, skipping, stride', () => {
  const pixels = [[300, -10, 128], [NaN, 1, 2], [10, 20, 30], [40, 50, 60], 'bad', null];
  const { samples, skipped, stride } = samplePixels(pixels, 2);
  assert.equal(stride, 2);
  assert.equal(samples.length, 2);
  assert.deepEqual(samples[0], { i: 0, r: 255, g: 0, b: 128 });
  assert.deepEqual(samples[1], { i: 2, r: 10, g: 20, b: 30 });
  assert.equal(skipped, 1);
  assert.deepEqual(samplePixels(null).samples, []);
  assert.equal(samplePixels([[1, 2, 3], [4, 5, 6]], 0).samples.length, 2);
  assert.throws(() => samplePixels('abc'), TypeError);
});
test('analyzePixels handles empty and fully invalid input', () => {
  for (const input of [[], null, undefined]) {
    const r = analyzePixels(input);
    assert.equal(r.empty, true);
    assert.equal(r.count, 0);
    assert.equal(r.skipped, 0);
    assert.equal(r.histogram.r.length, 256);
    assert.equal(sum(r.histogram.luma), 0);
    assert.deepEqual(r.waveform.min, new Array(32).fill(null));
    assert.equal(r.vectorscope.skin.lineAngleDeg, SKIN_TONE_ANGLE_DEG);
    assert.equal(r.vectorscope.skin.proximity, 0);
    assert.equal(r.warnings.overexposed, false);
  }
  const invalid = analyzePixels([[1, 'x', 3], [NaN, 0, 0]], { columns: 8 });
  assert.equal(invalid.empty, true);
  assert.equal(invalid.skipped, 2);
  assert.equal(invalid.waveform.min.length, 8);
});
test('histogram bins, stats, percentiles and clipping ratios', () => {
  const pixels = [[0, 0, 0], [255, 255, 255], [100, 150, 200], [300, -10, 128], [NaN, 1, 2]];
  const r = analyzePixels(pixels);
  assert.equal(r.empty, false);
  assert.equal(r.count, 4);
  assert.equal(r.skipped, 1);
  for (const ch of ['r', 'g', 'b', 'luma']) {
    assert.equal(sum(r.histogram[ch]), 4);
    assert.equal(r.stats[ch].clipLow, r.histogram[ch][0] / 4);
    assert.equal(r.stats[ch].clipHigh, r.histogram[ch][255] / 4);
  }
  assert.equal(r.histogram.r[0], 1);
  assert.equal(r.histogram.r[255], 2);
  assert.equal(r.histogram.r[100], 1);
  assert.equal(r.stats.r.mean, 152.5);
  assert.equal(r.stats.r.median, 100);
  assert.equal(r.stats.r.p05, 0);
  assert.equal(r.stats.r.p95, 255);
  assert.equal(r.stats.r.clipLow, 0.25);
  assert.equal(r.stats.r.clipHigh, 0.5);
  assert.equal(r.stats.luma.clipLow, 0.25);
});
test('waveform column min/max and empty columns', () => {
  const black = [0, 0, 0], white = [255, 255, 255], gray = [128, 128, 128];
  const r = analyzePixels([black, black, white, white], { columns: 2 });
  assert.equal(r.waveform.columns, 2);
  assert.deepEqual(r.waveform.min, [0, 255]);
  assert.deepEqual(r.waveform.max, [0, 255]);
  const sparse = analyzePixels([black, white], { columns: 4, stride: 2 });
  assert.equal(sparse.count, 1);
  assert.deepEqual(sparse.waveform.min, [0, null, null, null]);
  assert.deepEqual(sparse.waveform.max, [0, null, null, null]);
  const g = analyzePixels([gray, black, white], { columns: 3 });
  assert.equal(g.waveform.min[0], 128);
  assert.equal(g.waveform.max[0], 128);
});
test('vectorscope angle bins, saturation and skin-tone proximity', () => {
  const skin = [200, 150, 120];
  const neutral = [128, 128, 128];
  const r = analyzePixels([skin, skin, neutral], { thresholds: { skinTone: 0.5 } });
  assert.equal(sum(r.vectorscope.hueBins), 3);
  assert.equal(r.vectorscope.hueBins.length, 36);
  assert.ok(r.vectorscope.saturation.max > 0);
  assert.ok(r.vectorscope.saturation.mean > 0);
  assert.equal(r.vectorscope.skin.samples, 2);
  assert.ok(r.vectorscope.skin.proximity > 0.7);
  assert.equal(r.warnings.skinToneNear, true);
  const strict = analyzePixels([skin], { thresholds: { skinTone: 0.99 } });
  assert.equal(strict.warnings.skinToneNear, false);
  const flat = analyzePixels([neutral]);
  assert.equal(flat.vectorscope.skin.proximity, 0);
  assert.equal(flat.warnings.skinToneNear, false);
});
test('warning thresholds and broadcast-safe ratio', () => {
  const pixels = [[0, 0, 0], [255, 255, 255], [100, 150, 200], [255, 0, 128]];
  const r = analyzePixels(pixels);
  assert.equal(r.warnings.values.highlightClip, 0.5);
  assert.equal(r.warnings.values.shadowClip, 0.25);
  assert.equal(r.warnings.values.broadcastSafeExceed, 0.75);
  assert.equal(r.warnings.overexposed, true);
  assert.equal(r.warnings.shadowCrushed, true);
  assert.equal(r.warnings.broadcastSafeExceeded, true);
  const relaxed = analyzePixels(pixels, { thresholds: { highlight: 0.5, shadow: 0.3, broadcastSafe: 0.9 } });
  assert.equal(relaxed.warnings.overexposed, true);
  assert.equal(relaxed.warnings.shadowCrushed, false);
  assert.equal(relaxed.warnings.broadcastSafeExceeded, false);
  const safe = analyzePixels([[100, 150, 200]]);
  assert.equal(safe.warnings.broadcastSafeExceeded, false);
  assert.equal(safe.warnings.overexposed, false);
  assert.equal(safe.warnings.shadowCrushed, false);
});
