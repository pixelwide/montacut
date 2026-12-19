import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ITEM_TYPES, OPERATION_TYPES, normalizeQuery, searchItems, findNext, findPrevious,
  jumpToItem, toJumpCommand, serializeItems, deserializeItems, runSearchOperation,
} from '../src/modules/monta-timeline-search-jump-ui-prep.mjs';

const rawItems = () => [
  { id: 'c2', type: 'clip', label: 'Intro  Hook', startMs: 5000, endMs: 9000 },
  { id: 's1', type: 'subtitle', label: '안녕하세요   세상', startMs: 2000, endMs: 4000 },
  { id: 'm1', type: 'marker', label: 'Hook  point', startMs: 5000 },
  { id: 'c1', type: 'clip', label: 'HooK intro', startMs: 1000, endMs: 3000 },
  { id: 's2', type: 'subtitle', label: '두 번째 자막', startMs: 8000, endMs: 8500 },
];
const ids = (r) => r.results.map((i) => i.id);
test('normalizeQuery folds case, collapses whitespace, trims, NFKC', () => {
  assert.equal(normalizeQuery('  ＨＯＯＫ   Point '), 'hook point');
  assert.equal(normalizeQuery('안녕하세요\t\n세상'), '안녕하세요 세상');
  assert.equal(normalizeQuery(''), '');
  for (const bad of [42, null]) assert.throws(() => normalizeQuery(bad), TypeError);
});
test('search: case/whitespace-insensitive partial match, chronological + stable order', () => {
  const items = rawItems();
  const hook = searchItems(items, { query: '  hook  ' });
  assert.equal(hook.query, 'hook');
  assert.equal(hook.total, 3);
  // c1 (1000) first; c2 and m1 both start at 5000 and keep their input order.
  assert.deepEqual(ids(hook), ['c1', 'c2', 'm1']);
  assert.deepEqual(hook.types, ITEM_TYPES);
  assert.deepEqual(ids(searchItems(items, { query: '안녕하세요 세상' })), ['s1']);
  assert.deepEqual(ids(searchItems(items, { query: '자막' })), ['s2']);
  assert.equal(items[0].id, 'c2'); // input not mutated/re-sorted
});
test('search: type filter, empty query, no result', () => {
  const items = rawItems();
  assert.deepEqual(ids(searchItems(items, { query: 'hook', types: ['marker'] })), ['m1']);
  assert.deepEqual(ids(searchItems(items, { query: 'hook', types: ['clip', 'subtitle'] })), ['c1', 'c2']);
  assert.deepEqual(searchItems(items, { query: 'hook', types: [] }).results, []);
  assert.deepEqual(searchItems(items, { query: '   ' }), { query: '', types: [...ITEM_TYPES], total: 0, results: [] });
  assert.deepEqual(searchItems(items, {}).results, []);
  assert.equal(searchItems(items, { query: 'zzz' }).total, 0);
  assert.equal(searchItems(items, { query: 'point', types: ['marker'] }).results[0].endMs, 5000);
});
test('next/previous jump with current position and cyclic wrap', () => {
  const items = rawItems();
  assert.deepEqual(findNext(items, { query: 'hook', currentMs: 0 }), {
    action: 'timeline.jump', targetId: 'c1', targetType: 'clip', targetLabel: 'HooK intro',
    startMs: 1000, endMs: 3000, fromMs: 0, direction: 'next', wrapped: false,
  });
  const second = findNext(items, { query: 'hook', currentMs: 1000 });
  assert.equal(second.targetId, 'c2');
  assert.equal(second.wrapped, false);
  // Equal startMs is not "after": 5000 skips both 5000 items and wraps to c1.
  const wrappedNext = findNext(items, { query: 'hook', currentMs: 5000 });
  assert.equal(wrappedNext.targetId, 'c1');
  assert.equal(wrappedNext.wrapped, true);
  const prev = findPrevious(items, { query: 'hook', currentMs: 9000 });
  assert.equal(prev.targetId, 'm1');
  assert.equal(prev.direction, 'previous');
  assert.equal(prev.wrapped, false);
  const prev2 = findPrevious(items, { query: 'hook', currentMs: 5000 });
  assert.equal(prev2.targetId, 'c1');
  const wrappedPrev = findPrevious(items, { query: 'hook', currentMs: 0 });
  assert.equal(wrappedPrev.targetId, 'm1');
  assert.equal(wrappedPrev.wrapped, true);
  // Empty query or no matches yields no jump command.
  assert.equal(findNext(items, { query: '', currentMs: 100 }), null);
  assert.equal(findPrevious(items, { query: '  ', currentMs: 100 }), null);
  assert.equal(findNext(items, { query: 'nope', currentMs: 100 }), null);
  assert.equal(findPrevious(items, { query: 'hook', types: ['subtitle'] }), null);
});
test('jump commands are plain JSON-serializable data', () => {
  const cmd = findNext(rawItems(), { query: '안녕', currentMs: 0 });
  assert.equal(cmd.targetId, 's1');
  const round = JSON.parse(JSON.stringify(cmd));
  assert.deepEqual(round, cmd);
  assert.deepEqual(Object.keys(round), [
    'action', 'targetId', 'targetType', 'targetLabel', 'startMs', 'endMs', 'fromMs', 'direction', 'wrapped',
  ]);
  const direct = jumpToItem(rawItems(), { itemId: 's2', currentMs: 3000 });
  assert.equal(direct.direction, 'direct');
  assert.equal(direct.targetId, 's2');
  assert.equal(direct.fromMs, 3000);
  assert.equal(direct.wrapped, false);
  const manual = toJumpCommand({ id: 'x', type: 'clip', label: 'X', startMs: 10 }, { fromMs: 5 });
  assert.equal(manual.targetId, 'x');
  assert.equal(manual.endMs, 10);
});
test('serialize/deserialize items roundtrip', () => {
  const items = rawItems();
  const json = serializeItems(items);
  const back = deserializeItems(json);
  assert.deepEqual([back.length, back[0].endMs], [5, 9000]);
  assert.equal(serializeItems(back), json);
  assert.deepEqual(searchItems(back, { query: 'hook' }).results, searchItems(items, { query: 'hook' }).results);
});
test('invalid inputs are rejected', () => {
  const items = rawItems();
  assert.throws(() => searchItems('nope', { query: 'x' }), TypeError);
  assert.throws(() => searchItems([null], { query: 'x' }), TypeError);
  assert.throws(() => searchItems([{}], { query: 'x' }), TypeError);
  const bad = [
    { id: 'a', type: 'clip', label: '', startMs: 0 },
    { id: '', type: 'clip', label: 'x', startMs: 0 },
    { id: 'a', type: 'effect', label: 'x', startMs: 0 },
    { id: 'a', type: 'clip', label: 'x', startMs: -1 },
    { id: 'a', type: 'clip', label: 'x', startMs: Number.NaN },
    { id: 'a', type: 'clip', label: 'x', startMs: 10, endMs: 5 },
    { id: 'a', type: 'clip', label: 'x', startMs: 0, endMs: '5' },
  ];
  for (const item of bad) assert.throws(() => searchItems([item], { query: 'x' }), TypeError);
  assert.throws(() => searchItems([items[0], { ...items[0], label: 'dup' }], { query: 'x' }), TypeError);
  assert.throws(() => searchItems(items, { query: 'hook', types: ['clip', 'effect'] }), TypeError);
  assert.throws(() => searchItems(items, { query: 'hook', types: 'clip' }), TypeError);
  assert.throws(() => findNext(items, { query: 'hook', currentMs: -1 }), TypeError);
  assert.throws(() => findPrevious(items, { query: 'hook', currentMs: '0' }), TypeError);
  assert.throws(() => jumpToItem(items, { itemId: 'missing' }), TypeError);
  assert.throws(() => jumpToItem(items, { itemId: '' }), TypeError);
  assert.throws(() => deserializeItems('{bad'), TypeError);
  assert.throws(() => deserializeItems('[{"id":"a"}]'), TypeError);
  assert.throws(() => deserializeItems(42), TypeError);
  assert.throws(() => runSearchOperation(items, { type: 'nope' }), TypeError);
  assert.throws(() => runSearchOperation(items, null), TypeError);
});
test('operation dispatch matches direct calls for AI API/recipes', () => {
  const items = rawItems();
  assert.deepEqual(runSearchOperation(items, { type: 'search', query: 'hook', types: ['clip'] }),
    searchItems(items, { query: 'hook', types: ['clip'] }));
  assert.deepEqual(runSearchOperation(items, { type: 'next', query: 'hook', currentMs: 1000 }),
    findNext(items, { query: 'hook', currentMs: 1000 }));
  assert.deepEqual(runSearchOperation(items, { type: 'previous', query: 'hook', currentMs: 0 }),
    findPrevious(items, { query: 'hook', currentMs: 0 }));
  assert.deepEqual(runSearchOperation(items, { type: 'jump', itemId: 's1', currentMs: 500 }),
    jumpToItem(items, { itemId: 's1', currentMs: 500 }));
  assert.equal(runSearchOperation(items, { type: 'serialize' }), serializeItems(items));
  assert.deepEqual(runSearchOperation(items, { type: 'deserialize', json: serializeItems(items) }),
    deserializeItems(serializeItems(items)));
  assert.deepEqual(OPERATION_TYPES, ['search', 'next', 'previous', 'jump', 'serialize', 'deserialize']);
  assert.deepEqual(ITEM_TYPES, ['clip', 'subtitle', 'marker']);
});
