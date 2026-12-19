import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MEDIA_POOL_KINDS,
  MEDIA_POOL_SORT_KEYS,
  MEDIA_POOL_SORT_DIRECTIONS,
  MEDIA_POOL_USAGE_FILTERS,
  MEDIA_POOL_DEFAULT_STATE,
  normalizeMediaPoolSort,
  normalizeMediaPoolState,
  createMediaPoolState,
  setMediaPoolQuery,
  clearMediaPoolQuery,
  toggleMediaPoolKind,
  setMediaPoolUsage,
  setMediaPoolSort,
  toggleMediaPoolSortDirection,
  applyMediaPoolAction,
  applyMediaPoolInverse,
  matchesMediaPoolFilters,
  searchMediaPoolItems,
  filterMediaPoolItems,
  sortMediaPoolItems,
  queryMediaPoolItems,
  buildMediaPoolQueryView,
  serializeMediaPoolState,
  deserializeMediaPoolState,
  runMediaPoolRecipe,
} from '../src/modules/media-pool-search-filter-sort.mjs';

const ITEMS = [
  { id: 'a', name: 'Beta.mp4', kind: 'video', durationMs: 300, sizeBytes: 30, addedAt: 3, used: true },
  { id: 'b', name: 'alpha.mp4', kind: 'video', durationMs: 100, sizeBytes: 20, addedAt: 1, used: false },
  { id: 'c', name: 'Gamma.mp3', kind: 'audio', durationMs: 200, sizeBytes: 10, addedAt: 2, used: true },
  { id: 'd', name: 'delta.srt', kind: 'subtitle', durationMs: 50, sizeBytes: 5, addedAt: 4, used: false },
  { id: 'e', name: 'Echo.png', kind: 'image', durationMs: 0, sizeBytes: 40, addedAt: 5, used: false },
];

const ids = (items) => items.map((item) => item.id);

test('constants and default state are canonical and frozen', () => {
  assert.deepEqual([...MEDIA_POOL_KINDS], ['video', 'audio', 'image', 'subtitle']);
  assert.deepEqual([...MEDIA_POOL_SORT_KEYS], ['name', 'addedAt', 'duration', 'size']);
  assert.deepEqual([...MEDIA_POOL_SORT_DIRECTIONS], ['asc', 'desc']);
  assert.deepEqual([...MEDIA_POOL_USAGE_FILTERS], ['all', 'used', 'unused']);
  assert.deepEqual(MEDIA_POOL_DEFAULT_STATE, {
    query: '',
    kinds: [],
    usage: 'all',
    sortKey: 'name',
    sortDirection: 'asc',
  });
  assert.equal(Object.isFrozen(MEDIA_POOL_DEFAULT_STATE), true);
  assert.equal(Object.isFrozen(MEDIA_POOL_DEFAULT_STATE.kinds), true);
});

test('normalize state trims query, dedupes/sorts kinds, and maps aliases', () => {
  const state = normalizeMediaPoolState({
    query: '  beach  ',
    kinds: ['subtitle', 'video', 'movie', 'bogus', 'video', 'text'],
    usage: 'USED',
    sortKey: 'fileSize',
    sortDirection: 'DESC',
  });
  assert.deepEqual(state, {
    query: 'beach',
    kinds: ['video', 'subtitle'],
    usage: 'used',
    sortKey: 'size',
    sortDirection: 'desc',
  });
  assert.deepEqual(normalizeMediaPoolState(null), createMediaPoolState());
  assert.deepEqual(normalizeMediaPoolState([]), createMediaPoolState());
  assert.deepEqual(normalizeMediaPoolState('bad'), createMediaPoolState());
  assert.notEqual(createMediaPoolState().kinds, createMediaPoolState().kinds);
});

test('normalize sort falls back safely on unknown values', () => {
  assert.deepEqual(normalizeMediaPoolSort('added', 'descending'), {
    sortKey: 'addedAt',
    sortDirection: 'desc',
  });
  assert.deepEqual(normalizeMediaPoolSort('length', 'nope'), {
    sortKey: 'duration',
    sortDirection: 'asc',
  });
  assert.deepEqual(normalizeMediaPoolSort('unknown', undefined), {
    sortKey: 'name',
    sortDirection: 'asc',
  });
  assert.deepEqual(normalizeMediaPoolSort(null, 123), {
    sortKey: 'name',
    sortDirection: 'asc',
  });
});

