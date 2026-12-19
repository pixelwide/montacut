/**
 * MontaCut clip group / ungroup core (DOM independent, pure ESM).
 *
 * Clip shape:
 *   { id, track, start, end, locked?, trackLocked?, ... }
 *   - start/end are timeline frame numbers (startFrame/endFrame also accepted).
 *   - reversed bounds are normalized.
 *   - track: finite number | non-empty string (defaults to 0).
 *
 * Group state shape:
 *   { version: 1, groups: [{ id, clipIds: [...] }] }  // flat groups only (no nesting)
 *
 * Every command is immutable and returns { ok, state, ..., reason } instead of
 * throwing. Failure reasons are deterministic { code, message, ...details } so
 * timeline UI handlers and AI/API recipes can call the exact same functions.
 *
 * No platform-specific code lives here (Mac baseline is kept outside this module).
 */

export const STATE_VERSION = 1;

export const REASON_CODES = Object.freeze({
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_STATE: 'INVALID_STATE',
  EMPTY_GROUP: 'EMPTY_GROUP',
  TOO_FEW_CLIPS: 'TOO_FEW_CLIPS',
  DUPLICATE_CLIP_ID: 'DUPLICATE_CLIP_ID',
  MISSING_CLIP: 'MISSING_CLIP',
  LOCKED_CLIP: 'LOCKED_CLIP',
  NESTED_GROUP: 'NESTED_GROUP',
  INVALID_GROUP_ID: 'INVALID_GROUP_ID',
  GROUP_ID_EXISTS: 'GROUP_ID_EXISTS',
  GROUP_NOT_FOUND: 'GROUP_NOT_FOUND',
  INVALID_DELTA: 'INVALID_DELTA',
  INVALID_BOUNDS: 'INVALID_BOUNDS',
  GROUP_COLLISION: 'GROUP_COLLISION',
  UNKNOWN_ACTION: 'UNKNOWN_ACTION',
});

export const ACTIONS = Object.freeze({
  GROUP: 'group',
  UNGROUP: 'ungroup',
  MOVE_GROUP: 'moveGroup',
  DELETE_GROUP: 'deleteGroup',
});

const EMPTY_GROUPS = Object.freeze([]);

function reason(code, message, details = {}) {
  return Object.freeze({ code, message, ...details });
}

