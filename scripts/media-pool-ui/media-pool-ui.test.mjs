import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DUPLICATE_POLICIES,
  FORBIDDEN_NAME_PATTERN,
  MAX_NAME_LENGTH,
  MEDIA_KINDS,
  SORT_DIRECTIONS,
  SORT_KEYS,
  USAGE_FILTERS,
  applyRenamePatches,
  clearMediaSelection,
  clickEmptyMedia,
  compareMediaItems,
  computeMediaUsage,
  createMediaSelection,
  diffMediaSelection,
  filterMediaItems,
  findDuplicateGroups,
  findDuplicateMatch,
  findUnusedMediaCandidates,
  getMediaUsage,
  getSelectedMediaIds,
  getSelectedMediaItems,
  importMediaItems,
  isMediaSelected,
  isMediaUsed,
  normalizeImportItems,
  normalizeMediaItem,
  normalizeMediaModifiers,
  normalizeMediaPath,
  normalizeMediaSelection,
  parseMediaItem,
  planBatchRename,
  planNumberedRename,
  pruneMediaSelection,
  queryMediaItems,
  renameMediaItem,
  resolutionLabel,
  selectAllMedia,
  selectMediaItem,
  selectMediaRange,
  setMediaSelection,
  sortMediaItems,
  toggleMediaItem,
  validateMediaName,
} from './media-pool-ui.mjs';

function makeItem(id, overrides = {}) {
  const item = normalizeMediaItem({
    id,
    name: `${id}.mp4`,
    path: `media/${id}.mp4`,
    kind: 'video',
    durationMs: 1000,
    width: 1920,
    height: 1080,
    hash: `hash-${id}`,
    ...overrides,
  });
  assert.ok(item, `fixture item ${id} should normalize`);
  return item;
}

function makeSelection(items, ...ids) {
  return createMediaSelection({ selectedIds: ids, anchorId: ids[0] ?? null });
}

/* -------------------------------------------------------------------------- */
/* Normalization                                                              */
/* -------------------------------------------------------------------------- */

test('normalizeMediaItem maps raw import fields and aliases', () => {
  const item = normalizeMediaItem({
    asset_id: 'asset-1',
    name: '  Interview A  ',
    rel_path: 'media\\interviews\\a.mov',
    media_kind: 'video',
    durationSeconds: 12.5,
    resolution: '1920x1080',
    content_sha256: ' sha256:ABCDEF ',
  });
  assert.deepEqual(item, {
    id: 'asset-1',
    name: 'Interview A',
    path: 'media/interviews/a.mov',
    kind: 'video',
    durationMs: 12500,
    width: 1920,
    height: 1080,
    hash: 'abcdef',
  });
  assert.equal(Object.isFrozen(item), true);
});

test('normalizeMediaPath handles separators, dots, duplicate and trailing slashes', () => {
  assert.equal(normalizeMediaPath('  media\\sub/./a..b/../clip.mp4  '), 'media/sub/clip.mp4');
  assert.equal(normalizeMediaPath('/a//b/../c/'), '/a/c');
  assert.equal(normalizeMediaPath('../outside/clip.mp4'), '../outside/clip.mp4');
  assert.equal(normalizeMediaPath('clip.mp4'), 'clip.mp4');
  assert.equal(normalizeMediaPath('/'), '/');
  assert.equal(normalizeMediaPath(''), null);
  assert.equal(normalizeMediaPath('   '), null);
  assert.equal(normalizeMediaPath(null), null);
});

test('normalizeMediaItem falls back to path basename for missing name', () => {
  const item = normalizeMediaItem({ id: 'a', path: 'media/b-roll/beach.png' });
  assert.equal(item.name, 'beach.png');
  assert.equal(item.kind, 'image');
  assert.equal(item.durationMs, null);
  assert.equal(item.width, null);
  assert.equal(item.height, null);
  assert.equal(item.hash, null);
});

test('normalizeMediaItem infers kind from extension and accepts kind aliases', () => {
  assert.equal(normalizeMediaItem({ id: '1', path: 'a.MOV' }).kind, 'video');
  assert.equal(normalizeMediaItem({ id: '2', path: 'a.flac' }).kind, 'audio');
  assert.equal(normalizeMediaItem({ id: '3', path: 'a.webp' }).kind, 'image');
  assert.equal(normalizeMediaItem({ id: '4', path: 'a.mp3', kind: 'movie' }).kind, 'video');
  assert.equal(normalizeMediaItem({ id: '5', path: 'a.mp4', kind: 'photo' }).kind, 'image');
});

test('normalizeMediaItem handles duration aliases and rejects invalid values to null', () => {
  assert.equal(normalizeMediaItem({ id: '1', path: 'a.mp4', duration_ms: 1500 }).durationMs, 1500);
  assert.equal(normalizeMediaItem({ id: '2', path: 'a.mp4', durationSeconds: 2.5 }).durationMs, 2500);
  assert.equal(normalizeMediaItem({ id: '3', path: 'a.mp4', durationSec: 0.25 }).durationMs, 250);
  assert.equal(normalizeMediaItem({ id: '4', path: 'a.mp4', duration: 3 }).durationMs, 3000);
  assert.equal(normalizeMediaItem({ id: '5', path: 'a.mp4', durationMs: 0 }).durationMs, 0);
  assert.equal(normalizeMediaItem({ id: '6', path: 'a.mp4', duration: { seconds: 4 } }).durationMs, 4000);
  assert.equal(normalizeMediaItem({ id: '7', path: 'a.mp4', durationMs: -5 }).durationMs, null);
  assert.equal(normalizeMediaItem({ id: '8', path: 'a.mp4', durationMs: Number.NaN }).durationMs, null);
});

test('normalizeMediaItem parses resolution shapes and drops partial values', () => {
  const fromString = normalizeMediaItem({ id: '1', path: 'a.png', resolution: '1280×720' });
  assert.deepEqual([fromString.width, fromString.height], [1280, 720]);
  const fromObject = normalizeMediaItem({ id: '2', path: 'a.png', resolution: { width: 800, height: 600 } });
  assert.deepEqual([fromObject.width, fromObject.height], [800, 600]);
  const partial = normalizeMediaItem({ id: '3', path: 'a.png', width: 1920 });
  assert.deepEqual([partial.width, partial.height], [null, null]);
  const bogus = normalizeMediaItem({ id: '4', path: 'a.png', width: -1, height: 10 });
  assert.deepEqual([bogus.width, bogus.height], [null, null]);
  assert.equal(resolutionLabel(fromString), '1280x720');
  assert.equal(resolutionLabel(partial), null);
  assert.equal(resolutionLabel(null), null);
});

test('normalizeMediaItem is idempotent on its own output', () => {
  const first = makeItem('m1', {
    name: 'Clip One.mp4',
    durationSeconds: 2.4,
    width: 640,
    height: 480,
    hash: 'ABC',
  });
  const second = normalizeMediaItem(first);
  assert.deepEqual(second, first);
  assert.equal(Object.isFrozen(second), true);
});

