import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ERROR_CODES, MediaBinError, createState, resetState, normalizeState, normalizeItem, inferKind,
  sortItems, filterItems, matchesFilters, buildView, serializeState, deserializeState,
  applyAction, applyInverse, undoActions, runRecipe,
} from '../src/modules/media-bin-sort-filter-ui.mjs';

const items = [
  { id: 'a', name: 'Beach.mp4', durationMs: 3000, createdAt: 300, kind: 'video', used: true },
  { id: 'b', name: 'alpha.mp3', durationMs: 1000, createdAt: 100, kind: 'audio', used: false },
  { id: 'c', name: 'Alpha.png', durationMs: 2000, createdAt: 200, kind: 'image', used: false },
  { id: 'd', name: 'notes.txt', durationMs: 4000, createdAt: 200, kind: 'text', used: true },
  { id: 'e', name: 'clip2.mp4', durationMs: 1000, createdAt: 100, kind: 'video', used: false },
];
const ids = (arr) => arr.map((i) => i.id);
const code = (fn, expected) =>
  assert.throws(fn, (e) => e instanceof MediaBinError && e.code === expected);

test('sort by name asc/desc (case-insensitive)', () => {
  assert.deepEqual(ids(sortItems(items, 'name', 'asc')), ['b', 'c', 'a', 'e', 'd']);
  assert.deepEqual(ids(sortItems(items, 'name', 'desc')), ['d', 'e', 'a', 'c', 'b']);
});
test('sort by duration, stable ties kept in input order', () => {
  assert.deepEqual(ids(sortItems(items, 'duration', 'asc')), ['b', 'e', 'c', 'a', 'd']);
  assert.deepEqual(ids(sortItems(items, 'duration', 'desc')), ['d', 'a', 'c', 'b', 'e']);
});
test('sort by createdAt with ties', () => {
  assert.deepEqual(ids(sortItems(items, 'createdAt', 'asc')), ['b', 'e', 'c', 'd', 'a']);
  assert.deepEqual(ids(sortItems(items, 'createdAt', 'desc')), ['a', 'c', 'd', 'b', 'e']);
});
test('sort by kind rank and used flag', () => {
  assert.deepEqual(ids(sortItems(items, 'kind', 'asc')), ['a', 'e', 'b', 'c', 'd']);
  assert.deepEqual(ids(sortItems(items, 'kind', 'desc')), ['d', 'c', 'b', 'a', 'e']);
  assert.deepEqual(ids(sortItems(items, 'used', 'asc')), ['b', 'c', 'e', 'a', 'd']);
  assert.deepEqual(ids(sortItems(items, 'used', 'desc')), ['a', 'd', 'b', 'c', 'e']);
});
test('unknown kind sorts last and invalid sort args are rejected', () => {
  const unknown = [...items, { id: 'z', name: 'blob.xyz', kind: 'weird' }];
  assert.equal(ids(sortItems(unknown, 'kind', 'asc')).at(-1), 'z');
  code(() => sortItems(items, 'bogus'), ERROR_CODES.INVALID_SORT_KEY);
  code(() => sortItems(items, 'name', 'up'), ERROR_CODES.INVALID_SORT_DIR);
  code(() => createState({ sortKey: 'bogus' }), ERROR_CODES.INVALID_SORT_KEY);
  code(() => createState({ sortDir: 'sideways' }), ERROR_CODES.INVALID_SORT_DIR);
});
test('normalizeItem derives fields without mutating input', () => {
  const raw = { id: 7, path: '/media/My Clip.MP4', duration: 2500, created: '2024-01-02T00:00:00Z' };
  const snapshot = JSON.stringify(raw);
  const it = normalizeItem(raw);
  assert.equal(it.id, '7');
  assert.equal(it.name, 'My Clip.MP4');
  assert.equal(it.kind, 'video');
  assert.equal(it.durationMs, 2500);
  assert.equal(it.createdAt, Date.parse('2024-01-02T00:00:00Z'));
  assert.equal(it.used, false);
  assert.equal(JSON.stringify(raw), snapshot);
  assert.equal(inferKind('a.WAV'), 'audio');
  assert.equal(inferKind('noext'), null);
  code(() => normalizeItem({ name: 'x.mp4' }), ERROR_CODES.INVALID_ITEM);
});
test('kind and used filters combine correctly', () => {
  assert.deepEqual(ids(filterItems(items, { kinds: ['video'] })), ['a', 'e']);
  assert.deepEqual(ids(filterItems(items, { kinds: ['video', 'audio'] })), ['a', 'b', 'e']);
  assert.deepEqual(ids(filterItems(items, { used: 'used' })), ['a', 'd']);
  assert.deepEqual(ids(filterItems(items, { used: 'unused' })), ['b', 'c', 'e']);
  assert.deepEqual(ids(filterItems(items, { kinds: ['video'], used: 'unused' })), ['e']);
  assert.deepEqual(ids(filterItems(items, { kinds: ['video'], used: 'used' })), ['a']);
  code(() => filterItems(items, { kinds: ['gif'] }), ERROR_CODES.INVALID_KIND);
  code(() => filterItems(items, { used: 'maybe' }), ERROR_CODES.INVALID_USED_FILTER);
});
test('name partial search ignores case and trims whitespace', () => {
  assert.deepEqual(ids(filterItems(items, { query: 'ALP' })), ['b', 'c']);
  assert.deepEqual(ids(filterItems(items, { query: '  beach ' })), ['a']);
  assert.deepEqual(ids(filterItems(items, { query: '.mp4' })), ['a', 'e']);
  assert.equal(matchesFilters(items[0], { query: 'each' }), true);
  assert.equal(matchesFilters(items[0], { query: 'zzz' }), false);
  assert.deepEqual(ids(filterItems(items, { query: '' })), ids(items));
  assert.deepEqual(ids(filterItems(items, { kinds: ['video'], query: 'clip' })), ['e']);
});
test('empty list edge cases', () => {
  const view = buildView([], createState());
  assert.deepEqual(view.items, []);
  assert.equal(view.totalCount, 0);
  assert.equal(view.resultCount, 0);
  assert.equal(view.selectedCount, 0);
  assert.equal(view.allSelected, false);
  assert.equal(view.partiallySelected, false);
  assert.equal(view.filtersActive, false);
  assert.deepEqual(sortItems([], 'name', 'asc'), []);
  assert.deepEqual(filterItems([], { query: 'x' }), []);
});
test('buildView counts and selection are scoped to filtered results', () => {
  const state = createState({ kinds: ['video'], sortKey: 'name', sortDir: 'desc', selectedIds: ['a', 'd'] });
  const view = buildView(items, state);
  assert.deepEqual(ids(view.items), ['e', 'a']);
  assert.equal(view.totalCount, 5);
  assert.equal(view.resultCount, 2);
  assert.deepEqual(view.selectedIds, ['a']);
  assert.equal(view.selectedCount, 1);
  assert.equal(view.allSelected, false);
  assert.equal(view.partiallySelected, true);
  assert.equal(view.filtersActive, true);
});
test('toggle, selectAll, invert, clearSelection within filtered results', () => {
  const base = createState({ kinds: ['audio'] });
  let r = applyAction(base, { type: 'toggle', id: 'b' }, items);
  assert.deepEqual(r.state.selectedIds, ['b']);
  r = applyAction(r.state, { type: 'toggle', id: 'b' }, items);
  assert.deepEqual(r.state.selectedIds, []);
  r = applyAction(r.state, { type: 'toggle', id: 'a' }, items);
  r = applyAction(r.state, { type: 'selectAll' }, items);
  assert.deepEqual(r.state.selectedIds, ['a', 'b']);
  const view = buildView(items, r.state);
  assert.equal(view.selectedCount, 1);
  assert.equal(view.allSelected, true);
  r = applyAction(r.state, { type: 'invert' }, items);
  assert.deepEqual(r.state.selectedIds, ['a']);
  r = applyAction(r.state, { type: 'clearSelection' }, items);
  assert.deepEqual(r.state.selectedIds, []);
  code(() => applyAction(base, { type: 'toggle' }, items), ERROR_CODES.INVALID_ACTION);
  code(() => applyAction(base, { type: 'nope' }, items), ERROR_CODES.INVALID_ACTION);
});
test('normalizeState dedupes and canonicalizes kinds/selectedIds', () => {
  const st = normalizeState({ kinds: ['text', 'video', 'text'], selectedIds: ['b', 'a', 'b'] });
  assert.deepEqual(st.kinds, ['video', 'text']);
  assert.deepEqual(st.selectedIds, ['a', 'b']);
  assert.deepEqual(resetState(), normalizeState({}));
});
test('serialize/deserialize roundtrip and invalid payloads', () => {
  const st = createState({
    sortKey: 'duration', sortDir: 'desc', kinds: ['image'], used: 'unused', query: 'alp', selectedIds: ['c'],
  });
  assert.deepEqual(deserializeState(serializeState(st)), st);
  code(() => deserializeState('{bad json'), ERROR_CODES.INVALID_JSON);
  code(() => deserializeState('{"sortKey":"nope"}'), ERROR_CODES.INVALID_SORT_KEY);
});
test('inverse of every action restores the previous state', () => {
  const start = createState({ sortKey: 'name', kinds: ['video'], used: 'unused', query: 'c', selectedIds: ['a'] });
  const actions = [
    { type: 'sort', key: 'duration', dir: 'desc' },
    { type: 'filter', kinds: ['audio', 'text'], used: 'all' },
    { type: 'query', query: 'ALP' },
    { type: 'toggle', id: 'b' },
    { type: 'selectAll' },
    { type: 'invert' },
    { type: 'clearSelection' },
    { type: 'reset' },
  ];
  for (const action of actions) {
    const { state, inverse } = applyAction(start, action, items);
    assert.deepEqual(applyInverse(state, inverse, items), start, `inverse failed for ${action.type}`);
  }
});
test('undoActions reverses a sequence of actions in order', () => {
  const start = createState();
  const sequence = [
    { type: 'sort', key: 'duration', dir: 'desc' },
    { type: 'filter', kinds: ['video'] },
    { type: 'query', query: 'mp4' },
    { type: 'selectAll' },
  ];
  let state = start;
  const inverses = [];
  for (const action of sequence) {
    const r = applyAction(state, action, items);
    state = r.state;
    inverses.push(r.inverse);
  }
  assert.deepEqual(state.selectedIds, ['a', 'e']);
  assert.deepEqual(undoActions(state, inverses, items), start);
});
test('runRecipe executes actions and reports errors', () => {
  const ok = runRecipe({
    items,
    actions: [
      { type: 'sort', key: 'name', dir: 'asc' },
      { type: 'filter', kinds: ['video'] },
      { type: 'selectAll' },
    ],
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ids(ok.view.items), ['a', 'e']);
  assert.equal(ok.view.selectedCount, 2);
  assert.equal(ok.view.allSelected, true);
  assert.equal(ok.inverses.length, 3);
  const undone = runRecipe({ items, state: ok.state, undo: ok.inverses });
  assert.equal(undone.ok, true);
  assert.deepEqual(undone.state, resetState());
  const bad = runRecipe({ items, actions: [{ type: 'sort', key: 'bogus' }] });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, ERROR_CODES.INVALID_SORT_KEY);
  const notRecipe = runRecipe(null);
  assert.equal(notRecipe.ok, false);
  assert.equal(notRecipe.error.code, ERROR_CODES.INVALID_ACTION);
});
