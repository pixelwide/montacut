import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CACHE_RANGE_VERSION, CACHE_RANGE_RECIPE, normalizeRanges, mergeRanges, addRange,
  splitRange, splitAt, cachedDuration, cacheRatio, invalidationRanges,
  invalidateForEdit, serializeCacheState, deserializeCacheState, applyCacheCommand,
} from '../src/modules/render-cache-range-ui.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('normalize merges adjacent/overlapping ranges and sorts', () => {
  const out = normalizeRanges(
    [{ start: 5, end: 8 }, { start: 0, end: 2 }, { start: 2, end: 4 }, { start: 3, end: 5 }], 10);
  assert.deepEqual(out, [{ start: 0, end: 8 }]);
});

test('normalize keeps disjoint ranges separate and sorted', () => {
  assert.deepEqual(normalizeRanges([{ start: 7, end: 9 }, { start: 1, end: 2 }], 10),
    [{ start: 1, end: 2 }, { start: 7, end: 9 }]);
});

test('boundary: zero-length and invalid ranges are dropped', () => {
  const out = normalizeRanges(
    [{ start: 3, end: 3 }, { start: 1, end: 1 }, { start: 'x', end: 4 }, null], 10);
  assert.deepEqual(out, []);
});

test('boundary: negative start clamps to 0 and out-of-range is clamped/dropped', () => {
  assert.deepEqual(normalizeRanges([{ start: -5, end: 2 }], 10), [{ start: 0, end: 2 }]);
  assert.deepEqual(normalizeRanges([{ start: 8, end: 20 }], 10), [{ start: 8, end: 10 }]);
  assert.deepEqual(normalizeRanges([{ start: 12, end: 20 }], 10), []);
  assert.deepEqual(normalizeRanges([{ start: 1, end: 2 }], 0), []);
});

test('addRange merges adjacent/overlapping/contained spans', () => {
  let ranges = addRange([], { start: 2, end: 4 }, 20);
  ranges = addRange(ranges, { start: 4, end: 6 }, 20);
  assert.deepEqual(ranges, [{ start: 2, end: 6 }]);
  ranges = addRange(ranges, { start: 3, end: 5 }, 20);
  assert.deepEqual(ranges, [{ start: 2, end: 6 }]);
  ranges = addRange(ranges, { start: 10, end: 12 }, 20);
  assert.deepEqual(ranges, [{ start: 2, end: 6 }, { start: 10, end: 12 }]);
});

test('addRange ignores empty/outside ranges without mutating input', () => {
  const input = [{ start: 2, end: 4 }];
  assert.deepEqual(addRange(input, { start: 7, end: 7 }, 10), [{ start: 2, end: 4 }]);
  assert.deepEqual(input, [{ start: 2, end: 4 }]);
  assert.deepEqual(addRange(input, { start: 30, end: 40 }, 10), [{ start: 2, end: 4 }]);
});

test('mergeRanges alias normalizes input', () => {
  assert.deepEqual(mergeRanges([{ start: 1, end: 3 }, { start: 3, end: 5 }], 10), [{ start: 1, end: 5 }]);
});

test('splitRange splits inside and returns whole range at/beyond bounds', () => {
  assert.deepEqual(splitRange({ start: 2, end: 10 }, 5), [{ start: 2, end: 5 }, { start: 5, end: 10 }]);
  assert.deepEqual(splitRange({ start: 2, end: 10 }, 2), [{ start: 2, end: 10 }]);
  assert.deepEqual(splitRange({ start: 2, end: 10 }, 10), [{ start: 2, end: 10 }]);
  assert.deepEqual(splitRange({ start: 4, end: 4 }, 4), []);
});

test('splitAt splits only the containing cached range', () => {
  const out = splitAt([{ start: 0, end: 4 }, { start: 8, end: 10 }], 2, 10);
  assert.deepEqual(out, [{ start: 0, end: 2 }, { start: 2, end: 4 }, { start: 8, end: 10 }]);
});

test('cachedDuration sums merged spans and cacheRatio computes share', () => {
  const ranges = [{ start: 0, end: 2 }, { start: 1, end: 3 }, { start: 8, end: 10 }];
  near(cachedDuration(ranges, 10), 5);
  near(cacheRatio(ranges, 10), 0.5);
  near(cachedDuration(ranges), 5);
  near(cacheRatio(ranges, 0), 0);
});

test('move edit invalidates old and new clip footprints only', () => {
  const res = invalidateForEdit([{ start: 0, end: 20 }],
    { type: 'move', from: { start: 2, end: 4 }, to: { start: 10, end: 12 } }, 20);
  assert.equal(res.fullInvalidation, false);
  assert.deepEqual(res.invalidated, [{ start: 2, end: 4 }, { start: 10, end: 12 }]);
  assert.deepEqual(res.remaining, [{ start: 0, end: 2 }, { start: 4, end: 10 }, { start: 12, end: 20 }]);
});