function fail(code, message, details = {}, extra = {}) {
  return { ok: false, reason: reason(code, message, details), ...extra };
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidId(value) {
  return (
    (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function compareIds(a, b) {
  const as = String(a);
  const bs = String(b);
  if (as < bs) return -1;
  if (as > bs) return 1;
  if (typeof a === typeof b) return 0;
  return typeof a === 'number' ? -1 : 1;
}

function compareTrack(a, b) {
  const aNum = isFiniteNumber(a);
  const bNum = isFiniteNumber(b);
  if (aNum && bNum) return a - b;
  if (aNum !== bNum) return aNum ? -1 : 1;
  const as = String(a);
  const bs = String(b);
  if (as < bs) return -1;
  if (as > bs) return 1;
  return 0;
}

function compareClips(a, b) {
  const t = compareTrack(a.track, b.track);
  if (t !== 0) return t;
  if (a.start !== b.start) return a.start - b.start;
  if (a.end !== b.end) return a.end - b.end;
  return compareIds(a.id, b.id);
}

function readFrameBounds(raw) {
  const start = raw.start ?? raw.startFrame;
  const end = raw.end ?? raw.endFrame;
  if (!isFiniteNumber(start) || !isFiniteNumber(end)) return null;
  return end < start ? { start: end, end: start } : { start, end };
}

function normalizeClip(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isValidId(raw.id)) return null;
  const bounds = readFrameBounds(raw);
  if (!bounds) return null;

  let track = raw.track;
  if (track === undefined || track === null) {
    track = 0;
  } else if (isFiniteNumber(track)) {
    // finite numeric track is valid
  } else if (typeof track === 'string' && track.length > 0) {
    // non-empty string track is valid
  } else {
    return null;
  }

  return { clip: raw, id: raw.id, track, start: bounds.start, end: bounds.end };
}

function buildClipIndex(clips) {
  const byId = new Map();
  const list = [];
  if (!Array.isArray(clips)) return { byId, list };
  for (const raw of clips) {
    const entry = normalizeClip(raw);
    if (!entry) continue;
    if (byId.has(entry.id)) continue; // first definition wins
    byId.set(entry.id, entry);
    list.push(entry);
  }
  list.sort(compareClips);
  return { byId, list };
}

/** Build a validated, deduplicated, timeline-sorted clip index (Map by id). */
export function indexClips(clips) {
  return buildClipIndex(clips).byId;
}

function cloneClipList(clips) {
  if (!Array.isArray(clips)) return [];
  return clips.map((clip) => (clip && typeof clip === 'object' ? { ...clip } : clip));
}

function freezeGroup(group) {
  return Object.freeze({
    id: group.id,
    clipIds: Object.freeze([...group.clipIds]),
  });
}

function freezeState(groups) {
  return Object.freeze({
    version: STATE_VERSION,
    groups: Object.freeze(groups.map(freezeGroup)),
  });
}

/**
 * Validate and normalize a group state.
 * Nested membership (same clip in two groups) and duplicate group ids are
 * rejected with deterministic reason codes.
 */
export function normalizeGroupState(state) {
  if (state === undefined || state === null) return { ok: true, state: freezeState([]) };
  if (typeof state !== 'object' || !Array.isArray(state.groups)) {
    return fail(REASON_CODES.INVALID_STATE, 'state.groups must be an array', {}, {
      state: freezeState([]),
    });
  }
  if (state.version !== undefined && state.version !== STATE_VERSION) {
    return fail(
      REASON_CODES.INVALID_STATE,
      `unsupported state version: ${String(state.version)}`,
      { version: state.version },
      { state: freezeState([]) },
    );
  }

  const groupIds = new Set();
  const memberToGroup = new Map();
  const groups = [];
  for (const raw of state.groups) {
    if (!raw || typeof raw !== 'object' || !isValidId(raw.id)) {
      return fail(REASON_CODES.INVALID_STATE, 'group id must be a non-empty string or finite number', {}, {
        state: freezeState([]),
      });
    }
    if (groupIds.has(raw.id)) {
      return fail(
        REASON_CODES.INVALID_STATE,
        `duplicate group id: ${String(raw.id)}`,
        { groupId: raw.id },
        { state: freezeState([]) },
      );
    }
    if (!Array.isArray(raw.clipIds) || raw.clipIds.length < 2) {
      return fail(
        REASON_CODES.INVALID_STATE,
        `group ${String(raw.id)} needs at least two clip ids`,
        { groupId: raw.id },
        { state: freezeState([]) },
      );
    }
    const clipIds = [];
    const local = new Set();
    for (const clipId of raw.clipIds) {
      if (!isValidId(clipId)) {
        return fail(
          REASON_CODES.INVALID_STATE,
          `invalid clip id in group ${String(raw.id)}`,
          { groupId: raw.id, clipId },
          { state: freezeState([]) },
        );
      }
      if (local.has(clipId) || memberToGroup.has(clipId)) {
        return fail(
          REASON_CODES.NESTED_GROUP,
          `clip already belongs to a group: ${String(clipId)}`,
          {
            clipId,
            groupId: raw.id,
            existingGroupId: memberToGroup.get(clipId) ?? raw.id,
          },
          { state: freezeState([]) },
        );
      }
      local.add(clipId);
      clipIds.push(clipId);
    }
    groupIds.add(raw.id);
    for (const clipId of clipIds) memberToGroup.set(clipId, raw.id);
    groups.push({ id: raw.id, clipIds });
  }
  return { ok: true, state: freezeState(groups) };
}

/** Create an immutable group state. Flat groups only (no nesting). */
export function createGroupState(initial) {
  if (typeof initial === 'string') {
    return deserializeState(initial) ?? freezeState([]);
  }
  if (Array.isArray(initial)) {
    return normalizeGroupState({ groups: initial }).state;
  }
  return normalizeGroupState(initial).state;
}

function normalizeIdSet(values) {
  if (values instanceof Set) return values;
  if (Array.isArray(values)) return new Set(values);
  return new Set();
}

function findLockedClipIds(entries, options = {}) {
  const lockedClipIds = normalizeIdSet(options.lockedClipIds);
  const lockedTrackIds = normalizeIdSet(options.lockedTrackIds ?? options.lockedTracks);
  const locked = [];
  for (const entry of entries) {
    const clip = entry.clip;
    if (
      clip.locked === true ||
      clip.lock === true ||
      clip.trackLocked === true ||
      lockedClipIds.has(entry.id) ||
      lockedTrackIds.has(entry.track)
    ) {
      locked.push(entry.id);
    }
  }
  return locked;
}

function nextGroupId(state) {
  const existing = new Set(state.groups.map((group) => String(group.id)));
  let n = 1;
  while (existing.has(`g${n}`)) n += 1;
  return `g${n}`;
}

function sortedTracks(entries) {
  return [...new Set(entries.map((entry) => entry.track))].sort(compareTrack);
}

function boundsOf(entries) {
  return {
    startFrame: Math.min(...entries.map((entry) => entry.start)),
    endFrame: Math.max(...entries.map((entry) => entry.end)),
  };
}

/**
 * Compute a group's timeline boundary and track list from clip data.
 * Returns { ok, startFrame, endFrame, tracks, clipIds, missingIds, reason }.
 */
export function computeGroupBounds(clips, clipIds) {
  if (!Array.isArray(clipIds)) {
    return fail(REASON_CODES.INVALID_INPUT, 'clipIds must be an array', {}, {
      startFrame: null,
      endFrame: null,
      tracks: [],
      clipIds: [],
      missingIds: [],
    });
  }
  const index = buildClipIndex(clips);
  const entries = [];
  const missingIds = [];
  const seen = new Set();
  for (const id of clipIds) {
    if (!isValidId(id) || seen.has(id)) continue;
    seen.add(id);
    const entry = index.byId.get(id);
    if (!entry) {
      missingIds.push(id);
    } else {
      entries.push(entry);
    }
  }
  if (missingIds.length > 0) {
    return fail(
      REASON_CODES.MISSING_CLIP,
      `clip not found: ${String(missingIds[0])}`,
      { clipId: missingIds[0], missingIds },
      {
        startFrame: null,
        endFrame: null,
        tracks: [],
        clipIds: entries.map((entry) => entry.id),
        missingIds,
      },
    );
  }
  if (entries.length === 0) {
    return fail(REASON_CODES.EMPTY_GROUP, 'group has no clips', {}, {
      startFrame: null,
      endFrame: null,
      tracks: [],
      clipIds: [],
      missingIds: [],
    });
  }
  const bounds = boundsOf(entries);
  const sorted = [...entries].sort(compareClips);
  return {
    ok: true,
    startFrame: bounds.startFrame,
    endFrame: bounds.endFrame,
    bounds,
    tracks: sortedTracks(sorted),
    clipIds: sorted.map((entry) => entry.id),
    missingIds: [],
    reason: null,
  };
}

/** Group that contains clipId, or null. */
export function getGroupForClip(state, clipId) {
  const normalized = normalizeGroupState(state);
  if (!normalized.ok) return null;
  return normalized.state.groups.find((group) => group.clipIds.includes(clipId)) ?? null;
}

/** Group by id, or null. */
export function getGroupById(state, groupId) {
  const normalized = normalizeGroupState(state);
  if (!normalized.ok) return null;
  return normalized.state.groups.find((group) => group.id === groupId) ?? null;
}

/**
 * Create a flat group from selected clips.
 *
 * Validation (in order):
 *   - state / clipIds shape -> INVALID_INPUT, INVALID_STATE
 *   - empty / fewer than 2 -> EMPTY_GROUP, TOO_FEW_CLIPS
 *   - duplicate ids -> DUPLICATE_CLIP_ID
 *   - unknown or invalid clips -> MISSING_CLIP
 *   - locked clip / locked track -> LOCKED_CLIP
 *   - clip already in another group -> NESTED_GROUP
 *   - bad or duplicate group id -> INVALID_GROUP_ID, GROUP_ID_EXISTS
 *
 * Returns { ok, state, group, bounds, tracks, changed, reason }.
 */
export function groupClips(state, clips, clipIds, options = {}) {
  const normalized = normalizeGroupState(state);
  if (!normalized.ok) return { ...normalized, group: null, bounds: null, tracks: [], changed: false };
  const baseState = normalized.state;

  if (!Array.isArray(clipIds)) {
    return fail(REASON_CODES.INVALID_INPUT, 'clipIds must be an array', {}, {
      state: baseState,
      group: null,
      bounds: null,
      tracks: [],
      changed: false,
    });
  }
  if (clipIds.length === 0) {
    return fail(REASON_CODES.EMPTY_GROUP, 'group needs clips', {}, {
      state: baseState,
      group: null,
      bounds: null,
      tracks: [],
      changed: false,
    });
  }
  if (clipIds.length < 2) {
    return fail(REASON_CODES.TOO_FEW_CLIPS, 'group needs at least 2 clips', {}, {
      state: baseState,
      group: null,
      bounds: null,
      tracks: [],
      changed: false,
    });
  }

  const seen = new Set();
  const duplicateIds = [];
  for (const id of clipIds) {
    if (seen.has(id)) duplicateIds.push(id);
    seen.add(id);
  }
  if (duplicateIds.length > 0) {
    return fail(
      REASON_CODES.DUPLICATE_CLIP_ID,
      `duplicate clip id: ${String(duplicateIds[0])}`,
      { clipId: duplicateIds[0], duplicateIds },
      { state: baseState, group: null, bounds: null, tracks: [], changed: false },
    );
  }

  const index = buildClipIndex(clips);
  const missingIds = [];
  const entries = [];
  for (const id of clipIds) {
    const entry = isValidId(id) ? index.byId.get(id) : undefined;
    if (!entry) {
      missingIds.push(id);
    } else {
      entries.push(entry);
    }
  }
  if (missingIds.length > 0) {
    return fail(
      REASON_CODES.MISSING_CLIP,
      `clip not found: ${String(missingIds[0])}`,
      { clipId: missingIds[0], missingIds },
      { state: baseState, group: null, bounds: null, tracks: [], changed: false },
    );
  }

  const lockedClipIds = findLockedClipIds(entries, options);
  if (lockedClipIds.length > 0) {
    return fail(
      REASON_CODES.LOCKED_CLIP,
      `locked clip cannot be grouped: ${String(lockedClipIds[0])}`,
      { clipId: lockedClipIds[0], lockedClipIds },
      { state: baseState, group: null, bounds: null, tracks: [], changed: false },
    );
  }

  for (const group of baseState.groups) {
    for (const id of clipIds) {
      if (group.clipIds.includes(id)) {
        return fail(
          REASON_CODES.NESTED_GROUP,
          `clip already belongs to a group (nested groups are not allowed): ${String(id)}`,
          { clipId: id, groupId: group.id },
          { state: baseState, group: null, bounds: null, tracks: [], changed: false },
        );
      }
    }
  }

  let groupId;
  const hasExplicitId =
    Object.prototype.hasOwnProperty.call(options, 'id') ||
    Object.prototype.hasOwnProperty.call(options, 'groupId');
  if (hasExplicitId) {
    groupId = Object.prototype.hasOwnProperty.call(options, 'id') ? options.id : options.groupId;
    if (!isValidId(groupId)) {
      return fail(REASON_CODES.INVALID_GROUP_ID, 'group id must be a non-empty string or finite number', {}, {
        state: baseState,
        group: null,
        bounds: null,
        tracks: [],
        changed: false,
      });
    }
    if (baseState.groups.some((group) => group.id === groupId)) {
      return fail(
        REASON_CODES.GROUP_ID_EXISTS,
        `group id already exists: ${String(groupId)}`,
        { groupId },
        { state: baseState, group: null, bounds: null, tracks: [], changed: false },
      );
    }
  } else {
    groupId = nextGroupId(baseState);
  }

  const sortedEntries = [...entries].sort(compareClips);
  const sortedClipIds = sortedEntries.map((entry) => entry.id);
  const nextState = freezeState([...baseState.groups, { id: groupId, clipIds: sortedClipIds }]);
  const group = getGroupById(nextState, groupId);
  const bounds = boundsOf(sortedEntries);
  const tracks = sortedTracks(sortedEntries);
  return {
    ok: true,
    state: nextState,
    group,
    bounds,
    tracks,
    changed: true,
    reason: null,
  };
}

/**
 * Dissolve a group by group id or by any member clip id.
 * Member clip positions and properties are returned untouched (cloned list).
 *
 * Returns { ok, state, group, clipIds, clips, bounds, tracks, changed, reason }.
 */
export function ungroupClips(state, clips, groupOrClipId) {
  const normalized = normalizeGroupState(state);
  if (!normalized.ok) {
    return { ...normalized, group: null, clipIds: [], clips: cloneClipList(clips), bounds: null, tracks: [], changed: false };
  }
  const baseState = normalized.state;
  const group =
    baseState.groups.find((candidate) => candidate.id === groupOrClipId) ??
    baseState.groups.find((candidate) => candidate.clipIds.includes(groupOrClipId)) ??
    null;
  if (!group) {
    return fail(
      REASON_CODES.GROUP_NOT_FOUND,
      `group not found for: ${String(groupOrClipId)}`,
      { groupId: groupOrClipId },
      {
        state: baseState,
        group: null,
        clipIds: [],
        clips: cloneClipList(clips),
        bounds: null,
        tracks: [],
        changed: false,
      },
    );
  }

  const nextState = freezeState(baseState.groups.filter((candidate) => candidate.id !== group.id));
  const index = buildClipIndex(clips);
  const entries = group.clipIds.map((id) => index.byId.get(id)).filter(Boolean).sort(compareClips);
  const bounds = entries.length > 0 ? boundsOf(entries) : null;
  const tracks = entries.length > 0 ? sortedTracks(entries) : [];

  return {
    ok: true,
    state: nextState,
    group,
    clipIds: [...group.clipIds],
    clips: cloneClipList(clips),
    bounds,
    tracks,
    changed: true,
    reason: null,
  };
}

function readBoundsOption(options) {
  const raw = options?.bounds;
  if (raw === undefined || raw === null) return { ok: true, start: 0, end: Infinity };
  if (typeof raw !== 'object') {
    return fail(REASON_CODES.INVALID_BOUNDS, 'bounds must be an object');
  }
  const start = raw.start ?? raw.startFrame ?? 0;
  const end = raw.end ?? raw.endFrame ?? Infinity;
  if (!isFiniteNumber(start)) {
    return fail(REASON_CODES.INVALID_BOUNDS, 'bounds.start must be a finite number');
  }
  if (end !== Infinity && !isFiniteNumber(end)) {
    return fail(REASON_CODES.INVALID_BOUNDS, 'bounds.end must be a finite number');
  }
  if (end < start) {
    return fail(REASON_CODES.INVALID_BOUNDS, 'bounds.end must be greater than or equal to bounds.start');
  }
  return { ok: true, start, end };
}

function shiftClip(clip, entry, delta) {
  const nextStart = entry.start + delta;
  const nextEnd = entry.end + delta;
  const shifted = { ...clip };
  const usesFrameFields = !('start' in clip) && ('startFrame' in clip || 'endFrame' in clip);
  if (usesFrameFields) {
    shifted.startFrame = nextStart;
    shifted.endFrame = nextEnd;
  } else {
    shifted.start = nextStart;
    shifted.end = nextEnd;
    if ('startFrame' in clip || 'endFrame' in clip) {
      shifted.startFrame = nextStart;
      shifted.endFrame = nextEnd;
    }
  }
  return shifted;
}

/**
 * Move a group by a frame delta.
 *
 * - Member relative offsets are preserved; each proposed clip keeps its
 *   offset from the group boundary.
 * - Any locked clip (or locked track) blocks the whole move with LOCKED_CLIP.
 * - Delta is clamped to options.bounds (default start=0, end=Infinity).
 * - Overlap with non-group clips on the same track blocks the move with
 *   GROUP_COLLISION (touching edges are allowed).
 *
 * Returns { ok, state, clips, proposedClips, movedIds, offsets, requestedDelta,
 * delta, clamped, bounds, collisions, changed, reason }.
 */
export function moveGroup(state, clips, groupId, delta, options = {}) {
  const normalized = normalizeGroupState(state);
  const originalClips = cloneClipList(clips);
  const baseState = normalized.ok ? normalized.state : freezeState([]);
  const baseResult = {
    state: baseState,
    clips: originalClips,
    proposedClips: originalClips,
    movedIds: [],
    offsets: [],
    requestedDelta: delta,
    delta: 0,
    clamped: false,
    bounds: null,
    collisions: [],
    changed: false,
  };
  if (!normalized.ok) return { ...normalized, ...baseResult };

  const group = baseState.groups.find((candidate) => candidate.id === groupId);
  if (!group) {
    return fail(
      REASON_CODES.GROUP_NOT_FOUND,
      `group not found: ${String(groupId)}`,
      { groupId },
      baseResult,
    );
  }
  if (!isFiniteNumber(delta)) {
    return fail(REASON_CODES.INVALID_DELTA, 'delta must be a finite number of frames', {}, baseResult);
  }

  const index = buildClipIndex(clips);
  const groupEntries = group.clipIds
    .map((id) => index.byId.get(id))
    .filter(Boolean)
    .sort(compareClips);
  const movedIds = groupEntries.map((entry) => entry.id);
  if (groupEntries.length === 0) {
    return fail(
      REASON_CODES.EMPTY_GROUP,
      'group has no clips in the current clip list',
      { groupId },
      baseResult,
    );
  }

  const lockedClipIds = findLockedClipIds(groupEntries, options);
  if (lockedClipIds.length > 0) {
    return fail(
      REASON_CODES.LOCKED_CLIP,
      `locked clip blocks group move: ${String(lockedClipIds[0])}`,
      { groupId, clipId: lockedClipIds[0], lockedClipIds },
      { ...baseResult, movedIds },
    );
  }

  const boundsOption = readBoundsOption(options);
  if (!boundsOption.ok) {
    return fail(boundsOption.reason.code, boundsOption.reason.message, {}, { ...baseResult, movedIds });
  }
  const boundsStart = boundsOption.start;
  const boundsEnd = boundsOption.end;

  const minStart = Math.min(...groupEntries.map((entry) => entry.start));
  const maxEnd = Math.max(...groupEntries.map((entry) => entry.end));
  const minDelta = boundsStart - minStart;
  const maxDelta = boundsEnd - maxEnd;
  let effectiveDelta;
  if (minDelta <= maxDelta) {
    effectiveDelta = Math.min(Math.max(delta, minDelta), maxDelta);
  } else {
    // Group is larger than bounds: align its start to the lower bound.
    effectiveDelta = minDelta;
  }
  const clamped = effectiveDelta !== delta;

  const offsets = groupEntries.map((entry) =>
    Object.freeze({
      clipId: entry.id,
      offsetStart: entry.start - minStart,
      offsetEnd: entry.end - minStart,
    }),
  );

  const groupSet = new Set(movedIds);
  const proposedById = new Map();
  for (const entry of groupEntries) {
    proposedById.set(entry.id, {
      start: entry.start + effectiveDelta,
      end: entry.end + effectiveDelta,
    });
  }

  const collisions = [];
  for (const id of movedIds) {
    const moved = index.byId.get(id);
    const proposed = proposedById.get(id);
    for (const other of index.list) {
      if (groupSet.has(other.id)) continue;
      if (compareTrack(moved.track, other.track) !== 0) continue;
      if (proposed.start < other.end && proposed.end > other.start) {
        collisions.push(
          Object.freeze({
            clipId: id,
            otherId: other.id,
            track: moved.track,
            overlapStart: Math.max(proposed.start, other.start),
            overlapEnd: Math.min(proposed.end, other.end),
          }),
        );
      }
    }
  }

  const proposedClips = cloneClipList(clips).map((clip) => {
    if (!clip || typeof clip !== 'object') return clip;
    const entry = index.byId.get(clip.id);
    const proposed = proposedById.get(clip.id);
    if (!entry || !proposed) return clip;
    return shiftClip(clip, entry, effectiveDelta);
  });

  const movedBounds = {
    startFrame: minStart + effectiveDelta,
    endFrame: maxEnd + effectiveDelta,
  };

  if (collisions.length > 0) {
    return fail(
      REASON_CODES.GROUP_COLLISION,
      'group move collides with other clips on the same track',
      { groupId, collisions },
      {
        ...baseResult,
        proposedClips,
        movedIds,
        offsets,
        delta: effectiveDelta,
        clamped,
        bounds: movedBounds,
        collisions,
      },
    );
  }

  return {
    ok: true,
    state: baseState,
    clips: proposedClips,
    proposedClips,
    movedIds,
    offsets,
    requestedDelta: delta,
    delta: effectiveDelta,
    clamped,
    bounds: movedBounds,
    collisions: [],
    changed: effectiveDelta !== 0,
    reason: null,
  };
}

/**
 * Delete a whole group and all of its member clips.
 * Any locked member blocks the deletion with LOCKED_CLIP.
 *
 * Returns { ok, state, group, deletedClipIds, deletedClips, remainingClips,
 * clips, changed, reason }.
 */
export function deleteGroup(state, clips, groupId, options = {}) {
  const normalized = normalizeGroupState(state);
  const originalClips = cloneClipList(clips);
  const baseState = normalized.ok ? normalized.state : freezeState([]);
  const baseResult = {
    state: baseState,
    group: null,
    deletedClipIds: [],
    deletedClips: [],
    remainingClips: originalClips,
    clips: originalClips,
    changed: false,
  };
  if (!normalized.ok) return { ...normalized, ...baseResult };

  const group = baseState.groups.find((candidate) => candidate.id === groupId);
  if (!group) {
    return fail(
      REASON_CODES.GROUP_NOT_FOUND,
      `group not found: ${String(groupId)}`,
      { groupId },
      baseResult,
    );
  }

  const index = buildClipIndex(clips);
  const entries = group.clipIds
    .map((id) => index.byId.get(id))
    .filter(Boolean)
    .sort(compareClips);
  const lockedClipIds = findLockedClipIds(entries, options);
  if (lockedClipIds.length > 0) {
    return fail(
      REASON_CODES.LOCKED_CLIP,
      `locked clip blocks group delete: ${String(lockedClipIds[0])}`,
      { groupId, clipId: lockedClipIds[0], lockedClipIds },
      { ...baseResult, group },
    );
  }

  const memberSet = new Set(group.clipIds);
  const deletedClipIds = entries.map((entry) => entry.id);
  const deletedClips = originalClips.filter((clip) => clip && memberSet.has(clip.id));
  const remainingClips = originalClips.filter((clip) => !clip || !memberSet.has(clip.id));
  const nextState = freezeState(baseState.groups.filter((candidate) => candidate.id !== group.id));

  return {
    ok: true,
    state: nextState,
    group,
    deletedClipIds,
    deletedClips,
    remainingClips,
    clips: remainingClips,
    changed: true,
    reason: null,
  };
}

/**
 * Icon-first overlay data for timeline rendering: each group is shown with a
 * small group icon badge and a thin outline around its boundary.
 */
export function computeGroupOverlays(clips, state) {
  const normalized = normalizeGroupState(state);
  if (!normalized.ok) return [];
  const index = buildClipIndex(clips);
  const overlays = [];
  for (const group of normalized.state.groups) {
    const entries = group.clipIds
      .map((id) => index.byId.get(id))
      .filter(Boolean)
      .sort(compareClips);
    if (entries.length === 0) continue;
    const bounds = boundsOf(entries);
    const tracks = sortedTracks(entries);
    overlays.push(
      Object.freeze({
        groupId: group.id,
        clipIds: Object.freeze(entries.map((entry) => entry.id)),
        clipCount: entries.length,
        startFrame: bounds.startFrame,
        endFrame: bounds.endFrame,
        bounds: Object.freeze({ ...bounds }),
        tracks: Object.freeze(tracks),
        icon: 'group',
        badge: Object.freeze({ icon: 'group', size: 'small' }),
        outline: Object.freeze({ style: 'thin' }),
      }),
    );
  }
  return overlays;
}

/** Serialize group state to a stable JSON string. */
export function serializeState(state) {
  const normalized = normalizeGroupState(state);
  const groups = normalized.ok
    ? normalized.state.groups.map((group) => ({ id: group.id, clipIds: [...group.clipIds] }))
    : [];
  return JSON.stringify({ version: STATE_VERSION, groups });
}

/**
 * Deserialize a serialized state (JSON string or object).
 * Returns a frozen state, or null when version/shape/nesting is invalid.
 */
export function deserializeState(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (!Array.isArray(data.groups)) return null;
  if (data.version !== undefined && data.version !== STATE_VERSION) return null;

  const groupIds = new Set();
  const clipIds = new Set();
  const groups = [];
  for (const raw of data.groups) {
    if (!raw || typeof raw !== 'object' || !isValidId(raw.id)) return null;
    if (groupIds.has(raw.id)) return null;
    if (!Array.isArray(raw.clipIds) || raw.clipIds.length < 2) return null;
    const members = [];
    const local = new Set();
    for (const id of raw.clipIds) {
      if (!isValidId(id) || local.has(id) || clipIds.has(id)) return null;
      local.add(id);
      clipIds.add(id);
      members.push(id);
    }
    groupIds.add(raw.id);
    groups.push({ id: raw.id, clipIds: members });
  }
  return freezeState(groups);
}

/** Apply one recipe command. */
export function applyCommand(state, clips, command) {
  if (!command || typeof command !== 'object') {
    return fail(REASON_CODES.INVALID_INPUT, 'command must be an object', {}, {
      state: createGroupState(state),
      clips: cloneClipList(clips),
    });
  }
  switch (command.action) {
    case ACTIONS.GROUP: {
      const options = {};
      if (Object.prototype.hasOwnProperty.call(command, 'groupId')) options.id = command.groupId;
      else if (Object.prototype.hasOwnProperty.call(command, 'id')) options.id = command.id;
      return groupClips(state, clips, command.clipIds, options);
    }
    case ACTIONS.UNGROUP:
      return ungroupClips(state, clips, command.groupId ?? command.clipId);
    case ACTIONS.MOVE_GROUP:
      return moveGroup(state, clips, command.groupId, command.delta, {
        bounds: command.bounds,
        lockedClipIds: command.lockedClipIds,
        lockedTrackIds: command.lockedTrackIds ?? command.lockedTracks,
      });
    case ACTIONS.DELETE_GROUP:
      return deleteGroup(state, clips, command.groupId, {
        lockedClipIds: command.lockedClipIds,
        lockedTrackIds: command.lockedTrackIds ?? command.lockedTracks,
      });
    default:
      return fail(
        REASON_CODES.UNKNOWN_ACTION,
        `unknown action: ${String(command.action)}`,
        { action: command.action },
        { state: createGroupState(state), clips: cloneClipList(clips) },
      );
  }
}

/**
 * AI/API recipe: run ordered commands and stop at the first failure.
 * Returns { ok, state, clips, results, reason?, stepIndex?, command? }.
 */
export function applyRecipe(state, clips, commands) {
  if (!Array.isArray(commands)) {
    return fail(
      REASON_CODES.INVALID_INPUT,
      'commands must be an array',
      {},
      {
        state: createGroupState(state),
        clips: cloneClipList(clips),
        results: [],
      },
    );
  }
  let currentState = createGroupState(state);
  let currentClips = cloneClipList(clips);
  const results = [];

  for (let i = 0; i < commands.length; i += 1) {
    const command = commands[i];
    const step = applyCommand(currentState, currentClips, command);
    if (!step.ok) {
      return {
        ok: false,
        reason: step.reason,
        stepIndex: i,
        command,
        state: currentState,
        clips: currentClips,
        results,
      };
    }
    currentState = step.state;
    if (Array.isArray(step.clips)) currentClips = step.clips;
    results.push({
      action: command?.action ?? null,
      ok: true,
      groupId:
        step.groupId ??
        step.group?.id ??
        command?.groupId ??
        command?.id ??
        null,
      changed: step.changed ?? true,
      reason: null,
    });
  }

  return {
    ok: true,
    state: currentState,
    clips: currentClips,
    results,
    reason: null,
  };
}
