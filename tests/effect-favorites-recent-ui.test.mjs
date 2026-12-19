import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EFFECT_PANEL_STATE_VERSION,
  DEFAULT_RECENT_EFFECT_LIMIT,
  MAX_RECENT_EFFECT_LIMIT,
  EFFECT_PANEL_ICONS,
  EffectPanelStateError,
  normalizeEffectId,
  createEffectPanelState,
  isEffectFavorite,
  setEffectFavorite,
  toggleEffectFavorite,
  recordRecentEffect,
  clearRecentEffects,
  setFavoritesOnlyFilter,
  toggleFavoritesOnlyFilter,
  serializeEffectPanelState,
  deserializeEffectPanelState,
  resolveRecentEffects,
  queryEffectPanelEffects,
  buildEffectPanelView,
  applyEffectPanelRecipe,
} from '../src/modules/effect-favorites-recent-ui.mjs';
import { PresetCatalogError } from '../scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs';

const PRESETS = [
  { id: 'fx-zoom', name: 'Zoom Punch', category: 'motion', kind: 'effect' },
  { id: 'fx-shake', name: 'Shake', category: 'motion', kind: 'effect' },
  { id: 'fx-glow', name: 'Neon Glow', category: 'color', kind: 'effect' },
  { id: 'fx-film', name: 'Film Grain', category: 'color', kind: 'effect' },
  { id: 'tr-fade', name: 'Soft Fade', category: 'basic', kind: 'transition' },
];

const ids = (list) => list.map((item) => item.id);

function assertCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof EffectPanelStateError, `expected EffectPanelStateError, got ${error}`);
    assert.equal(error.code, code);
    return true;
  });
}

test('constants expose version, default limit, max limit and icon keys', () => {
  assert.equal(EFFECT_PANEL_STATE_VERSION, 1);
  assert.equal(DEFAULT_RECENT_EFFECT_LIMIT, 8);
  assert.equal(MAX_RECENT_EFFECT_LIMIT, 50);
  assert.deepEqual(EFFECT_PANEL_ICONS, {
    favorite: 'star',
    favoriteActive: 'star-filled',
    recent: 'clock',
    favoritesOnlyFilter: 'star-filter',
  });
  assert.ok(Object.isFrozen(EFFECT_PANEL_ICONS));
});

test('normalizeEffectId trims and rejects invalid ids', () => {
  assert.equal(normalizeEffectId('  fx-zoom  '), 'fx-zoom');
  assertCode(() => normalizeEffectId(''), 'INVALID_EFFECT_ID');
  assertCode(() => normalizeEffectId('   '), 'INVALID_EFFECT_ID');
  assertCode(() => normalizeEffectId(null), 'INVALID_EFFECT_ID');
  assertCode(() => normalizeEffectId(42), 'INVALID_EFFECT_ID');
});

test('createEffectPanelState creates a frozen normalized default state', () => {
  const state = createEffectPanelState();
  assert.deepEqual(state, {
    version: 1,
    favorites: [],
    recent: [],
    recentLimit: DEFAULT_RECENT_EFFECT_LIMIT,
    favoritesOnly: false,
    usage: {},
  });
  assert.ok(Object.isFrozen(state));
  assert.ok(Object.isFrozen(state.favorites));
  assert.ok(Object.isFrozen(state.recent));
  assert.ok(Object.isFrozen(state.usage));
});

test('createEffectPanelState dedupes favorites/recent, caps recent and trims ids', () => {
  const state = createEffectPanelState({
    favorites: [' fx-zoom ', 'fx-glow', 'fx-zoom', '', 12],
    recent: [' fx-zoom ', 'fx-glow', 'fx-zoom', 'fx-shake', 'fx-film'],
    recentLimit: 3,
    favoritesOnly: true,
    usage: { 'fx-zoom': 4, 'fx-glow': 0, bad: 'x' },
  });
  assert.deepEqual(state.favorites, ['fx-zoom', 'fx-glow']);
  assert.deepEqual(state.recent, ['fx-zoom', 'fx-glow', 'fx-shake']);
  assert.equal(state.recentLimit, 3);
  assert.equal(state.favoritesOnly, true);
  assert.deepEqual(state.usage, { 'fx-zoom': 4 });
});

