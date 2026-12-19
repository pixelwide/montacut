// MontaCut clip color-label batch pure module.
// No DOM, no I/O, no platform APIs. Inputs are never mutated; every result is a
// fresh object. The same batch judgment is shared by the UI actions, undo
// snapshots and the AI/API recipe runner.
//
// Design notes:
// - Labels are fixed palette keys (red/orange/yellow/green/blue/purple/gray)
//   with a display name and hex color for the small color dot in the UI.
// - Batch assignment/clearing separates per-clip failures (missing clip,
//   inactive clip, locked track, locked clip) from structural blocks.
// - Locked-track clips are rejected with LOCKED_TRACK while other selected
//   clips still apply (status 'partial').
// - Snapshots only store previous labels and are JSON-serializable for undo.

export const CLIP_COLOR_LABEL_BATCH_VERSION = 1;

export const CLIP_COLOR_LABEL_PALETTE = Object.freeze([
  Object.freeze({ key: 'red', name: '빨강', color: '#ef4444', order: 0 }),
  Object.freeze({ key: 'orange', name: '주황', color: '#f97316', order: 1 }),
  Object.freeze({ key: 'yellow', name: '노랑', color: '#eab308', order: 2 }),
  Object.freeze({ key: 'green', name: '초록', color: '#22c55e', order: 3 }),
  Object.freeze({ key: 'blue', name: '파랑', color: '#3b82f6', order: 4 }),
  Object.freeze({ key: 'purple', name: '보라', color: '#a855f7', order: 5 }),
  Object.freeze({ key: 'gray', name: '회색', color: '#6b7280', order: 6 }),
]);

export const CLIP_COLOR_LABEL_KEYS = Object.freeze(
  CLIP_COLOR_LABEL_PALETTE.map((entry) => entry.key),
);

export const CLIP_COLOR_LABEL_NAMES = Object.freeze(
  Object.fromEntries(CLIP_COLOR_LABEL_PALETTE.map((entry) => [entry.key, entry.name])),
);

export const CLIP_COLOR_LABEL_COLORS = Object.freeze(
  Object.fromEntries(CLIP_COLOR_LABEL_PALETTE.map((entry) => [entry.key, entry.color])),
);

// Icon-first UI hints: tiny color dot on the clip + right-click context menu.
export const CLIP_COLOR_LABEL_UI_HINTS = Object.freeze({
  presentation: 'color-dot',
  dotShape: 'circle',
  menu: 'context',
  clearAction: 'clear',
  clearIcon: 'label-off',
  batchPreviewIcon: 'color-dot',
});

export const CLIP_COLOR_LABEL_FAILURE_REASONS = Object.freeze({
  CLIP_NOT_FOUND: 'CLIP_NOT_FOUND',
  INACTIVE_CLIP: 'INACTIVE_CLIP',
  LOCKED_TRACK: 'LOCKED_TRACK',
  LOCKED_CLIP: 'LOCKED_CLIP',
});

export const CLIP_COLOR_LABEL_FAILURE_MESSAGES = Object.freeze({
  CLIP_NOT_FOUND: '클립을 찾을 수 없음',
  INACTIVE_CLIP: '비활성 클립',
  LOCKED_TRACK: '잠긴 트랙',
  LOCKED_CLIP: '잠긴 클립',
});

export const CLIP_COLOR_LABEL_BLOCK_REASONS = Object.freeze({
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_STATE: 'INVALID_STATE',
  INVALID_CLIPS: 'INVALID_CLIPS',
  INVALID_TRACKS: 'INVALID_TRACKS',
  INVALID_SELECTION: 'INVALID_SELECTION',
  INVALID_LABEL: 'INVALID_LABEL',
  INVALID_SNAPSHOT: 'INVALID_SNAPSHOT',
  INVALID_FILTER: 'INVALID_FILTER',
  INVALID_RECIPE: 'INVALID_RECIPE',
  UNKNOWN_COMMAND: 'UNKNOWN_COMMAND',
  NOTHING_TO_UNDO: 'NOTHING_TO_UNDO',
});

export const CLIP_COLOR_LABEL_FILTER_MODES = Object.freeze([
  'all',
  'include',
  'exclude',
  'unlabeled',
  'labeled',
]);

