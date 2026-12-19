import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MEDIA_POOL_UNUSED_INDICATOR_VERSION,
  MEDIA_USAGE_STATES,
  MEDIA_USAGE_STATE_LIST,
  MEDIA_USAGE_BADGE_SPECS,
  CLEANUP_STATUSES,
  CLEANUP_WARNING_CODES,
  MEDIA_POOL_WARNING_CODES,
  normalizeMediaIdKey,
  isMediaItemOffline,
  buildMediaUsageBadge,
  computeMediaPoolUsage,
  planUnusedCleanup,
  evaluateMediaPoolIndicator,
  runMediaPoolIndicatorRecipe,
} from '../src/modules/media-pool-unused-indicator.mjs';

const items = () => [
  { id: 'ast_a', name: 'A.mov' },
  { id: 'ast_b', name: 'B.mov' },
  { id: 'ast_c', name: 'C.mov', offline: true },
];

const clips = () => [
  { clip_id: 'clp_1', asset_id: 'ast_a', track_id: 'trk_v1' },
  { clip_id: 'clp_2', asset_id: 'ast_a', track_id: 'trk_v2' },
  { clip_id: 'clp_3', asset_id: 'ast_a', track_id: 'trk_v1' },
];

test('constants and badge specs expose the three states with icon-centered labels', () => {
  assert.equal(MEDIA_POOL_UNUSED_INDICATOR_VERSION, 1);
  assert.deepEqual(MEDIA_USAGE_STATES, {
    USED: 'used',
    UNUSED: 'unused',
    OFFLINE: 'offline',
  });
  assert.deepEqual(MEDIA_USAGE_STATE_LIST, ['used', 'unused', 'offline']);
  assert.ok(Object.isFrozen(MEDIA_USAGE_BADGE_SPECS));
  assert.ok(Object.isFrozen(MEDIA_USAGE_BADGE_SPECS.used));
  assert.equal(MEDIA_USAGE_BADGE_SPECS.used.icon, 'timeline');
  assert.equal(MEDIA_USAGE_BADGE_SPECS.unused.icon, 'cleanup');
  assert.equal(MEDIA_USAGE_BADGE_SPECS.offline.icon, 'offline');
  assert.equal(MEDIA_USAGE_BADGE_SPECS.used.label, '사용 중');
  assert.equal(MEDIA_USAGE_BADGE_SPECS.unused.label, '미사용');
  assert.equal(MEDIA_USAGE_BADGE_SPECS.offline.label, '오프라인');
  assert.ok(MEDIA_USAGE_BADGE_SPECS.offline.priority > MEDIA_USAGE_BADGE_SPECS.used.priority);
});

test('normalizeMediaIdKey trims strings and rejects invalid ids', () => {
  assert.equal(normalizeMediaIdKey('  ast_1  '), 'ast_1');
  assert.equal(normalizeMediaIdKey(42), '42');
  assert.equal(normalizeMediaIdKey('   '), null);
  assert.equal(normalizeMediaIdKey(''), null);
  assert.equal(normalizeMediaIdKey(NaN), null);
  assert.equal(normalizeMediaIdKey(Infinity), null);
  assert.equal(normalizeMediaIdKey(null), null);
  assert.equal(normalizeMediaIdKey({}), null);
  assert.equal(normalizeMediaIdKey(true), null);
});

test('isMediaItemOffline detects explicit and DTO-style offline flags', () => {
  assert.equal(isMediaItemOffline({ id: 'a', offline: true }), true);
  assert.equal(isMediaItemOffline({ id: 'a', exists: false }), true);
  assert.equal(isMediaItemOffline({ id: 'a', fileExists: false }), true);
  assert.equal(isMediaItemOffline({ id: 'a', status: 'offline' }), true);
  assert.equal(isMediaItemOffline({ id: 'a', pool_status: 'OFFLINE' }), true);
  assert.equal(isMediaItemOffline({ id: 'a', online: false }), true);
  assert.equal(isMediaItemOffline({ id: 'a', fileMissing: true }), true);
  assert.equal(isMediaItemOffline({ id: 'a' }), false);
  assert.equal(isMediaItemOffline({ id: 'a', exists: true, offline: false }), false);
  assert.equal(isMediaItemOffline(null), false);
});