test('search is partial, case-insensitive, trimmed, and empty query returns all valid items', () => {
  const result = searchMediaPoolItems(ITEMS, '  ALPHA  ');
  assert.deepEqual(ids(result), ['b']);

  const all = searchMediaPoolItems(ITEMS, '   ');
  assert.deepEqual(ids(all), ['a', 'b', 'c', 'd', 'e']);
  assert.notEqual(all, ITEMS);

  assert.deepEqual(searchMediaPoolItems(ITEMS, 'mp').map((x) => x.id), ['a', 'b', 'c']);
  assert.deepEqual(searchMediaPoolItems(ITEMS, 'mp3').map((x) => x.id), ['c']);
});

test('search matches name only and tolerates missing/aliased name fields', () => {
  const items = [
    { id: 'x', name: 'clip.mp4', path: 'beach/clip.mp4' },
    { id: 'y', filename: 'Beach Day.mov' },
    { id: 'z', rel_path: 'media/Holiday.png' },
    { id: 'w' },
  ];
  assert.deepEqual(searchMediaPoolItems(items, 'beach').map((x) => x.id), ['y']);
  assert.deepEqual(searchMediaPoolItems(items, 'holiday').map((x) => x.id), ['z']);
  assert.deepEqual(searchMediaPoolItems(items, '').map((x) => x.id), ['x', 'y', 'z', 'w']);
});

test('search query reset transition and inverse restore', () => {
  const initial = createMediaPoolState({ query: '  beta  ' });
  const cleared = clearMediaPoolQuery(initial);
  assert.equal(initial.query, 'beta');
  assert.equal(cleared.query, '');
  assert.deepEqual(ids(queryMediaPoolItems(ITEMS, cleared)), ['b', 'a', 'd', 'e', 'c']);

  const applied = applyMediaPoolAction(initial, { type: 'clearQuery' });
  assert.equal(applied.changed, true);
  assert.equal(applied.state.query, '');
  assert.deepEqual(applied.inverse, { type: 'setQuery', query: 'beta' });
  assert.deepEqual(applyMediaPoolInverse(applied.state, applied.inverse), initial);

  const set = applyMediaPoolAction(createMediaPoolState(), { type: 'setQuery', query: '  gamma ' });
  assert.equal(set.state.query, 'gamma');
  assert.equal(set.changed, true);
  assert.deepEqual(ids(queryMediaPoolItems(ITEMS, set.state)), ['c']);

  const noop = applyMediaPoolAction(createMediaPoolState(), { type: 'clearQuery' });
  assert.equal(noop.changed, false);
});

test('kind filter multi-toggle treats empty selection as all', () => {
  let state = createMediaPoolState();
  state = toggleMediaPoolKind(state, 'video');
  assert.deepEqual(state.kinds, ['video']);
  assert.deepEqual(ids(queryMediaPoolItems(ITEMS, state)), ['b', 'a']);

  state = toggleMediaPoolKind(state, 'audio');
  assert.deepEqual(state.kinds, ['video', 'audio']);
  assert.deepEqual(ids(queryMediaPoolItems(ITEMS, state)), ['b', 'a', 'c']);

  state = toggleMediaPoolKind(state, 'video');
  assert.deepEqual(state.kinds, ['audio']);
  assert.deepEqual(ids(queryMediaPoolItems(ITEMS, state)), ['c']);

  state = toggleMediaPoolKind(state, 'audio');
  assert.deepEqual(state.kinds, []);
  assert.deepEqual(ids(queryMediaPoolItems(ITEMS, state)), ['b', 'a', 'd', 'e', 'c']);
});