export class ClipColorLabelBatchError extends Error {
  constructor(code, message, details) {
    super(message || code);
    this.name = 'ClipColorLabelBatchError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

const PALETTE_BY_KEY = new Map(CLIP_COLOR_LABEL_PALETTE.map((entry) => [entry.key, entry]));

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidClipId(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function fail(code, message, details) {
  throw new ClipColorLabelBatchError(code, message, details);
}

export function isValidClipColorLabelKey(key) {
  return typeof key === 'string' && PALETTE_BY_KEY.has(key);
}

export function getClipColorLabelPaletteEntry(key) {
  return PALETTE_BY_KEY.get(key) ?? null;
}

function validateState(state) {
  if (state === undefined || state === null) {
    return { version: CLIP_COLOR_LABEL_BATCH_VERSION, assignments: {} };
  }
  if (!isPlainObject(state)) {
    fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE, 'state must be an object');
  }
  if (state.version !== undefined && state.version !== CLIP_COLOR_LABEL_BATCH_VERSION) {
    fail(
      CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE,
      `unsupported state version: ${String(state.version)}`,
    );
  }
  const source = state.assignments === undefined ? {} : state.assignments;
  if (!isPlainObject(source)) {
    fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE, 'state.assignments must be an object');
  }
  const assignments = {};
  for (const [clipId, labelKey] of Object.entries(source)) {
    if (!isValidClipId(clipId)) {
      fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE, 'clip id must be a non-empty string');
    }
    if (!isValidClipColorLabelKey(labelKey)) {
      fail(
        CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE,
        `unknown label key in state: ${String(labelKey)}`,
      );
    }
    assignments[clipId] = labelKey;
  }
  return { version: CLIP_COLOR_LABEL_BATCH_VERSION, assignments };
}

export function createClipColorLabelState(input = {}) {
  if (!isPlainObject(input)) {
    fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE, 'state input must be an object');
  }
  if (input.version !== undefined && input.version !== CLIP_COLOR_LABEL_BATCH_VERSION) {
    fail(
      CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE,
      `unsupported state version: ${String(input.version)}`,
    );
  }
  const assignments = input.assignments === undefined ? {} : input.assignments;
  if (!isPlainObject(assignments)) {
    fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE, 'assignments must be an object');
  }
  return validateState({ version: CLIP_COLOR_LABEL_BATCH_VERSION, assignments });
}

export function getClipColorLabel(state, clipId) {
  const base = validateState(state);
  if (!isValidClipId(clipId)) return null;
  return Object.prototype.hasOwnProperty.call(base.assignments, clipId)
    ? base.assignments[clipId]
    : null;
}

export function getClipColorLabelMeta(state, clipId) {
  const key = getClipColorLabel(state, clipId);
  return key === null ? null : getClipColorLabelPaletteEntry(key);
}

function normalizeSelection(request) {
  if (!isPlainObject(request)) {
    fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_INPUT, 'request must be an object');
  }
  const raw = request.clipIds !== undefined ? request.clipIds : request.selectedClipIds;
  if (raw === undefined || raw === null) {
    return { clipIds: [], duplicates: [] };
  }
  if (!Array.isArray(raw)) {
    fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SELECTION, 'clipIds must be an array');
  }
  const seen = new Set();
  const duplicateSet = new Set();
  const clipIds = [];
  const duplicates = [];
  for (const id of raw) {
    if (!isValidClipId(id)) {
      fail(
        CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SELECTION,
        'clipIds must contain non-empty strings',
      );
    }
    if (seen.has(id)) {
      if (!duplicateSet.has(id)) {
        duplicateSet.add(id);
        duplicates.push(id);
      }
      continue;
    }
    seen.add(id);
    clipIds.push(id);
  }
  return { clipIds, duplicates };
}