test('parseMediaItem reports validation error codes', () => {
  const nonObject = parseMediaItem(null);
  assert.equal(nonObject.ok, false);
  assert.equal(nonObject.item, null);
  assert.deepEqual(nonObject.errors.map((e) => e.code), ['invalid-item']);

  const missing = parseMediaItem({ path: '/' });
  assert.deepEqual(
    missing.errors.map((e) => e.code).sort(),
    ['invalid-id', 'missing-name', 'unsupported-kind'],
  );

  const badKind = parseMediaItem({ id: 'a', path: 'a.unknown' });
  assert.deepEqual(badKind.errors.map((e) => e.code), ['unsupported-kind']);

  const explicitBadKind = parseMediaItem({ id: 'a', path: 'a.mp4', kind: 'subtitle' });
  assert.deepEqual(explicitBadKind.errors.map((e) => e.code), ['unsupported-kind']);

  const noPath = parseMediaItem({ id: 'a', name: 'A', kind: 'video' });
  assert.deepEqual(noPath.errors.map((e) => e.code), ['missing-path']);

  assert.equal(normalizeMediaItem({ id: '', path: 'a.mp4' }), null);
});

test('normalizeImportItems splits valid and rejected records with indexes', () => {
  const result = normalizeImportItems([
    { id: 'a', path: 'media/a.mp4', hash: 'h1' },
    null,
    { id: 'b', path: 'media/b.wav' },
    { id: 'c', path: 'media/c.txt' },
  ]);
  assert.deepEqual(result.items.map((i) => i.id), ['a', 'b']);
  assert.equal(result.rejected.length, 2);
  assert.equal(result.rejected[0].index, 1);
  assert.equal(result.rejected[0].raw, null);
  assert.equal(result.rejected[1].index, 3);
  assert.deepEqual(result.rejected[1].errors.map((e) => e.code), ['unsupported-kind']);
  assert.deepEqual(normalizeImportItems('nope'), { items: [], rejected: [] });
});

/* -------------------------------------------------------------------------- */
/* Duplicate detection                                                        */
/* -------------------------------------------------------------------------- */

test('findDuplicateMatch detects path duplicates and ignores different hashes', () => {
  const existing = makeItem('a', { path: 'media/a.mp4', hash: 'hash-a' });
  const incoming = makeItem('b', { path: 'media/a.mp4', hash: 'hash-b' });
  const result = findDuplicateMatch(incoming, [existing]);
  assert.equal(result.duplicate, true);
  assert.equal(result.match, existing);
  assert.deepEqual(result.reasons, ['path']);
  assert.equal(result.byPath.length, 1);
  assert.equal(result.byHash.length, 0);
});

test('findDuplicateMatch detects hash duplicates across different paths', () => {
  const existing = makeItem('a', { path: 'media/a.mp4', hash: 'same' });
  const incoming = makeItem('b', { path: 'media/b.mp4', hash: 'same' });
  const result = findDuplicateMatch(incoming, [existing]);
  assert.equal(result.duplicate, true);
  assert.equal(result.match, existing);
  assert.deepEqual(result.reasons, ['hash']);
  assert.equal(result.byHash.length, 1);
});

test('findDuplicateMatch prefers path match and reports both reasons', () => {
  const pathMatch = makeItem('a', { path: 'media/a.mp4', hash: 'hash-a' });
  const hashMatch = makeItem('b', { path: 'media/b.mp4', hash: 'shared' });
  const incoming = makeItem('c', { path: 'media/a.mp4', hash: 'shared' });
  const result = findDuplicateMatch(incoming, [hashMatch, pathMatch]);
  assert.equal(result.match, pathMatch);
  assert.deepEqual(result.reasons, ['path', 'hash']);
  assert.deepEqual(result.byPath.map((i) => i.id), ['a']);
  assert.deepEqual(result.byHash.map((i) => i.id), ['b']);
});

test('findDuplicateMatch ignores null hashes and non-duplicates', () => {
  const existing = makeItem('a', { path: 'media/a.mp4', hash: null });
  const incoming = makeItem('b', { path: 'media/b.mp4', hash: null });
  const result = findDuplicateMatch(incoming, [existing]);
  assert.equal(result.duplicate, false);
  assert.equal(result.match, null);
  assert.deepEqual(result.reasons, []);
});

test('findDuplicateGroups groups by path and hash deterministically', () => {
  const items = [
    makeItem('c', { path: 'media/shared.mp4', hash: 'h1' }),
    makeItem('a', { path: 'media/shared.mp4', hash: 'h2' }),
    makeItem('b', { path: 'media/other.mp4', hash: 'h1' }),
    makeItem('d', { path: 'media/unique.mp4', hash: 'h3' }),
  ];
  const groups = findDuplicateGroups(items);
  assert.deepEqual(groups.byPath, [{ key: 'media/shared.mp4', ids: ['c', 'a'] }]);
  assert.deepEqual(groups.byHash, [{ key: 'h1', ids: ['c', 'b'] }]);
  assert.equal(Object.isFrozen(groups.byPath), true);
});

/* -------------------------------------------------------------------------- */
/* Import + duplicate policy                                                  */
/* -------------------------------------------------------------------------- */

test('importMediaItems skip policy keeps existing duplicate and appends new items', () => {
  const pool = [makeItem('a', { name: 'A.mp4' }), makeItem('b')];
  const incoming = [
    { id: 'a2', name: 'A copy.mp4', path: 'media/a.mp4', hash: 'other' },
    { id: 'c', name: 'C.mp4', path: 'media/c.mp4', hash: 'hash-c' },
  ];
  const result = importMediaItems(pool, incoming);
  assert.equal(result.changed, true);
  assert.deepEqual(result.pool.map((i) => i.id), ['a', 'b', 'c']);
  assert.equal(result.pool[0], pool[0]);
  assert.deepEqual(result.added.map((i) => i.id), ['c']);
  assert.equal(result.skipped.length, 1);
  assert.equal(result.skipped[0].duplicateOf, 'a');
  assert.deepEqual(result.skipped[0].reasons, ['path']);
  assert.equal(result.replaced.length, 0);
  assert.equal(result.keptBoth.length, 0);
  assert.equal(pool.length, 2, 'input pool must not be mutated');
  assert.equal(Object.isFrozen(result.pool), true);
});