test('createEffectPanelState tolerates non-object input and validates recentLimit', () => {
  assert.deepEqual(createEffectPanelState(null).favorites, []);
  assert.deepEqual(createEffectPanelState('nope').recent, []);
  assertCode(() => createEffectPanelState({ recentLimit: -1 }), 'INVALID_RECENT_LIMIT');
  assertCode(() => createEffectPanelState({ recentLimit: 1.5 }), 'INVALID_RECENT_LIMIT');
  assertCode(() => createEffectPanelState({ recentLimit: 51 }), 'INVALID_RECENT_LIMIT');
  assert.deepEqual(createEffectPanelState({ recent: ['a', 'b'], recentLimit: 0 }).recent, []);
});

test('toggleEffectFavorite and setEffectFavorite transition immutably', () => {
  const initial = createEffectPanelState();
  const favorited = toggleEffectFavorite(initial, 'fx-zoom');
  assert.deepEqual(favorited.favorites, ['fx-zoom']);
  assert.deepEqual(initial.favorites, []);
  assert.equal(isEffectFavorite(favorited, 'fx-zoom'), true);

  const unfavorited = toggleEffectFavorite(favorited, 'fx-zoom');
  assert.deepEqual(unfavorited.favorites, []);

  const explicit = setEffectFavorite(initial, 'fx-glow', true);
  assert.deepEqual(explicit.favorites, ['fx-glow']);
  const same = setEffectFavorite(explicit, 'fx-glow', true);
  assert.deepEqual(same.favorites, ['fx-glow']);
  assert.equal(setEffectFavorite(explicit, 'fx-glow', false).favorites.length, 0);
  assertCode(() => toggleEffectFavorite(initial, ''), 'INVALID_EFFECT_ID');
});

test('recordRecentEffect keeps newest first, dedupes and enforces the cap', () => {
  let state = createEffectPanelState({ recentLimit: 3 });
  state = recordRecentEffect(state, 'fx-zoom');
  state = recordRecentEffect(state, 'fx-shake');
  state = recordRecentEffect(state, 'fx-glow');
  assert.deepEqual(state.recent, ['fx-glow', 'fx-shake', 'fx-zoom']);

  state = recordRecentEffect(state, 'fx-shake');
  assert.deepEqual(state.recent, ['fx-shake', 'fx-glow', 'fx-zoom']);

  state = recordRecentEffect(state, 'fx-film');
  assert.deepEqual(state.recent, ['fx-film', 'fx-shake', 'fx-glow']);

  const again = recordRecentEffect(state, 'fx-film');
  assert.deepEqual(again.recent, state.recent);
  assertCode(() => recordRecentEffect(state, '  '), 'INVALID_EFFECT_ID');
});

test('recordRecentEffect with limit 0 never stores recent items', () => {
  const state = recordRecentEffect(createEffectPanelState({ recentLimit: 0 }), 'fx-zoom');
  assert.deepEqual(state.recent, []);
});

test('clearRecentEffects empties recent without touching favorites', () => {
  const state = createEffectPanelState({
    favorites: ['fx-zoom'],
    recent: ['fx-glow', 'fx-zoom'],
  });
  const cleared = clearRecentEffects(state);
  assert.deepEqual(cleared.recent, []);
  assert.deepEqual(cleared.favorites, ['fx-zoom']);
  assert.deepEqual(state.recent, ['fx-glow', 'fx-zoom']);
  assert.deepEqual(clearRecentEffects(cleared).recent, []);
});

test('favorites-only filter set/toggle transitions immutably', () => {
  const state = createEffectPanelState({ recent: ['fx-zoom'] });
  const on = setFavoritesOnlyFilter(state, true);
  assert.equal(on.favoritesOnly, true);
  assert.equal(state.favoritesOnly, false);
  assert.equal(setFavoritesOnlyFilter(on, true).favoritesOnly, true);
  assert.equal(toggleFavoritesOnlyFilter(on).favoritesOnly, false);
  assert.equal(toggleFavoritesOnlyFilter(state).favoritesOnly, true);
  assert.deepEqual(on.recent, ['fx-zoom']);
});