function normalizeContext(request) {
  const clipMap = new Map();
  let hasClipList = false;
  if (request.clips !== undefined && request.clips !== null) {
    if (!Array.isArray(request.clips)) {
      fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_CLIPS, 'clips must be an array');
    }
    hasClipList = true;
    for (const clip of request.clips) {
      if (!isPlainObject(clip)) {
        fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_CLIPS, 'each clip must be an object');
      }
      const id = clip.id !== undefined ? clip.id : clip.clipId;
      if (!isValidClipId(id)) {
        fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_CLIPS, 'clip id must be a non-empty string');
      }
      if (clipMap.has(id)) {
        fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_CLIPS, `duplicate clip id: ${id}`);
      }
      const trackId = clip.trackId !== undefined ? clip.trackId : clip.track_id;
      if (trackId !== undefined && trackId !== null && !isValidClipId(trackId)) {
        fail(
          CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_CLIPS,
          `clip trackId must be a non-empty string: ${id}`,
        );
      }
      clipMap.set(id, {
        id,
        trackId: trackId ?? null,
        locked: clip.locked === true,
        inactive: clip.active === false || clip.enabled === false,
        trackLocked: clip.trackLocked === true,
      });
    }
  }

  const lockedTrackIds = new Set();
  if (request.tracks !== undefined && request.tracks !== null) {
    if (!Array.isArray(request.tracks)) {
      fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_TRACKS, 'tracks must be an array');
    }
    const seenTracks = new Set();
    for (const track of request.tracks) {
      if (!isPlainObject(track)) {
        fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_TRACKS, 'each track must be an object');
      }
      const id =
        track.id !== undefined ? track.id : track.trackId !== undefined ? track.trackId : track.track_id;
      if (!isValidClipId(id)) {
        fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_TRACKS, 'track id must be a non-empty string');
      }
      if (seenTracks.has(id)) {
        fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_TRACKS, `duplicate track id: ${id}`);
      }
      seenTracks.add(id);
      if (track.locked === true) lockedTrackIds.add(id);
    }
  }
  if (request.lockedTrackIds !== undefined && request.lockedTrackIds !== null) {
    if (!Array.isArray(request.lockedTrackIds)) {
      fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_TRACKS, 'lockedTrackIds must be an array');
    }
    for (const id of request.lockedTrackIds) {
      if (!isValidClipId(id)) {
        fail(
          CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_TRACKS,
          'lockedTrackIds must contain non-empty strings',
        );
      }
      lockedTrackIds.add(id);
    }
  }

  return { clipMap: hasClipList ? clipMap : null, lockedTrackIds };
}

function resolveClipFailure(clipId, context) {
  if (!context.clipMap) return null;
  const clip = context.clipMap.get(clipId);
  if (!clip) return CLIP_COLOR_LABEL_FAILURE_REASONS.CLIP_NOT_FOUND;
  if (clip.inactive) return CLIP_COLOR_LABEL_FAILURE_REASONS.INACTIVE_CLIP;
  if (clip.trackLocked || (clip.trackId !== null && context.lockedTrackIds.has(clip.trackId))) {
    return CLIP_COLOR_LABEL_FAILURE_REASONS.LOCKED_TRACK;
  }
  if (clip.locked) return CLIP_COLOR_LABEL_FAILURE_REASONS.LOCKED_CLIP;
  return null;
}

function emptyBatchResult(action, labelKey, state, blocked) {
  return {
    ok: false,
    status: 'blocked',
    action,
    labelKey,
    blocked,
    state,
    snapshot: { version: CLIP_COLOR_LABEL_BATCH_VERSION, entries: [] },
    changes: [],
    results: [],
    failed: [],
    unchanged: [],
    duplicates: [],
    summary: { requested: 0, changed: 0, unchanged: 0, failed: 0 },
  };
}

