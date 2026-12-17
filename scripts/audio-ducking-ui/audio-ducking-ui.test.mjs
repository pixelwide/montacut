import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS,
  DEFAULTS,
  BUILTIN_PRESETS,
  normalizeSettings,
  defaultSettings,
  settingsEqual,
  normalizeVoiceIntervals,
  computeDuckRegions,
  sampleGainDb,
  sampleGainCurve,
  normalizePreset,
  serializePresets,
  deserializePresets,
  PresetStore,
  createDuckingState,
  activeSettings,
  changeSettings,
  commitPreview,
  cancelPreview,
  applyPreset,
  applyPresetById,
  applyRecipe,
  computeActiveRegions,
  applyDuckingRecipe,
} from './audio-ducking-ui.mjs';

const approx = (actual, expected, eps = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} ≈ ${expected}`);

test('defaultSettings returns defaults', () => {
  const s = defaultSettings();
  assert.deepEqual(s, {
    targetTrackId: null,
    voiceTrackId: null,
    duckDb: -12,
    attackMs: 200,
    releaseMs: 400,
    thresholdDb: -35,
  });
});

test('normalizeSettings clamps out-of-range values', () => {
  const s = normalizeSettings({ duckDb: -999, attackMs: 99999, releaseMs: -5, thresholdDb: 10 });
  assert.equal(s.duckDb, LIMITS.duckDb.min);
  assert.equal(s.attackMs, LIMITS.attackMs.max);
  assert.equal(s.releaseMs, 0);
  assert.equal(s.thresholdDb, 0);
  const hi = normalizeSettings({ duckDb: 5, attackMs: -1, releaseMs: 9999, thresholdDb: -999 });
  assert.equal(hi.duckDb, 0);
  assert.equal(hi.attackMs, 0);
  assert.equal(hi.releaseMs, LIMITS.releaseMs.max);
  assert.equal(hi.thresholdDb, LIMITS.thresholdDb.min);
});

test('normalizeSettings handles NaN, wrong types and non-object input', () => {
  const s = normalizeSettings({ duckDb: NaN, attackMs: '300', releaseMs: Infinity, thresholdDb: null });
  assert.equal(s.duckDb, DEFAULTS.duckDb);
  assert.equal(s.attackMs, DEFAULTS.attackMs);
  assert.equal(s.releaseMs, DEFAULTS.releaseMs);
  assert.equal(s.thresholdDb, DEFAULTS.thresholdDb);
  assert.deepEqual(normalizeSettings(null), defaultSettings());
  assert.deepEqual(normalizeSettings([1, 2]), defaultSettings());
});

test('normalizeSettings merges patch onto base and trims track ids', () => {
  const base = normalizeSettings({ targetTrackId: 'bgm', voiceTrackId: 'mic', duckDb: -15 });
  const next = normalizeSettings({ duckDb: -20, targetTrackId: '  bgm2  ', voiceTrackId: '   ' }, base);
  assert.equal(next.targetTrackId, 'bgm2');
  assert.equal(next.voiceTrackId, 'mic');
  assert.equal(next.duckDb, -20);
  assert.equal(next.attackMs, base.attackMs);
});

test('normalizeSettings rounds ms and avoids -0', () => {
  const s = normalizeSettings({ attackMs: 123.6, releaseMs: 0.4, duckDb: -0 });
  assert.equal(s.attackMs, 124);
  assert.equal(s.releaseMs, 0);
  assert.ok(Object.is(s.duckDb, 0));
});

test('settingsEqual compares normalized settings', () => {
  const a = defaultSettings();
  const b = normalizeSettings({ ...a });
  assert.equal(settingsEqual(a, b), true);
  assert.equal(settingsEqual(a, { ...a, duckDb: -13 }), false);
  assert.equal(settingsEqual(a, null), false);
});

test('normalizeVoiceIntervals handles empty and invalid input', () => {
  assert.deepEqual(normalizeVoiceIntervals([]), []);
  assert.deepEqual(normalizeVoiceIntervals(null), []);
  assert.deepEqual(
    normalizeVoiceIntervals([null, {}, { start: NaN, end: 2 }, { start: 3, end: 3 }, { start: 4, end: 2 }]),
    [],
  );
});

test('normalizeVoiceIntervals sorts and merges overlapping/adjacent intervals', () => {
  const merged = normalizeVoiceIntervals([
    { start: 5, end: 7 },
    { start: 1, end: 3 },
    { start: 2.5, end: 4 },
    { start: 7, end: 8.5 },
    [10, 11],
  ]);
  assert.deepEqual(merged, [
    { start: 1, end: 4 },
    { start: 5, end: 8.5 },
    { start: 10, end: 11 },
  ]);
});

test('normalizeVoiceIntervals clamps to clip boundaries', () => {
  const merged = normalizeVoiceIntervals(
    [{ start: -2, end: 2 }, { start: 8, end: 20 }, { start: 10, end: 12 }],
    { duration: 10 },
  );
  assert.deepEqual(merged, [
    { start: 0, end: 2 },
    { start: 8, end: 10 },
  ]);
});

test('computeDuckRegions with empty voice list returns empty regions', () => {
  assert.deepEqual(computeDuckRegions([], defaultSettings()), []);
  assert.deepEqual(computeDuckRegions([], defaultSettings(), { duration: 30 }), []);
});

test('computeDuckRegions builds attack/hold/release envelope inside region', () => {
  const settings = normalizeSettings({ duckDb: -12, attackMs: 200, releaseMs: 400 });
  const [r] = computeDuckRegions([{ start: 2, end: 5 }], settings);
  assert.equal(r.start, 2);
  assert.equal(r.end, 5);
  approx(r.fadeInEnd, 2.2);
  approx(r.fadeOutStart, 4.6);
  assert.equal(r.duckDb, -12);
});

test('computeDuckRegions scales fades proportionally for short regions', () => {
  const settings = normalizeSettings({ duckDb: -12, attackMs: 1000, releaseMs: 1000 });
  const [r] = computeDuckRegions([{ start: 1, end: 2 }], settings);
  approx(r.fadeInEnd, 1.5);
  approx(r.fadeOutStart, 1.5);
});

test('computeDuckRegions clamps fades at clip boundaries', () => {
  const settings = normalizeSettings({ duckDb: -10, attackMs: 500, releaseMs: 500 });
  const regions = computeDuckRegions([{ start: -1, end: 0.2 }, { start: 9.8, end: 12 }], settings, { duration: 10 });
  assert.equal(regions.length, 2);
  const [a, b] = regions;
  assert.equal(a.start, 0);
  approx(a.fadeInEnd, 0.1);
  approx(a.fadeOutStart, 0.1);
  approx(b.start, 9.8);
  assert.equal(b.end, 10);
  assert.ok(b.fadeInEnd <= b.end && b.fadeOutStart >= b.start);
  assert.ok(b.fadeOutStart <= 10);
});

test('computeDuckRegions merges overlapping and adjacent voice intervals', () => {
  const settings = normalizeSettings({ duckDb: -8, attackMs: 100, releaseMs: 100 });
  const regions = computeDuckRegions(
    [{ start: 1, end: 2 }, { start: 1.5, end: 3 }, { start: 3, end: 4 }, { start: 6, end: 7 }],
    settings,
  );
  assert.equal(regions.length, 2);
  assert.equal(regions[0].start, 1);
  assert.equal(regions[0].end, 4);
  assert.equal(regions[1].start, 6);
});

test('computeDuckRegions supports zero attack/release', () => {
  const settings = normalizeSettings({ duckDb: -15, attackMs: 0, releaseMs: 0 });
  const [r] = computeDuckRegions([{ start: 1, end: 2 }], settings);
  assert.equal(r.fadeInEnd, 1);
  assert.equal(r.fadeOutStart, 2);
  assert.equal(sampleGainDb(1, [r]), -15);
  approx(sampleGainDb(1.5, [r]), -15);
  assert.equal(sampleGainDb(2, [r]), 0);
});

test('sampleGainDb is 0 dB outside regions and handles invalid time', () => {
  const regions = computeDuckRegions([{ start: 2, end: 4 }], normalizeSettings({ duckDb: -12, attackMs: 200, releaseMs: 200 }));
  assert.equal(sampleGainDb(-1, regions), 0);
  assert.equal(sampleGainDb(0, regions), 0);
  assert.equal(sampleGainDb(1.99, regions), 0);
  assert.equal(sampleGainDb(4, regions), 0);
  assert.equal(sampleGainDb(10, regions), 0);
  assert.equal(sampleGainDb(NaN, regions), 0);
  assert.equal(sampleGainDb(Infinity, regions), 0);
  assert.equal(sampleGainDb(2, null), 0);
});

test('sampleGainDb interpolates linearly during attack and release', () => {
  const regions = computeDuckRegions([{ start: 2, end: 5 }], normalizeSettings({ duckDb: -12, attackMs: 200, releaseMs: 400 }));
  assert.equal(sampleGainDb(2, regions), 0);
  approx(sampleGainDb(2.1, regions), -6);
  approx(sampleGainDb(2.2, regions), -12);
  approx(sampleGainDb(3, regions), -12);
  approx(sampleGainDb(4.6, regions), -12);
  approx(sampleGainDb(4.8, regions), -6);
  approx(sampleGainDb(4.99, regions), -0.3);
  assert.equal(sampleGainDb(5, regions), 0);
});

test('sampleGainCurve maps times and tolerates invalid input', () => {
  const regions = computeDuckRegions([{ start: 1, end: 2 }], normalizeSettings({ duckDb: -10, attackMs: 100, releaseMs: 100 }));
  const curve = sampleGainCurve(regions, [0, 1.05, 1.5, 1.95, 2]);
  assert.equal(curve.length, 5);
  assert.equal(curve[0], 0);
  approx(curve[1], -5);
  approx(curve[2], -10);
  approx(curve[3], -5);
  assert.equal(curve[4], 0);
  assert.deepEqual(sampleGainCurve(regions, null), []);
});

test('built-in presets include podcast, vlog, shorts', () => {
  const ids = BUILTIN_PRESETS.map((p) => p.id);
  assert.ok(ids.includes('podcast'));
  assert.ok(ids.includes('vlog'));
  assert.ok(ids.includes('shorts'));
  for (const p of BUILTIN_PRESETS) {
    const n = normalizePreset(p);
    assert.equal(n.id, p.id);
    assert.ok(n.settings.duckDb <= 0 && n.settings.duckDb >= LIMITS.duckDb.min);
  }
});

test('PresetStore list/get/save/delete works', () => {
  const store = new PresetStore();
  assert.ok(store.get('podcast'));
  assert.equal(store.list().length, BUILTIN_PRESETS.length);
  const saved = store.save({ name: '내 프리셋', settings: { duckDb: -16, attackMs: 150, releaseMs: 300, thresholdDb: -30 } });
  assert.equal(saved.id, '내-프리셋');
  assert.equal(store.get(saved.id).settings.duckDb, -16);
  assert.equal(store.delete(saved.id), true);
  assert.equal(store.get(saved.id), null);
  assert.equal(store.delete('missing'), false);
});

test('PresetStore save generates unique ids for duplicate names', () => {
  const store = new PresetStore([]);
  const a = store.save({ name: 'Custom', settings: { duckDb: -9 } });
  const b = store.save({ name: 'Custom', settings: { duckDb: -11 } });
  assert.equal(a.id, 'custom');
  assert.equal(b.id, 'custom-2');
  assert.equal(store.list().length, 2);
});

test('PresetStore apply preserves current tracks unless preset defines them', () => {
  const store = new PresetStore();
  const current = normalizeSettings({ targetTrackId: 'bgm', voiceTrackId: 'mic' });
  const next = store.apply('podcast', current);
  assert.equal(next.targetTrackId, 'bgm');
  assert.equal(next.voiceTrackId, 'mic');
  assert.equal(next.duckDb, -14);
  assert.equal(next.attackMs, 250);

  const withTracks = store.save({ id: 'tracks', name: 'Tracks', settings: { targetTrackId: 'bgm2', voiceTrackId: 'mic2', duckDb: -20 } });
  const next2 = store.apply(withTracks.id, current);
  assert.equal(next2.targetTrackId, 'bgm2');
  assert.equal(next2.voiceTrackId, 'mic2');
  assert.equal(next2.duckDb, -20);

  assert.deepEqual(store.apply('unknown', current), current);
});

test('serialize/deserialize presets roundtrip', () => {
  const store = new PresetStore();
  store.save({ id: 'short', name: '짧게', settings: { duckDb: -22, attackMs: 50, releaseMs: 120, thresholdDb: -20 } });
  const json = store.toJSON();
  const restored = PresetStore.fromJSON(json);
  assert.deepEqual(restored.list(), store.list());
  const direct = deserializePresets(serializePresets(store.list()));
  assert.deepEqual(direct, store.list());
});

test('deserializePresets handles invalid serialization input', () => {
  assert.deepEqual(deserializePresets('not json'), []);
  assert.deepEqual(deserializePresets('123'), []);
  assert.deepEqual(deserializePresets(null), []);
  assert.deepEqual(deserializePresets({ nope: true }), []);
  const mixed = deserializePresets({ version: 1, presets: [null, 'x', { id: 'ok', name: 'OK', settings: { duckDb: -5 } }] });
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0].id, 'ok');
  assert.equal(mixed[0].settings.duckDb, -5);
  const fixed = deserializePresets([{ id: 'bad', name: 'Bad', settings: { duckDb: -999, attackMs: NaN } }]);
  assert.equal(fixed[0].settings.duckDb, LIMITS.duckDb.min);
  assert.equal(fixed[0].settings.attackMs, DEFAULTS.attackMs);
});

test('PresetStore.fromJSON falls back to builtins on invalid input but keeps valid empty list', () => {
  const invalid = PresetStore.fromJSON('{bad');
  assert.equal(invalid.list().length, BUILTIN_PRESETS.length);
  const empty = PresetStore.fromJSON(serializePresets([]));
  assert.deepEqual(empty.list(), []);
});

test('state change -> preview -> commit', () => {
  const initial = normalizeSettings({ targetTrackId: 'bgm', voiceTrackId: 'mic', duckDb: -12 });
  const s0 = createDuckingState(initial);
  const s1 = changeSettings(s0, { duckDb: -20 });
  assert.notEqual(s1, s0);
  assert.equal(s1.committed.duckDb, -12);
  assert.equal(s1.preview.duckDb, -20);
  assert.equal(activeSettings(s1).duckDb, -20);
  assert.equal(activeSettings(s1).targetTrackId, 'bgm');

  const s2 = commitPreview(s1);
  assert.equal(s2.committed.duckDb, -20);
  assert.equal(s2.preview, null);
  assert.equal(activeSettings(s2).duckDb, -20);
});

test('state change -> preview -> cancel restores previous committed settings', () => {
  const s0 = createDuckingState({ targetTrackId: 'bgm', voiceTrackId: 'mic', duckDb: -12 });
  const committedRef = s0.committed;
  const s1 = changeSettings(s0, { duckDb: -25, attackMs: 500 });
  const s2 = cancelPreview(s1);
  assert.equal(s2.committed, committedRef);
  assert.equal(s2.preview, null);
  assert.equal(activeSettings(s2).duckDb, -12);
  assert.equal(activeSettings(s2).attackMs, 200);
});

test('state returns same object when nothing changes', () => {
  const s0 = createDuckingState();
  assert.equal(changeSettings(s0, { duckDb: DEFAULTS.duckDb }), s0);
  assert.equal(changeSettings(s0, {}), s0);
  assert.equal(changeSettings(s0, { duckDb: NaN }), s0);
  assert.equal(commitPreview(s0), s0);
  assert.equal(cancelPreview(s0), s0);

  const s1 = changeSettings(s0, { duckDb: -20 });
  assert.equal(changeSettings(s1, { duckDb: -20 }), s1);
  const s2 = cancelPreview(s1);
  assert.equal(changeSettings(s2, { duckDb: DEFAULTS.duckDb }), s2);
});

test('state applies presets and recipes through preview', () => {
  const store = new PresetStore();
  const s0 = createDuckingState({ targetTrackId: 'bgm', voiceTrackId: 'mic' });
  const s1 = applyPresetById(s0, store, 'vlog');
  assert.equal(s1.preview.duckDb, -10);
  assert.equal(s1.preview.targetTrackId, 'bgm');
  assert.equal(applyPresetById(s0, store, 'nope'), s0);

  const s2 = applyPreset(s0, store.get('shorts'));
  assert.equal(s2.preview.duckDb, -18);

  const s3 = applyRecipe(s0, { presetId: 'podcast', duckDb: -16, targetTrackId: 'bgm-2' });
  assert.equal(s3.preview.duckDb, -16);
  assert.equal(s3.preview.attackMs, 250);
  assert.equal(s3.preview.targetTrackId, 'bgm-2');
  assert.equal(s3.preview.voiceTrackId, 'mic');

  const s4 = applyRecipe(s0, 'shorts');
  assert.equal(s4.preview.duckDb, -18);
});

test('applyDuckingRecipe handles invalid recipes without throwing', () => {
  const base = normalizeSettings({ targetTrackId: 'bgm', duckDb: -12 });
  assert.deepEqual(applyDuckingRecipe(base, null), base);
  assert.deepEqual(applyDuckingRecipe(base, 'missing'), base);
  assert.deepEqual(applyDuckingRecipe(base, { presetId: 'missing', attackMs: 300 }), { ...base, attackMs: 300 });
  assert.equal(applyDuckingRecipe(base, { duckDb: -999 }).duckDb, LIMITS.duckDb.min);
  assert.equal(applyDuckingRecipe(base, { duckDb: NaN }).duckDb, -12);
});

test('computeActiveRegions follows preview and cancel', () => {
  const voice = [{ start: 1, end: 3 }];
  const s0 = createDuckingState({ duckDb: -12, attackMs: 100, releaseMs: 100 });
  const before = computeActiveRegions(s0, voice);
  assert.equal(before[0].duckDb, -12);

  const s1 = changeSettings(s0, { duckDb: -24, attackMs: 500, releaseMs: 500 });
  const preview = computeActiveRegions(s1, voice);
  assert.equal(preview[0].duckDb, -24);
  approx(preview[0].fadeInEnd, 1.5);

  const canceled = computeActiveRegions(cancelPreview(s1), voice);
  assert.deepEqual(canceled, before);

  const committed = computeActiveRegions(commitPreview(s1), voice);
  assert.deepEqual(committed, preview);
});

test('end-to-end: recipe + intervals + gain curve + preset roundtrip', () => {
  const store = PresetStore.fromJSON(serializePresets([
    { id: 'tight', name: '타이트', settings: { duckDb: -20, attackMs: 80, releaseMs: 150, thresholdDb: -32 } },
  ]));
  let state = createDuckingState({ targetTrackId: 'music', voiceTrackId: 'voice' });
  state = applyRecipe(state, 'tight', store);
  state = commitPreview(state);
  const settings = activeSettings(state);
  assert.equal(settings.duckDb, -20);

  const regions = computeActiveRegions(state, [{ start: 0.5, end: 1.5 }, { start: 1.4, end: 2.0 }], { duration: 2.5 });
  assert.equal(regions.length, 1);
  assert.equal(regions[0].end, 2);
  const curve = sampleGainCurve(regions, [0.5, 0.54, 1.0, 1.925, 2.0]);
  assert.equal(curve[0], 0);
  approx(curve[1], -10);
  approx(curve[2], -20);
  approx(curve[3], -10);
  assert.equal(curve[4], 0);
});
