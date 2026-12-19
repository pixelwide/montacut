import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CACHE_REGEN_VERSION,
  CACHE_KEY_PREFIX,
  CACHE_KINDS,
  RESOLUTION_TIERS,
  TASK_STATES,
  INVALIDATION_REASONS,
  ISSUE_CODES,
  DEFAULT_QUEUE_OPTIONS,
  MAC_PATH_ADAPTER,
  createPathAdapter,
  normalizeSourcePath,
  normalizeRange,
  normalizeViewport,
  createCacheKey,
  parseCacheKey,
  createCacheEntry,
  checkCacheEntry,
  detectCacheInvalidation,
  invalidateOnSourceChange,
  computeRangeVisibility,
  prioritizeRegenTasks,
  createRegenQueueState,
  enqueueRegenTasks,
  startReadyRegenTasks,
  completeRegenTask,
  failRegenTask,
  retryFailedRegenTasks,
  cancelRegenTasks,
  cancelRegenTask,
  setRegenViewport,
  getRegenQueueSnapshot,
  applyRegenAction,
  planCacheRegen,
  serializeRegenState,
  deserializeRegenState,
} from '../src/modules/thumbnail-cache-regen.mjs';

const BASE_SPEC = Object.freeze({
  kind: 'thumbnail',
  sourcePath: '/media/clips/clip-a.mp4',
  mtimeMs: 1700000000000,
  sizeBytes: 4096,
  range: Object.freeze({ startSec: 0, endSec: 5 }),
  resolutionTier: 'medium',
});

function spec(overrides = {}) {
  const merged = { ...BASE_SPEC, ...overrides };
  if (overrides.range) merged.range = { ...BASE_SPEC.range, ...overrides.range };
  return merged;
}

function keyOf(overrides = {}) {
  return createCacheKey(spec(overrides));
}

test('module constants are stable and frozen', () => {
  assert.equal(CACHE_REGEN_VERSION, 1);
  assert.equal(CACHE_KEY_PREFIX, 'tcr1:');
  assert.deepEqual([...CACHE_KINDS], ['thumbnail', 'waveform']);
  assert.deepEqual([...TASK_STATES], ['queued', 'running', 'succeeded', 'failed', 'canceled']);
  assert.equal(RESOLUTION_TIERS.low.widthPx, 80);
  assert.equal(RESOLUTION_TIERS.medium.widthPx, 160);
  assert.equal(RESOLUTION_TIERS.high.widthPx, 320);
  assert.equal(DEFAULT_QUEUE_OPTIONS.concurrency, 2);
  assert.equal(DEFAULT_QUEUE_OPTIONS.maxAttempts, 3);
  assert.ok(INVALIDATION_REASONS.includes('SOURCE_MTIME_CHANGED'));
  assert.equal(ISSUE_CODES.TASK_EXHAUSTED, 'TASK_EXHAUSTED');
});

test('platform path adapter isolates path rules and defaults to Mac POSIX', () => {
  assert.equal(MAC_PATH_ADAPTER.id, 'mac-posix');
  assert.equal(MAC_PATH_ADAPTER.separator, '/');
  assert.equal(MAC_PATH_ADAPTER.caseSensitive, true);
  assert.equal(normalizeSourcePath('/media//clips/./sub/../clip.mp4'), '/media/clips/clip.mp4');
  assert.equal(normalizeSourcePath('/media/cafe\u0301.mp4'), normalizeSourcePath('/media/caf\u00e9.mp4'));
  assert.notEqual(normalizeSourcePath('/Media/Clip.mp4'), normalizeSourcePath('/media/clip.mp4'));

  const caseFoldAdapter = createPathAdapter({ id: 'mac-casefold', caseSensitive: false });
  assert.equal(normalizeSourcePath('/Media/Clip.mp4', caseFoldAdapter), '/media/clip.mp4');

  const backslashAdapter = createPathAdapter({ id: 'win-like', separator: '\\', caseSensitive: false });
  assert.equal(
    normalizeSourcePath('C:\\Media\\Clips\\Clip.mp4', backslashAdapter),
    'c:/media/clips/clip.mp4',
  );

  assert.throws(() => normalizeSourcePath(''), RangeError);
  assert.throws(() => normalizeSourcePath(123), TypeError);
  assert.throws(() => createPathAdapter({ separator: ':' }), RangeError);
});

test('normalizeRange and normalizeViewport validate bounds', () => {
  assert.deepEqual(normalizeRange({ startSec: 0, endSec: 1.5 }), { startSec: 0, endSec: 1.5 });
  assert.throws(() => normalizeRange({ startSec: -1, endSec: 2 }), RangeError);
  assert.throws(() => normalizeRange({ startSec: 2, endSec: 2 }), RangeError);
  assert.throws(() => normalizeRange({ startSec: 0, endSec: Infinity }), TypeError);
  assert.throws(() => normalizeRange(null), TypeError);
  assert.deepEqual(normalizeViewport({ startSec: 5, endSec: 10 }), { startSec: 5, endSec: 10 });
  assert.throws(() => normalizeViewport({ startSec: 10, endSec: 5 }), RangeError);
});