test('buildMediaUsageBadge returns frozen icon badges and validates input', () => {
  const used = buildMediaUsageBadge({
    state: 'used',
    clipCount: 3,
    trackIds: ['trk_v1', 'trk_v2'],
  });
  assert.equal(used.state, 'used');
  assert.equal(used.icon, 'timeline');
  assert.equal(used.label, '사용 중');
  assert.equal(used.tone, 'active');
  assert.equal(used.showCount, true);
  assert.equal(used.countLabel, '클립 3개');
  assert.equal(used.trackLabel, '트랙 2개');
  assert.equal(used.ariaLabel, '사용 중, 클립 3개, 트랙 2개');
  assert.ok(Object.isFrozen(used));

  const unused = buildMediaUsageBadge({ state: 'unused', clipCount: 0 });
  assert.equal(unused.icon, 'cleanup');
  assert.equal(unused.showCount, false);
  assert.equal(unused.countLabel, null);
  assert.equal(unused.ariaLabel, '미사용');

  const offline = buildMediaUsageBadge({ state: 'offline', clipCount: 1, trackIds: ['trk_v1'] });
  assert.equal(offline.icon, 'offline');
  assert.equal(offline.tone, 'warning');
  assert.equal(offline.showCount, false);
  assert.equal(offline.ariaLabel, '오프라인, 클립 1개에서 사용 중');

  assert.equal(buildMediaUsageBadge('unused').label, '미사용');
  assert.throws(() => buildMediaUsageBadge({ state: 'bogus' }), RangeError);
  assert.throws(() => buildMediaUsageBadge(42), TypeError);
});

test('computeMediaPoolUsage aggregates clip counts, clip ids, and track sets', () => {
  const result = computeMediaPoolUsage(items(), clips());

  assert.equal(result.version, 1);
  assert.equal(result.summary.total, 3);
  assert.equal(result.summary.used, 1);
  assert.equal(result.summary.unused, 2);
  assert.equal(result.summary.offline, 1);
  assert.equal(result.summary.offlineUnused, 1);
  assert.equal(result.summary.referencedClipCount, 3);

  const a = result.usageById.ast_a;
  assert.equal(a.state, 'used');
  assert.equal(a.used, true);
  assert.equal(a.unused, false);
  assert.equal(a.clipCount, 3);
  assert.deepEqual(a.clipIds, ['clp_1', 'clp_2', 'clp_3']);
  assert.deepEqual(a.trackIds, ['trk_v1', 'trk_v2']);
  assert.equal(a.badge.state, 'used');
  assert.equal(a.badge.clipCount, 3);
  assert.equal(a.badge.trackCount, 2);

  const b = result.usageById.ast_b;
  assert.equal(b.state, 'unused');
  assert.equal(b.used, false);
  assert.equal(b.clipCount, 0);
  assert.deepEqual(b.clipIds, []);
  assert.deepEqual(b.trackIds, []);
  assert.equal(b.badge.state, 'unused');

  const c = result.usageById.ast_c;
  assert.equal(c.state, 'offline');
  assert.equal(c.offline, true);
  assert.equal(c.used, false);
  assert.equal(c.unused, true);
  assert.equal(c.badge.state, 'offline');

  assert.deepEqual(result.ids.used, ['ast_a']);
  assert.deepEqual(result.ids.unused, ['ast_b', 'ast_c']);
  assert.deepEqual(result.ids.offline, ['ast_c']);
  assert.deepEqual(result.stateIds.used, ['ast_a']);
  assert.deepEqual(result.stateIds.unused, ['ast_b']);
  assert.deepEqual(result.stateIds.offline, ['ast_c']);
  assert.deepEqual(result.warnings, []);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.media[0]));
  assert.ok(Object.isFrozen(result.media[0].trackIds));
  assert.ok(Object.isFrozen(result.usageById));
});

test('offline state takes badge priority while keeping used flags and counts', () => {
  const result = computeMediaPoolUsage(
    [
      { id: 'ast_off_used', offline: true },
      { id: 'ast_off_unused', exists: false },
    ],
    [{ clip_id: 'clp_1', asset_id: 'ast_off_used', track_id: 'trk_v1' }],
  );

  const usedOffline = result.usageById.ast_off_used;
  assert.equal(usedOffline.state, 'offline');
  assert.equal(usedOffline.used, true);
  assert.equal(usedOffline.unused, false);
  assert.equal(usedOffline.clipCount, 1);
  assert.equal(usedOffline.badge.state, 'offline');
  assert.equal(usedOffline.badge.ariaLabel, '오프라인, 클립 1개에서 사용 중');

  const unusedOffline = result.usageById.ast_off_unused;
  assert.equal(unusedOffline.state, 'offline');
  assert.equal(unusedOffline.used, false);
  assert.equal(unusedOffline.unused, true);

  assert.equal(result.summary.used, 1);
  assert.equal(result.summary.unused, 1);
  assert.equal(result.summary.offline, 2);
  assert.equal(result.summary.offlineUsed, 1);
  assert.equal(result.summary.offlineUnused, 1);
});