test('importMediaItems replace policy replaces in place and preserves existing id', () => {
  const pool = [makeItem('a', { name: 'A.mp4', hash: 'hash-a' }), makeItem('b')];
  const incoming = [
    {
      id: 'incoming',
      name: 'A fixed.mp4',
      path: 'media/renamed-a.mp4',
      kind: 'video',
      hash: 'hash-a',
    },
  ];
  const result = importMediaItems(pool, incoming, { policy: DUPLICATE_POLICIES.REPLACE });
  assert.equal(result.changed, true);
  assert.deepEqual(result.pool.map((i) => i.id), ['a', 'b']);
  assert.equal(result.pool[0].id, 'a');
  assert.equal(result.pool[0].name, 'A fixed.mp4');
  assert.equal(result.pool[0].path, 'media/renamed-a.mp4');
  assert.equal(result.pool[0].hash, 'hash-a');
  assert.equal(result.added.length, 0);
  assert.equal(result.replaced.length, 1);
  assert.equal(result.replaced[0].before, pool[0]);
  assert.equal(result.replaced[0].after, result.pool[0]);
  assert.equal(result.replaced[0].incomingId, 'incoming');
  assert.deepEqual(result.replaced[0].reasons, ['hash']);
  assert.equal(pool[0].name, 'A.mp4');
});

test('importMediaItems keep-both policy appends copies with unique ids', () => {
  const pool = [makeItem('m1', { path: 'media/a.mp4', hash: 'h' })];
  const incoming = [
    { id: 'm1', name: 'Copy one', path: 'media/a.mp4', hash: 'h' },
    { id: 'm1', name: 'Copy two', path: 'media/a.mp4', hash: 'h' },
    { id: 'free', name: 'Free id', path: 'media/a.mp4', hash: 'h' },
  ];
  const result = importMediaItems(pool, incoming, { policy: 'keep-both' });
  assert.deepEqual(result.pool.map((i) => i.id), ['m1', 'm1~2', 'm1~3', 'free']);
  assert.equal(result.added.length, 3);
  assert.equal(result.keptBoth.length, 3);
  assert.deepEqual(result.keptBoth.map((k) => k.duplicateOf), ['m1', 'm1', 'm1']);
  assert.deepEqual(result.remapped, [
    { from: 'm1', to: 'm1~2', reason: 'duplicate' },
    { from: 'm1', to: 'm1~3', reason: 'duplicate' },
  ]);
  assert.equal(result.pool[1].name, 'Copy one');
  assert.equal(result.pool[3].name, 'Free id');
  assert.equal(result.pool[3].id, 'free');
});

test('importMediaItems handles duplicates inside the incoming batch sequentially', () => {
  const incoming = [
    { id: 'x', name: 'X', path: 'media/x.mp4', hash: 'hx' },
    { id: 'x2', name: 'X again', path: 'media/x.mp4', hash: 'hx' },
  ];
  const skip = importMediaItems([], incoming, { policy: 'skip' });
  assert.deepEqual(skip.pool.map((i) => i.id), ['x']);
  assert.equal(skip.skipped.length, 1);
  assert.equal(skip.skipped[0].duplicateOf, 'x');
  assert.deepEqual(skip.skipped[0].reasons, ['path', 'hash']);

  const keep = importMediaItems([], incoming, { policy: 'keep-both' });
  assert.deepEqual(keep.pool.map((i) => i.id), ['x', 'x2']);
  assert.equal(keep.keptBoth.length, 1);
  assert.equal(keep.keptBoth[0].duplicateOf, 'x');
});

test('importMediaItems reports rejected records and id collisions', () => {
  const pool = [makeItem('a', { path: 'media/a.mp4', hash: 'ha' })];
  const incoming = [
    { id: 'bad', path: 'media/bad.xyz' },
    { id: 'a', name: 'Different file', path: 'media/other.mp4', hash: 'hb' },
  ];
  const result = importMediaItems(pool, incoming);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].index, 0);
  assert.deepEqual(result.rejected[0].errors.map((e) => e.code), ['unsupported-kind']);
  assert.deepEqual(result.pool.map((i) => i.id), ['a', 'a~2']);
  assert.deepEqual(result.remapped, [{ from: 'a', to: 'a~2', reason: 'id-collision' }]);
  assert.equal(result.added.length, 1);
});

test('importMediaItems with empty/unchanged input returns unchanged result', () => {
  const pool = [makeItem('a')];
  const result = importMediaItems(pool, []);
  assert.equal(result.changed, false);
  assert.deepEqual(result.pool, pool);
  assert.equal(result.pool === pool, false);
  assert.equal(result.pool[0], pool[0]);
});

test('importMediaItems rejects unknown duplicate policies', () => {
  assert.throws(() => importMediaItems([], [], { policy: 'merge' }), /Unknown duplicate policy/);
  assert.deepEqual(MEDIA_KINDS, ['video', 'audio', 'image']);
});

/* -------------------------------------------------------------------------- */
/* Sort / filter / search                                                     */
/* -------------------------------------------------------------------------- */

function sortFixture() {
  return [
    makeItem('m3', { name: 'Beta.mp4', kind: 'video', durationMs: 2000, width: 1920, height: 1080 }),
    makeItem('m1', { name: 'alpha.wav', kind: 'audio', durationMs: null, width: null, height: null }),
    makeItem('m2', { name: 'Gamma.png', kind: 'image', durationMs: 500, width: 800, height: 600 }),
    makeItem('m0', { name: 'alpha.mp4', kind: 'video', durationMs: 1000, width: 1280, height: 720 }),
  ];
}

test('sortMediaItems sorts by name case-insensitively with deterministic ties', () => {
  const items = sortFixture();
  const asc = sortMediaItems(items, { key: 'name' });
  assert.deepEqual(asc.map((i) => i.name), [
    'alpha.mp4',
    'alpha.wav',
    'Beta.mp4',
    'Gamma.png',
  ]);
  const desc = sortMediaItems(items, { key: 'name', direction: 'desc' });
  assert.deepEqual(desc.map((i) => i.name), [
    'Gamma.png',
    'Beta.mp4',
    'alpha.wav',
    'alpha.mp4',
  ]);
  assert.deepEqual(sortMediaItems(items, 'name'), asc);
  assert.deepEqual(items.map((i) => i.id), ['m3', 'm1', 'm2', 'm0']);
  assert.equal(Object.isFrozen(asc), true);
});

test('sortMediaItems sorts by kind in video/audio/image order', () => {
  const sorted = sortMediaItems(sortFixture(), { key: 'kind' });
  assert.deepEqual(sorted.map((i) => i.kind), ['video', 'video', 'audio', 'image']);
  assert.deepEqual(sorted.map((i) => i.name), [
    'alpha.mp4',
    'Beta.mp4',
    'alpha.wav',
    'Gamma.png',
  ]);
});

test('sortMediaItems sorts duration and resolution with nulls last in both directions', () => {
  const items = sortFixture();
  assert.deepEqual(
    sortMediaItems(items, { key: 'duration' }).map((i) => i.durationMs),
    [500, 1000, 2000, null],
  );
  assert.deepEqual(
    sortMediaItems(items, { key: 'duration', direction: 'desc' }).map((i) => i.durationMs),
    [2000, 1000, 500, null],
  );
  assert.deepEqual(
    sortMediaItems(items, { key: 'resolution' }).map((i) => i.id),
    ['m2', 'm0', 'm3', 'm1'],
  );
  assert.deepEqual(
    sortMediaItems(items, { key: 'resolution', direction: 'desc' }).map((i) => i.id),
    ['m3', 'm0', 'm2', 'm1'],
  );
});

