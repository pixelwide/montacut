import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPresetCatalog,
  parseState,
  normalizeState,
  PresetCatalogError,
  SORT_MODES,
  STATE_VERSION,
} from '../scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs';

const PRESETS = [
  { id: 'fx-zoom', name: 'Zoom Punch', category: 'motion', kind: 'effect' },
  { id: 'fx-shake', name: 'Shake', category: 'motion', kind: 'effect' },
  { id: 'fx-glow', name: 'Neon Glow', category: 'color', kind: 'effect' },
  { id: 'tr-fade', name: 'Soft Fade', category: 'basic', kind: 'transition' },
  { id: 'tr-wipe', name: 'Wipe Left', category: 'basic', kind: 'transition' },
];

const ids = (list) => list.map((preset) => preset.id);

test('rejects duplicate preset ids and invalid presets', () => {
  assert.throws(
    () => createPresetCatalog([...PRESETS, { id: 'fx-zoom', name: 'Dup', category: 'motion' }]),
    (err) => err instanceof PresetCatalogError && err.code === 'DUPLICATE_PRESET_ID',
  );
  assert.throws(() => createPresetCatalog([{ name: 'No Id' }]), { code: 'INVALID_PRESET' });
  assert.throws(() => createPresetCatalog('nope'), { code: 'INVALID_PRESETS' });
});

test('normalizes defaults without mutating input', () => {
  const raw = [{ id: ' fx-a ', name: '  ', category: '' }];
  const catalog = createPresetCatalog(raw);
  const preset = catalog.get('fx-a');
  assert.equal(preset.name, 'fx-a');
  assert.equal(preset.category, 'uncategorized');
  assert.equal(preset.kind, 'effect');
  assert.equal(raw[0].id, ' fx-a ');
  assert.ok(Object.isFrozen(preset));
});

test('toggles and sets favorites, rejecting unknown ids', () => {
  const catalog = createPresetCatalog(PRESETS);
  assert.equal(catalog.isFavorite('fx-zoom'), false);
  assert.equal(catalog.toggleFavorite('fx-zoom'), true);
  assert.equal(catalog.isFavorite('fx-zoom'), true);
  assert.equal(catalog.toggleFavorite('fx-zoom'), false);
  assert.equal(catalog.setFavorite('fx-shake', true), true);
  assert.deepEqual(catalog.snapshot().favorites, ['fx-shake']);
  assert.throws(() => catalog.toggleFavorite('missing'), { code: 'UNKNOWN_PRESET_ID' });
  assert.throws(() => catalog.setFavorite('missing', true), { code: 'UNKNOWN_PRESET_ID' });
});

test('records usage counts and rejects invalid counts', () => {
  const catalog = createPresetCatalog(PRESETS);
  assert.equal(catalog.usageOf('fx-zoom'), 0);
  assert.equal(catalog.recordUse('fx-zoom'), 1);
  assert.equal(catalog.recordUse('fx-zoom', 4), 5);
  assert.equal(catalog.usageOf('fx-zoom'), 5);
  assert.throws(() => catalog.recordUse('fx-zoom', 0), { code: 'INVALID_COUNT' });
  assert.throws(() => catalog.recordUse('fx-zoom', 1.5), { code: 'INVALID_COUNT' });
  assert.throws(() => catalog.recordUse('missing'), { code: 'UNKNOWN_PRESET_ID' });
});

test('filters by category, kind, name search, and favorites', () => {
  const catalog = createPresetCatalog(PRESETS);
  catalog.setFavorite('tr-wipe', true);
  assert.deepEqual(ids(catalog.query({ category: 'motion' })), ['fx-zoom', 'fx-shake']);
  assert.deepEqual(ids(catalog.query({ kind: 'transition' })), ['tr-fade', 'tr-wipe']);
  assert.deepEqual(ids(catalog.query({ q: '  fade ' })), ['tr-fade']);
  assert.deepEqual(ids(catalog.query({ q: 'NEON' })), ['fx-glow']);
  assert.deepEqual(ids(catalog.query({ favoritesOnly: true })), ['tr-wipe']);
  assert.deepEqual(ids(catalog.query({ kind: 'effect', category: 'motion', q: 'sh' })), ['fx-shake']);
  assert.deepEqual(ids(catalog.query({ category: 'all' })), ids(PRESETS));
  assert.deepEqual(ids(catalog.query({ q: 'zzz' })), []);
  assert.throws(() => catalog.query({ sort: 'bogus' }), { code: 'INVALID_SORT' });
  assert.deepEqual(SORT_MODES, ['default', 'favorites', 'frequency', 'name', 'category']);
});