test('trim edit with before/after invalidates union footprint', () => {
  const res = invalidateForEdit([{ start: 0, end: 15 }],
    { type: 'trim', before: { start: 2, end: 8 }, after: { start: 2, end: 6 } }, 15);
  assert.deepEqual(res.invalidated, [{ start: 2, end: 8 }]);
  assert.deepEqual(res.remaining, [{ start: 0, end: 2 }, { start: 8, end: 15 }]);
});

test('effect edit invalidates only the clip range; from/to aliases work', () => {
  const res = invalidateForEdit([{ start: 0, end: 10 }], { type: 'effect', range: { start: 4, end: 6 } }, 10);
  assert.deepEqual(res.invalidated, [{ start: 4, end: 6 }]);
  assert.deepEqual(res.remaining, [{ start: 0, end: 4 }, { start: 6, end: 10 }]);
  assert.deepEqual(
    invalidationRanges({ type: 'effect', from: { start: 1, end: 2 }, to: { start: 3, end: 4 } }, 10),
    [{ start: 1, end: 2 }, { start: 3, end: 4 }]);
});

test('resolution and quality edits force full invalidation', () => {
  for (const type of ['resolution', 'quality']) {
    const res = invalidateForEdit([{ start: 1, end: 9 }], { type }, 10);
    assert.equal(res.fullInvalidation, true);
    assert.deepEqual(res.invalidated, [{ start: 0, end: 10 }]);
    assert.deepEqual(res.remaining, []);
  }
});

test('invalidation clamps out-of-range edits and keeps untouched cache', () => {
  const cached = [{ start: 0, end: 4 }, { start: 8, end: 10 }];
  const res = invalidateForEdit(cached, { type: 'effect', range: { start: -3, end: 2 } }, 10);
  assert.deepEqual(res.invalidated, [{ start: 0, end: 2 }]);
  assert.deepEqual(res.remaining, [{ start: 2, end: 4 }, { start: 8, end: 10 }]);
  assert.deepEqual(invalidateForEdit([], { type: 'move', from: { start: 1, end: 2 }, to: { start: 5, end: 6 } }, 10).remaining, []);
});

test('unknown edit type and non-object edit throw', () => {
  assert.throws(() => invalidationRanges({ type: 'zoom' }, 10), TypeError);
  assert.throws(() => invalidationRanges(null, 10), TypeError);
});

test('serialize/deserialize roundtrip normalizes ranges', () => {
  const state = {
    totalDuration: 30,
    ranges: [{ start: 10, end: 12 }, { start: -2, end: 3 }, { start: 12, end: 15 }, { start: 40, end: 50 }],
  };
  const json = serializeCacheState(state);
  assert.equal(JSON.parse(json).version, CACHE_RANGE_VERSION);
  const back = deserializeCacheState(json);
  assert.deepEqual(back, {
    version: CACHE_RANGE_VERSION, totalDuration: 30,
    ranges: [{ start: 0, end: 3 }, { start: 10, end: 15 }],
  });
  assert.equal(serializeCacheState(back), json);
});

test('deserialize accepts objects, rejects bad input/version', () => {
  const obj = deserializeCacheState({ totalDuration: 5, ranges: [{ start: 1, end: 2 }] });
  assert.deepEqual(obj.ranges, [{ start: 1, end: 2 }]);
  assert.throws(() => deserializeCacheState('{bad'), /invalid cache state JSON/);
  assert.throws(() => deserializeCacheState(42), TypeError);
  assert.throws(() => deserializeCacheState({ version: 99, totalDuration: 5, ranges: [] }), /version/);
});

test('recipe describes commands and edit types', () => {
  assert.equal(CACHE_RANGE_RECIPE.version, CACHE_RANGE_VERSION);
  assert.deepEqual(Object.keys(CACHE_RANGE_RECIPE.commands).sort(),
    ['add', 'inspect', 'invalidate', 'serialize', 'split']);
  assert.deepEqual(Object.keys(CACHE_RANGE_RECIPE.editTypes).sort(),
    ['effect', 'move', 'quality', 'resolution', 'trim']);
});

test('applyCacheCommand add -> split -> invalidate -> inspect flow', () => {
  let state = { totalDuration: 20, ranges: [] };
  state = applyCacheCommand(state, { type: 'add', range: { start: 0, end: 10 } }).state;
  const split = applyCacheCommand(state, { type: 'split', at: 5 });
  assert.deepEqual(split.result.ranges, [{ start: 0, end: 5 }, { start: 5, end: 10 }]);
  state = split.state;
  const inv = applyCacheCommand(state, {
    type: 'invalidate',
    edit: { type: 'move', from: { start: 4, end: 6 }, to: { start: 14, end: 16 } },
  });
  assert.deepEqual(inv.result.remaining, [{ start: 0, end: 4 }, { start: 6, end: 10 }]);
  state = inv.state;
  const inspected = applyCacheCommand(state, { type: 'inspect' });
  near(inspected.result.cachedDuration, 8);
  near(inspected.result.ratio, 0.4);
  const ser = applyCacheCommand(state, { type: 'serialize' });
  assert.deepEqual(deserializeCacheState(ser.result.json).ranges, state.ranges);
  assert.throws(() => applyCacheCommand(state, { type: 'nope' }), TypeError);
});