test('sortMediaItems supports path, hash, id keys and rejects invalid options', () => {
  const items = [
    makeItem('b', { path: 'media/z.mp4', hash: null }),
    makeItem('a', { path: 'media/a.mp4', hash: 'hb' }),
    makeItem('c', { path: 'media/m.mp4', hash: 'ha' }),
  ];
  assert.deepEqual(sortMediaItems(items, { key: 'path' }).map((i) => i.id), ['a', 'c', 'b']);
  assert.deepEqual(sortMediaItems(items, { key: 'hash' }).map((i) => i.id), ['c', 'a', 'b']);
  assert.deepEqual(sortMediaItems(items, { key: 'id' }).map((i) => i.id), ['a', 'b', 'c']);
  assert.deepEqual(sortMediaItems(items, { key: 'id', direction: 'desc' }).map((i) => i.id), ['c', 'b', 'a']);
  assert.deepEqual(SORT_KEYS.includes('duration'), true);
  assert.deepEqual(SORT_DIRECTIONS, { ASC: 'asc', DESC: 'desc' });
  assert.throws(() => sortMediaItems(items, { key: 'size' }), /Unknown sort key/);
  assert.throws(() => sortMediaItems(items, { direction: 'up' }), /Unknown sort direction/);
  assert.deepEqual(sortMediaItems(null), []);
});

test('filterMediaItems filters by kind, kinds, and search substring', () => {
  const items = sortFixture();
  assert.deepEqual(filterMediaItems(items, { kind: 'video' }).map((i) => i.id), ['m3', 'm0']);
  assert.deepEqual(filterMediaItems(items, { kind: 'all' }).length, 4);
  assert.deepEqual(
    filterMediaItems(items, { kinds: ['audio', 'image'] }).map((i) => i.id),
    ['m1', 'm2'],
  );
  assert.deepEqual(
    filterMediaItems(items, { search: '  ALP ' }).map((i) => i.id),
    ['m1', 'm0'],
  );
  assert.deepEqual(filterMediaItems(items, { search: 'media/' }).length, 0);
  assert.deepEqual(
    filterMediaItems(items, { search: 'media/', searchFields: ['name', 'path'] }).length,
    4,
  );
  assert.deepEqual(filterMediaItems(items, 'beta').map((i) => i.id), ['m3']);
  assert.deepEqual(filterMediaItems(items, { search: 'zzz' }).length, 0);
  assert.deepEqual(filterMediaItems(null), []);
});

test('filterMediaItems filters used/unused with usageIndex or clips', () => {
  const items = sortFixture();
  const clips = [
    { clip_id: 'c1', asset_id: 'm3', track_id: 'v1' },
    { clip_id: 'c2', asset_id: 'm0', track_id: 'v1' },
  ];
  const usage = computeMediaUsage(clips);
  assert.deepEqual(
    filterMediaItems(items, { usage: 'used' }, { usageIndex: usage }).map((i) => i.id),
    ['m3', 'm0'],
  );
  assert.deepEqual(
    filterMediaItems(items, { usage: 'unused' }, { usageIndex: usage }).map((i) => i.id),
    ['m1', 'm2'],
  );
  assert.deepEqual(
    filterMediaItems(items, { usage: 'used', clips }).map((i) => i.id),
    ['m3', 'm0'],
  );
  assert.deepEqual(
    filterMediaItems(items, { usage: 'all' }).length,
    4,
  );
  assert.throws(() => filterMediaItems(items, { usage: 'used' }), /Usage filter requires/);
  assert.throws(
    () => filterMediaItems(items, { usage: 'stale' }, { usageIndex: usage }),
    /Unknown usage filter/,
  );
  assert.deepEqual(USAGE_FILTERS, ['all', 'used', 'unused']);
});

test('filterMediaItems combines kind, search, and usage filters', () => {
  const items = sortFixture();
  const usage = computeMediaUsage([{ clip_id: 'c1', asset_id: 'm3', track_id: 'v1' }]);
  const filtered = filterMediaItems(
    items,
    { kind: 'video', search: 'a', usage: 'used' },
    { usageIndex: usage },
  );
  assert.deepEqual(filtered.map((i) => i.id), ['m3']);
});

test('queryMediaItems filters then sorts', () => {
  const items = sortFixture();
  const usage = computeMediaUsage([
    { clip_id: 'c1', asset_id: 'm3', track_id: 'v1' },
    { clip_id: 'c2', asset_id: 'm0', track_id: 'v1' },
  ]);
  const result = queryMediaItems(items, {
    filter: { kind: 'video', usage: 'used' },
    sort: { key: 'duration', direction: 'desc' },
    usageIndex: usage,
  });
  assert.deepEqual(result.map((i) => i.id), ['m3', 'm0']);
});

/* -------------------------------------------------------------------------- */
/* Timeline usage + unused cleanup candidates                                 */
/* -------------------------------------------------------------------------- */

test('computeMediaUsage aggregates clip references and tracks', () => {
  const clips = [
    { clip_id: 'c2', asset_id: 'm1', track_id: 'v2' },
    { clip_id: 'c1', assetId: 'm1', trackId: 'v1' },
    { clip_id: 'c3', media_id: 'm2', track: 'v1' },
    { clip_id: 'c4', asset: 'm2', track_id: 'v1' },
    { clip_id: 'c5', track_id: 'v1' },
    null,
    'bad',
  ];
  const usage = computeMediaUsage(clips);
  assert.deepEqual(Object.keys(usage), ['m1', 'm2']);
  assert.deepEqual(usage.m1.clipIds, ['c1', 'c2']);
  assert.equal(usage.m1.clipCount, 2);
  assert.deepEqual(usage.m1.trackIds, ['v1', 'v2']);
  assert.equal(usage.m2.clipCount, 2);
  assert.deepEqual(usage.m2.clipIds, ['c3', 'c4']);
  assert.deepEqual(usage.m2.trackIds, ['v1']);
  assert.equal(Object.isFrozen(usage), true);
  assert.equal(Object.isFrozen(usage.m1), true);
  assert.equal(Object.isFrozen(usage.m1.clipIds), true);
  assert.deepEqual(computeMediaUsage(null), {});
});

test('getMediaUsage and isMediaUsed return empty usage for unknown ids', () => {
  const usage = computeMediaUsage([{ clip_id: 'c1', asset_id: 'm1', track_id: 'v1' }]);
  assert.equal(isMediaUsed(usage, 'm1'), true);
  assert.equal(isMediaUsed(usage, 'missing'), false);
  assert.equal(getMediaUsage(usage, 'm1').clipCount, 1);
  const empty = getMediaUsage(usage, 'missing');
  assert.deepEqual(empty, {
    assetId: 'missing',
    clipIds: [],
    clipCount: 0,
    trackIds: [],
  });
  assert.equal(isMediaUsed(null, 'm1'), false);
});