test('createCacheKey is deterministic and covers path, mtime, size, range, tier and kind', () => {
  const key = keyOf();
  assert.ok(key.startsWith(CACHE_KEY_PREFIX));
  assert.equal(createCacheKey(spec()), key);
  assert.equal(createCacheKey({ ...spec(), clipId: 'ignored-metadata' }), key);

  const variants = [
    spec({ kind: 'waveform' }),
    spec({ sourcePath: '/media/clips/clip-b.mp4' }),
    spec({ mtimeMs: BASE_SPEC.mtimeMs + 1 }),
    spec({ sizeBytes: BASE_SPEC.sizeBytes + 1 }),
    spec({ range: { startSec: 0.5, endSec: 5 } }),
    spec({ range: { startSec: 0, endSec: 5.5 } }),
    spec({ resolutionTier: 'high' }),
  ];
  for (const variant of variants) {
    assert.notEqual(createCacheKey(variant), key);
  }
  const unique = new Set([key, ...variants.map((variant) => createCacheKey(variant))]);
  assert.equal(unique.size, variants.length + 1);

  assert.equal(
    createCacheKey(spec({ sourcePath: '/media//clips/../clips/clip-a.mp4' })),
    key,
  );
  assert.equal(
    createCacheKey(spec({ sourcePath: '/MEDIA/clips/clip-a.mp4' }), { adapter: createPathAdapter({ id: 'casefold', caseSensitive: false }) }),
    createCacheKey(spec(), { adapter: createPathAdapter({ id: 'casefold', caseSensitive: false }) }),
  );
});

test('createCacheKey validates every key component', () => {
  assert.throws(() => createCacheKey(spec({ kind: 'audio' })), RangeError);
  assert.throws(() => createCacheKey(spec({ resolutionTier: 'ultra' })), RangeError);
  assert.throws(() => createCacheKey(spec({ sourcePath: '' })), RangeError);
  assert.throws(() => createCacheKey(spec({ sourcePath: 7 })), TypeError);
  assert.throws(() => createCacheKey(spec({ mtimeMs: -1 })), RangeError);
  assert.throws(() => createCacheKey(spec({ mtimeMs: NaN })), TypeError);
  assert.throws(() => createCacheKey(spec({ sizeBytes: 1.5 })), TypeError);
  assert.throws(() => createCacheKey(spec({ sizeBytes: -5 })), RangeError);
  assert.throws(() => createCacheKey(spec({ range: { startSec: 4, endSec: 2 } })), RangeError);
  assert.throws(() => createCacheKey(null), TypeError);
});

test('parseCacheKey round-trips a cache key and rejects malformed keys', () => {
  const key = keyOf({ kind: 'waveform', resolutionTier: 'high', range: { startSec: 1, endSec: 3 } });
  const parsed = parseCacheKey(key);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.kind, 'waveform');
  assert.equal(parsed.sourcePath, BASE_SPEC.sourcePath);
  assert.equal(parsed.mtimeMs, BASE_SPEC.mtimeMs);
  assert.equal(parsed.sizeBytes, BASE_SPEC.sizeBytes);
  assert.deepEqual(parsed.range, { startSec: 1, endSec: 3 });
  assert.equal(parsed.resolutionTier, 'high');
  assert.equal(createCacheKey(parsed), key);

  assert.throws(() => parseCacheKey('bad:prefix'), RangeError);
  assert.throws(() => parseCacheKey(42), TypeError);
  assert.throws(() => parseCacheKey(`${CACHE_KEY_PREFIX}not-json`), SyntaxError);
  assert.throws(() => parseCacheKey(`${CACHE_KEY_PREFIX}[2,"thumbnail"]`), RangeError);
});

test('createCacheEntry builds ready entries and checkCacheEntry reports a hit', () => {
  const entry = createCacheEntry(spec());
  assert.equal(entry.key, keyOf());
  assert.equal(entry.status, 'ready');
  assert.equal(entry.sourcePath, BASE_SPEC.sourcePath);
  assert.equal(Object.isFrozen(entry), true);

  const check = checkCacheEntry({ entry, request: spec() });
  assert.equal(check.hit, true);
  assert.equal(check.stale, false);
  assert.equal(check.needsRegen, false);
  assert.deepEqual(check.reasons, []);
  assert.deepEqual(check.issues, []);

  // Key-only cache records are accepted as well.
  const keyOnly = checkCacheEntry({ entry: { key: keyOf(), status: 'ready' }, request: spec() });
  assert.equal(keyOnly.hit, true);
});