function executeBatch(stateInput, request, action) {
  const fallbackLabelKey =
    action === 'clear'
      ? null
      : isPlainObject(request) && typeof request.labelKey === 'string'
        ? request.labelKey
        : null;
  let base;
  try {
    base = validateState(stateInput);
  } catch (error) {
    const code =
      error instanceof ClipColorLabelBatchError
        ? error.code
        : CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE;
    return emptyBatchResult(action, fallbackLabelKey, { version: 1, assignments: {} }, {
      code,
      message: error.message,
    });
  }

  try {
    const selection = normalizeSelection(request);
    const context = normalizeContext(request);
    let labelKey = null;
    if (action === 'assign') {
      if (!isValidClipColorLabelKey(request.labelKey)) {
        fail(
          CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_LABEL,
          `unknown label key: ${String(request.labelKey)}`,
        );
      }
      labelKey = request.labelKey;
    }

    const assignments = { ...base.assignments };
    const changes = [];
    const results = [];
    const failed = [];
    const unchanged = [];

    for (const clipId of selection.clipIds) {
      const before = Object.prototype.hasOwnProperty.call(base.assignments, clipId)
        ? base.assignments[clipId]
        : null;
      const reason = resolveClipFailure(clipId, context);
      if (reason !== null) {
        failed.push({ clipId, reason });
        results.push({ clipId, ok: false, status: 'failed', reason, before, after: labelKey });
        continue;
      }
      if (before === labelKey) {
        unchanged.push(clipId);
        results.push({ clipId, ok: true, status: 'unchanged', before, after: labelKey });
        continue;
      }
      if (labelKey === null) delete assignments[clipId];
      else assignments[clipId] = labelKey;
      changes.push({ clipId, before, after: labelKey });
      results.push({ clipId, ok: true, status: 'applied', before, after: labelKey });
    }

    const nextState = { version: CLIP_COLOR_LABEL_BATCH_VERSION, assignments };
    const snapshot = {
      version: CLIP_COLOR_LABEL_BATCH_VERSION,
      entries: changes.map((change) => ({ clipId: change.clipId, before: change.before })),
    };
    let status;
    if (changes.length > 0) {
      status = failed.length > 0 ? 'partial' : 'applied';
    } else {
      status = failed.length > 0 ? 'failed' : 'noop';
    }
    return {
      ok: status !== 'failed',
      status,
      action,
      labelKey,
      state: nextState,
      snapshot,
      changes,
      results,
      failed,
      unchanged,
      duplicates: selection.duplicates,
      summary: {
        requested: selection.clipIds.length,
        changed: changes.length,
        unchanged: unchanged.length,
        failed: failed.length,
      },
    };
  } catch (error) {
    const code =
      error instanceof ClipColorLabelBatchError
        ? error.code
        : CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_INPUT;
    return emptyBatchResult(action, fallbackLabelKey, base, { code, message: error.message });
  }
}

export function applyClipColorLabelBatch(state, request = {}) {
  return executeBatch(state, request, 'assign');
}

export function clearClipColorLabelBatch(state, request = {}) {
  return executeBatch(state, request, 'clear');
}

export function assignClipColorLabel(state, clipId, labelKey, options = {}) {
  const request = isPlainObject(options) ? { ...options } : {};
  request.clipIds = [clipId];
  request.labelKey = labelKey;
  return applyClipColorLabelBatch(state, request);
}

export function clearClipColorLabel(state, clipId, options = {}) {
  const request = isPlainObject(options) ? { ...options } : {};
  request.clipIds = [clipId];
  return clearClipColorLabelBatch(state, request);
}