test('all four kinds work and subtitle aliases are accepted', () => {
  for (const kind of ['video', 'audio', 'image', 'subtitle']) {
    const state = createMediaPoolState({ kinds: [kind] });
    const result = queryMediaPoolItems(ITEMS, state);
    assert.ok(result.length > 0, `expected items for ${kind}`);
    assert.ok(result.every((item) => item.kind === kind));
  }
  const aliasItems = [
    { id: 't1', name: 'Sub.srt', kind: 'text' },
    { id: 't2', name: 'Sub2.vtt', media_kind: 'subtitle' },
  ];
  assert.deepEqual(ids(filterMediaPoolItems(aliasItems, { kinds: ['subtitle'] })), ['t1', 't2']);
  assert.throws(() => toggleMediaPoolKind(createMediaPoolState(), 'bogus'), (err) => err.code === 'INVALID_KIND');
});

test('kind filter combines with used/unused filter', () => {
  assert.deepEqual(
    ids(filterMediaPoolItems(ITEMS, { kinds: ['video'], usage: 'used' })),
    ['a'],
  );
  assert.deepEqual(
    ids(filterMediaPoolItems(ITEMS, { kinds: ['video'], usage: 'unused' })),
    ['b'],
  );
  assert.deepEqual(
    ids(filterMediaPoolItems(ITEMS, { kinds: ['video'], usage: 'all' })),
    ['a', 'b'],
  );
  assert.deepEqual(
    ids(filterMediaPoolItems(ITEMS, { usage: 'unused' })),
    ['b', 'd', 'e'],
  );
  // Missing/falsy used is treated as unused; only used === true counts as used.
  const usageItems = [
    { id: 'u1', name: 'A', used: true },
    { id: 'u2', name: 'B', used: false },
    { id: 'u3', name: 'C' },
    { id: 'u4', name: 'D', used: 'true' },
  ];
  assert.deepEqual(ids(filterMediaPoolItems(usageItems, { usage: 'used' })), ['u1']);
  assert.deepEqual(ids(filterMediaPoolItems(usageItems, { usage: 'unused' })), ['u2', 'u3', 'u4']);
});

test('clearKinds action and inverse restore previous kind selection', () => {
  const start = createMediaPoolState({ kinds: ['image', 'video'] });
  const cleared = applyMediaPoolAction(start, { type: 'clearKinds' });
  assert.deepEqual(cleared.state.kinds, []);
  assert.deepEqual(cleared.inverse, { type: 'setKinds', kinds: ['video', 'image'] });
  assert.deepEqual(applyMediaPoolInverse(cleared.state, cleared.inverse), start);
});

test('sort supports name, addedAt, duration, and size in both directions', () => {
  assert.deepEqual(ids(sortMediaPoolItems(ITEMS, 'name', 'asc')), ['b', 'a', 'd', 'e', 'c']);
  assert.deepEqual(ids(sortMediaPoolItems(ITEMS, 'name', 'desc')), ['c', 'e', 'd', 'a', 'b']);
  assert.deepEqual(ids(sortMediaPoolItems(ITEMS, 'addedAt', 'asc')), ['b', 'c', 'a', 'd', 'e']);
  assert.deepEqual(ids(sortMediaPoolItems(ITEMS, 'addedAt', 'desc')), ['e', 'd', 'a', 'c', 'b']);
  assert.deepEqual(ids(sortMediaPoolItems(ITEMS, 'duration', 'asc')), ['e', 'd', 'b', 'c', 'a']);
  assert.deepEqual(ids(sortMediaPoolItems(ITEMS, 'duration', 'desc')), ['a', 'c', 'b', 'd', 'e']);
  assert.deepEqual(ids(sortMediaPoolItems(ITEMS, 'size', 'asc')), ['d', 'c', 'b', 'a', 'e']);
  assert.deepEqual(ids(sortMediaPoolItems(ITEMS, 'size', 'desc')), ['e', 'a', 'b', 'c', 'd']);
});