test('serializeEffectPanelState is deterministic and round-trips through deserialize', () => {
  const state = createEffectPanelState({
    favorites: ['fx-zoom'],
    recent: ['fx-glow', 'fx-zoom'],
    recentLimit: 5,
    favoritesOnly: true,
    usage: { 'fx-zoom': 2 },
  });
  const json = serializeEffectPanelState(state);
  assert.equal(json, serializeEffectPanelState(state));
  const restored = deserializeEffectPanelState(json);
  assert.deepEqual(restored, state);
  assert.ok(Object.isFrozen(restored));
});

test('deserializeEffectPanelState rejects malformed or unsupported state', () => {
  assertCode(() => deserializeEffectPanelState(null), 'INVALID_STATE');
  assertCode(() => deserializeEffectPanelState('{ bad'), 'INVALID_STATE');
  assertCode(() => deserializeEffectPanelState('[]'), 'INVALID_STATE');
  assertCode(
    () => deserializeEffectPanelState(JSON.stringify({ version: 2, favorites: [], recent: [] })),
    'UNSUPPORTED_STATE_VERSION',
  );
});

test('resolveRecentEffects returns newest-first items and reports missing ids', () => {
  const state = createEffectPanelState({ recent: ['fx-glow', 'gone', 'fx-zoom'] });
  const resolved = resolveRecentEffects(state, PRESETS);
  assert.deepEqual(ids(resolved.items), ['fx-glow', 'fx-zoom']);
  assert.deepEqual(resolved.ids, ['fx-glow', 'gone', 'fx-zoom']);
  assert.deepEqual(resolved.missingIds, ['gone']);
  assert.ok(Object.isFrozen(resolved));
  assert.ok(Object.isFrozen(resolved.items));
});

test('queryEffectPanelEffects reuses the existing catalog filter and sort', () => {
  let state = createEffectPanelState();
  assert.deepEqual(ids(queryEffectPanelEffects(PRESETS, state)), ids(PRESETS));
  assert.deepEqual(
    ids(queryEffectPanelEffects(PRESETS, state, { category: 'color', q: 'neon' })),
    ['fx-glow'],
  );
  assert.deepEqual(
    ids(queryEffectPanelEffects(PRESETS, state, { kind: 'transition' })),
    ['tr-fade'],
  );

  state = setEffectFavorite(state, 'fx-film', true);
  state = setFavoritesOnlyFilter(state, true);
  assert.deepEqual(ids(queryEffectPanelEffects(PRESETS, state)), ['fx-film']);
  assert.deepEqual(
    ids(queryEffectPanelEffects(PRESETS, state, { sort: 'name' })),
    ['fx-film'],
  );

  state = setFavoritesOnlyFilter(state, false);
  assert.deepEqual(
    ids(queryEffectPanelEffects(PRESETS, state, { sort: 'name' })),
    ['fx-film', 'fx-glow', 'fx-shake', 'tr-fade', 'fx-zoom'],
  );
  assert.throws(
    () => queryEffectPanelEffects(PRESETS, state, { sort: 'bogus' }),
    (error) => error instanceof PresetCatalogError && error.code === 'INVALID_SORT',
  );
});

test('buildEffectPanelView exposes icon-centric sections, counts and visible list', () => {
  let state = createEffectPanelState({ recentLimit: 2 });
  state = toggleEffectFavorite(state, 'fx-glow');
  state = recordRecentEffect(state, 'fx-zoom');
  state = recordRecentEffect(state, 'fx-glow');
  state = recordRecentEffect(state, 'fx-shake');
  state = setFavoritesOnlyFilter(state, true);

  const view = buildEffectPanelView(PRESETS, state, { category: 'color' });
  assert.equal(view.favoritesOnly, true);
  assert.equal(view.favoritesOnlyToggle.active, true);
  assert.equal(view.favoritesOnlyToggle.icon, EFFECT_PANEL_ICONS.favoriteActive);
  assert.equal(view.favoritesOnlyToggle.filterIcon, EFFECT_PANEL_ICONS.favoritesOnlyFilter);
  assert.ok(view.favoritesOnlyToggle.ariaLabel.includes('켜짐'));

  assert.equal(view.recentSection.icon, EFFECT_PANEL_ICONS.recent);
  assert.equal(view.recentSection.limit, 2);
  assert.deepEqual(ids(view.recentSection.items), ['fx-shake', 'fx-glow']);
  assert.deepEqual(view.favoritesSection.items.map((item) => item.id), ['fx-glow']);
  assert.deepEqual(ids(view.visible), ['fx-glow']);
  assert.deepEqual(view.counts, { visible: 1, favorites: 1, recent: 2, recentMissing: 0 });
  assert.equal(view.isEmpty, false);
  assert.ok(Object.isFrozen(view));
});