test('findUnusedMediaCandidates returns candidates without deleting anything', () => {
  const items = [makeItem('m1'), makeItem('m2'), makeItem('m3')];
  const clips = [{ clip_id: 'c1', asset_id: 'm1', track_id: 'v1' }];
  const result = findUnusedMediaCandidates(items, clips);
  assert.deepEqual(result.usedIds, ['m1']);
  assert.deepEqual(result.unusedIds, ['m2', 'm3']);
  assert.deepEqual(result.candidates.map((i) => i.id), ['m2', 'm3']);
  assert.deepEqual(result.missingAssetIds, []);
  assert.equal(result.candidates[0], items[1]);
  assert.equal(items.length, 3, 'input items untouched');
  assert.equal(Object.isFrozen(result.candidates), true);
});

test('findUnusedMediaCandidates accepts a usage index and reports missing assets', () => {
  const items = [makeItem('m1'), makeItem('m2')];
  const usage = computeMediaUsage([
    { clip_id: 'c1', asset_id: 'm1', track_id: 'v1' },
    { clip_id: 'c2', asset_id: 'ghost', track_id: 'v1' },
  ]);
  const result = findUnusedMediaCandidates(items, usage);
  assert.deepEqual(result.unusedIds, ['m2']);
  assert.deepEqual(result.missingAssetIds, ['ghost']);
  const empty = findUnusedMediaCandidates(items, null);
  assert.deepEqual(empty.unusedIds, ['m1', 'm2']);
});

/* -------------------------------------------------------------------------- */
/* Selection state                                                            */
/* -------------------------------------------------------------------------- */

const SEL_ITEMS = [
  { id: 'a', name: 'A.mp4' },
  { id: 'b', name: 'B.mp4' },
  { id: 'c', name: 'C.mp4' },
  { id: 'd', name: 'D.mp4' },
  { id: 'e', name: 'E.mp4' },
];

test('createMediaSelection normalizes initial state and freezes it', () => {
  const empty = createMediaSelection();
  assert.deepEqual(empty, { selectedIds: [], anchorId: null });
  assert.equal(Object.isFrozen(empty), true);
  assert.equal(Object.isFrozen(empty.selectedIds), true);

  const fromArray = createMediaSelection(['a', 'a', null, '', 'c']);
  assert.deepEqual(fromArray, { selectedIds: ['a', 'c'], anchorId: null });

  const fromObject = createMediaSelection({ selectedIds: ['b'], anchorId: 'b' });
  assert.deepEqual(fromObject, { selectedIds: ['b'], anchorId: 'b' });
});

test('selectMediaItem single selection replaces selection and reports diff', () => {
  const first = selectMediaItem(createMediaSelection(), SEL_ITEMS, 'b');
  assert.deepEqual(first.state, { selectedIds: ['b'], anchorId: 'b' });
  assert.deepEqual(first.changes, { added: ['b'], removed: [] });
  assert.equal(first.changed, true);
  assert.equal(first.selectionChanged, true);

  const second = selectMediaItem(first.state, SEL_ITEMS, 'd');
  assert.deepEqual(second.state, { selectedIds: ['d'], anchorId: 'd' });
  assert.deepEqual(second.changes, { added: ['d'], removed: ['b'] });
  assert.equal(second.selectionChanged, true);

  const again = selectMediaItem(second.state, SEL_ITEMS, 'd');
  assert.equal(again.changed, false);
  assert.equal(again.selectionChanged, false);
  assert.deepEqual(again.changes, { added: [], removed: [] });
  assert.deepEqual(again.state, second.state);
});

test('selectMediaItem toggle adds and removes while updating anchor', () => {
  const base = selectMediaItem(createMediaSelection(), SEL_ITEMS, 'b').state;
  const added = selectMediaItem(base, SEL_ITEMS, 'c', 'toggle');
  assert.deepEqual(added.state, { selectedIds: ['b', 'c'], anchorId: 'c' });
  assert.deepEqual(added.changes, { added: ['c'], removed: [] });

  const removed = selectMediaItem(added.state, SEL_ITEMS, 'b', 'ctrl');
  assert.deepEqual(removed.state, { selectedIds: ['c'], anchorId: 'b' });
  assert.deepEqual(removed.changes, { added: [], removed: ['b'] });
  assert.equal(removed.selectionChanged, true);

  const metaToggle = selectMediaItem(removed.state, SEL_ITEMS, 'c', { metaKey: true });
  assert.deepEqual(metaToggle.state, { selectedIds: [], anchorId: 'c' });
  const toggledBack = toggleMediaItem(metaToggle.state, SEL_ITEMS, 'c');
  assert.deepEqual(toggledBack.state, { selectedIds: ['c'], anchorId: 'c' });
});

test('selectMediaItem shift range selects forward and backward inclusive', () => {
  const anchorA = selectMediaItem(createMediaSelection(), SEL_ITEMS, 'a').state;
  const forward = selectMediaItem(anchorA, SEL_ITEMS, 'c', 'shift');
  assert.deepEqual(forward.state, { selectedIds: ['a', 'b', 'c'], anchorId: 'a' });
  assert.deepEqual(forward.changes, { added: ['b', 'c'], removed: [] });

  const anchorD = selectMediaItem(createMediaSelection(), SEL_ITEMS, 'd').state;
  const backward = selectMediaRange(anchorD, SEL_ITEMS, 'b');
  assert.deepEqual(backward.state, { selectedIds: ['b', 'c', 'd'], anchorId: 'd' });
  assert.deepEqual(backward.changes, { added: ['b', 'c'], removed: [] });

  const shifted = selectMediaItem(forward.state, SEL_ITEMS, 'e', { shiftKey: true });
  assert.deepEqual(shifted.state, { selectedIds: ['a', 'b', 'c', 'd', 'e'], anchorId: 'a' });
});

test('shift+toggle unions range with existing selection', () => {
  const base = makeSelection(SEL_ITEMS, 'e');
  const result = selectMediaItem(base, SEL_ITEMS, 'b', { shiftKey: true, ctrlKey: true });
  assert.deepEqual(result.state, {
    selectedIds: ['b', 'c', 'd', 'e'],
    anchorId: 'e',
  });
  assert.deepEqual(result.changes, { added: ['b', 'c', 'd'], removed: [] });
});

test('additive and subtractive modifiers update selection without clearing', () => {
  const base = makeSelection(SEL_ITEMS, 'a');
  const added = selectMediaItem(base, SEL_ITEMS, 'c', { additive: true });
  assert.deepEqual(added.state, { selectedIds: ['a', 'c'], anchorId: 'c' });
  const subtracted = selectMediaItem(added.state, SEL_ITEMS, 'c', { subtractive: true });
  assert.deepEqual(subtracted.state, { selectedIds: ['a'], anchorId: 'c' });
  const altSubtracted = selectMediaItem(added.state, SEL_ITEMS, 'a', 'alt');
  assert.deepEqual(altSubtracted.state, { selectedIds: ['c'], anchorId: 'c' });
});