export function createClipColorLabelSnapshot(stateInput, clipIds) {
  const base = validateState(stateInput);
  let ids;
  if (clipIds === undefined || clipIds === null) {
    ids = Object.keys(base.assignments);
  } else {
    if (!Array.isArray(clipIds)) {
      fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SELECTION, 'clipIds must be an array');
    }
    const seen = new Set();
    ids = [];
    for (const id of clipIds) {
      if (!isValidClipId(id)) {
        fail(
          CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SELECTION,
          'clipIds must contain non-empty strings',
        );
      }
      if (seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return {
    version: CLIP_COLOR_LABEL_BATCH_VERSION,
    entries: ids.map((clipId) => ({
      clipId,
      before: Object.prototype.hasOwnProperty.call(base.assignments, clipId)
        ? base.assignments[clipId]
        : null,
    })),
  };
}

export function restoreClipColorLabelSnapshot(stateInput, snapshot) {
  let base;
  try {
    base = validateState(stateInput);
  } catch (error) {
    return {
      ok: false,
      status: 'blocked',
      blocked: {
        code: error instanceof ClipColorLabelBatchError ? error.code : 'INVALID_STATE',
        message: error.message,
      },
      state: { version: CLIP_COLOR_LABEL_BATCH_VERSION, assignments: {} },
      restored: [],
      unchanged: [],
    };
  }

  try {
    if (!isPlainObject(snapshot)) {
      fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SNAPSHOT, 'snapshot must be an object');
    }
    if (snapshot.version !== CLIP_COLOR_LABEL_BATCH_VERSION) {
      fail(
        CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SNAPSHOT,
        `unsupported snapshot version: ${String(snapshot.version)}`,
      );
    }
    if (!Array.isArray(snapshot.entries)) {
      fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SNAPSHOT, 'snapshot.entries must be an array');
    }
    const seen = new Set();
    const entries = [];
    for (const entry of snapshot.entries) {
      if (!isPlainObject(entry)) {
        fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SNAPSHOT, 'snapshot entry must be an object');
      }
      const clipId = entry.clipId;
      if (!isValidClipId(clipId)) {
        fail(
          CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SNAPSHOT,
          'snapshot clipId must be a non-empty string',
        );
      }
      if (seen.has(clipId)) {
        fail(
          CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SNAPSHOT,
          `duplicate snapshot clip id: ${clipId}`,
        );
      }
      seen.add(clipId);
      const before = entry.before === undefined ? null : entry.before;
      if (before !== null && !isValidClipColorLabelKey(before)) {
        fail(
          CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SNAPSHOT,
          `unknown snapshot label key: ${String(before)}`,
        );
      }
      entries.push({ clipId, before });
    }

    const assignments = { ...base.assignments };
    const restored = [];
    const unchanged = [];
    for (const { clipId, before } of entries) {
      const from = Object.prototype.hasOwnProperty.call(assignments, clipId)
        ? assignments[clipId]
        : null;
      if (from === before) {
        unchanged.push(clipId);
        continue;
      }
      if (before === null) delete assignments[clipId];
      else assignments[clipId] = before;
      restored.push({ clipId, from, to: before });
    }
    return {
      ok: true,
      status: restored.length > 0 ? 'restored' : 'noop',
      state: { version: CLIP_COLOR_LABEL_BATCH_VERSION, assignments },
      restored,
      unchanged,
    };
  } catch (error) {
    return {
      ok: false,
      status: 'blocked',
      blocked: {
        code:
          error instanceof ClipColorLabelBatchError
            ? error.code
            : CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SNAPSHOT,
        message: error.message,
      },
      state: base,
      restored: [],
      unchanged: [],
    };
  }
}

export function undoClipColorLabel(state, snapshot) {
  return restoreClipColorLabelSnapshot(state, snapshot);
}

function normalizeClipIdList(clipIds) {
  if (clipIds === undefined || clipIds === null) return [];
  if (!Array.isArray(clipIds)) {
    fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SELECTION, 'clipIds must be an array');
  }
  const seen = new Set();
  const ids = [];
  for (const id of clipIds) {
    if (!isValidClipId(id)) {
      fail(
        CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SELECTION,
        'clipIds must contain non-empty strings',
      );
    }
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function normalizeFilterCriteria(criteria) {
  if (criteria === undefined || criteria === null) {
    return { mode: 'all', labelKeys: [] };
  }
  if (!isPlainObject(criteria)) {
    fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_FILTER, 'criteria must be an object');
  }
  const hasKeys = criteria.labelKeys !== undefined || criteria.labelKey !== undefined;
  const mode = criteria.mode === undefined ? (hasKeys ? 'include' : 'all') : criteria.mode;
  if (!CLIP_COLOR_LABEL_FILTER_MODES.includes(mode)) {
    fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_FILTER, `unknown filter mode: ${String(mode)}`);
  }
  const rawKeys = criteria.labelKeys !== undefined ? criteria.labelKeys : criteria.labelKey;
  let keys = [];
  if (rawKeys !== undefined && rawKeys !== null) {
    const list = typeof rawKeys === 'string' ? [rawKeys] : rawKeys;
    if (!Array.isArray(list)) {
      fail(
        CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_FILTER,
        'labelKeys must be a string or an array of strings',
      );
    }
    for (const key of list) {
      if (!isValidClipColorLabelKey(key)) {
        fail(
          CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_FILTER,
          `unknown filter label key: ${String(key)}`,
        );
      }
    }
    keys = [...new Set(list)];
  }
  return { mode, labelKeys: keys };
}

export function filterClipIdsByColorLabel(stateInput, clipIds, criteria = {}) {
  const base = validateState(stateInput);
  const ids = normalizeClipIdList(clipIds);
  const filter = normalizeFilterCriteria(criteria);
  const keySet = new Set(filter.labelKeys);
  return ids.filter((clipId) => {
    const labelKey = Object.prototype.hasOwnProperty.call(base.assignments, clipId)
      ? base.assignments[clipId]
      : null;
    switch (filter.mode) {
      case 'all':
        return true;
      case 'include':
        return labelKey !== null && keySet.has(labelKey);
      case 'exclude':
        return labelKey === null || !keySet.has(labelKey);
      case 'unlabeled':
        return labelKey === null;
      case 'labeled':
        return labelKey !== null;
      default:
        return false;
    }
  });
}