test('buildEffectPanelView reports empty filtered results and missing recent ids', () => {
  let state = createEffectPanelState({ recent: ['gone'] });
  state = setFavoritesOnlyFilter(state, true);
  const view = buildEffectPanelView(PRESETS, state, { q: 'nothing-matches' });
  assert.equal(view.isEmpty, true);
  assert.deepEqual(view.visible, []);
  assert.deepEqual(view.recentSection.missingIds, ['gone']);
  assert.equal(view.counts.recentMissing, 1);
  assert.equal(view.favoritesOnlyToggle.icon, EFFECT_PANEL_ICONS.favoriteActive);
});

test('applyEffectPanelRecipe runs all state transitions in order', () => {
  const next = applyEffectPanelRecipe(createEffectPanelState({ recentLimit: 2 }), {
    actions: [
      { type: 'favorite.toggle', id: 'fx-zoom' },
      { type: 'favorite.set', id: 'fx-glow', value: true },
      { type: 'recent.record', id: 'fx-zoom' },
      { type: 'recent.record', id: 'fx-glow' },
      { type: 'recent.record', id: 'fx-shake' },
      { type: 'filter.favoritesOnly.toggle' },
    ],
  });
  assert.deepEqual(next.favorites, ['fx-zoom', 'fx-glow']);
  assert.deepEqual(next.recent, ['fx-shake', 'fx-glow']);
  assert.equal(next.favoritesOnly, true);

  const cleared = applyEffectPanelRecipe(next, [
    { type: 'recent.clear' },
    { type: 'filter.favoritesOnly.set', value: false },
  ]);
  assert.deepEqual(cleared.recent, []);
  assert.equal(cleared.favoritesOnly, false);
});

test('applyEffectPanelRecipe rejects malformed recipes and unknown actions', () => {
  const state = createEffectPanelState();
  assertCode(() => applyEffectPanelRecipe(state, null), 'INVALID_RECIPE');
  assertCode(() => applyEffectPanelRecipe(state, { actions: 'nope' }), 'INVALID_RECIPE');
  assertCode(() => applyEffectPanelRecipe(state, [null]), 'INVALID_RECIPE');
  assertCode(
    () => applyEffectPanelRecipe(state, [{ type: 'unknown.action' }]),
    'INVALID_RECIPE',
  );
});

test('all public transitions leave input state untouched and return frozen states', () => {
  const initial = createEffectPanelState({
    favorites: ['fx-zoom'],
    recent: ['fx-zoom'],
    usage: { 'fx-zoom': 1 },
  });
  const snapshot = serializeEffectPanelState(initial);
  const transitions = [
    toggleEffectFavorite(initial, 'fx-zoom'),
    setEffectFavorite(initial, 'fx-glow', true),
    recordRecentEffect(initial, 'fx-shake'),
    clearRecentEffects(initial),
    setFavoritesOnlyFilter(initial, true),
    toggleFavoritesOnlyFilter(initial),
    applyEffectPanelRecipe(initial, [{ type: 'recent.record', id: 'fx-film' }]),
  ];
  for (const next of transitions) {
    assert.ok(Object.isFrozen(next));
    assert.ok(Object.isFrozen(next.favorites));
    assert.ok(Object.isFrozen(next.recent));
    assert.ok(Object.isFrozen(next.usage));
  }
  assert.equal(serializeEffectPanelState(initial), snapshot);
});