test('checkCacheEntry classifies missing, changed and corrupt entries', () => {
  const missing = checkCacheEntry({ entry: null, request: spec() });
  assert.equal(missing.hit, false);
  assert.equal(missing.stale, false);
  assert.equal(missing.needsRegen, true);
  assert.deepEqual(missing.reasons, ['NO_CACHE_ENTRY']);

  const entry = createCacheEntry(spec());
  const cases = [
    [spec({ mtimeMs: BASE_SPEC.mtimeMs + 10 }), 'SOURCE_MTIME_CHANGED'],
    [spec({ sizeBytes: BASE_SPEC.sizeBytes + 10 }), 'SOURCE_SIZE_CHANGED'],
    [spec({ sourcePath: '/media/clips/other.mp4' }), 'SOURCE_PATH_CHANGED'],
    [spec({ range: { startSec: 0, endSec: 6 } }), 'RANGE_CHANGED'],
    [spec({ resolutionTier: 'high' }), 'RESOLUTION_TIER_CHANGED'],
    [spec({ kind: 'waveform' }), 'KIND_CHANGED'],
  ];
  for (const [request, reason] of cases) {
    const check = checkCacheEntry({ entry, request });
    assert.equal(check.hit, false, reason);
    assert.equal(check.stale, true, reason);
    assert.equal(check.needsRegen, true, reason);
    assert.ok(check.reasons.includes(reason), `expected ${reason}, got ${check.reasons.join(',')}`);
  }

  const pending = createCacheEntry({ ...spec(), status: 'pending' });
  const pendingCheck = checkCacheEntry({ entry: pending, request: spec() });
  assert.equal(pendingCheck.hit, false);
  assert.ok(pendingCheck.reasons.includes('ENTRY_NOT_READY'));

  const mismatched = { ...createCacheEntry(spec()), key: keyOf({ mtimeMs: BASE_SPEC.mtimeMs + 1 }) };
  const mismatchCheck = checkCacheEntry({ entry: mismatched, request: spec() });
  assert.equal(mismatchCheck.hit, false);
  assert.ok(mismatchCheck.reasons.includes('CACHE_KEY_MISMATCH'));

  const invalid = checkCacheEntry({ entry: { foo: 1 }, request: spec() });
  assert.equal(invalid.hit, false);
  assert.equal(invalid.stale, true);
  assert.deepEqual(invalid.reasons, ['INVALID_CACHE_ENTRY']);
  assert.equal(invalid.issues[0].code, ISSUE_CODES.INVALID_ENTRY);

  const multi = checkCacheEntry({
    entry,
    request: spec({ mtimeMs: BASE_SPEC.mtimeMs + 1, sizeBytes: BASE_SPEC.sizeBytes + 1 }),
  });
  assert.ok(multi.reasons.includes('SOURCE_MTIME_CHANGED'));
  assert.ok(multi.reasons.includes('SOURCE_SIZE_CHANGED'));
});

test('detectCacheInvalidation separates hits, stale, misses and orphans', () => {
  const hitSpec = spec();
  const staleSpec = spec({ range: { startSec: 10, endSec: 15 } });
  const staleOldSpec = spec({ range: { startSec: 10, endSec: 15 }, mtimeMs: BASE_SPEC.mtimeMs - 100 });
  const missSpec = spec({ sourcePath: '/media/clips/new.mp4' });
  const orphanSpec = spec({ sourcePath: '/media/clips/removed.mp4' });

  const hitEntry = createCacheEntry(hitSpec);
  const staleOldEntry = createCacheEntry(staleOldSpec);
  const orphanEntry = createCacheEntry(orphanSpec);

  const result = detectCacheInvalidation({
    requests: [hitSpec, staleSpec, missSpec],
    cachedEntries: [hitEntry, staleOldEntry, orphanEntry],
  });

  assert.equal(result.ok, true);
  assert.equal(result.results.length, 3);
  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0].key, hitEntry.key);
  assert.equal(result.stale.length, 1);
  assert.equal(result.stale[0].key, createCacheKey(staleSpec));
  assert.equal(result.stale[0].matchedEntryKey, staleOldEntry.key);
  assert.ok(result.stale[0].reasons.includes('SOURCE_MTIME_CHANGED'));
  assert.equal(result.misses.length, 1);
  assert.equal(result.misses[0].key, createCacheKey(missSpec));
  assert.deepEqual(result.misses[0].reasons, ['NO_CACHE_ENTRY']);

  assert.equal(result.orphaned.length, 1);
  assert.equal(result.orphaned[0].key, orphanEntry.key);
  assert.equal(result.orphaned[0].reason, 'ORPHANED_CACHE_ENTRY');

  assert.equal(result.regenRequests.length, 2);
  assert.deepEqual(
    result.keysToRegen,
    [createCacheKey(staleSpec), createCacheKey(missSpec)],
  );
  assert.deepEqual(result.duplicateRegenKeys, []);
});

test('detectCacheInvalidation dedupes identical requests and accepts entry maps', () => {
  const request = spec();
  const entry = createCacheEntry(request);
  const cachedMap = new Map([[entry.key, entry]]);
  const hitResult = detectCacheInvalidation({
    requests: [request, request],
    cachedEntries: cachedMap,
  });
  assert.equal(hitResult.results.length, 2);
  assert.equal(hitResult.hits.length, 2);
  assert.equal(hitResult.regenRequests.length, 0);
  assert.deepEqual(hitResult.keysToRegen, []);

  const staleOld = createCacheEntry(spec({ mtimeMs: BASE_SPEC.mtimeMs - 1 }));
  const regenResult = detectCacheInvalidation({
    requests: [request, request],
    cachedEntries: { old: staleOld },
  });
  assert.equal(regenResult.regenRequests.length, 1);
  assert.equal(regenResult.duplicateRegenKeys.length, 1);
  assert.equal(regenResult.keysToRegen.length, 1);
  assert.equal(regenResult.keysToRegen[0], createCacheKey(request));
});

