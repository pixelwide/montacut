/**
 * MontaCut clip link & group editing core (DOM independent, pure functions).
 *
 * Clip shape:
 *   { id, track, start, end, locked?, trackLocked?, ... }
 *   - track: finite number | non-empty string
 *   - start/end: seconds (finite numbers); reversed bounds are normalized
 *
 * Link state:
 *   { pairs: [{ a, b }] }  // 1:1 clip pairing (typically video <-> audio)
 *
 * Group state:
 *   { groups: [{ id, clipIds: [...] }] }  // flat groups only (no nesting)
 *
 * Selection state:
 *   { selectedIds: [...], anchorId? } or a plain array of ids
 *
 * Every mutating command returns a new state/result and never mutates inputs.
 * Reason objects are { code, message, ...details } and are returned instead of
 * throwing so both UI and AI/API callers can show deterministic disabled states.
 */

export const REASON_CODES = Object.freeze({
  // link
  MISSING_CLIP: 'MISSING_CLIP',
  SAME_CLIP: 'SAME_CLIP',
  ALREADY_LINKED: 'ALREADY_LINKED',
  CLIP_ALREADY_LINKED: 'CLIP_ALREADY_LINKED',
  NOT_LINKED: 'NOT_LINKED',
  // group
  INVALID_GROUP_ID: 'INVALID_GROUP_ID',
  GROUP_ID_EXISTS: 'GROUP_ID_EXISTS',
  GROUP_NOT_FOUND: 'GROUP_NOT_FOUND',
  NOT_ENOUGH_CLIPS: 'NOT_ENOUGH_CLIPS',
  CLIP_ALREADY_GROUPED: 'CLIP_ALREADY_GROUPED',
  INVALID_DELTA: 'INVALID_DELTA',
  INVALID_BOUNDS: 'INVALID_BOUNDS',
  GROUP_COLLISION: 'GROUP_COLLISION',
  EMPTY_GROUP: 'EMPTY_GROUP',
  // edit propagation
  INVALID_OPERATION: 'INVALID_OPERATION',
  NO_TARGETS: 'NO_TARGETS',
  LOCKED_CLIP: 'LOCKED_CLIP',
  LOCKED_TRACK: 'LOCKED_TRACK',
  // action availability
  NO_SELECTION: 'NO_SELECTION',
  NEED_TWO_CLIPS: 'NEED_TWO_CLIPS',
  NO_LINKED_CLIP: 'NO_LINKED_CLIP',
  NEED_AT_LEAST_TWO_CLIPS: 'NEED_AT_LEAST_TWO_CLIPS',
  NO_GROUPED_CLIP: 'NO_GROUPED_CLIP',
});

export const EDIT_OPERATIONS = Object.freeze({
  TRIM: 'trim',
  SPLIT: 'split',
  DELETE: 'delete',
});

export const BADGE_STAGES = Object.freeze({
  NONE: 'none',
  LINK: 'link',
  GROUP: 'group',
  BOTH: 'both',
});

function reason(code, message, details = {}) {
  return Object.freeze({ code, message, ...details });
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

function normalizeClip(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isValidId(raw.id)) return null;
  if (!isFiniteNumber(raw.start) || !isFiniteNumber(raw.end)) return null;

  let start = raw.start;
  let end = raw.end;
  if (end < start) {
    const tmp = start;
    start = end;
    end = tmp;
  }

  let track = raw.track;
  if (track === undefined || track === null) {
    track = 0;
  } else if (!isFiniteNumber(track) && typeof track !== 'string') {
    return null;
  }

  return { clip: raw, id: raw.id, track, start, end };
}

/** Deterministic clip order: track, start, end, id. */
export function compareClips(a, b) {
  const t = compareTrack(a.track, b.track);
  if (t !== 0) return t;
  if (a.start !== b.start) return a.start - b.start;
  if (a.end !== b.end) return a.end - b.end;
  return compareIds(a.id, b.id);
}

/** Build a validated, deduplicated, timeline-sorted clip index. */
export function indexClips(clips) {
  const byId = new Map();
  const list = [];
  if (!Array.isArray(clips)) return { list, byId };

  for (const raw of clips) {
    const entry = normalizeClip(raw);
    if (!entry) continue;
    if (byId.has(entry.id)) continue; // first definition wins
    byId.set(entry.id, entry);
    list.push(entry);
  }
  list.sort(compareClips);
  return { list, byId };
}

function cloneClipList(clips) {
  if (!Array.isArray(clips)) return [];
  return clips.map((clip) => (clip && typeof clip === 'object' ? { ...clip } : clip));
}

