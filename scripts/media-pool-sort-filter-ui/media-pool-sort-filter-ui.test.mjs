import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FILTER_STATE,
  MEDIA_TYPES,
  SORT_KEYS,
  buildMediaPoolView,
  deserializeFilterState,
  filterAndSortItems,
  normalizeFilterState,
  normalizeSort,
  serializeFilterState,
} from './media-pool-sort-filter-ui.mjs';

const ITEMS = [
  { id: 'a', name: 'Alpha Clip.mp4', type: 'video', duration: 30, addedAt: '2026-01-03T00:00:00Z', used: true },
  { id: 'b', name: 'beta song.mp3', type: 'audio', duration: 120, addedAt: '2026-01-01T00:00:00Z', used: false },
  { id: 'c', name: 'Gamma Image.png', type: 'image', duration: 5, addedAt: '2026-01-02T00:00:00Z', used: true },
  { id: 'd', name: 'delta.txt', type: 'text', duration: 0, addedAt: '2026-01-04T00:00:00Z', used: false },
];

test('normalizeSort accepts valid keys and directions', () => {
  for (const key of SORT_KEYS) {
    assert.deepEqual(normalizeSort(key, 'desc'), { sortKey: key, sortDirection: 'desc' });
  }
});

test('normalizeSort falls back on invalid input', () => {
  assert.deepEqual(normalizeSort('bogus', 'sideways'), { sortKey: 'name', sortDirection: 'asc' });
  assert.deepEqual(normalizeSort(undefined, null), { sortKey: 'name', sortDirection: 'asc' });
});

test('normalizeFilterState clamps invalid fields and defaults non-objects', () => {
  const state = normalizeFilterState({ query: 'x', type: 'pdf', usage: 'maybe', sortKey: 'size', sortDirection: 'up' });
  assert.deepEqual(state, { query: 'x', type: 'all', usage: 'all', sortKey: 'name', sortDirection: 'asc' });
  assert.deepEqual(normalizeFilterState(null), { ...DEFAULT_FILTER_STATE });
  assert.deepEqual(normalizeFilterState(['x']), { ...DEFAULT_FILTER_STATE });
});

test('sorts by name ascending and descending', () => {
  const asc = filterAndSortItems(ITEMS, { sortKey: 'name', sortDirection: 'asc' });
  assert.deepEqual(asc.map((i) => i.id), ['a', 'b', 'd', 'c']);
  const desc = filterAndSortItems(ITEMS, { sortKey: 'name', sortDirection: 'desc' });
  assert.deepEqual(desc.map((i) => i.id), ['c', 'd', 'b', 'a']);
});

test('sorts by duration, addedAt and used', () => {
  assert.deepEqual(filterAndSortItems(ITEMS, { sortKey: 'duration', sortDirection: 'asc' }).map((i) => i.id), ['d', 'c', 'a', 'b']);
  assert.deepEqual(filterAndSortItems(ITEMS, { sortKey: 'duration', sortDirection: 'desc' }).map((i) => i.id), ['b', 'a', 'c', 'd']);
  assert.deepEqual(filterAndSortItems(ITEMS, { sortKey: 'addedAt', sortDirection: 'asc' }).map((i) => i.id), ['b', 'c', 'a', 'd']);
  assert.deepEqual(filterAndSortItems(ITEMS, { sortKey: 'addedAt', sortDirection: 'desc' }).map((i) => i.id), ['d', 'a', 'c', 'b']);
  assert.deepEqual(filterAndSortItems(ITEMS, { sortKey: 'used', sortDirection: 'desc' }).map((i) => i.id), ['a', 'c', 'b', 'd']);
});

test('tie-break is name ascending regardless of direction', () => {
  const items = [
    { id: '1', name: 'Zulu', type: 'video', duration: 10, addedAt: 1, used: false },
    { id: '2', name: 'alpha', type: 'video', duration: 10, addedAt: 1, used: false },
    { id: '3', name: 'Mike', type: 'video', duration: 10, addedAt: 1, used: false },
  ];
  assert.deepEqual(filterAndSortItems(items, { sortKey: 'duration', sortDirection: 'desc' }).map((i) => i.id), ['2', '3', '1']);
  assert.deepEqual(filterAndSortItems(items, { sortKey: 'duration', sortDirection: 'asc' }).map((i) => i.id), ['2', '3', '1']);
});