test('accepts DTO-style asset_id/media_id fields and ignores malformed entries', () => {
  const result = computeMediaPoolUsage(
    [
      { asset_id: 'ast_a', rel_path: 'a.mov' },
      { media_id: 7, name: 'numeric' },
      null,
      { name: 'missing id' },
      { id: '   ' },
      'not-an-object',
    ],
    [
      { clip_id: 'clp_1', assetId: 'ast_a', trackId: 'trk_v1' },
      { clipId: 'clp_2', mediaId: '7', track: 'trk_a1' },
      null,
      { clip_id: 'clp_bad' },
    ],
  );

  assert.equal(result.media.length, 2);
  assert.equal(result.usageById.ast_a.clipCount, 1);
  assert.equal(result.usageById['7'].clipCount, 1);
  assert.deepEqual(result.usageById['7'].trackIds, ['trk_a1']);
  assert.deepEqual(result.invalidItemIndexes, [2, 3, 4, 5]);
  assert.deepEqual(result.invalidClipIndexes, [2, 3]);
  assert.ok(
    result.warnings.some((w) => w.code === MEDIA_POOL_WARNING_CODES.INVALID_MEDIA_ITEM),
  );
  assert.ok(
    result.warnings.some((w) => w.code === MEDIA_POOL_WARNING_CODES.INVALID_CLIP_ENTRY),
  );
});

test('duplicate media ids keep the first occurrence and report duplicates', () => {
  const result = computeMediaPoolUsage(
    [
      { id: 'ast_a', name: 'first' },
      { id: 'ast_a', name: 'second', offline: true },
      { id: 'ast_b' },
      { id: 'ast_b' },
      { id: 'ast_b' },
    ],
    [{ clip_id: 'clp_1', asset_id: 'ast_a', track_id: 'trk_v1' }],
  );

  assert.equal(result.media.length, 2);
  assert.equal(result.usageById.ast_a.name, 'first');
  assert.equal(result.usageById.ast_a.offline, false);
  assert.equal(result.usageById.ast_a.state, 'used');
  assert.deepEqual(result.duplicateMediaIds, [
    { id: 'ast_a', count: 2, keptIndex: 0, duplicateIndexes: [1] },
    { id: 'ast_b', count: 3, keptIndex: 2, duplicateIndexes: [3, 4] },
  ]);
  const dupWarnings = result.warnings.filter(
    (w) => w.code === MEDIA_POOL_WARNING_CODES.DUPLICATE_MEDIA_ID,
  );
  assert.equal(dupWarnings.length, 2);
  assert.equal(dupWarnings[0].id, 'ast_a');
  assert.equal(dupWarnings[1].count, 3);
});

test('clips referencing missing media ids are reported without creating items', () => {
  const result = computeMediaPoolUsage(
    [{ id: 'ast_a' }],
    [
      { clip_id: 'clp_1', asset_id: 'ast_missing', track_id: 'trk_v1' },
      { clip_id: 'clp_2', asset_id: 'ast_missing', track_id: 'trk_v2' },
      { clip_id: 'clp_3', asset_id: 'ast_a', track_id: 'trk_v1' },
    ],
  );

  assert.equal(result.media.length, 1);
  assert.deepEqual(result.missingMediaIds, ['ast_missing']);
  assert.equal(result.missingClipReferences.length, 2);
  assert.deepEqual(result.missingClipReferences[0], {
    mediaId: 'ast_missing',
    clipId: 'clp_1',
    trackId: 'trk_v1',
    clipIndex: 0,
  });
  assert.equal(result.summary.missingClipReferenceCount, 2);
  assert.ok(
    result.warnings.some(
      (w) => w.code === MEDIA_POOL_WARNING_CODES.MISSING_CLIP_REFERENCE && w.id === 'ast_missing',
    ),
  );
  assert.equal(result.usageById.ast_missing, undefined);
});

test('invalid top-level items/clips inputs are defended as empty with warnings', () => {
  const bad = computeMediaPoolUsage('nope', { length: 1 });
  assert.equal(bad.media.length, 0);
  assert.equal(bad.summary.total, 0);
  assert.deepEqual(
    bad.warnings.map((w) => w.code),
    [
      MEDIA_POOL_WARNING_CODES.INVALID_ITEMS_INPUT,
      MEDIA_POOL_WARNING_CODES.INVALID_CLIPS_INPUT,
    ],
  );

  const absent = computeMediaPoolUsage(undefined, null);
  assert.equal(absent.media.length, 0);
  assert.deepEqual(absent.warnings, []);
});

