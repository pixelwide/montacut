/**
 * MontaCut media pool usage indicator + unused cleanup guidance (pure ESM).
 *
 * DOM-free, I/O-free, platform-free. Every API returns a new frozen,
 * JSON-serializable object and never mutates its inputs. UI handlers and
 * AI/API recipe runners share the exact same judgment functions.
 *
 * States:
 *   used    - at least one timeline clip references the media id
 *   unused  - no timeline clip references the media id (file online)
 *   offline - media file is missing/offline (highest badge priority)
 *
 * `used` / `unused` flags stay accurate even when an item is offline; `state`
 * is the primary badge state (offline wins over used/unused).
 */

export const MEDIA_POOL_UNUSED_INDICATOR_VERSION = 1;

export const MEDIA_USAGE_STATES = Object.freeze({
  USED: 'used',
  UNUSED: 'unused',
  OFFLINE: 'offline',
});

export const MEDIA_USAGE_STATE_LIST = Object.freeze([
  MEDIA_USAGE_STATES.USED,
  MEDIA_USAGE_STATES.UNUSED,
  MEDIA_USAGE_STATES.OFFLINE,
]);

export const MEDIA_USAGE_BADGE_SPECS = Object.freeze({
  used: Object.freeze({
    state: 'used',
    icon: 'timeline',
    label: '사용 중',
    tone: 'active',
    priority: 2,
  }),
  unused: Object.freeze({
    state: 'unused',
    icon: 'cleanup',
    label: '미사용',
    tone: 'muted',
    priority: 1,
  }),
  offline: Object.freeze({
    state: 'offline',
    icon: 'offline',
    label: '오프라인',
    tone: 'warning',
    priority: 3,
  }),
});

export const CLEANUP_STATUSES = Object.freeze({
  READY: 'ready',
  MIXED: 'mixed',
  ALL_USED: 'all-used',
  EMPTY: 'empty',
});

export const CLEANUP_WARNING_CODES = Object.freeze({
  USED_ITEMS_EXCLUDED: 'USED_ITEMS_EXCLUDED',
  ALL_TARGETS_USED: 'ALL_TARGETS_USED',
});

export const MEDIA_POOL_WARNING_CODES = Object.freeze({
  INVALID_ITEMS_INPUT: 'INVALID_ITEMS_INPUT',
  INVALID_CLIPS_INPUT: 'INVALID_CLIPS_INPUT',
  INVALID_MEDIA_ITEM: 'INVALID_MEDIA_ITEM',
  INVALID_CLIP_ENTRY: 'INVALID_CLIP_ENTRY',
  DUPLICATE_MEDIA_ID: 'DUPLICATE_MEDIA_ID',
  MISSING_CLIP_REFERENCE: 'MISSING_CLIP_REFERENCE',
  INVALID_SELECTED_IDS: 'INVALID_SELECTED_IDS',
  UNKNOWN_SELECTED_IDS: 'UNKNOWN_SELECTED_IDS',
});