export function countClipsByColorLabel(stateInput, clipIds) {
  const base = validateState(stateInput);
  const ids = normalizeClipIdList(clipIds);
  const byLabel = {};
  for (const key of CLIP_COLOR_LABEL_KEYS) byLabel[key] = 0;
  let labeled = 0;
  for (const clipId of ids) {
    const labelKey = Object.prototype.hasOwnProperty.call(base.assignments, clipId)
      ? base.assignments[clipId]
      : null;
    if (labelKey !== null) {
      byLabel[labelKey] += 1;
      labeled += 1;
    }
  }
  return {
    total: ids.length,
    labeled,
    unlabeled: ids.length - labeled,
    byLabel,
    rows: CLIP_COLOR_LABEL_PALETTE.map((entry) => ({
      key: entry.key,
      name: entry.name,
      color: entry.color,
      order: entry.order,
      count: byLabel[entry.key],
    })),
  };
}

function buildStepRequest(step, options) {
  const clipIds =
    step.clipIds !== undefined
      ? step.clipIds
      : step.selectedClipIds !== undefined
        ? step.selectedClipIds
        : options.clipIds !== undefined
          ? options.clipIds
          : options.selectedClipIds;
  return {
    clipIds,
    labelKey: step.labelKey !== undefined ? step.labelKey : step.label,
    clips: step.clips !== undefined ? step.clips : options.clips,
    tracks: step.tracks !== undefined ? step.tracks : options.tracks,
    lockedTrackIds:
      step.lockedTrackIds !== undefined ? step.lockedTrackIds : options.lockedTrackIds,
  };
}