test('detectCacheInvalidation reports invalid requests and duplicate cached keys', () => {
  const entry = createCacheEntry(spec());
  const result = detectCacheInvalidation({
    requests: [spec(), { ...spec(), kind: 'bogus' }, spec({ range: { startSec: 3, endSec: 1 } })],
    cachedEntries: [entry, entry],
  });
  assert.equal(result.ok, false);
  assert.equal(result.results.length, 3);
  assert.equal(result.results[1].ok, false);
  assert.equal(result.results[2].ok, false);
  assert.ok(result.issues.some((issue) => issue.code === ISSUE_CODES.INVALID_REQUEST && issue.index === 1));
  assert.ok(result.issues.some((issue) => issue.code === ISSUE_CODES.DUPLICATE_CACHE_KEY));

  const badEntries = detectCacheInvalidation({
    requests: [spec()],
    cachedEntries: [{ foo: 'bar' }],
  });
  assert.equal(badEntries.ok, true);
  assert.ok(badEntries.issues.some((issue) => issue.code === ISSUE_CODES.INVALID_ENTRY));
  assert.equal(badEntries.results[0].needsRegen, true);

  const nonArray = detectCacheInvalidation({ requests: 'nope', cachedEntries: [] });
  assert.equal(nonArray.ok, false);
  assert.ok(nonArray.issues.some((issue) => issue.code === ISSUE_CODES.INVALID_REQUEST));
});

test('invalidateOnSourceChange detects modification and replacement', () => {
  const entry = createCacheEntry(spec());
  const unchanged = invalidateOnSourceChange({
    entry,
    source: { sourcePath: BASE_SPEC.sourcePath, mtimeMs: BASE_SPEC.mtimeMs, sizeBytes: BASE_SPEC.sizeBytes },
  });
  assert.equal(unchanged.invalidated, false);
  assert.deepEqual(unchanged.reasons, []);
  assert.equal(unchanged.previousKey, entry.key);
  assert.equal(unchanged.nextKey, entry.key);

  const modified = invalidateOnSourceChange({
    entry,
    source: { mtimeMs: BASE_SPEC.mtimeMs + 50 },
  });
  assert.equal(modified.invalidated, true);
  assert.deepEqual(modified.reasons, ['SOURCE_MTIME_CHANGED']);
  assert.notEqual(modified.nextKey, modified.previousKey);

  const resized = invalidateOnSourceChange({ entry, source: { sizeBytes: BASE_SPEC.sizeBytes + 1 } });
  assert.deepEqual(resized.reasons, ['SOURCE_SIZE_CHANGED']);

  const replaced = invalidateOnSourceChange({ entry, source: { sourcePath: '/media/clips/clip-b.mp4' } });
  assert.deepEqual(replaced.reasons, ['SOURCE_PATH_CHANGED']);
  assert.notEqual(replaced.nextKey, replaced.previousKey);

  const combined = invalidateOnSourceChange({
    entry,
    source: { sourcePath: '/media/clips/clip-b.mp4', mtimeMs: BASE_SPEC.mtimeMs + 1, sizeBytes: BASE_SPEC.sizeBytes + 1 },
  });
  assert.deepEqual(
    [...combined.reasons].sort(),
    ['SOURCE_MTIME_CHANGED', 'SOURCE_PATH_CHANGED', 'SOURCE_SIZE_CHANGED'],
  );
});

test('computeRangeVisibility handles overlap, boundaries and distances', () => {
  const visible = computeRangeVisibility({ startSec: 2, endSec: 4 }, { startSec: 0, endSec: 10 }, { playheadSec: 3 });
  assert.equal(visible.visible, true);
  assert.equal(visible.overlapSec, 2);
  assert.equal(visible.distanceToPlayheadSec, 0);
  assert.equal(visible.distanceToViewportSec, 0);

  const boundary = computeRangeVisibility({ startSec: 0, endSec: 2 }, { startSec: 2, endSec: 10 });
  assert.equal(boundary.visible, false);
  assert.equal(boundary.overlapSec, 0);
  assert.equal(boundary.distanceToViewportSec, 0);

  const before = computeRangeVisibility({ startSec: 0, endSec: 1 }, { startSec: 5, endSec: 10 });
  assert.equal(before.visible, false);
  assert.equal(before.distanceToViewportSec, 4);

  const after = computeRangeVisibility({ startSec: 12, endSec: 14 }, { startSec: 5, endSec: 10 });
  assert.equal(after.visible, false);
  assert.equal(after.distanceToViewportSec, 2);

  const playheadDistance = computeRangeVisibility({ startSec: 2, endSec: 4 }, { startSec: 0, endSec: 10 }, { playheadSec: 0 });
  assert.equal(playheadDistance.visible, true);
  assert.equal(playheadDistance.distanceToPlayheadSec, 2);
});