test('sorts by frequency, favorites, name, and category deterministically', () => {
  const catalog = createPresetCatalog(PRESETS);
  catalog.recordUse('fx-glow', 3);
  catalog.recordUse('tr-fade', 5);
  catalog.recordUse('fx-shake', 3);
  catalog.setFavorite('fx-shake', true);
  assert.deepEqual(ids(catalog.query({ sort: 'frequency' })), ['tr-fade', 'fx-shake', 'fx-glow', 'tr-wipe', 'fx-zoom']);
  assert.deepEqual(ids(catalog.query({ sort: 'favorites' })), ['fx-shake', 'tr-fade', 'fx-glow', 'tr-wipe', 'fx-zoom']);
  assert.deepEqual(ids(catalog.query({ sort: 'name' })), ['fx-glow', 'fx-shake', 'tr-fade', 'tr-wipe', 'fx-zoom']);
  assert.deepEqual(ids(catalog.query({ sort: 'category', reverse: true })), ['fx-zoom', 'fx-shake', 'fx-glow', 'tr-wipe', 'tr-fade']);
  assert.deepEqual(ids(catalog.query()), ids(PRESETS));
});

test('serializes and restores state, dropping unknown ids', () => {
  const catalog = createPresetCatalog(PRESETS);
  catalog.toggleFavorite('fx-zoom');
  catalog.recordUse('fx-zoom', 2);
  catalog.recordUse('tr-fade', 1);
  const json = catalog.serialize();
  assert.equal(JSON.parse(json).version, STATE_VERSION);
  const restored = createPresetCatalog(PRESETS, { state: json });
  assert.equal(restored.isFavorite('fx-zoom'), true);
  assert.equal(restored.usageOf('fx-zoom'), 2);
  assert.equal(restored.usageOf('tr-fade'), 1);
  assert.deepEqual(restored.snapshot(), catalog.snapshot());

  const cleaned = parseState(JSON.stringify({ favorites: ['fx-zoom', 'gone', 7], usage: { gone: 9, 'fx-zoom': 2.9, bad: -1 } }), ids(PRESETS));
  assert.deepEqual(cleaned.favorites, ['fx-zoom']);
  assert.deepEqual(cleaned.usage, { 'fx-zoom': 2 });
  assert.deepEqual(normalizeState(null, ids(PRESETS)), { version: STATE_VERSION, favorites: [], usage: {} });
  assert.throws(() => parseState('{bad'), { code: 'INVALID_STATE' });
  assert.throws(() => parseState('[]'), { code: 'INVALID_STATE' });
  assert.throws(() => parseState(42), { code: 'INVALID_STATE' });
});

test('applies AI-style recipes and returns the resulting snapshot', () => {
  const catalog = createPresetCatalog(PRESETS);
  const result = catalog.applyRecipe({
    actions: [
      { type: 'favorite.toggle', id: 'fx-zoom' },
      { type: 'favorite.set', id: 'tr-fade', value: true },
      { type: 'usage.record', id: 'tr-fade', count: 3 },
    ],
  });
  assert.deepEqual(result.favorites, ['fx-zoom', 'tr-fade']);
  assert.equal(result.usage['tr-fade'], 3);
  assert.deepEqual(ids(catalog.query({ sort: 'frequency' })).slice(0, 2), ['tr-fade', 'fx-zoom']);

  assert.deepEqual(catalog.applyRecipe([]), result);
  assert.throws(() => catalog.applyRecipe(null), { code: 'INVALID_RECIPE' });
  assert.throws(() => catalog.applyRecipe([{ type: 'unknown' }]), { code: 'INVALID_RECIPE' });
  assert.throws(() => catalog.applyRecipe([{ type: 'favorite.toggle', id: 'nope' }]), { code: 'UNKNOWN_PRESET_ID' });
});