export function runClipColorLabelRecipe(stateInput, steps, options = {}) {
  let current;
  try {
    current = validateState(stateInput);
  } catch (error) {
    return {
      ok: false,
      status: 'blocked',
      blocked: {
        code: error instanceof ClipColorLabelBatchError ? error.code : 'INVALID_STATE',
        message: error.message,
      },
      steps: [],
      state: { version: CLIP_COLOR_LABEL_BATCH_VERSION, assignments: {} },
      undoDepth: 0,
    };
  }
  if (!Array.isArray(steps)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: {
        code: CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_RECIPE,
        message: 'steps must be an array',
      },
      steps: [],
      state: current,
      undoDepth: 0,
    };
  }
  const ctx = isPlainObject(options) ? options : {};
  const undoStack = [];
  const stepResults = [];

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (!isPlainObject(step)) {
      stepResults.push({
        index,
        type: null,
        ok: false,
        status: 'blocked',
        blocked: {
          code: CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_RECIPE,
          message: 'step must be an object',
        },
      });
      continue;
    }
    const type = step.type !== undefined ? step.type : step.op !== undefined ? step.op : step.command;

    if (type === 'assign' || type === 'set' || type === 'apply') {
      const result = applyClipColorLabelBatch(current, buildStepRequest(step, ctx));
      if (result.ok && result.snapshot.entries.length > 0) undoStack.push(result.snapshot);
      if (result.state) current = result.state;
      stepResults.push({
        index,
        type: 'assign',
        ok: result.ok,
        status: result.status,
        blocked: result.blocked,
        labelKey: result.labelKey,
        summary: result.summary,
        snapshot: result.snapshot,
        changes: result.changes,
        results: result.results,
        failed: result.failed,
        unchanged: result.unchanged,
        duplicates: result.duplicates,
      });
    } else if (type === 'clear' || type === 'unassign') {
      const result = clearClipColorLabelBatch(current, buildStepRequest(step, ctx));
      if (result.ok && result.snapshot.entries.length > 0) undoStack.push(result.snapshot);
      if (result.state) current = result.state;
      stepResults.push({
        index,
        type: 'clear',
        ok: result.ok,
        status: result.status,
        blocked: result.blocked,
        labelKey: null,
        summary: result.summary,
        snapshot: result.snapshot,
        changes: result.changes,
        results: result.results,
        failed: result.failed,
        unchanged: result.unchanged,
        duplicates: result.duplicates,
      });
    } else if (type === 'undo') {
      if (undoStack.length === 0) {
        stepResults.push({
          index,
          type: 'undo',
          ok: false,
          status: 'blocked',
          blocked: {
            code: CLIP_COLOR_LABEL_BLOCK_REASONS.NOTHING_TO_UNDO,
            message: 'no snapshot to undo',
          },
        });
      } else {
        const snapshot = undoStack.pop();
        const result = restoreClipColorLabelSnapshot(current, snapshot);
        if (result.ok) current = result.state;
        stepResults.push({
          index,
          type: 'undo',
          ok: result.ok,
          status: result.status,
          blocked: result.blocked,
          restored: result.restored,
          unchanged: result.unchanged,
        });
      }
    } else if (type === 'restore') {
      const result = restoreClipColorLabelSnapshot(current, step.snapshot);
      if (result.ok) current = result.state;
      stepResults.push({
        index,
        type: 'restore',
        ok: result.ok,
        status: result.status,
        blocked: result.blocked,
        restored: result.restored,
        unchanged: result.unchanged,
      });
    } else if (type === 'filter') {
      try {
        const criteria = step.criteria !== undefined ? step.criteria : step.filter;
        const clipIds =
          step.clipIds !== undefined
            ? step.clipIds
            : step.selectedClipIds !== undefined
              ? step.selectedClipIds
              : ctx.clipIds !== undefined
                ? ctx.clipIds
                : ctx.selectedClipIds;
        const filtered = filterClipIdsByColorLabel(current, clipIds, criteria);
        stepResults.push({ index, type: 'filter', ok: true, status: 'ok', clipIds: filtered });
      } catch (error) {
        stepResults.push({
          index,
          type: 'filter',
          ok: false,
          status: 'blocked',
          blocked: {
            code:
              error instanceof ClipColorLabelBatchError
                ? error.code
                : CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_FILTER,
            message: error.message,
          },
        });
      }
    } else if (type === 'count') {
      try {
        const clipIds =
          step.clipIds !== undefined
            ? step.clipIds
            : step.selectedClipIds !== undefined
              ? step.selectedClipIds
              : ctx.clipIds !== undefined
                ? ctx.clipIds
                : ctx.selectedClipIds;
        const counts = countClipsByColorLabel(current, clipIds);
        stepResults.push({ index, type: 'count', ok: true, status: 'ok', counts });
      } catch (error) {
        stepResults.push({
          index,
          type: 'count',
          ok: false,
          status: 'blocked',
          blocked: {
            code:
              error instanceof ClipColorLabelBatchError
                ? error.code
                : CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_SELECTION,
            message: error.message,
          },
        });
      }
    } else {
      stepResults.push({
        index,
        type: 'unknown',
        ok: false,
        status: 'blocked',
        blocked: {
          code: CLIP_COLOR_LABEL_BLOCK_REASONS.UNKNOWN_COMMAND,
          message: `unknown step type: ${String(type)}`,
        },
      });
    }
  }

  const allOk = stepResults.every((result) => result.ok);
  return {
    ok: allOk,
    status: allOk ? 'completed' : 'partial',
    steps: stepResults,
    state: current,
    undoDepth: undoStack.length,
  };
}

export function serializeClipColorLabelState(stateInput) {
  const base = validateState(stateInput);
  const sortedAssignments = {};
  for (const clipId of Object.keys(base.assignments).sort()) {
    sortedAssignments[clipId] = base.assignments[clipId];
  }
  return JSON.stringify({
    version: CLIP_COLOR_LABEL_BATCH_VERSION,
    assignments: sortedAssignments,
  });
}

export function deserializeClipColorLabelState(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch (error) {
      fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE, `invalid state JSON: ${error.message}`);
    }
  }
  if (!isPlainObject(raw)) {
    fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE, 'state must be an object');
  }
  if (raw.version !== CLIP_COLOR_LABEL_BATCH_VERSION) {
    fail(
      CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE,
      `unsupported state version: ${String(raw.version)}`,
    );
  }
  if (!isPlainObject(raw.assignments)) {
    fail(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_STATE, 'state.assignments must be an object');
  }
  return validateState(raw);
}