test('prioritizeRegenTasks orders visible ranges first, then playhead proximity and kind', () => {
  const tasks = [
    { key: 'offscreen-far', kind: 'thumbnail', range: { startSec: 30, endSec: 32 } },
    { key: 'offscreen-near', kind: 'thumbnail', range: { startSec: 11, endSec: 12 } },
    { key: 'visible-far', kind: 'thumbnail', range: { startSec: 8, endSec: 10 } },
    { key: 'visible-near-wave', kind: 'waveform', range: { startSec: 0, endSec: 2 } },
    { key: 'visible-near-thumb', kind: 'thumbnail', range: { startSec: 0, endSec: 2 } },
  ];
  const snapshotBefore = JSON.stringify(tasks);
  const ordered = prioritizeRegenTasks(tasks, {
    viewport: { startSec: 0, endSec: 10 },
    playheadSec: 1,
  });
  assert.deepEqual(
    ordered.map((task) => task.key),
    ['visible-near-thumb', 'visible-near-wave', 'visible-far', 'offscreen-near', 'offscreen-far'],
  );
  assert.deepEqual(ordered.map((task) => task.priority.rank), [0, 1, 2, 3, 4]);
  assert.equal(ordered[0].priority.visible, true);
  assert.equal(ordered[3].priority.visible, false);
  assert.equal(JSON.stringify(tasks), snapshotBefore, 'input tasks must not be mutated');
  assert.equal(Object.hasOwn(tasks[0], 'priority'), false);

  const reversedKinds = prioritizeRegenTasks(tasks, {
    viewport: { startSec: 0, endSec: 10 },
    playheadSec: 1,
    kindOrder: ['waveform', 'thumbnail'],
  });
  assert.equal(reversedKinds[0].key, 'visible-near-wave');

  const tieTasks = [
    { key: 'b-key', kind: 'thumbnail', range: { startSec: 1, endSec: 2 } },
    { key: 'a-key', kind: 'thumbnail', range: { startSec: 1, endSec: 2 } },
  ];
  const tied = prioritizeRegenTasks(tieTasks, { viewport: { startSec: 0, endSec: 10 } });
  assert.deepEqual(tied.map((task) => task.key), ['a-key', 'b-key']);

  assert.throws(() => prioritizeRegenTasks([{ key: 'x', kind: 'bogus', range: { startSec: 0, endSec: 1 } }]), RangeError);
  assert.throws(() => prioritizeRegenTasks('nope'), TypeError);
});

test('queue enqueue dedupes cache keys and validates requests', () => {
  let state = createRegenQueueState({ concurrency: 2, maxAttempts: 3, viewport: { startSec: 0, endSec: 10 }, playheadSec: 1 });
  const requestA = spec({ range: { startSec: 0, endSec: 2 } });
  const requestB = spec({ range: { startSec: 4, endSec: 6 } });
  const requestC = spec({ kind: 'waveform', range: { startSec: 0, endSec: 2 } });

  const first = enqueueRegenTasks(state, [requestA, requestB, requestC]);
  assert.equal(first.issues.length, 0);
  assert.equal(first.addedKeys.length, 3);
  assert.equal(first.state.tasks.length, 3);
  assert.ok(first.state.tasks.every((task) => task.state === 'queued' && task.attempts === 0));
  state = first.state;

  const duplicate = enqueueRegenTasks(state, [requestA, requestB]);
  assert.deepEqual(duplicate.addedKeys, []);
  assert.equal(duplicate.duplicateKeys.length, 2);
  assert.equal(duplicate.state.tasks.length, 3);

  const withinBatch = enqueueRegenTasks(state, [requestC, requestC]);
  assert.deepEqual(withinBatch.addedKeys, []);
  assert.equal(withinBatch.duplicateKeys.length, 2);

  const invalid = enqueueRegenTasks(state, [spec({ kind: 'bad' }), spec({ sourcePath: '/media/clips/new.mp4' })]);
  assert.equal(invalid.issues.length, 1);
  assert.equal(invalid.issues[0].code, ISSUE_CODES.INVALID_REQUEST);
  assert.equal(invalid.addedKeys.length, 1);

  const nonArray = enqueueRegenTasks(state, null);
  assert.equal(nonArray.issues[0].code, ISSUE_CODES.INVALID_REQUEST);
});

test('queue start respects concurrency and viewport priority', () => {
  let state = createRegenQueueState({ concurrency: 2, viewport: { startSec: 0, endSec: 10 }, playheadSec: 1 });
  const visibleNear = spec({ range: { startSec: 0, endSec: 2 } });
  const visibleFar = spec({ range: { startSec: 7, endSec: 9 } });
  const offscreen = spec({ range: { startSec: 20, endSec: 22 } });
  state = enqueueRegenTasks(state, [offscreen, visibleFar, visibleNear]).state;

  const started = startReadyRegenTasks(state);
  assert.deepEqual(started.startedKeys, [keyOf(visibleNear), keyOf(visibleFar)]);
  assert.deepEqual(started.startedTasks.map((task) => task.attempt), [1, 1]);
  assert.equal(started.state.tasks.filter((task) => task.state === 'running').length, 2);
  assert.equal(started.state.tasks.find((task) => task.key === keyOf(offscreen)).state, 'queued');

  const blocked = startReadyRegenTasks(started.state);
  assert.deepEqual(blocked.startedKeys, []);
  assert.equal(blocked.state.tasks.filter((task) => task.state === 'running').length, 2);

  const completed = completeRegenTask(started.state, keyOf(visibleNear));
  assert.equal(completed.issues.length, 0);
  assert.equal(completed.state.tasks.find((task) => task.key === keyOf(visibleNear)).state, 'succeeded');

  const next = startReadyRegenTasks(completed.state);
  assert.deepEqual(next.startedKeys, [keyOf(offscreen)]);
  assert.equal(next.state.tasks.find((task) => task.key === keyOf(offscreen)).attempts, 1);
});