test('inputs are never mutated and results are JSON-serializable', () => {
  const pool = items();
  const timeline = clips();
  const poolSnapshot = JSON.parse(JSON.stringify(pool));
  const clipSnapshot = JSON.parse(JSON.stringify(timeline));

  const result = evaluateMediaPoolIndicator({
    items: pool,
    clips: timeline,
    selectedIds: ['ast_a', 'ast_b'],
  });

  assert.deepEqual(pool, poolSnapshot);
  assert.deepEqual(timeline, clipSnapshot);
  const roundTrip = JSON.parse(JSON.stringify(result));
  assert.deepEqual(roundTrip.usage.summary, result.usage.summary);
  assert.equal(roundTrip.cleanup.status, result.cleanup.status);
  assert.ok(Object.isFrozen(result.cleanup.notice));
});

test('planUnusedCleanup ready: all unused items selectable, no deletion performed', () => {
  const cleanup = planUnusedCleanup({
    items: [
      { id: 'ast_a' },
      { id: 'ast_b', offline: true },
      { id: 'ast_c' },
    ],
    clips: [],
  });

  assert.equal(cleanup.mode, 'guidance-only');
  assert.equal(cleanup.deletionPerformed, false);
  assert.equal(cleanup.status, CLEANUP_STATUSES.READY);
  assert.deepEqual(cleanup.selectableIds, ['ast_a', 'ast_b', 'ast_c']);
  assert.deepEqual(cleanup.offlineSelectableIds, ['ast_b']);
  assert.deepEqual(cleanup.excludedUsedIds, []);
  assert.equal(cleanup.canSelectAllUnused, true);
  assert.equal(cleanup.selectAllUnused.enabled, true);
  assert.equal(cleanup.selectAllUnused.count, 3);
  assert.deepEqual(cleanup.selectAllUnused.ids, ['ast_a', 'ast_b', 'ast_c']);
  assert.equal(cleanup.selectAllUnused.icon, 'check');
  assert.equal(cleanup.cleanupAction.enabled, true);
  assert.equal(cleanup.cleanupAction.icon, 'cleanup');
  assert.equal(cleanup.warning.active, false);
  assert.equal(cleanup.warning.code, null);
  assert.equal(cleanup.notice.tone, 'info');
  assert.equal(cleanup.notice.visible, true);
});

test('planUnusedCleanup mixed: used items are excluded with a warning state', () => {
  const cleanup = planUnusedCleanup({
    items: items(),
    clips: clips(),
    selectedIds: ['ast_a', 'ast_b', 'ast_b', 'ast_c'],
  });

  assert.equal(cleanup.status, CLEANUP_STATUSES.MIXED);
  assert.deepEqual(cleanup.targetIds, ['ast_a', 'ast_b', 'ast_c']);
  assert.deepEqual(cleanup.selectableIds, ['ast_b', 'ast_c']);
  assert.deepEqual(cleanup.excludedUsedIds, ['ast_a']);
  assert.equal(cleanup.selectableCount, 2);
  assert.equal(cleanup.excludedUsedCount, 1);
  assert.equal(cleanup.canSelectAllUnused, true);
  assert.deepEqual(cleanup.selectAllUnused.ids, ['ast_b', 'ast_c']);
  assert.equal(cleanup.warning.active, true);
  assert.equal(cleanup.warning.code, CLEANUP_WARNING_CODES.USED_ITEMS_EXCLUDED);
  assert.equal(cleanup.warning.message, '사용 중 항목 1개를 제외했습니다.');
  assert.equal(cleanup.warning.excludedCount, 1);
  assert.equal(cleanup.notice.tone, 'warning');
  assert.equal(cleanup.notice.label, '사용 중 항목 제외됨');
  assert.equal(cleanup.cleanupAction.warning, true);
  assert.equal(cleanup.deletionPerformed, false);
});