const EMPTY_ARRAY = Object.freeze([]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Canonical media id key: trimmed non-empty string or finite number as string. */
export function normalizeMediaIdKey(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function firstId(...candidates) {
  for (const candidate of candidates) {
    const key = normalizeMediaIdKey(candidate);
    if (key !== null) return key;
  }
  return null;
}

function resolveItemId(item) {
  return firstId(
    item.id,
    item.media_id,
    item.mediaId,
    item.asset_id,
    item.assetId,
  );
}

function resolveClipMediaId(clip) {
  return firstId(
    clip.asset_id,
    clip.assetId,
    clip.media_id,
    clip.mediaId,
    clip.asset,
    clip.media,
  );
}

function resolveClipId(clip) {
  return firstId(clip.clip_id, clip.clipId, clip.id);
}

function resolveClipTrackId(clip) {
  return firstId(clip.track_id, clip.trackId, clip.track);
}

/** True when a media item points at a missing/offline file. */
export function isMediaItemOffline(item) {
  if (!isPlainObject(item)) return false;
  if (item.offline === true || item.isOffline === true) return true;
  if (item.fileMissing === true || item.missing === true) return true;
  if (item.exists === false || item.fileExists === false) return true;
  if (item.online === false) return true;
  const status = typeof item.status === 'string' ? item.status.trim().toLowerCase() : '';
  if (status === 'offline' || status === 'missing') return true;
  const poolStatus =
    typeof item.pool_status === 'string' ? item.pool_status.trim().toLowerCase() : '';
  if (poolStatus === 'offline' || poolStatus === 'missing') return true;
  const availability =
    typeof item.availability === 'string' ? item.availability.trim().toLowerCase() : '';
  if (availability === 'offline' || availability === 'missing') return true;
  return false;
}

function warning(code, message, extra = {}) {
  return Object.freeze({ code, message, ...extra });
}

/**
 * Build the icon-centered badge display state for a usage entry or state string.
 * Accepts `{ state, clipCount?, trackIds? | trackCount? }` or a state string.
 */
export function buildMediaUsageBadge(input) {
  let state;
  let clipCount = 0;
  let trackCount = 0;

  if (typeof input === 'string') {
    state = input;
  } else if (isPlainObject(input)) {
    state = typeof input.state === 'string' ? input.state : null;
    if (typeof input.clipCount === 'number' && Number.isFinite(input.clipCount)) {
      clipCount = Math.max(0, Math.trunc(input.clipCount));
    }
    if (Array.isArray(input.trackIds)) {
      trackCount = input.trackIds.length;
    } else if (typeof input.trackCount === 'number' && Number.isFinite(input.trackCount)) {
      trackCount = Math.max(0, Math.trunc(input.trackCount));
    }
  } else {
    throw new TypeError('buildMediaUsageBadge: entry object or state string required');
  }

  if (!Object.prototype.hasOwnProperty.call(MEDIA_USAGE_BADGE_SPECS, state)) {
    throw new RangeError(`buildMediaUsageBadge: unknown state "${String(state)}"`);
  }

  const spec = MEDIA_USAGE_BADGE_SPECS[state];
  const usedWithCounts = clipCount > 0;
  const countLabel = usedWithCounts ? `클립 ${clipCount}개` : null;
  const trackLabel = usedWithCounts && trackCount > 0 ? `트랙 ${trackCount}개` : null;

  let ariaLabel = spec.label;
  if (state === MEDIA_USAGE_STATES.USED) {
    ariaLabel = `${spec.label}, ${countLabel}`;
    if (trackLabel) ariaLabel += `, ${trackLabel}`;
  } else if (state === MEDIA_USAGE_STATES.OFFLINE && usedWithCounts) {
    ariaLabel = `${spec.label}, ${countLabel}에서 사용 중`;
  }

  return Object.freeze({
    state: spec.state,
    icon: spec.icon,
    label: spec.label,
    tone: spec.tone,
    priority: spec.priority,
    showCount: state === MEDIA_USAGE_STATES.USED && usedWithCounts,
    clipCount,
    trackCount,
    countLabel,
    trackLabel,
    ariaLabel,
  });
}

/**
 * Aggregate timeline clip usage per media id and classify every pool item as
 * used / unused / offline, with icon badge display state.
 *
 * @param {unknown} items media pool items (`id`/`asset_id`/`media_id`, optional offline flags)
 * @param {unknown} clips timeline clips (`asset_id`/`media_id`, `track_id`, `clip_id`)
 */
export function computeMediaPoolUsage(items, clips) {
  const warnings = [];
  const invalidItemIndexes = [];
  const invalidClipIndexes = [];

  let itemList;
  if (Array.isArray(items)) {
    itemList = items;
  } else {
    itemList = [];
    if (items !== undefined && items !== null) {
      warnings.push(
        warning(
          MEDIA_POOL_WARNING_CODES.INVALID_ITEMS_INPUT,
          'items: array required; treated as empty',
        ),
      );
    }
  }

  let clipList;
  if (Array.isArray(clips)) {
    clipList = clips;
  } else {
    clipList = [];
    if (clips !== undefined && clips !== null) {
      warnings.push(
        warning(
          MEDIA_POOL_WARNING_CODES.INVALID_CLIPS_INPUT,
          'clips: array required; treated as empty',
        ),
      );
    }
  }

  // 1) Normalize media pool items. First occurrence wins on duplicate ids.
  const itemRecords = [];
  const recordById = new Map();
  const duplicateTracker = new Map();

  for (let index = 0; index < itemList.length; index += 1) {
    const raw = itemList[index];
    if (!isPlainObject(raw)) {
      invalidItemIndexes.push(index);
      continue;
    }
    const id = resolveItemId(raw);
    if (id === null) {
      invalidItemIndexes.push(index);
      continue;
    }
    if (recordById.has(id)) {
      const tracker = duplicateTracker.get(id);
      tracker.duplicateIndexes.push(index);
      tracker.count += 1;
      continue;
    }
    const record = {
      id,
      raw,
      keptIndex: index,
      offline: isMediaItemOffline(raw),
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : null,
    };
    recordById.set(id, record);
    itemRecords.push(record);
    duplicateTracker.set(id, {
      id,
      keptIndex: index,
      duplicateIndexes: [],
      count: 1,
    });
  }

  const duplicateMediaIds = [...duplicateTracker.values()]
    .filter((entry) => entry.count > 1)
    .sort((a, b) => compareStrings(a.id, b.id))
    .map((entry) =>
      Object.freeze({
        id: entry.id,
        count: entry.count,
        keptIndex: entry.keptIndex,
        duplicateIndexes: Object.freeze([...entry.duplicateIndexes]),
      }),
    );

  // 2) Aggregate clip usage per media id (only clips referencing a pool item).
  const clipAgg = new Map();
  const missingClipReferences = [];

  for (let index = 0; index < clipList.length; index += 1) {
    const clip = clipList[index];
    if (!isPlainObject(clip)) {
      invalidClipIndexes.push(index);
      continue;
    }
    const mediaId = resolveClipMediaId(clip);
    if (mediaId === null) {
      invalidClipIndexes.push(index);
      continue;
    }
    const clipId = resolveClipId(clip);
    const trackId = resolveClipTrackId(clip);

    if (!recordById.has(mediaId)) {
      missingClipReferences.push(
        Object.freeze({
          mediaId,
          clipId,
          trackId,
          clipIndex: index,
        }),
      );
      continue;
    }

    let agg = clipAgg.get(mediaId);
    if (!agg) {
      agg = { clipCount: 0, clipIds: new Set(), trackIds: new Set() };
      clipAgg.set(mediaId, agg);
    }
    agg.clipCount += 1;
    if (clipId !== null) agg.clipIds.add(clipId);
    if (trackId !== null) agg.trackIds.add(trackId);
  }

  missingClipReferences.sort(
    (a, b) =>
      compareStrings(a.mediaId, b.mediaId) ||
      compareStrings(a.clipId ?? '', b.clipId ?? '') ||
      compareStrings(a.trackId ?? '', b.trackId ?? '') ||
      a.clipIndex - b.clipIndex,
  );

  // 3) Build per-item usage entries in pool order.
  const mediaEntries = [];
  for (const record of itemRecords) {
    const agg = clipAgg.get(record.id);
    const clipCount = agg ? agg.clipCount : 0;
    const clipIds = Object.freeze(agg ? [...agg.clipIds].sort(compareStrings) : []);
    const trackIds = Object.freeze(agg ? [...agg.trackIds].sort(compareStrings) : []);
    const used = clipCount > 0;
    const state = record.offline
      ? MEDIA_USAGE_STATES.OFFLINE
      : used
        ? MEDIA_USAGE_STATES.USED
        : MEDIA_USAGE_STATES.UNUSED;

    mediaEntries.push(
      Object.freeze({
        id: record.id,
        name: record.name,
        state,
        used,
        unused: !used,
        offline: record.offline,
        clipCount,
        clipIds,
        trackIds,
        badge: buildMediaUsageBadge({ state, clipCount, trackIds }),
      }),
    );
  }

  const entriesByIdSorted = [...mediaEntries].sort((a, b) => compareStrings(a.id, b.id));
  const usageById = Object.fromEntries(entriesByIdSorted.map((entry) => [entry.id, entry]));

  const ids = Object.freeze({
    used: Object.freeze(mediaEntries.filter((entry) => entry.used).map((entry) => entry.id)),
    unused: Object.freeze(mediaEntries.filter((entry) => !entry.used).map((entry) => entry.id)),
    offline: Object.freeze(mediaEntries.filter((entry) => entry.offline).map((entry) => entry.id)),
  });

  const stateIds = Object.freeze({
    used: Object.freeze(
      mediaEntries
        .filter((entry) => entry.state === MEDIA_USAGE_STATES.USED)
        .map((entry) => entry.id),
    ),
    unused: Object.freeze(
      mediaEntries
        .filter((entry) => entry.state === MEDIA_USAGE_STATES.UNUSED)
        .map((entry) => entry.id),
    ),
    offline: Object.freeze(
      mediaEntries
        .filter((entry) => entry.state === MEDIA_USAGE_STATES.OFFLINE)
        .map((entry) => entry.id),
    ),
  });

  const missingMediaIds = Object.freeze(
    [...new Set(missingClipReferences.map((ref) => ref.mediaId))].sort(compareStrings),
  );

  const summary = Object.freeze({
    total: mediaEntries.length,
    used: ids.used.length,
    unused: ids.unused.length,
    offline: ids.offline.length,
    offlineUsed: mediaEntries.filter((entry) => entry.offline && entry.used).length,
    offlineUnused: mediaEntries.filter((entry) => entry.offline && !entry.used).length,
    referencedClipCount: mediaEntries.reduce((sum, entry) => sum + entry.clipCount, 0),
    missingClipReferenceCount: missingClipReferences.length,
  });

  // 4) Structured warnings.
  if (invalidItemIndexes.length > 0) {
    warnings.push(
      warning(
        MEDIA_POOL_WARNING_CODES.INVALID_MEDIA_ITEM,
        `invalid media item entries ignored: ${invalidItemIndexes.length}`,
        { indexes: Object.freeze([...invalidItemIndexes]) },
      ),
    );
  }
  if (invalidClipIndexes.length > 0) {
    warnings.push(
      warning(
        MEDIA_POOL_WARNING_CODES.INVALID_CLIP_ENTRY,
        `invalid clip entries ignored: ${invalidClipIndexes.length}`,
        { indexes: Object.freeze([...invalidClipIndexes]) },
      ),
    );
  }
  for (const duplicate of duplicateMediaIds) {
    warnings.push(
      warning(
        MEDIA_POOL_WARNING_CODES.DUPLICATE_MEDIA_ID,
        `duplicate media id "${duplicate.id}": kept first occurrence (${duplicate.count} total)`,
        { id: duplicate.id, count: duplicate.count },
      ),
    );
  }
  for (const mediaId of missingMediaIds) {
    const count = missingClipReferences.filter((ref) => ref.mediaId === mediaId).length;
    warnings.push(
      warning(
        MEDIA_POOL_WARNING_CODES.MISSING_CLIP_REFERENCE,
        `clips reference missing media id "${mediaId}": ${count}`,
        { id: mediaId, count },
      ),
    );
  }

  return deepFreeze({
    version: MEDIA_POOL_UNUSED_INDICATOR_VERSION,
    media: mediaEntries,
    usageById,
    ids,
    stateIds,
    summary,
    duplicateMediaIds,
    invalidItemIndexes: Object.freeze([...invalidItemIndexes]),
    invalidClipIndexes: Object.freeze([...invalidClipIndexes]),
    missingMediaIds,
    missingClipReferences,
    warnings,
  });
}

function normalizeSelectedIds(selectedIds, warnings) {
  if (selectedIds === undefined || selectedIds === null) {
    return null;
  }
  if (!Array.isArray(selectedIds)) {
    warnings.push(
      warning(
        MEDIA_POOL_WARNING_CODES.INVALID_SELECTED_IDS,
        'selectedIds: array required; defaulted to whole pool',
      ),
    );
    return null;
  }
  const out = [];
  const seen = new Set();
  let invalidCount = 0;
  for (const raw of selectedIds) {
    const id = normalizeMediaIdKey(raw);
    if (id === null) {
      invalidCount += 1;
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  if (invalidCount > 0) {
    warnings.push(
      warning(
        MEDIA_POOL_WARNING_CODES.INVALID_SELECTED_IDS,
        `invalid selected ids ignored: ${invalidCount}`,
        { count: invalidCount },
      ),
    );
  }
  return out;
}

function buildCleanupGuidance(usageResult, selectedIds) {
  const selectionWarnings = [];
  const explicitIds = normalizeSelectedIds(selectedIds, selectionWarnings);
  const targetIds = explicitIds ?? usageResult.media.map((entry) => entry.id);

  const selectableIds = [];
  const excludedUsedIds = [];
  const unknownSelectedIds = [];
  const offlineSelectableIds = [];

  for (const id of targetIds) {
    const entry = usageResult.usageById[id];
    if (!entry) {
      unknownSelectedIds.push(id);
      continue;
    }
    if (entry.used) {
      excludedUsedIds.push(id);
    } else {
      selectableIds.push(id);
      if (entry.offline) offlineSelectableIds.push(id);
    }
  }

  if (unknownSelectedIds.length > 0) {
    selectionWarnings.push(
      warning(
        MEDIA_POOL_WARNING_CODES.UNKNOWN_SELECTED_IDS,
        `selected ids not found in media pool: ${unknownSelectedIds.length}`,
        { ids: Object.freeze([...unknownSelectedIds]) },
      ),
    );
  }

  const hasSelectable = selectableIds.length > 0;
  const hasExcludedUsed = excludedUsedIds.length > 0;
  let status;
  if (hasSelectable && hasExcludedUsed) {
    status = CLEANUP_STATUSES.MIXED;
  } else if (hasSelectable) {
    status = CLEANUP_STATUSES.READY;
  } else if (hasExcludedUsed) {
    status = CLEANUP_STATUSES.ALL_USED;
  } else {
    status = CLEANUP_STATUSES.EMPTY;
  }

  const warningActive = hasExcludedUsed;
  let warningCode = null;
  let warningMessage = '';
  if (hasExcludedUsed) {
    if (hasSelectable) {
      warningCode = CLEANUP_WARNING_CODES.USED_ITEMS_EXCLUDED;
      warningMessage = `사용 중 항목 ${excludedUsedIds.length}개를 제외했습니다.`;
    } else {
      warningCode = CLEANUP_WARNING_CODES.ALL_TARGETS_USED;
      warningMessage = '선택한 항목이 모두 타임라인에서 사용 중입니다.';
    }
  }

  const cleanupWarning = Object.freeze({
    active: warningActive,
    code: warningCode,
    message: warningMessage,
    excludedCount: excludedUsedIds.length,
  });

  let notice;
  if (hasSelectable && hasExcludedUsed) {
    notice = Object.freeze({
      visible: true,
      icon: 'cleanup',
      tone: 'warning',
      label: '사용 중 항목 제외됨',
      message: `미사용 ${selectableIds.length}개 선택 가능 · 사용 중 ${excludedUsedIds.length}개 제외`,
    });
  } else if (hasSelectable) {
    notice = Object.freeze({
      visible: true,
      icon: 'cleanup',
      tone: 'info',
      label: '미사용 미디어 정리 가능',
      message: `미사용 ${selectableIds.length}개를 정리 안내에 사용할 수 있습니다.`,
    });
  } else if (hasExcludedUsed) {
    notice = Object.freeze({
      visible: true,
      icon: 'info',
      tone: 'warning',
      label: '정리할 미디어 없음',
      message: '모든 항목이 타임라인에서 사용 중입니다.',
    });
  } else {
    notice = Object.freeze({
      visible: false,
      icon: 'cleanup',
      tone: 'muted',
      label: '정리할 미디어 없음',
      message: '미디어 풀이 비어 있습니다.',
    });
  }

  const selectAllUnused = Object.freeze({
    id: 'select-all-unused',
    icon: 'check',
    label: '미사용 전체 선택',
    enabled: hasSelectable,
    count: selectableIds.length,
    ids: Object.freeze([...selectableIds]),
  });

  const cleanupAction = Object.freeze({
    id: 'show-cleanup-guidance',
    icon: 'cleanup',
    label: '미사용 정리 안내',
    enabled: hasSelectable,
    count: selectableIds.length,
    warning: warningActive,
  });

  return deepFreeze({
    version: MEDIA_POOL_UNUSED_INDICATOR_VERSION,
    mode: 'guidance-only',
    deletionPerformed: false,
    status,
    targetIds: Object.freeze([...targetIds]),
    targetCount: targetIds.length,
    selectableIds: Object.freeze([...selectableIds]),
    selectableCount: selectableIds.length,
    excludedUsedIds: Object.freeze([...excludedUsedIds]),
    excludedUsedCount: excludedUsedIds.length,
    offlineSelectableIds: Object.freeze([...offlineSelectableIds]),
    unknownSelectedIds: Object.freeze([...unknownSelectedIds]),
    canSelectAllUnused: hasSelectable,
    selectAllUnused,
    cleanupAction,
    notice,
    warning: cleanupWarning,
    summary: usageResult.summary,
    warnings: Object.freeze([...usageResult.warnings, ...selectionWarnings]),
  });
}

/**
 * Compute unused-media cleanup guidance (no deletion is performed).
 *
 * @param {{ items?: unknown, clips?: unknown, selectedIds?: unknown }} [params]
 */
export function planUnusedCleanup(params = {}) {
  const safe = isPlainObject(params) ? params : {};
  const usageResult = computeMediaPoolUsage(safe.items, safe.clips);
  return buildCleanupGuidance(usageResult, safe.selectedIds);
}

/** One-call analysis returning both usage classification and cleanup guidance. */
export function evaluateMediaPoolIndicator(params = {}) {
  const safe = isPlainObject(params) ? params : {};
  const usage = computeMediaPoolUsage(safe.items, safe.clips);
  const cleanup = buildCleanupGuidance(usage, safe.selectedIds);
  return deepFreeze({
    version: MEDIA_POOL_UNUSED_INDICATOR_VERSION,
    usage,
    cleanup,
  });
}

/**
 * AI/API recipe runner: `{ action: 'usage' | 'cleanup' | 'analyze', items, clips, selectedIds }`.
 * Also accepts `mediaItems`, `timelineClips`, `selectionIds` aliases.
 */
export function runMediaPoolIndicatorRecipe(recipe = {}) {
  if (!isPlainObject(recipe)) {
    return deepFreeze({
      ok: false,
      action: null,
      error: Object.freeze({
        code: 'INVALID_RECIPE',
        message: 'recipe object required',
      }),
      result: null,
    });
  }
  const action = recipe.action === undefined ? 'analyze' : recipe.action;
  const items = recipe.items !== undefined ? recipe.items : recipe.mediaItems;
  const clips = recipe.clips !== undefined ? recipe.clips : recipe.timelineClips;
  const selectedIds =
    recipe.selectedIds !== undefined ? recipe.selectedIds : recipe.selectionIds;

  if (action === 'usage') {
    return deepFreeze({
      ok: true,
      action,
      error: null,
      result: computeMediaPoolUsage(items, clips),
    });
  }
  if (action === 'cleanup') {
    return deepFreeze({
      ok: true,
      action,
      error: null,
      result: planUnusedCleanup({ items, clips, selectedIds }),
    });
  }
  if (action === 'analyze') {
    return deepFreeze({
      ok: true,
      action,
      error: null,
      result: evaluateMediaPoolIndicator({ items, clips, selectedIds }),
    });
  }
  return deepFreeze({
    ok: false,
    action: typeof action === 'string' ? action : String(action),
    error: Object.freeze({
      code: 'UNKNOWN_ACTION',
      message: `unknown action "${String(action)}" (expected usage|cleanup|analyze)`,
    }),
    result: null,
  });
}