test('queue failure, retry and exhaustion transitions', () => {
  let state = createRegenQueueState({ concurrency: 1, maxAttempts: 2, viewport: { startSec: 0, endSec: 10 } });
  state = enqueueRegenTasks(state, [spec()]).state;

  let step = startReadyRegenTasks(state);
  state = step.state;
  const key = keyOf();
  assert.equal(state.tasks[0].attempts, 1);

  const failed = failRegenTask(state, key, new Error('decoder busy'));
  assert.equal(failed.issues.length, 0);
  assert.equal(failed.canRetry, true);
  state = failed.state;
  assert.equal(state.tasks[0].state, 'failed');
  assert.deepEqual(state.tasks[0].error, { message: 'decoder busy', code: null });

  const retried = retryFailedRegenTasks(state);
  assert.deepEqual(retried.retriedKeys, [key]);
  assert.equal(retried.state.tasks[0].state, 'queued');
  assert.equal(retried.state.tasks[0].attempts, 1);
  assert.equal(retried.state.tasks[0].error, null);

  state = startReadyRegenTasks(retried.state).state;
  assert.equal(state.tasks[0].attempts, 2);
  const failedAgain = failRegenTask(state, key, { message: 'still busy', code: 'E_BUSY' });
  assert.equal(failedAgain.canRetry, false);
  state = failedAgain.state;
  assert.deepEqual(state.tasks[0].error, { message: 'still busy', code: 'E_BUSY' });

  const exhausted = retryFailedRegenTasks(state);
  assert.deepEqual(exhausted.retriedKeys, []);
  assert.deepEqual(exhausted.exhaustedKeys, [key]);
  assert.equal(exhausted.issues[0].code, ISSUE_CODES.TASK_EXHAUSTED);
  assert.equal(exhausted.state.tasks[0].state, 'failed');

  const failedStart = startReadyRegenTasks(exhausted.state);
  assert.deepEqual(failedStart.startedKeys, []);

  const notRunning = failRegenTask(exhausted.state, key, 'late');
  assert.equal(notRunning.issues[0].code, ISSUE_CODES.TASK_NOT_RUNNING);
  const unknown = completeRegenTask(exhausted.state, 'missing-key');
  assert.equal(unknown.issues[0].code, ISSUE_CODES.TASK_NOT_FOUND);
  const unknownRetry = retryFailedRegenTasks(exhausted.state, { keys: ['missing-key'] });
  assert.equal(unknownRetry.issues[0].code, ISSUE_CODES.TASK_NOT_FOUND);
  assert.deepEqual(unknownRetry.skippedKeys, []);

  // A failed task is not duplicated by enqueue unless retryFailed is requested.
  const duplicateFailed = enqueueRegenTasks(exhausted.state, [spec()]);
  assert.deepEqual(duplicateFailed.addedKeys, []);
  assert.deepEqual(duplicateFailed.duplicateKeys, [key]);
});

test('queue cancel transitions and requeue of canceled keys', () => {
  let state = createRegenQueueState({ concurrency: 1, viewport: { startSec: 0, endSec: 10 } });
  const requestA = spec({ range: { startSec: 0, endSec: 2 } });
  const requestB = spec({ range: { startSec: 2, endSec: 4 } });
  state = enqueueRegenTasks(state, [requestA, requestB]).state;
  const keyA = keyOf(requestA);
  const keyB = keyOf(requestB);

  state = startReadyRegenTasks(state).state;
  assert.equal(state.tasks.find((task) => task.key === keyA).state, 'running');

  const canceledOne = cancelRegenTask(state, keyA);
  assert.deepEqual(canceledOne.canceledKeys, [keyA]);
  assert.equal(canceledOne.state.tasks.find((task) => task.key === keyA).state, 'canceled');
  assert.equal(canceledOne.state.tasks.find((task) => task.key === keyB).state, 'queued');

  const notCancelable = cancelRegenTask(canceledOne.state, keyA);
  assert.equal(notCancelable.issues[0].code, ISSUE_CODES.TASK_NOT_CANCELABLE);

  const canceledAll = cancelRegenTasks(canceledOne.state);
  assert.deepEqual(canceledAll.canceledKeys, [keyB]);
  assert.equal(canceledAll.state.tasks.every((task) => task.state === 'canceled'), true);

  const requeued = enqueueRegenTasks(canceledAll.state, [requestA]);
  assert.deepEqual(requeued.addedKeys, []);
  assert.deepEqual(requeued.requeuedKeys, [keyA]);
  const taskA = requeued.state.tasks.find((task) => task.key === keyA);
  assert.equal(taskA.state, 'queued');
  assert.equal(taskA.attempts, 0);
  assert.equal(requeued.state.tasks.length, 2);

  const unknownCancel = cancelRegenTasks(canceledAll.state, { keys: ['missing-key'] });
  assert.equal(unknownCancel.issues[0].code, ISSUE_CODES.TASK_NOT_FOUND);
});

test('queue viewport updates and snapshot expose priority and retry info', () => {
  let state = createRegenQueueState({ concurrency: 2, maxAttempts: 1, viewport: { startSec: 0, endSec: 10 }, playheadSec: 0 });
  const near = spec({ range: { startSec: 0, endSec: 2 } });
  const far = spec({ range: { startSec: 20, endSec: 22 } });
  state = enqueueRegenTasks(state, [far, near]).state;

  let snapshot = getRegenQueueSnapshot(state);
  assert.equal(snapshot.counts.queued, 2);
  assert.equal(snapshot.counts.total, 2);
  assert.deepEqual(snapshot.queuedKeys, [keyOf(near), keyOf(far)]);

  const moved = setRegenViewport(state, { viewport: { startSec: 18, endSec: 30 }, playheadSec: 20 });
  assert.equal(moved.issues.length, 0);
  state = moved.state;
  snapshot = getRegenQueueSnapshot(state);
  assert.deepEqual(snapshot.queuedKeys, [keyOf(far), keyOf(near)]);

  const invalidViewport = setRegenViewport(state, { viewport: { startSec: 5, endSec: 1 } });
  assert.equal(invalidViewport.issues[0].code, ISSUE_CODES.INVALID_VIEWPORT);
  assert.deepEqual(invalidViewport.state.viewport, state.viewport);

  state = startReadyRegenTasks(state).state;
  state = failRegenTask(state, keyOf(far), 'decode failed').state;
  snapshot = getRegenQueueSnapshot(state);
  assert.equal(snapshot.counts.running, 1);
  assert.equal(snapshot.counts.failed, 1);
  assert.equal(snapshot.failed.length, 1);
  assert.equal(snapshot.failed[0].canRetry, false);
  assert.equal(snapshot.failed[0].error.message, 'decode failed');
});