test('tie-break falls back to id when names match', () => {
  const items = [
    { id: 'b', name: 'Same', type: 'video', duration: 1, addedAt: 0, used: false },
    { id: 'a', name: 'same', type: 'video', duration: 1, addedAt: 0, used: false },
  ];
  assert.deepEqual(filterAndSortItems(items, { sortKey: 'duration' }).map((i) => i.id), ['a', 'b']);
});

test('invalid sort key falls back to name ascending', () => {
  const result = filterAndSortItems(ITEMS, { sortKey: 'nope', sortDirection: 'desc' });
  assert.deepEqual(result.map((i) => i.id), ['c', 'd', 'b', 'a']);
});

test('query is partial, case-insensitive and trimmed', () => {
  assert.deepEqual(filterAndSortItems(ITEMS, { query: '  ALPHA ' }).map((i) => i.id), ['a']);
  assert.deepEqual(filterAndSortItems(ITEMS, { query: 'MP' }).map((i) => i.id), ['a', 'b']);
  assert.deepEqual(filterAndSortItems(ITEMS, { query: '   ' }).map((i) => i.id), ['a', 'b', 'd', 'c']);
});

test('type filter supports every media type', () => {
  for (const type of MEDIA_TYPES) {
    const result = filterAndSortItems(ITEMS, { type });
    assert.ok(result.every((i) => i.type === type));
    assert.equal(result.length, 1);
  }
});

test('usage filter combines with query and type', () => {
  assert.deepEqual(filterAndSortItems(ITEMS, { usage: 'used' }).map((i) => i.id), ['a', 'c']);
  assert.deepEqual(filterAndSortItems(ITEMS, { usage: 'unused' }).map((i) => i.id), ['b', 'd']);
  assert.deepEqual(filterAndSortItems(ITEMS, { usage: 'used', type: 'image' }).map((i) => i.id), ['c']);
  assert.deepEqual(filterAndSortItems(ITEMS, { usage: 'used', type: 'video', query: 'beta' }), []);
});

test('does not mutate input array or items', () => {
  const snapshot = JSON.stringify(ITEMS);
  const copy = [...ITEMS];
  const result = filterAndSortItems(copy, { sortKey: 'duration', sortDirection: 'desc' });
  assert.notEqual(result, copy);
  assert.deepEqual(copy, ITEMS);
  assert.equal(JSON.stringify(ITEMS), snapshot);
});

test('handles empty and malformed inputs safely', () => {
  assert.deepEqual(filterAndSortItems(null), []);
  assert.deepEqual(filterAndSortItems(undefined, { query: 'x' }), []);
  assert.deepEqual(filterAndSortItems('not-array'), []);
  const messy = [null, 1, 'x', {}, { id: 'z', name: 42, type: 'video', duration: 'bad', addedAt: 'bad', used: 'yes' }];
  const result = filterAndSortItems(messy);
  assert.deepEqual(result.map((i) => i.id), [undefined, 'z']);
  assert.deepEqual(filterAndSortItems(messy, { usage: 'used' }), []);
});

test('serialize/deserialize round-trips normalized state', () => {
  const state = { query: 'clip', type: 'video', usage: 'used', sortKey: 'duration', sortDirection: 'desc' };
  const raw = serializeFilterState(state);
  assert.equal(typeof raw, 'string');
  assert.deepEqual(deserializeFilterState(raw), state);
  assert.deepEqual(deserializeFilterState(serializeFilterState({ type: 'bad' })), { ...DEFAULT_FILTER_STATE });
});

test('deserialize handles empty and malformed strings', () => {
  for (const raw of ['', '   ', '{', 'null', '[]', '42', null, undefined, {}]) {
    assert.deepEqual(deserializeFilterState(raw), { ...DEFAULT_FILTER_STATE });
  }
});

test('buildMediaPoolView returns counts and empty state', () => {
  const view = buildMediaPoolView(ITEMS, { query: 'zzz', sortKey: 'bad' });
  assert.equal(view.total, 4);
  assert.equal(view.visibleCount, 0);
  assert.equal(view.isEmpty, true);
  assert.equal(view.state.sortKey, 'name');
  const full = buildMediaPoolView(ITEMS, { type: 'video', sortDirection: 'desc' });
  assert.equal(full.visibleCount, 1);
  assert.equal(full.isEmpty, false);
});