test('range selection follows visible (filtered) item order', () => {
  const visible = [SEL_ITEMS[0], SEL_ITEMS[2], SEL_ITEMS[4]];
  const base = makeSelection(visible, 'a');
  const result = selectMediaItem(base, visible, 'e', 'shift');
  assert.deepEqual(result.state, { selectedIds: ['a', 'c', 'e'], anchorId: 'a' });
  assert.deepEqual(result.changes, { added: ['c', 'e'], removed: [] });
});

test('unknown id click behaves like empty-area click', () => {
  const base = makeSelection(SEL_ITEMS, 'b');
  const cleared = selectMediaItem(base, SEL_ITEMS, 'zzz');
  assert.deepEqual(cleared.state, { selectedIds: [], anchorId: null });
  assert.deepEqual(cleared.changes, { added: [], removed: ['b'] });
  const kept = selectMediaItem(base, SEL_ITEMS, 'zzz', 'toggle');
  assert.deepEqual(kept.state, base);
  assert.equal(kept.changed, false);
});

test('clickEmptyMedia clears unless toggle or additive is held', () => {
  const base = makeSelection(SEL_ITEMS, 'b', 'c');
  const cleared = clickEmptyMedia(base, SEL_ITEMS);
  assert.deepEqual(cleared.state, { selectedIds: [], anchorId: null });
  assert.deepEqual(cleared.changes, { added: [], removed: ['b', 'c'] });
  const kept = clickEmptyMedia(base, SEL_ITEMS, 'toggle');
  assert.deepEqual(kept.state, base);
  assert.equal(kept.changed, false);
  const keptAdd = clickEmptyMedia(base, SEL_ITEMS, { additive: true });
  assert.deepEqual(keptAdd.state, base);
});

test('range falls back to single select when anchor is not visible', () => {
  const visible = [SEL_ITEMS[0], SEL_ITEMS[2], SEL_ITEMS[3]];
  const base = createMediaSelection({ selectedIds: ['b'], anchorId: 'b' });
  const result = selectMediaItem(base, visible, 'c', 'shift');
  assert.deepEqual(result.state, { selectedIds: ['c'], anchorId: 'c' });
  assert.deepEqual(result.changes, { added: ['c'], removed: ['b'] });
});

test('selectAllMedia selects all visible items and handles empty list', () => {
  const result = selectAllMedia(createMediaSelection(), SEL_ITEMS);
  assert.deepEqual(result.state, {
    selectedIds: ['a', 'b', 'c', 'd', 'e'],
    anchorId: 'a',
  });
  assert.equal(result.changes.added.length, 5);

  const empty = selectAllMedia(result.state, []);
  assert.deepEqual(empty.state, { selectedIds: [], anchorId: null });
  assert.equal(empty.changes.removed.length, 5);
});

test('clearMediaSelection works with and without an item list', () => {
  const base = makeSelection(SEL_ITEMS, 'b', 'd');
  const withItems = clearMediaSelection(base, SEL_ITEMS);
  assert.deepEqual(withItems.state, { selectedIds: [], anchorId: null });
  assert.deepEqual(withItems.changes.removed, ['b', 'd']);

  const stale = createMediaSelection({ selectedIds: ['b', 'gone'], anchorId: 'gone' });
  const withoutItems = clearMediaSelection(stale);
  assert.deepEqual(withoutItems.changes.removed, ['b', 'gone']);
  assert.equal(withoutItems.selectionChanged, true);
  assert.equal(clearMediaSelection(createMediaSelection()).changed, false);
});

test('setMediaSelection filters, dedupes, and sorts against visible items', () => {
  const base = makeSelection(SEL_ITEMS, 'b');
  const result = setMediaSelection(base, SEL_ITEMS, ['d', 'a', 'd', 'gone']);
  assert.deepEqual(result.state, { selectedIds: ['a', 'd'], anchorId: 'b' });
  assert.deepEqual(result.changes, { added: ['a', 'd'], removed: ['b'] });

  const explicitAnchor = setMediaSelection(base, SEL_ITEMS, ['c'], { anchorId: 'c' });
  assert.deepEqual(explicitAnchor.state, { selectedIds: ['c'], anchorId: 'c' });

  const badAnchor = setMediaSelection(base, SEL_ITEMS, ['c'], { anchorId: 'gone' });
  assert.deepEqual(badAnchor.state, { selectedIds: ['c'], anchorId: null });
});

test('pruneMediaSelection removes stale ids and anchors', () => {
  const state = createMediaSelection({ selectedIds: ['a', 'gone', 'c'], anchorId: 'gone' });
  const result = pruneMediaSelection(state, SEL_ITEMS);
  assert.deepEqual(result.state, { selectedIds: ['a', 'c'], anchorId: null });
  assert.deepEqual(result.changes, { added: [], removed: ['gone'] });
  assert.equal(result.selectionChanged, true);

  const untouched = pruneMediaSelection(result.state, SEL_ITEMS);
  assert.equal(untouched.changed, false);
  assert.deepEqual(untouched.state, result.state);
});

test('normalizeMediaSelection orders ids and drops missing entries', () => {
  const state = { selectedIds: ['e', 'a', 'gone'], anchorId: 'b' };
  const normalized = normalizeMediaSelection(state, SEL_ITEMS);
  assert.deepEqual(normalized, { selectedIds: ['a', 'e'], anchorId: 'b' });
  const missingAnchor = normalizeMediaSelection({ selectedIds: ['a'], anchorId: 'gone' }, SEL_ITEMS);
  assert.deepEqual(missingAnchor, { selectedIds: ['a'], anchorId: null });
});

test('getSelectedMediaItems and helpers respect visible order', () => {
  const state = makeSelection(SEL_ITEMS, 'd', 'a');
  assert.deepEqual(getSelectedMediaIds(state, SEL_ITEMS), ['a', 'd']);
  assert.deepEqual(getSelectedMediaItems(state, SEL_ITEMS).map((i) => i.id), ['a', 'd']);
  assert.equal(isMediaSelected(state, 'a'), true);
  assert.equal(isMediaSelected(state, 'b'), false);
  assert.equal(isMediaSelected(null, 'a'), false);
  assert.deepEqual(
    getSelectedMediaIds({ selectedIds: ['gone', 'c'] }, SEL_ITEMS),
    ['c'],
  );
  assert.deepEqual(diffMediaSelection(['a', 'b'], ['b', 'c']), {
    added: ['c'],
    removed: ['a'],
  });
});