test('state transitions are pure and do not mutate prior state', () => {
  let state = createRegenQueueState({ concurrency: 1, viewport: { startSec: 0, endSec: 10 } });
  const before = JSON.stringify(state);
  const enqueued = enqueueRegenTasks(state, [spec()]);
  assert.equal(JSON.stringify(state), before);
  assert.notEqual(enqueued.state, state);
  state = enqueued.state;

  const beforeStart = JSON.stringify(state);
  const started = startReadyRegenTasks(state);
  assert.equal(JSON.stringify(state), beforeStart);
  state = started.state;

  const beforeFail = JSON.stringify(state);
  const failed = failRegenTask(state, keyOf(), 'boom');
  assert.equal(JSON.stringify(state), beforeFail);
  assert.equal(failed.state.tasks[0].state, 'failed');
  assert.equal(state.tasks[0].state, 'running');
});

test('applyRegenAction runs a complete recipe sequence', () => {
  let state = createRegenQueueState({ concurrency: 1, viewport: { startSec: 0, endSec: 10 }, playheadSec: 1 });
  const request = spec({ range: { startSec: 0, endSec: 2 } });
  const key = keyOf(request);

  let step = applyRegenAction(state, { type: 'enqueue', requests: [request] });
  assert.equal(step.ok, true);
  assert.deepEqual(step.detail.addedKeys, [key]);
  state = step.state;

  step = applyRegenAction(state, { type: 'setViewport', viewport: { startSec: 0, endSec: 5 }, playheadSec: 2 });
  assert.equal(step.ok, true);
  assert.equal(step.state.playheadSec, 2);
  state = step.state;

  step = applyRegenAction(state, { type: 'start' });
  assert.deepEqual(step.detail.startedKeys, [key]);
  state = step.state;

  step = applyRegenAction(state, { type: 'fail', key, error: { message: 'temporary', code: 'E_TMP' } });
  assert.equal(step.detail.canRetry, true);
  state = step.state;

  step = applyRegenAction(state, { type: 'retry' });
  assert.deepEqual(step.detail.retriedKeys, [key]);
  state = step.state;

  step = applyRegenAction(state, { type: 'start' });
  state = step.state;
  step = applyRegenAction(state, { type: 'complete', key });
  assert.equal(step.detail.completedKey, key);
  state = step.state;
  assert.equal(state.tasks[0].state, 'succeeded');

  const canceled = applyRegenAction(state, { type: 'cancel', key });
  assert.equal(canceled.ok, true);
  assert.equal(canceled.issues[0].code, ISSUE_CODES.TASK_NOT_CANCELABLE);

  const unknown = applyRegenAction(state, { type: 'explode' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.issues[0].code, ISSUE_CODES.UNKNOWN_ACTION);
  const invalid = applyRegenAction(state, null);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.issues[0].code, ISSUE_CODES.INVALID_ACTION);
});

test('planCacheRegen combines invalidation, dedupe and viewport-priority queueing', () => {
  const hitRequest = spec({ range: { startSec: 0, endSec: 2 } });
  const visibleStaleRequest = spec({ range: { startSec: 1, endSec: 3 }, mtimeMs: BASE_SPEC.mtimeMs + 5 });
  const offscreenRequest = spec({ range: { startSec: 30, endSec: 32 }, kind: 'waveform' });
  const cachedEntries = [
    createCacheEntry(hitRequest),
    createCacheEntry(spec({ range: { startSec: 1, endSec: 3 } })),
  ];

  const plan = planCacheRegen({
    requests: [hitRequest, visibleStaleRequest, offscreenRequest, visibleStaleRequest],
    cachedEntries,
    viewport: { startSec: 0, endSec: 10 },
    playheadSec: 1,
    concurrency: 2,
    maxAttempts: 2,
  });

  assert.equal(plan.ok, true);
  assert.equal(plan.invalidation.hits.length, 1);
  assert.equal(plan.invalidation.regenRequests.length, 2);
  assert.deepEqual(plan.addedKeys, [keyOf(visibleStaleRequest), keyOf(offscreenRequest)]);
  assert.deepEqual(plan.queueOrder, [keyOf(visibleStaleRequest), keyOf(offscreenRequest)]);
  assert.equal(plan.state.tasks.length, 2);
  assert.equal(plan.snapshot.counts.queued, 2);
  assert.equal(plan.duplicateKeys.length, 0);

  const continued = planCacheRegen({
    requests: [visibleStaleRequest, offscreenRequest],
    cachedEntries,
    existingState: plan.state,
    viewport: { startSec: 28, endSec: 40 },
    playheadSec: 30,
  });
  assert.deepEqual(continued.addedKeys, []);
  assert.equal(continued.duplicateKeys.length, 2);
  assert.deepEqual(continued.queueOrder, [keyOf(offscreenRequest), keyOf(visibleStaleRequest)]);
  assert.equal(continued.state.tasks.length, 2);

  const invalidPlan = planCacheRegen({ requests: [spec({ kind: 'bad' })], cachedEntries: [] });
  assert.equal(invalidPlan.ok, false);
  assert.ok(invalidPlan.issues.some((issue) => issue.code === ISSUE_CODES.INVALID_REQUEST));
});