test('sort accepts state/options objects and field aliases', () => {
  const aliasItems = [
    { id: '1', name: 'one', duration: 30, size: 3, importedAt: 20 },
    { id: '2', name: 'two', durationMs: 10, sizeBytes: 1, added: 10 },
    { id: '3', name: 'three', length: 20, fileSize: 2, added_at: 30 },
  ];
  assert.deepEqual(
    ids(sortMediaPoolItems(aliasItems, { sortKey: 'duration', sortDirection: 'asc' })),
    ['2', '3', '1'],
  );
  assert.deepEqual(ids(sortMediaPoolItems(aliasItems, 'size', 'desc')), ['1', '3', '2']);
  assert.deepEqual(ids(sortMediaPoolItems(aliasItems, 'addedAt', 'asc')), ['2', '1', '3']);
});

test('sort is stable on ties for both asc and desc', () => {
  const tied = [
    { id: 'first', name: 'Same', durationMs: 100 },
    { id: 'second', name: 'same', durationMs: 100 },
    { id: 'third', name: 'SAME', durationMs: 100 },
  ];
  assert.deepEqual(ids(sortMediaPoolItems(tied, 'duration', 'asc')), ['first', 'second', 'third']);
  assert.deepEqual(ids(sortMediaPoolItems(tied, 'duration', 'desc')), ['first', 'second', 'third']);
  assert.deepEqual(ids(sortMediaPoolItems(tied, 'name', 'asc')), ['first', 'second', 'third']);
  assert.deepEqual(ids(sortMediaPoolItems(tied, 'name', 'desc')), ['first', 'second', 'third']);
});

test('sort and query never mutate the original array or item objects', () => {
  const items = ITEMS.map((item) => ({ ...item }));
  const snapshot = JSON.parse(JSON.stringify(items));
  const originalRefs = [...items];

  const sorted = sortMediaPoolItems(items, 'size', 'desc');
  const queried = queryMediaPoolItems(items, {
    query: 'a',
    kinds: ['video', 'audio', 'image', 'subtitle'],
    usage: 'all',
    sortKey: 'name',
    sortDirection: 'desc',
  });

  assert.deepEqual(items, snapshot);
  assert.deepEqual(items.map((_, i) => items[i]), originalRefs);
  assert.notEqual(sorted, items);
  assert.notEqual(queried, items);
  assert.deepEqual(items, snapshot);
});

test('malformed items are defended against', () => {
  const dirty = [
    null,
    undefined,
    42,
    'text',
    [],
    { id: 'missing', name: 'No fields' },
    { id: 'nan', name: 'NaN.mp4', kind: 'video', durationMs: Number.NaN, sizeBytes: Number.NaN, addedAt: 'not-a-date' },
    { id: 'neg', name: 'Negative.mp3', kind: 'audio', durationMs: -5, sizeBytes: -1, used: true },
  ];

  assert.deepEqual(searchMediaPoolItems(null, 'x'), []);
  assert.deepEqual(filterMediaPoolItems(undefined, {}), []);
  assert.deepEqual(sortMediaPoolItems('nope', 'name', 'asc'), []);
  assert.deepEqual(queryMediaPoolItems(null, {}), []);

  assert.deepEqual(ids(queryMediaPoolItems(dirty, {})), ['nan', 'neg', 'missing']);
  assert.deepEqual(
    ids(sortMediaPoolItems(dirty, 'duration', 'asc')),
    ['missing', 'nan', 'neg'],
  );
  assert.deepEqual(
    ids(sortMediaPoolItems(dirty, 'size', 'desc')),
    ['missing', 'nan', 'neg'],
  );
  assert.deepEqual(
    ids(queryMediaPoolItems(dirty, { kinds: ['video'] })),
    ['nan'],
  );
  assert.deepEqual(
    ids(queryMediaPoolItems(dirty, { usage: 'used' })),
    ['neg'],
  );
  assert.equal(matchesMediaPoolFilters(null, {}), false);
  assert.equal(matchesMediaPoolFilters({ name: 'ok' }, { query: 'ok' }), true);
});

test('query combines search, kind multi-filter, usage filter, and sort', () => {
  const result = queryMediaPoolItems(ITEMS, {
    query: 'a',
    kinds: ['video', 'audio'],
    usage: 'used',
    sortKey: 'duration',
    sortDirection: 'desc',
  });
  assert.deepEqual(ids(result), ['a', 'c']);

  const result2 = queryMediaPoolItems(ITEMS, {
    query: '  ',
    kinds: ['video', 'subtitle'],
    usage: 'unused',
    sortKey: 'size',
    sortDirection: 'asc',
  });
  assert.deepEqual(ids(result2), ['d', 'b']);
});