test('normalizeMediaModifiers parses strings and object flags', () => {
  assert.deepEqual(normalizeMediaModifiers(), {
    toggle: false,
    range: false,
    additive: false,
    subtractive: false,
  });
  assert.deepEqual(normalizeMediaModifiers('shift+toggle'), {
    toggle: true,
    range: true,
    additive: false,
    subtractive: false,
  });
  assert.deepEqual(normalizeMediaModifiers({ shiftKey: true, metaKey: true }), {
    toggle: true,
    range: true,
    additive: false,
    subtractive: false,
  });
  assert.deepEqual(normalizeMediaModifiers({ altKey: true }), {
    toggle: false,
    range: false,
    additive: false,
    subtractive: true,
  });
});

test('selection commands never mutate the input state', () => {
  const base = makeSelection(SEL_ITEMS, 'b');
  const snapshot = JSON.parse(JSON.stringify(base));
  selectMediaItem(base, SEL_ITEMS, 'd', 'shift');
  toggleMediaItem(base, SEL_ITEMS, 'c');
  clearMediaSelection(base, SEL_ITEMS);
  assert.deepEqual(base, snapshot);
});

/* -------------------------------------------------------------------------- */
/* Rename validation                                                          */
/* -------------------------------------------------------------------------- */

const NAME_ITEMS = [
  makeItem('a', { name: 'Clip One.mp4' }),
  makeItem('b', { name: 'Clip Two.mp4' }),
];

test('validateMediaName accepts valid names and trims whitespace', () => {
  const result = validateMediaName('  My Clip 01  ', { items: NAME_ITEMS });
  assert.equal(result.ok, true);
  assert.equal(result.name, 'My Clip 01');
  assert.equal(result.code, null);
  assert.deepEqual(result.errors, []);
});

test('validateMediaName rejects empty and non-string names', () => {
  for (const value of ['', '   ', null, undefined]) {
    const result = validateMediaName(value);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'empty');
  }
  const numberResult = validateMediaName(42);
  assert.equal(numberResult.ok, false);
  assert.equal(numberResult.code, 'invalid');
});

test('validateMediaName rejects forbidden characters and control chars', () => {
  for (const ch of ['\\', '/', ':', '*', '?', '"', '<', '>', '|']) {
    const result = validateMediaName(`bad${ch}name`);
    assert.equal(result.ok, false, `expected ${JSON.stringify(ch)} to be rejected`);
    assert.equal(result.code, 'forbidden-char');
  }
  assert.equal(validateMediaName('bad\u0007name').code, 'forbidden-char');
  assert.equal(FORBIDDEN_NAME_PATTERN.test('ok name'), false);
});

test('validateMediaName enforces max length', () => {
  const exact = validateMediaName('a'.repeat(MAX_NAME_LENGTH));
  assert.equal(exact.ok, true);
  const tooLong = validateMediaName('a'.repeat(MAX_NAME_LENGTH + 1));
  assert.equal(tooLong.code, 'too-long');
  const custom = validateMediaName('abcd', { maxLength: 3 });
  assert.equal(custom.code, 'too-long');
});

test('validateMediaName detects pool duplicates case-insensitively and respects ignoreId', () => {
  const duplicate = validateMediaName(' clip one.MP4 ', { items: NAME_ITEMS });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.code, 'duplicate');
  const self = validateMediaName('clip one.mp4', { items: NAME_ITEMS, ignoreId: 'a' });
  assert.equal(self.ok, true);
  const other = validateMediaName('clip one.mp4', { items: NAME_ITEMS, ignoreId: 'b' });
  assert.equal(other.code, 'duplicate');
  const slashItems = [makeItem('a', { name: 'bad/name.mp4' })];
  const combined = validateMediaName('BAD/NAME.MP4', { items: slashItems });
  assert.deepEqual(combined.errors.map((e) => e.code), ['forbidden-char', 'duplicate']);
  assert.equal(combined.code, 'forbidden-char');
});

/* -------------------------------------------------------------------------- */
/* Rename + batch rename patches                                              */
/* -------------------------------------------------------------------------- */

test('renameMediaItem renames one item immutably and returns a patch', () => {
  const result = renameMediaItem(NAME_ITEMS, 'a', '  New Name  ');
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.deepEqual(result.patch, { id: 'a', from: 'Clip One.mp4', to: 'New Name' });
  assert.equal(result.item.name, 'New Name');
  assert.equal(result.previous.name, 'Clip One.mp4');
  assert.deepEqual(result.pool.map((i) => i.name), ['New Name', 'Clip Two.mp4']);
  assert.equal(result.pool[1], NAME_ITEMS[1]);
  assert.equal(NAME_ITEMS[0].name, 'Clip One.mp4');
  assert.equal(Object.isFrozen(result.pool), true);
  assert.equal(Object.isFrozen(result.item), true);
  assert.equal(result.item.path, NAME_ITEMS[0].path);
});

test('renameMediaItem returns no-op patch when name is unchanged', () => {
  const result = renameMediaItem(NAME_ITEMS, 'a', 'Clip One.mp4');
  assert.equal(result.ok, true);
  assert.equal(result.changed, false);
  assert.equal(result.patch, null);
  assert.deepEqual(result.pool, NAME_ITEMS);
});

test('renameMediaItem reports validation and not-found errors', () => {
  const duplicate = renameMediaItem(NAME_ITEMS, 'a', 'Clip Two.mp4');
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.code, 'duplicate');
  assert.equal(duplicate.changed, false);
  assert.equal(duplicate.patch, null);
  assert.equal(duplicate.pool, NAME_ITEMS);

  const forbidden = renameMediaItem(NAME_ITEMS, 'a', 'bad/name');
  assert.equal(forbidden.code, 'forbidden-char');
  const empty = renameMediaItem(NAME_ITEMS, 'a', '   ');
  assert.equal(empty.code, 'empty');

  const missing = renameMediaItem(NAME_ITEMS, 'zzz', 'New');
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'not-found');
  assert.equal(missing.item, null);
  assert.equal(missing.patch, null);
});

test('planBatchRename applies array and object-map changes', () => {
  const fromArray = planBatchRename(NAME_ITEMS, [
    { id: 'a', name: 'Alpha.mp4' },
    { id: 'b', newName: 'Beta.mp4' },
  ]);
  assert.equal(fromArray.ok, true);
  assert.equal(fromArray.changed, true);
  assert.deepEqual(fromArray.patches, [
    { id: 'a', from: 'Clip One.mp4', to: 'Alpha.mp4' },
    { id: 'b', from: 'Clip Two.mp4', to: 'Beta.mp4' },
  ]);
  assert.deepEqual(fromArray.pool.map((i) => i.name), ['Alpha.mp4', 'Beta.mp4']);
  assert.equal(NAME_ITEMS[0].name, 'Clip One.mp4');

  const fromMap = planBatchRename(NAME_ITEMS, { b: 'Beta.mp4' });
  assert.equal(fromMap.ok, true);
  assert.deepEqual(fromMap.patches, [
    { id: 'b', from: 'Clip Two.mp4', to: 'Beta.mp4' },
  ]);
  assert.deepEqual(fromMap.pool.map((i) => i.name), ['Clip One.mp4', 'Beta.mp4']);
});