test('serializeRegenState and deserializeRegenState round-trip every task state', () => {
  let state = createRegenQueueState({
    concurrency: 1,
    maxAttempts: 2,
    viewport: { startSec: 0, endSec: 20 },
    playheadSec: 2,
  });
  const requestQueued = spec({ range: { startSec: 10, endSec: 12 } });
  const requestDone = spec({ range: { startSec: 0, endSec: 2 } });
  const requestFailed = spec({ range: { startSec: 3, endSec: 5 } });
  const requestCanceled = spec({ range: { startSec: 6, endSec: 8 } });
  state = enqueueRegenTasks(state, [requestQueued, requestDone, requestFailed, requestCanceled]).state;

  // done -> running -> succeeded
  state = startReadyRegenTasks(state).state;
  state = completeRegenTask(state, keyOf(requestDone)).state;
  // failed -> running -> failed (exhausted at maxAttempts 2 later)
  state = startReadyRegenTasks(state).state;
  state = failRegenTask(state, keyOf(requestFailed), { message: 'failed once', code: 'E1' }).state;
  // canceled
  state = cancelRegenTask(state, keyOf(requestCanceled)).state;
  // queued remains queued (concurrency 1, no running now -> will start if called)
  state = startReadyRegenTasks(state).state; // retries nothing; starts requestQueued (attempts 1)
  state = startReadyRegenTasks(state).state; // no slot while queued task running? wait: requestQueued now running; nothing else queued
  // Put queued task back to queued via retry path? Use second failure on requestQueued then retry.
  state = failRegenTask(state, keyOf(requestQueued), 'temporary').state;
  state = retryFailedRegenTasks(state, { keys: [keyOf(requestQueued)] }).state;

  assert.deepEqual(
    new Set(state.tasks.map((task) => task.state)),
    new Set(['queued', 'succeeded', 'failed', 'canceled']),
  );

  const json = serializeRegenState(state);
  const restored = deserializeRegenState(json);
  assert.deepEqual(restored, state);
  assert.equal(serializeRegenState(restored), json);

  // Restored state remains usable for transitions.
  const started = startReadyRegenTasks(restored);
  assert.deepEqual(started.startedKeys, [keyOf(requestQueued)]);
  const completed = completeRegenTask(started.state, keyOf(requestQueued));
  assert.equal(completed.issues.length, 0);
  assert.equal(completed.state.tasks.find((task) => task.key === keyOf(requestQueued)).state, 'succeeded');
});

test('deserializeRegenState rejects malformed or inconsistent state', () => {
  let state = createRegenQueueState({ concurrency: 1, maxAttempts: 2 });
  state = enqueueRegenTasks(state, [spec()]).state;
  state = startReadyRegenTasks(state).state;
  const valid = JSON.parse(serializeRegenState(state));

  assert.throws(() => deserializeRegenState(123), TypeError);
  assert.throws(() => deserializeRegenState('{not json'), SyntaxError);
  assert.throws(() => deserializeRegenState(JSON.stringify({ ...valid, version: 2 })), RangeError);
  assert.throws(() => deserializeRegenState(JSON.stringify({ ...valid, extra: true })), RangeError);
  assert.throws(() => deserializeRegenState(JSON.stringify({ ...valid, concurrency: 0 })), RangeError);
  assert.throws(() => deserializeRegenState(JSON.stringify({ ...valid, nextSeq: 1 })), RangeError);

  const wrongKey = {
    ...valid,
    tasks: [{ ...valid.tasks[0], key: keyOf({ mtimeMs: BASE_SPEC.mtimeMs + 1 }) }],
  };
  assert.throws(() => deserializeRegenState(JSON.stringify(wrongKey)), RangeError);

  const badState = {
    ...valid,
    tasks: [{ ...valid.tasks[0], state: 'paused' }],
  };
  assert.throws(() => deserializeRegenState(JSON.stringify(badState)), RangeError);

  const failedNoError = {
    ...valid,
    tasks: [{ ...valid.tasks[0], state: 'failed', error: null }],
  };
  assert.throws(() => deserializeRegenState(JSON.stringify(failedNoError)), RangeError);

  const duplicateKey = {
    ...valid,
    nextSeq: valid.nextSeq + 1,
    tasks: [
      valid.tasks[0],
      { ...valid.tasks[0], seq: valid.nextSeq, state: 'queued', attempts: 0, error: null },
    ],
  };
  assert.throws(() => deserializeRegenState(JSON.stringify(duplicateKey)), RangeError);

  const unknownTaskKey = {
    ...valid,
    tasks: [{ ...valid.tasks[0], bogus: true }],
  };
  assert.throws(() => deserializeRegenState(JSON.stringify(unknownTaskKey)), RangeError);
});