test('build view returns counts and filter flags', () => {
  const dirty = [null, ...ITEMS];
  const emptyState = buildMediaPoolQueryView(dirty, {});
  assert.equal(emptyState.totalCount, 5);
  assert.equal(emptyState.visibleCount, 5);
  assert.equal(emptyState.isEmpty, false);
  assert.equal(emptyState.filtersActive, false);
  assert.deepEqual(ids(emptyState.items), ['b', 'a', 'd', 'e', 'c']);

  const filtered = buildMediaPoolQueryView(dirty, {
    query: 'zzz',
    kinds: ['video'],
    usage: 'unused',
    sortKey: 'name',
    sortDirection: 'asc',
  });
  assert.equal(filtered.totalCount, 5);
  assert.equal(filtered.visibleCount, 0);
  assert.equal(filtered.isEmpty, true);
  assert.equal(filtered.filtersActive, true);
  assert.deepEqual(filtered.items, []);

  const nonArray = buildMediaPoolQueryView(null, {});
  assert.equal(nonArray.totalCount, 0);
  assert.equal(nonArray.isEmpty, true);
  assert.equal(nonArray.filtersActive, false);
});

test('state setters are pure and toggle direction safely', () => {
  const start = createMediaPoolState({ query: ' beta ', sortKey: 'name', sortDirection: 'asc' });
  const withQuery = setMediaPoolQuery(start, '  alpha ');
  assert.equal(withQuery.query, 'alpha');
  assert.equal(start.query, 'beta');

  const withUsage = setMediaPoolUsage(start, 'unused');
  assert.equal(withUsage.usage, 'unused');
  assert.equal(setMediaPoolUsage(start, 'bad').usage, 'all');

  const withSort = setMediaPoolSort(start, 'size');
  assert.equal(withSort.sortKey, 'size');
  assert.equal(withSort.sortDirection, 'asc');
  const withSortDesc = setMediaPoolSort(start, 'size', 'desc');
  assert.equal(withSortDesc.sortDirection, 'desc');

  const flipped = toggleMediaPoolSortDirection(start);
  assert.equal(flipped.sortDirection, 'desc');
  assert.equal(start.sortDirection, 'asc');
  assert.equal(toggleMediaPoolSortDirection(flipped).sortDirection, 'asc');
});

test('serialize/deserialize roundtrip and malformed input fallback', () => {
  const state = {
    query: '  beach ',
    kinds: ['subtitle', 'video', 'video'],
    usage: 'unused',
    sortKey: 'added',
    sortDirection: 'desc',
  };
  const raw = serializeMediaPoolState(state);
  assert.equal(
    raw,
    JSON.stringify({
      query: 'beach',
      kinds: ['video', 'subtitle'],
      usage: 'unused',
      sortKey: 'addedAt',
      sortDirection: 'desc',
    }),
  );
  assert.deepEqual(deserializeMediaPoolState(raw), {
    query: 'beach',
    kinds: ['video', 'subtitle'],
    usage: 'unused',
    sortKey: 'addedAt',
    sortDirection: 'desc',
  });
  assert.deepEqual(deserializeMediaPoolState(JSON.stringify({ query: 'x', extra: 1 })), {
    query: 'x',
    kinds: [],
    usage: 'all',
    sortKey: 'name',
    sortDirection: 'asc',
  });
  assert.deepEqual(deserializeMediaPoolState(''), createMediaPoolState());
  assert.deepEqual(deserializeMediaPoolState('   '), createMediaPoolState());
  assert.deepEqual(deserializeMediaPoolState('{broken'), createMediaPoolState());
  assert.deepEqual(deserializeMediaPoolState(null), createMediaPoolState());
  assert.deepEqual(deserializeMediaPoolState(123), createMediaPoolState());
});