test('planUnusedCleanup all-used and empty states disable selection actions', () => {
  const allUsed = planUnusedCleanup({
    items: [{ id: 'ast_a' }],
    clips: [{ clip_id: 'clp_1', asset_id: 'ast_a', track_id: 'trk_v1' }],
  });
  assert.equal(allUsed.status, CLEANUP_STATUSES.ALL_USED);
  assert.deepEqual(allUsed.selectableIds, []);
  assert.deepEqual(allUsed.excludedUsedIds, ['ast_a']);
  assert.equal(allUsed.canSelectAllUnused, false);
  assert.equal(allUsed.selectAllUnused.enabled, false);
  assert.equal(allUsed.cleanupAction.enabled, false);
  assert.equal(allUsed.warning.active, true);
  assert.equal(allUsed.warning.code, CLEANUP_WARNING_CODES.ALL_TARGETS_USED);
  assert.equal(allUsed.notice.tone, 'warning');

  const empty = planUnusedCleanup({ items: [], clips: [] });
  assert.equal(empty.status, CLEANUP_STATUSES.EMPTY);
  assert.equal(empty.targetCount, 0);
  assert.equal(empty.canSelectAllUnused, false);
  assert.equal(empty.warning.active, false);
  assert.equal(empty.notice.visible, false);
  assert.equal(empty.notice.tone, 'muted');
});

test('planUnusedCleanup handles unknown/invalid selection input defensively', () => {
  const unknown = planUnusedCleanup({
    items: [{ id: 'ast_a' }, { id: 'ast_b' }],
    clips: [],
    selectedIds: ['ast_a', 'ghost', '', null, 'ghost'],
  });
  assert.deepEqual(unknown.selectableIds, ['ast_a']);
  assert.deepEqual(unknown.unknownSelectedIds, ['ghost']);
  assert.equal(unknown.status, CLEANUP_STATUSES.READY);
  assert.ok(unknown.warnings.some((w) => w.code === MEDIA_POOL_WARNING_CODES.INVALID_SELECTED_IDS));
  assert.ok(unknown.warnings.some((w) => w.code === MEDIA_POOL_WARNING_CODES.UNKNOWN_SELECTED_IDS));

  const badSelection = planUnusedCleanup({
    items: [{ id: 'ast_a' }],
    clips: [],
    selectedIds: 'ast_a',
  });
  // Invalid selection type falls back to the whole pool.
  assert.deepEqual(badSelection.targetIds, ['ast_a']);
  assert.deepEqual(badSelection.selectableIds, ['ast_a']);
  assert.ok(
    badSelection.warnings.some((w) => w.code === MEDIA_POOL_WARNING_CODES.INVALID_SELECTED_IDS),
  );
});

test('evaluateMediaPoolIndicator shares one judgment between usage and cleanup', () => {
  const result = evaluateMediaPoolIndicator({
    items: items(),
    clips: clips(),
    selectedIds: ['ast_a', 'ast_c'],
  });

  assert.equal(result.version, 1);
  assert.equal(result.usage.summary.used, 1);
  assert.equal(result.cleanup.status, CLEANUP_STATUSES.MIXED);
  assert.deepEqual(result.cleanup.selectableIds, ['ast_c']);
  assert.deepEqual(result.cleanup.excludedUsedIds, ['ast_a']);
  assert.equal(result.cleanup.summary.used, result.usage.summary.used);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.usage));
  assert.ok(Object.isFrozen(result.cleanup));
});

test('runMediaPoolIndicatorRecipe dispatches actions, aliases, and defends bad recipes', () => {
  const usageRecipe = runMediaPoolIndicatorRecipe({
    action: 'usage',
    items: items(),
    clips: clips(),
  });
  assert.equal(usageRecipe.ok, true);
  assert.equal(usageRecipe.action, 'usage');
  assert.equal(usageRecipe.result.summary.used, 1);

  const cleanupRecipe = runMediaPoolIndicatorRecipe({
    action: 'cleanup',
    mediaItems: items(),
    timelineClips: clips(),
    selectionIds: ['ast_a', 'ast_b'],
  });
  assert.equal(cleanupRecipe.ok, true);
  assert.equal(cleanupRecipe.result.status, CLEANUP_STATUSES.MIXED);
  assert.deepEqual(cleanupRecipe.result.selectableIds, ['ast_b']);

  const analyzeRecipe = runMediaPoolIndicatorRecipe({
    items: items(),
    clips: clips(),
  });
  assert.equal(analyzeRecipe.ok, true);
  assert.equal(analyzeRecipe.action, 'analyze');
  assert.ok(analyzeRecipe.result.usage);
  assert.ok(analyzeRecipe.result.cleanup);

  const unknown = runMediaPoolIndicatorRecipe({ action: 'deleteEverything' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'UNKNOWN_ACTION');
  assert.equal(unknown.result, null);

  const invalid = runMediaPoolIndicatorRecipe(null);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, 'INVALID_RECIPE');
});