test('planBatchRename allows swapping names atomically', () => {
  const result = planBatchRename(NAME_ITEMS, [
    { id: 'a', name: 'Clip Two.mp4' },
    { id: 'b', name: 'Clip One.mp4' },
  ]);
  assert.equal(result.ok, true);
  assert.equal(result.patches.length, 2);
  assert.deepEqual(result.pool.map((i) => i.name), ['Clip Two.mp4', 'Clip One.mp4']);
});

test('planBatchRename rejects duplicate final names atomically', () => {
  const single = planBatchRename(NAME_ITEMS, [{ id: 'a', name: 'Clip Two.mp4' }]);
  assert.equal(single.ok, false);
  assert.equal(single.changed, false);
  assert.deepEqual(single.errors, [
    { id: 'a', code: 'duplicate', message: 'Duplicate media name: Clip Two.mp4' },
  ]);
  assert.deepEqual(single.patches, []);
  assert.equal(single.pool, NAME_ITEMS);

  const both = planBatchRename(NAME_ITEMS, [
    { id: 'a', name: 'Same.mp4' },
    { id: 'b', name: 'same.mp4' },
  ]);
  assert.equal(both.ok, false);
  assert.deepEqual(both.errors.map((e) => e.id), ['a', 'b']);
  assert.deepEqual(both.errors.map((e) => e.code), ['duplicate', 'duplicate']);
});

test('planBatchRename reports syntax, not-found, duplicate-request errors', () => {
  const items = [...NAME_ITEMS, makeItem('c', { name: 'Clip Three.mp4' })];
  const result = planBatchRename(items, [
    { id: 'a', name: '' },
    { id: 'b', name: 'Beta.mp4' },
    { id: 'zzz', name: 'Ghost.mp4' },
    { id: 'b', name: 'Again.mp4' },
    { id: 'c', name: 'bad/name' },
  ]);
  assert.equal(result.ok, false);
  assert.equal(result.changed, false);
  assert.deepEqual(
    result.errors.map((e) => `${e.id}:${e.code}`),
    ['a:empty', 'zzz:not-found', 'b:duplicate-request', 'c:forbidden-char'],
  );
  assert.deepEqual(result.patches, [{ id: 'b', from: 'Clip Two.mp4', to: 'Beta.mp4' }]);
  assert.equal(result.pool, items);
  assert.throws(() => planBatchRename(items, 'nope'), /array or object/);
});

test('planBatchRename treats unchanged names as a successful no-op', () => {
  const result = planBatchRename(NAME_ITEMS, [{ id: 'a', name: 'Clip One.mp4' }]);
  assert.equal(result.ok, true);
  assert.equal(result.changed, false);
  assert.deepEqual(result.patches, []);
  assert.deepEqual(result.pool, NAME_ITEMS);
  assert.equal(result.pool === NAME_ITEMS, false);
});

test('applyRenamePatches applies pre-validated patches immutably', () => {
  const items = [...NAME_ITEMS, makeItem('c', { name: 'Clip Three.mp4' })];
  const applied = applyRenamePatches(items, [
    { id: 'a', to: 'Alpha.mp4' },
    { id: 'b', name: 'Beta.mp4' },
    { id: 'gone', to: 'Ghost.mp4' },
    { id: 'a', to: '   ' },
  ]);
  assert.deepEqual(applied.map((i) => i.name), ['Alpha.mp4', 'Beta.mp4', 'Clip Three.mp4']);
  assert.equal(items[0].name, 'Clip One.mp4');
  assert.equal(Object.isFrozen(applied), true);
  assert.equal(applied[2], items[2]);
  assert.equal(applyRenamePatches(items, null)[0], items[0]);
});

/* -------------------------------------------------------------------------- */
/* Numbered batch rename                                                      */
/* -------------------------------------------------------------------------- */

function numberedFixture() {
  return [
    makeItem('a', { name: 'Beach.mp4' }),
    makeItem('b', { name: 'City.mov' }),
    makeItem('c', { name: 'Food.png', kind: 'image' }),
  ];
}

test('planNumberedRename generates padded names and keeps extensions by default', () => {
  const items = numberedFixture();
  const result = planNumberedRename(items, ['a', 'c'], {
    prefix: 'clip_',
    suffix: '_final',
    start: 1,
    step: 1,
    padding: 3,
  });
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.deepEqual(result.patches, [
    { id: 'a', from: 'Beach.mp4', to: 'clip_001_final.mp4' },
    { id: 'c', from: 'Food.png', to: 'clip_002_final.png' },
  ]);
  assert.deepEqual(result.pool.map((i) => i.name), [
    'clip_001_final.mp4',
    'City.mov',
    'clip_002_final.png',
  ]);
  assert.equal(items[0].name, 'Beach.mp4');
});

test('planNumberedRename supports defaults, step, and dropping extensions', () => {
  const items = numberedFixture();
  const defaults = planNumberedRename(items, ['a', 'b']);
  assert.deepEqual(defaults.pool.map((i) => i.name), ['01.mp4', '02.mov', 'Food.png']);

  const noExt = planNumberedRename(items, ['a', 'b'], {
    prefix: 'shot-',
    keepExtension: false,
    start: 10,
    step: -2,
    padding: 2,
  });
  assert.equal(noExt.ok, true);
  assert.deepEqual(noExt.pool.map((i) => i.name), ['shot-10', 'shot-08', 'Food.png']);
});

test('planNumberedRename with null ids renumbers the whole pool in order', () => {
  const items = numberedFixture();
  const result = planNumberedRename(items, null, { prefix: 'n', padding: 2 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.pool.map((i) => i.name), [
    'n01.mp4',
    'n02.mov',
    'n03.png',
  ]);
});

test('planNumberedRename reports unknown ids and duplicate collisions', () => {
  const items = numberedFixture();
  const unknown = planNumberedRename(items, ['a', 'zzz'], { padding: 2 });
  assert.equal(unknown.ok, false);
  assert.deepEqual(unknown.errors.map((e) => `${e.id}:${e.code}`), ['zzz:not-found']);
  assert.equal(unknown.pool, items);

  const collisionItems = [
    makeItem('a', { name: 'Beach.mp4' }),
    makeItem('b', { name: '01.mp4' }),
  ];
  const collision = planNumberedRename(collisionItems, ['a'], { padding: 2 });
  assert.equal(collision.ok, false);
  assert.deepEqual(collision.errors, [
    { id: 'a', code: 'duplicate', message: 'Duplicate media name: 01.mp4' },
  ]);
  assert.equal(collision.pool, collisionItems);
  assert.throws(() => planNumberedRename(items, 'a'), /ids must be an array/);
});