test('actions sequence, inverse undo, and reset', () => {
  const start = createMediaPoolState();
  const actions = [
    { type: 'setQuery', query: '  BEACH  ' },
    { type: 'toggleKind', kind: 'video' },
    { type: 'toggleKind', kind: 'subtitle' },
    { type: 'setUsage', usage: 'unused' },
    { type: 'setSort', sortKey: 'size', sortDirection: 'desc' },
    { type: 'toggleSortDirection' },
  ];
  const inverses = [];
  let state = start;
  for (const action of actions) {
    const result = applyMediaPoolAction(state, action);
    state = result.state;
    inverses.push(result.inverse);
  }
  assert.equal(state.query, 'BEACH');
  assert.deepEqual(state.kinds, ['video', 'subtitle']);
  assert.equal(state.usage, 'unused');
  assert.equal(state.sortKey, 'size');
  assert.equal(state.sortDirection, 'asc');

  const undone = [...inverses].reverse().reduce((acc, inverse) => applyMediaPoolInverse(acc, inverse), state);
  assert.deepEqual(undone, start);

  const reset = applyMediaPoolAction(state, { type: 'reset' });
  assert.deepEqual(reset.state, createMediaPoolState());
  assert.deepEqual(applyMediaPoolInverse(reset.state, reset.inverse), state);
});

test('invalid actions are rejected with error codes', () => {
  assert.throws(
    () => applyMediaPoolAction(createMediaPoolState(), null),
    (err) => err.code === 'INVALID_ACTION',
  );
  assert.throws(
    () => applyMediaPoolAction(createMediaPoolState(), { type: 'bogus' }),
    (err) => err.code === 'INVALID_ACTION',
  );
  assert.throws(
    () => applyMediaPoolAction(createMediaPoolState(), { type: 'toggleKind', kind: 'bogus' }),
    (err) => err.code === 'INVALID_KIND',
  );
});

test('recipe runner matches direct API and reports errors', () => {
  const options = {
    query: 'a',
    kinds: ['video', 'audio'],
    usage: 'used',
    sortKey: 'duration',
    sortDirection: 'desc',
  };
  const direct = queryMediaPoolItems(ITEMS, options);
  const recipe = runMediaPoolRecipe({ items: ITEMS, state: options });
  assert.equal(recipe.ok, true);
  assert.deepEqual(recipe.items, direct);
  assert.deepEqual(recipe.view.items, direct);
  assert.deepEqual(recipe.state, normalizeMediaPoolState(options));
  assert.equal(recipe.visibleCount, direct.length);
  assert.equal(recipe.filtersActive, true);

  const viaActions = runMediaPoolRecipe({
    items: ITEMS,
    state: {},
    actions: [
      { type: 'setQuery', query: '  a ' },
      { type: 'toggleKind', kind: 'video' },
      { type: 'toggleKind', kind: 'audio' },
      { type: 'setUsage', usage: 'used' },
      { type: 'setSort', sortKey: 'duration', sortDirection: 'desc' },
    ],
  });
  assert.equal(viaActions.ok, true);
  assert.deepEqual(viaActions.items, direct);
  assert.equal(viaActions.inverses.length, 5);

  const undone = [...viaActions.inverses]
    .reverse()
    .reduce((acc, inverse) => applyMediaPoolInverse(acc, inverse), viaActions.state);
  assert.deepEqual(undone, createMediaPoolState());

  assert.deepEqual(runMediaPoolRecipe({ items: ITEMS, actions: [{ type: 'bogus' }] }), {
    ok: false,
    error: { code: 'INVALID_ACTION', message: 'unknown action type: bogus' },
  });
  assert.equal(runMediaPoolRecipe({ items: ITEMS, actions: 'bad' }).error.code, 'INVALID_RECIPE');
  assert.equal(runMediaPoolRecipe(null).error.code, 'INVALID_RECIPE');
});

test('recipe supports top-level filter fields and single action', () => {
  const recipe = runMediaPoolRecipe({
    items: ITEMS,
    query: 'beta',
    kinds: ['video'],
    usage: 'used',
    action: { type: 'setSort', sortKey: 'name', sortDirection: 'asc' },
  });
  assert.equal(recipe.ok, true);
  assert.deepEqual(ids(recipe.items), ['a']);
});