function normalizeIdList(input) {
  let source;
  if (Array.isArray(input)) {
    source = input;
  } else if (
    input &&
    typeof input === 'object' &&
    Array.isArray(input.selectedIds)
  ) {
    source = input.selectedIds;
  } else if (isValidId(input)) {
    source = [input];
  } else {
    source = [];
  }

  const ids = [];
  const seen = new Set();
  for (const id of source) {
    if (!isValidId(id) || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function sortIdsByIndex(ids, index) {
  const order = new Map();
  index.list.forEach((entry, position) => order.set(entry.id, position));
  return [...ids]
    .filter((id) => order.has(id))
    .sort((a, b) => order.get(a) - order.get(b));
}

// ---------------------------------------------------------------------------
// Link state
// ---------------------------------------------------------------------------

function normalizePair(raw) {
  let a;
  let b;
  if (Array.isArray(raw)) {
    [a, b] = raw;
  } else if (raw && typeof raw === 'object') {
    a = raw.a ?? raw.clipA ?? raw.from;
    b = raw.b ?? raw.clipB ?? raw.to;
  }
  if (!isValidId(a) || !isValidId(b) || a === b) return null;
  return compareIds(a, b) <= 0 ? { a, b } : { a: b, b: a };
}

function sortPairs(pairs) {
  return [...pairs].sort((p, q) => {
    const byA = compareIds(p.a, q.a);
    if (byA !== 0) return byA;
    return compareIds(p.b, q.b);
  });
}

function freezeLinkState(pairs) {
  const sorted = sortPairs(pairs).map((pair) => Object.freeze({ a: pair.a, b: pair.b }));
  return Object.freeze({ pairs: Object.freeze(sorted) });
}

/** Create an immutable link state. Conflicting links keep the first pair. */
export function createLinkState(initial = {}) {
  const rawPairs = Array.isArray(initial)
    ? initial
    : initial && Array.isArray(initial.pairs)
      ? initial.pairs
      : [];
  const pairs = [];
  const linked = new Set();
  for (const raw of rawPairs) {
    const pair = normalizePair(raw);
    if (!pair) continue;
    if (linked.has(pair.a) || linked.has(pair.b)) continue;
    linked.add(pair.a);
    linked.add(pair.b);
    pairs.push(pair);
  }
  return freezeLinkState(pairs);
}

function buildLinkMap(linkState) {
  const state = createLinkState(linkState);
  const map = new Map();
  for (const pair of state.pairs) {
    map.set(pair.a, pair.b);
    map.set(pair.b, pair.a);
  }
  return { state, map };
}

/** Linked partner id for a clip, or null. */
export function getLinkedCompanion(linkState, clipId) {
  const { map } = buildLinkMap(linkState);
  return map.has(clipId) ? map.get(clipId) : null;
}

/**
 * Link two clips as a 1:1 pair.
 * Returns { ok, state, changed, pair, reason }.
 */
export function linkClips(linkState, clips, clipA, clipB) {
  const { state, map } = buildLinkMap(linkState);
  const index = indexClips(clips);

  if (!index.byId.has(clipA)) {
    return {
      ok: false,
      state,
      changed: false,
      pair: null,
      reason: reason(
        REASON_CODES.MISSING_CLIP,
        `clip not found: ${String(clipA)}`,
        { clipId: clipA },
      ),
    };
  }
  if (!index.byId.has(clipB)) {
    return {
      ok: false,
      state,
      changed: false,
      pair: null,
      reason: reason(
        REASON_CODES.MISSING_CLIP,
        `clip not found: ${String(clipB)}`,
        { clipId: clipB },
      ),
    };
  }
  if (clipA === clipB) {
    return {
      ok: false,
      state,
      changed: false,
      pair: null,
      reason: reason(REASON_CODES.SAME_CLIP, 'cannot link a clip to itself', {
        clipId: clipA,
      }),
    };
  }

  const aPartner = map.get(clipA);
  const bPartner = map.get(clipB);
  if (aPartner === clipB && bPartner === clipA) {
    return {
      ok: false,
      state,
      changed: false,
      pair: { a: clipA, b: clipB },
      reason: reason(REASON_CODES.ALREADY_LINKED, 'clips are already linked', {
        clipId: clipA,
        partnerId: clipB,
      }),
    };
  }
  if (aPartner !== undefined || bPartner !== undefined) {
    const conflictClip = aPartner !== undefined ? clipA : clipB;
    const linkedTo = aPartner !== undefined ? aPartner : bPartner;
    const conflicts = [];
    if (aPartner !== undefined) {
      conflicts.push({ clipId: clipA, linkedTo: aPartner });
    }
    if (bPartner !== undefined) {
      conflicts.push({ clipId: clipB, linkedTo: bPartner });
    }
    return {
      ok: false,
      state,
      changed: false,
      pair: null,
      reason: reason(
        REASON_CODES.CLIP_ALREADY_LINKED,
        'clip is already linked to another clip',
        { clipId: conflictClip, linkedTo, conflicts },
      ),
    };
  }

  const pair = normalizePair([clipA, clipB]);
  const nextState = freezeLinkState([...state.pairs, pair]);
  return { ok: true, state: nextState, changed: true, pair, reason: null };
}

/** Remove the link that contains clipId. */
export function unlinkClips(linkState, clipId) {
  const { state } = buildLinkMap(linkState);
  const pair = state.pairs.find((p) => p.a === clipId || p.b === clipId);
  if (!pair) {
    return {
      ok: false,
      state,
      changed: false,
      pair: null,
      partnerId: null,
      reason: reason(REASON_CODES.NOT_LINKED, 'clip is not linked', { clipId }),
    };
  }
  const partnerId = pair.a === clipId ? pair.b : pair.a;
  const nextState = freezeLinkState(
    state.pairs.filter((p) => p !== pair),
  );
  return {
    ok: true,
    state: nextState,
    changed: true,
    pair: Object.freeze({ ...pair }),
    partnerId,
    reason: null,
  };
}

function freezeSelection(selection) {
  if (selection && typeof selection === 'object' && !Array.isArray(selection)) {
    const selectedIds = normalizeIdList(selection.selectedIds);
    const anchorId = isValidId(selection.anchorId) ? selection.anchorId : null;
    return Object.freeze({
      selectedIds: Object.freeze(selectedIds),
      anchorId,
    });
  }
  return Object.freeze({
    selectedIds: Object.freeze(normalizeIdList(selection)),
    anchorId: null,
  });
}

/**
 * Unlink a clip while preserving the current selection exactly.
 * Linked clips stay selected individually after the link is removed.
 */
export function unlinkWithSelection(linkState, selection, clipId) {
  const result = unlinkClips(linkState, clipId);
  const nextSelection = freezeSelection(selection);
  if (!result.ok) {
    return {
      ok: false,
      linkState: result.state,
      selection: nextSelection,
      changed: false,
      partnerId: null,
      reason: result.reason,
    };
  }
  return {
    ok: true,
    linkState: result.state,
    selection: nextSelection,
    changed: true,
    partnerId: result.partnerId,
    reason: null,
  };
}

/**
 * Compute the companion selection set when selecting linked clips.
 * Adds link partners of every selected clip, then sorts in timeline order.
 */
export function expandSelectionWithLinks(linkState, clips, selection) {
  const index = indexClips(clips);
  const { state, map } = buildLinkMap(linkState);
  const requested = normalizeIdList(selection).filter((id) => index.byId.has(id));
  const selectedSet = new Set(requested);
  const added = new Set();
  const links = [];

  for (const id of requested) {
    const partner = map.get(id);
    if (partner === undefined) continue;
    links.push({ clipId: id, partnerId: partner });
    if (index.byId.has(partner) && !selectedSet.has(partner)) {
      added.add(partner);
      selectedSet.add(partner);
    }
  }

  const selectedIds = sortIdsByIndex([...selectedSet], index);
  const addedIds = sortIdsByIndex([...added], index);
  const companionIds = sortIdsByIndex(
    requested.map((id) => map.get(id)).filter((id) => id !== undefined),
    index,
  );
  const linkPairs = state.pairs
    .filter((p) => selectedSet.has(p.a) && selectedSet.has(p.b))
    .map((p) => Object.freeze({ ...p }));

  return {
    selectedIds,
    addedIds,
    companionIds,
    links,
    pairs: linkPairs,
  };
}

// ---------------------------------------------------------------------------
// Group state
// ---------------------------------------------------------------------------

function freezeGroup(group) {
  return Object.freeze({
    id: group.id,
    clipIds: Object.freeze([...group.clipIds]),
  });
}

function freezeGroupState(groups) {
  const sorted = [...groups].sort((a, b) => compareIds(a.id, b.id));
  return Object.freeze({ groups: Object.freeze(sorted.map(freezeGroup)) });
}

/** Create an immutable group state. Flat groups only (no nesting). */
export function createGroupState(initial = {}) {
  const rawGroups = Array.isArray(initial)
    ? initial
    : initial && Array.isArray(initial.groups)
      ? initial.groups
      : [];
  const groups = [];
  const seenGroupIds = new Set();
  const usedClipIds = new Set();

  for (const raw of rawGroups) {
    if (!raw || typeof raw !== 'object' || !isValidId(raw.id)) continue;
    if (seenGroupIds.has(raw.id)) continue;
    const clipIds = [];
    const localSeen = new Set();
    if (Array.isArray(raw.clipIds)) {
      for (const id of raw.clipIds) {
        if (!isValidId(id) || localSeen.has(id) || usedClipIds.has(id)) continue;
        localSeen.add(id);
        clipIds.push(id);
      }
    }
    seenGroupIds.add(raw.id);
    for (const id of clipIds) usedClipIds.add(id);
    groups.push({ id: raw.id, clipIds });
  }
  return freezeGroupState(groups);
}

function buildGroupMaps(groupState) {
  const state = createGroupState(groupState);
  const byId = new Map();
  const byClip = new Map();
  for (const group of state.groups) {
    byId.set(group.id, group);
    for (const clipId of group.clipIds) {
      if (!byClip.has(clipId)) byClip.set(clipId, group);
    }
  }
  return { state, byId, byClip };
}

/** Group that contains clipId, or null. */
export function getGroupForClip(groupState, clipId) {
  return buildGroupMaps(groupState).byClip.get(clipId) ?? null;
}

/** Group by id, or null. */
export function getGroupById(groupState, groupId) {
  return buildGroupMaps(groupState).byId.get(groupId) ?? null;
}

/** Group members as clip objects in deterministic timeline order. */
export function getGroupClips(groupState, clips, groupId) {
  const group = getGroupById(groupState, groupId);
  if (!group) return [];
  const index = indexClips(clips);
  const ids = group.clipIds.filter((id) => index.byId.has(id));
  return sortIdsByIndex(ids, index).map((id) => index.byId.get(id).clip);
}

function nextGroupId(state) {
  const existing = new Set(state.groups.map((group) => String(group.id)));
  let n = 1;
  while (existing.has(`g${n}`)) n += 1;
  return `g${n}`;
}

/**
 * Group selected clips. Nested groups are rejected: a clip may belong to at
 * most one group. Members are stored in timeline order.
 */
export function groupClips(groupState, clips, clipIds, options = {}) {
  const { state, byClip } = buildGroupMaps(groupState);
  const index = indexClips(clips);
  const ids = normalizeIdList(clipIds);

  for (const id of ids) {
    if (!index.byId.has(id)) {
      return {
        ok: false,
        state,
        group: null,
        changed: false,
        reason: reason(
          REASON_CODES.MISSING_CLIP,
          `clip not found: ${String(id)}`,
          { clipId: id },
        ),
      };
    }
  }
  if (ids.length < 2) {
    return {
      ok: false,
      state,
      group: null,
      changed: false,
      reason: reason(
        REASON_CODES.NOT_ENOUGH_CLIPS,
        'at least two clips are required to create a group',
        { count: ids.length },
      ),
    };
  }
  for (const id of ids) {
    const existing = byClip.get(id);
    if (existing) {
      return {
        ok: false,
        state,
        group: null,
        changed: false,
        reason: reason(
          REASON_CODES.CLIP_ALREADY_GROUPED,
          'clip already belongs to a group (nested groups are not allowed)',
          { clipId: id, groupId: existing.id },
        ),
      };
    }
  }

  let groupId;
  if (Object.prototype.hasOwnProperty.call(options, 'groupId')) {
    groupId = options.groupId;
    if (!isValidId(groupId)) {
      return {
        ok: false,
        state,
        group: null,
        changed: false,
        reason: reason(
          REASON_CODES.INVALID_GROUP_ID,
          'groupId must be a non-empty string or finite number',
        ),
      };
    }
    if (state.groups.some((group) => group.id === groupId)) {
      return {
        ok: false,
        state,
        group: null,
        changed: false,
        reason: reason(
          REASON_CODES.GROUP_ID_EXISTS,
          `group id already exists: ${String(groupId)}`,
          { groupId },
        ),
      };
    }
  } else {
    groupId = nextGroupId(state);
  }

  const sortedClipIds = sortIdsByIndex(ids, index);
  const group = { id: groupId, clipIds: sortedClipIds };
  const nextState = freezeGroupState([...state.groups, group]);
  return {
    ok: true,
    state: nextState,
    group: getGroupById(nextState, groupId),
    changed: true,
    reason: null,
  };
}

/**
 * Dissolve a group by group id or by any member clip id.
 * Clip data (order, track, times) is never modified by ungrouping.
 */
export function ungroupClips(groupState, clips, groupOrClipId) {
  const { state, byId, byClip } = buildGroupMaps(groupState);
  const group =
    byId.get(groupOrClipId) ??
    (byClip.has(groupOrClipId) ? byClip.get(groupOrClipId) : null);
  if (!group) {
    return {
      ok: false,
      state,
      group: null,
      clipIds: [],
      clips: cloneClipList(clips),
      changed: false,
      reason: reason(
        REASON_CODES.GROUP_NOT_FOUND,
        `group not found for: ${String(groupOrClipId)}`,
        { groupId: groupOrClipId },
      ),
    };
  }

  const nextState = freezeGroupState(
    state.groups.filter((candidate) => candidate.id !== group.id),
  );
  return {
    ok: true,
    state: nextState,
    group,
    clipIds: [...group.clipIds],
    clips: cloneClipList(clips),
    changed: true,
    reason: null,
  };
}

/**
 * Move a group by a time delta (seconds).
 *
 * - Delta is clamped so every member stays inside options.bounds (default
 *   start = 0, end = +Infinity).
 * - After clamping, collisions with non-group clips on the same track are
 *   checked (touching edges are allowed). Any collision blocks the whole move.
 * - Returns { ok, state, clips, proposedClips, movedIds, requestedDelta,
 *   delta, clamped, collisions, changed, reason }.
 */
export function moveGroup(groupState, clips, groupId, delta, options = {}) {
  const { state, byId } = buildGroupMaps(groupState);
  const group = byId.get(groupId);
  if (!group) {
    return {
      ok: false,
      state,
      clips: cloneClipList(clips),
      proposedClips: cloneClipList(clips),
      movedIds: [],
      requestedDelta: delta,
      delta: 0,
      clamped: false,
      collisions: [],
      changed: false,
      reason: reason(
        REASON_CODES.GROUP_NOT_FOUND,
        `group not found: ${String(groupId)}`,
        { groupId },
      ),
    };
  }
  if (!isFiniteNumber(delta)) {
    return {
      ok: false,
      state,
      clips: cloneClipList(clips),
      proposedClips: cloneClipList(clips),
      movedIds: [],
      requestedDelta: delta,
      delta: 0,
      clamped: false,
      collisions: [],
      changed: false,
      reason: reason(
        REASON_CODES.INVALID_DELTA,
        'delta must be a finite number of seconds',
      ),
    };
  }

  const index = indexClips(clips);
  const groupEntries = group.clipIds
    .map((id) => index.byId.get(id))
    .filter(Boolean);
  const movedIds = sortIdsByIndex(
    groupEntries.map((entry) => entry.id),
    index,
  );
  if (groupEntries.length === 0) {
    return {
      ok: false,
      state,
      clips: cloneClipList(clips),
      proposedClips: cloneClipList(clips),
      movedIds: [],
      requestedDelta: delta,
      delta: 0,
      clamped: false,
      collisions: [],
      changed: false,
      reason: reason(
        REASON_CODES.EMPTY_GROUP,
        'group has no clips in the current clip list',
        { groupId },
      ),
    };
  }

  let boundsStart = 0;
  let boundsEnd = Infinity;
  if (options.bounds !== undefined && options.bounds !== null) {
    const b = options.bounds;
    if (b.start !== undefined) {
      if (!isFiniteNumber(b.start)) {
        return {
          ok: false,
          state,
          clips: cloneClipList(clips),
          proposedClips: cloneClipList(clips),
          movedIds,
          requestedDelta: delta,
          delta: 0,
          clamped: false,
          collisions: [],
          changed: false,
          reason: reason(
            REASON_CODES.INVALID_BOUNDS,
            'bounds.start must be a finite number',
          ),
        };
      }
      boundsStart = b.start;
    }
    if (b.end !== undefined) {
      if (!isFiniteNumber(b.end)) {
        return {
          ok: false,
          state,
          clips: cloneClipList(clips),
          proposedClips: cloneClipList(clips),
          movedIds,
          requestedDelta: delta,
          delta: 0,
          clamped: false,
          collisions: [],
          changed: false,
          reason: reason(
            REASON_CODES.INVALID_BOUNDS,
            'bounds.end must be a finite number',
          ),
        };
      }
      boundsEnd = b.end;
    }
    if (boundsEnd < boundsStart) {
      return {
        ok: false,
        state,
        clips: cloneClipList(clips),
        proposedClips: cloneClipList(clips),
        movedIds,
        requestedDelta: delta,
        delta: 0,
        clamped: false,
        collisions: [],
        changed: false,
        reason: reason(
          REASON_CODES.INVALID_BOUNDS,
          'bounds.end must be greater than or equal to bounds.start',
        ),
      };
    }
  }

  const minStart = Math.min(...groupEntries.map((entry) => entry.start));
  const maxEnd = Math.max(...groupEntries.map((entry) => entry.end));
  const minDelta = boundsStart - minStart;
  const maxDelta = boundsEnd - maxEnd;
  let effectiveDelta;
  if (minDelta <= maxDelta) {
    effectiveDelta = Math.min(Math.max(delta, minDelta), maxDelta);
  } else {
    // Group is larger than the bounds: align its start to the lower bound.
    effectiveDelta = minDelta;
  }
  const clamped = effectiveDelta !== delta;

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
    const proposed = proposedById.get(clip.id);
    if (!proposed) return clip;
    return { ...clip, start: proposed.start, end: proposed.end };
  });

  if (collisions.length > 0) {
    return {
      ok: false,
      state,
      clips: cloneClipList(clips),
      proposedClips,
      movedIds,
      requestedDelta: delta,
      delta: effectiveDelta,
      clamped,
      collisions,
      changed: false,
      reason: reason(
        REASON_CODES.GROUP_COLLISION,
        'group move collides with other clips on the same track',
        { collisions },
      ),
    };
  }

  return {
    ok: true,
    state,
    clips: proposedClips,
    proposedClips,
    movedIds,
    requestedDelta: delta,
    delta: effectiveDelta,
    clamped,
    collisions: [],
    changed: effectiveDelta !== 0,
    reason: null,
  };
}

// ---------------------------------------------------------------------------
// Edit propagation (trim / split / delete)
// ---------------------------------------------------------------------------

/**
 * Expand target clips to all linked partners and group members transitively.
 * Returns ids sorted in timeline order.
 */
export function collectPropagationTargets(
  targetIds,
  clips,
  linkState,
  groupState,
) {
  const index = indexClips(clips);
  const { state: link, map: linkMap } = buildLinkMap(linkState);
  const { state: groupsState, byClip } = buildGroupMaps(groupState);

  const requested = normalizeIdList(targetIds).filter((id) => index.byId.has(id));
  const visited = new Set(requested);
  const queue = [...requested];
  const touchedGroupIds = new Set();

  while (queue.length > 0) {
    const id = queue.shift();
    const partner = linkMap.get(id);
    if (partner !== undefined && index.byId.has(partner) && !visited.has(partner)) {
      visited.add(partner);
      queue.push(partner);
    }
    const group = byClip.get(id);
    if (group) {
      touchedGroupIds.add(group.id);
      for (const memberId of group.clipIds) {
        if (index.byId.has(memberId) && !visited.has(memberId)) {
          visited.add(memberId);
          queue.push(memberId);
        }
      }
    }
  }

  const primaryIds = sortIdsByIndex(requested, index);
  const targetIdList = sortIdsByIndex([...visited], index);
  const primarySet = new Set(primaryIds);
  const companionIds = targetIdList.filter((id) => !primarySet.has(id));
  const linkedPairs = link.pairs
    .filter((pair) => visited.has(pair.a) && visited.has(pair.b))
    .map((pair) => Object.freeze({ ...pair }));

  return {
    targetIds: targetIdList,
    primaryIds,
    companionIds,
    linkedPairs,
    groupIds: [...touchedGroupIds].sort(compareIds),
  };
}

function normalizeTrackSet(values) {
  if (values instanceof Set) return values;
  if (Array.isArray(values)) return new Set(values);
  return new Set();
}

/**
 * Plan companion targets for trim/split/delete.
 *
 * Locked clips (`clip.locked === true` / `clip.lock === true`) or clips on a
 * locked track (options.lockedTrackIds / options.lockedTracks) block the whole
 * operation: on failure `appliedIds` is empty (no partial apply).
 *
 * Returns { ok, operation, targetIds, primaryIds, companionIds, linkedPairs,
 * groupIds, blocked, appliedIds, reason }.
 */
export function planEditPropagation(
  operation,
  targetIds,
  clips,
  linkState,
  groupState,
  options = {},
) {
  const op = typeof operation === 'string' ? operation.toLowerCase() : operation;
  if (!Object.values(EDIT_OPERATIONS).includes(op)) {
    return {
      ok: false,
      operation: operation ?? null,
      targetIds: [],
      primaryIds: [],
      companionIds: [],
      linkedPairs: [],
      groupIds: [],
      blocked: [],
      appliedIds: [],
      reason: reason(
        REASON_CODES.INVALID_OPERATION,
        'operation must be trim, split, or delete',
        { operation: operation ?? null },
      ),
    };
  }

  const index = indexClips(clips);
  const requested = normalizeIdList(targetIds);
  if (requested.length === 0) {
    return {
      ok: false,
      operation: op,
      targetIds: [],
      primaryIds: [],
      companionIds: [],
      linkedPairs: [],
      groupIds: [],
      blocked: [],
      appliedIds: [],
      reason: reason(REASON_CODES.NO_TARGETS, 'no target clips were provided'),
    };
  }

  const missing = requested.filter((id) => !index.byId.has(id));
  if (missing.length > 0) {
    return {
      ok: false,
      operation: op,
      targetIds: [],
      primaryIds: [],
      companionIds: [],
      linkedPairs: [],
      groupIds: [],
      blocked: [],
      appliedIds: [],
      reason: reason(
        REASON_CODES.MISSING_CLIP,
        `clip not found: ${String(missing[0])}`,
        { clipId: missing[0], missingIds: missing },
      ),
    };
  }

  const expansion = collectPropagationTargets(
    requested,
    clips,
    linkState,
    groupState,
  );
  const lockedTracks = normalizeTrackSet(
    options.lockedTrackIds ?? options.lockedTracks,
  );
  const lockedClips = normalizeTrackSet(options.lockedClipIds);
  const blocked = [];

  for (const id of expansion.targetIds) {
    const entry = index.byId.get(id);
    const clipLocked =
      entry.clip.locked === true ||
      entry.clip.lock === true ||
      lockedClips.has(id);
    const trackLocked =
      entry.clip.trackLocked === true || lockedTracks.has(entry.track);
    if (clipLocked) {
      blocked.push(
        Object.freeze({
          clipId: id,
          code: REASON_CODES.LOCKED_CLIP,
          track: entry.track,
        }),
      );
    }
    if (trackLocked) {
      blocked.push(
        Object.freeze({
          clipId: id,
          code: REASON_CODES.LOCKED_TRACK,
          track: entry.track,
        }),
      );
    }
  }

  if (blocked.length > 0) {
    const first = blocked[0];
    return {
      ok: false,
      operation: op,
      targetIds: expansion.targetIds,
      primaryIds: expansion.primaryIds,
      companionIds: expansion.companionIds,
      linkedPairs: expansion.linkedPairs,
      groupIds: expansion.groupIds,
      blocked,
      appliedIds: [],
      reason: reason(
        first.code,
        first.code === REASON_CODES.LOCKED_CLIP
          ? `clip is locked: ${String(first.clipId)}`
          : `track is locked: ${String(first.track)}`,
        {
          clipId: first.clipId,
          track: first.track,
          blocked,
        },
      ),
    };
  }

  return {
    ok: true,
    operation: op,
    targetIds: expansion.targetIds,
    primaryIds: expansion.primaryIds,
    companionIds: expansion.companionIds,
    linkedPairs: expansion.linkedPairs,
    groupIds: expansion.groupIds,
    blocked: [],
    appliedIds: [...expansion.targetIds],
    reason: null,
  };
}

/**
 * Delete target clips and all linked/group companions atomically.
 * Links touching deleted clips are removed; groups shrink to remaining members
 * and dissolve when fewer than two members remain.
 */
export function applyPropagatedDelete(
  targetIds,
  clips,
  linkState,
  groupState,
  options = {},
) {
  const { state: normalizedLink } = buildLinkMap(linkState);
  const { state: normalizedGroups } = buildGroupMaps(groupState);
  const plan = planEditPropagation(
    EDIT_OPERATIONS.DELETE,
    targetIds,
    clips,
    normalizedLink,
    normalizedGroups,
    options,
  );

  if (!plan.ok) {
    return {
      ok: false,
      clips: cloneClipList(clips),
      linkState: normalizedLink,
      groupState: normalizedGroups,
      deletedIds: [],
      plan,
      changed: false,
      reason: plan.reason,
    };
  }

  const deletedSet = new Set(plan.appliedIds);
  const nextClips = cloneClipList(clips).filter(
    (clip) => !clip || typeof clip !== 'object' || !deletedSet.has(clip.id),
  );
  const nextLinkState = freezeLinkState(
    normalizedLink.pairs.filter(
      (pair) => !deletedSet.has(pair.a) && !deletedSet.has(pair.b),
    ),
  );
  const nextGroups = [];
  for (const group of normalizedGroups.groups) {
    const remaining = group.clipIds.filter((id) => !deletedSet.has(id));
    if (remaining.length >= 2) {
      nextGroups.push({ id: group.id, clipIds: remaining });
    }
  }
  const nextGroupState = freezeGroupState(nextGroups);

  return {
    ok: true,
    clips: nextClips,
    linkState: nextLinkState,
    groupState: nextGroupState,
    deletedIds: [...plan.appliedIds],
    plan,
    changed: plan.appliedIds.length > 0,
    reason: null,
  };
}

// ---------------------------------------------------------------------------
// Screen state (badges, group boundaries, action availability)
// ---------------------------------------------------------------------------

/** Per-clip link/group badge stage in deterministic timeline order. */
export function getClipBadges(clips, linkState, groupState) {
  const index = indexClips(clips);
  const { map: linkMap } = buildLinkMap(linkState);
  const { byClip } = buildGroupMaps(groupState);

  return index.list.map((entry) => {
    const partner = linkMap.get(entry.id);
    const linked = partner !== undefined;
    const group = byClip.get(entry.id) ?? null;
    const grouped = group !== null;
    const badgeLevel = (linked ? 1 : 0) + (grouped ? 1 : 0);
    let badgeStage = BADGE_STAGES.NONE;
    if (linked && grouped) badgeStage = BADGE_STAGES.BOTH;
    else if (linked) badgeStage = BADGE_STAGES.LINK;
    else if (grouped) badgeStage = BADGE_STAGES.GROUP;

    const badges = [];
    if (linked) badges.push(BADGE_STAGES.LINK);
    if (grouped) badges.push(BADGE_STAGES.GROUP);

    return Object.freeze({
      clipId: entry.id,
      track: entry.track,
      start: entry.start,
      end: entry.end,
      badgeStage,
      badgeLevel,
      badges: Object.freeze(badges),
      link: Object.freeze({
        linked,
        level: linked ? 1 : 0,
        partnerId: linked ? partner : null,
        badge: linked ? BADGE_STAGES.LINK : BADGE_STAGES.NONE,
      }),
      group: Object.freeze({
        grouped,
        level: grouped ? 1 : 0,
        groupId: grouped ? group.id : null,
        badge: grouped ? BADGE_STAGES.GROUP : BADGE_STAGES.NONE,
      }),
    });
  });
}

/** Display bounds for each group (time range, tracks, per-track ranges). */
export function getGroupBoundaries(clips, groupState) {
  const index = indexClips(clips);
  const { state } = buildGroupMaps(groupState);

  const boundaries = state.groups.map((group) => {
    const entries = group.clipIds
      .map((id) => index.byId.get(id))
      .filter(Boolean);
    if (entries.length === 0) {
      return Object.freeze({
        groupId: group.id,
        clipIds: Object.freeze([]),
        start: null,
        end: null,
        duration: 0,
        trackStart: null,
        trackEnd: null,
        tracks: Object.freeze([]),
        trackRanges: Object.freeze([]),
        empty: true,
      });
    }

    entries.sort(compareClips);
    const clipIds = entries.map((entry) => entry.id);
    const start = Math.min(...entries.map((entry) => entry.start));
    const end = Math.max(...entries.map((entry) => entry.end));
    const trackEntries = [...entries].sort((a, b) =>
      compareTrack(a.track, b.track),
    );
    const tracks = [];
    const trackRangeMap = new Map();
    for (const entry of trackEntries) {
      const key = `${typeof entry.track}:${String(entry.track)}`;
      if (!trackRangeMap.has(key)) {
        tracks.push(entry.track);
        trackRangeMap.set(key, {
          track: entry.track,
          start: entry.start,
          end: entry.end,
          clipIds: [entry.id],
        });
      } else {
        const range = trackRangeMap.get(key);
        range.start = Math.min(range.start, entry.start);
        range.end = Math.max(range.end, entry.end);
        range.clipIds.push(entry.id);
      }
    }
    const trackRanges = [...trackRangeMap.values()].map((range) =>
      Object.freeze({
        track: range.track,
        start: range.start,
        end: range.end,
        clipIds: Object.freeze(sortIdsByIndex(range.clipIds, index)),
      }),
    );

    return Object.freeze({
      groupId: group.id,
      clipIds: Object.freeze(clipIds),
      start,
      end,
      duration: end - start,
      trackStart: tracks[0],
      trackEnd: tracks[tracks.length - 1],
      tracks: Object.freeze(tracks),
      trackRanges: Object.freeze(trackRanges),
      empty: false,
    });
  });

  boundaries.sort((a, b) => {
    if (a.empty !== b.empty) return a.empty ? 1 : -1;
    if (!a.empty && a.start !== b.start) return a.start - b.start;
    return compareIds(a.groupId, b.groupId);
  });
  return Object.freeze(boundaries);
}

function actionState(enabled, disabledReason = null) {
  return Object.freeze({ enabled, reason: disabledReason });
}

/** Action availability + disabled reasons for the current selection. */
export function getActionAvailability(
  clips,
  selection,
  linkState,
  groupState,
) {
  const index = indexClips(clips);
  const selectedIds = sortIdsByIndex(
    normalizeIdList(selection).filter((id) => index.byId.has(id)),
    index,
  );
  const { map: linkMap } = buildLinkMap(linkState);
  const { byClip } = buildGroupMaps(groupState);

  let link;
  if (selectedIds.length === 0) {
    link = actionState(
      false,
      reason(REASON_CODES.NO_SELECTION, 'select clips first'),
    );
  } else if (selectedIds.length !== 2) {
    link = actionState(
      false,
      reason(
        REASON_CODES.NEED_TWO_CLIPS,
        'link requires exactly two selected clips',
        { selectedCount: selectedIds.length },
      ),
    );
  } else {
    const [a, b] = selectedIds;
    const aPartner = linkMap.get(a);
    const bPartner = linkMap.get(b);
    if (aPartner === b && bPartner === a) {
      link = actionState(
        false,
        reason(REASON_CODES.ALREADY_LINKED, 'clips are already linked', {
          clipId: a,
          partnerId: b,
        }),
      );
    } else if (aPartner !== undefined || bPartner !== undefined) {
      const conflictClip = aPartner !== undefined ? a : b;
      const linkedTo = aPartner !== undefined ? aPartner : bPartner;
      link = actionState(
        false,
        reason(
          REASON_CODES.CLIP_ALREADY_LINKED,
          'clip is already linked to another clip',
          { clipId: conflictClip, linkedTo },
        ),
      );
    } else {
      link = actionState(true);
    }
  }

  let unlink;
  if (selectedIds.length === 0) {
    unlink = actionState(
      false,
      reason(REASON_CODES.NO_SELECTION, 'select clips first'),
    );
  } else if (!selectedIds.some((id) => linkMap.has(id))) {
    unlink = actionState(
      false,
      reason(REASON_CODES.NO_LINKED_CLIP, 'no linked clip is selected'),
    );
  } else {
    unlink = actionState(true);
  }

  let group;
  if (selectedIds.length === 0) {
    group = actionState(
      false,
      reason(REASON_CODES.NO_SELECTION, 'select clips first'),
    );
  } else if (selectedIds.length < 2) {
    group = actionState(
      false,
      reason(
        REASON_CODES.NEED_AT_LEAST_TWO_CLIPS,
        'group requires at least two selected clips',
        { selectedCount: selectedIds.length },
      ),
    );
  } else {
    const groupedClip = selectedIds.find((id) => byClip.has(id));
    if (groupedClip !== undefined) {
      group = actionState(
        false,
        reason(
          REASON_CODES.CLIP_ALREADY_GROUPED,
          'clip already belongs to a group (nested groups are not allowed)',
          { clipId: groupedClip, groupId: byClip.get(groupedClip).id },
        ),
      );
    } else {
      group = actionState(true);
    }
  }

  let ungroup;
  if (selectedIds.length === 0) {
    ungroup = actionState(
      false,
      reason(REASON_CODES.NO_SELECTION, 'select clips first'),
    );
  } else if (!selectedIds.some((id) => byClip.has(id))) {
    ungroup = actionState(
      false,
      reason(REASON_CODES.NO_GROUPED_CLIP, 'no grouped clip is selected'),
    );
  } else {
    ungroup = actionState(true);
  }

  return Object.freeze({
    link,
    unlink,
    group,
    ungroup,
  });
}

/**
 * Full screen state snapshot for the timeline UI / AI recipe.
 * Returns { selectedIds, clipBadges, groupBoundaries, actions }.
 */
export function computeScreenState(clips, selection, linkState, groupState) {
  const index = indexClips(clips);
  const selectedIds = sortIdsByIndex(
    normalizeIdList(selection).filter((id) => index.byId.has(id)),
    index,
  );
  return {
    selectedIds,
    clipBadges: getClipBadges(clips, linkState, groupState),
    groupBoundaries: getGroupBoundaries(clips, groupState),
    actions: getActionAvailability(clips, selection, linkState, groupState),
  };
}
