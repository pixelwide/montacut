/**
 * monta-cut clip selection core (DOM independent, pure functions).
 *
 * Clip shape: { id: string|number, track: number|string, start: number, end: number, ... }
 * State shape: { selectedIds: Array<string|number>, anchorId: string|number|null }
 *
 * Every command returns:
 *   { state, changes: { added, removed }, changed, selectionChanged }
 * - state is a new frozen object; the input state is never mutated.
 * - added/removed are deterministic id lists (timeline order for surviving clips).
 * - changed is true when ids or anchor changed.
 * - selectionChanged is true only when added/removed is non-empty.
 */

export const RUBBERBAND_MODES = Object.freeze({
  REPLACE: 'replace',
  ADD: 'add',
  SUBTRACT: 'subtract',
});

const EMPTY_MODIFIERS = Object.freeze({
  toggle: false,
  range: false,
  additive: false,
  subtractive: false,
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidId(value) {
  return (
    (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isFinite(value))
  );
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

function compareIds(a, b) {
  const as = String(a);
  const bs = String(b);
  if (as < bs) return -1;
  if (as > bs) return 1;
  return 0;
}

/** Deterministic clip order: track, start, end, id. */
export function compareClips(a, b) {
  const t = compareTrack(a.track, b.track);
  if (t !== 0) return t;
  if (a.start !== b.start) return a.start - b.start;
  if (a.end !== b.end) return a.end - b.end;
  return compareIds(a.id, b.id);
}

function normalizeClip(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { id } = raw;
  if (!isValidId(id)) return null;

  let start = raw.start;
  let end = raw.end;
  if (!isFiniteNumber(start) || !isFiniteNumber(end)) return null;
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

  return { clip: raw, id, track, start, end };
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

/** Sort clip objects deterministically (invalid clips are dropped). */
export function sortClips(clips) {
  return indexClips(clips).list.map((entry) => entry.clip);
}

function normalizeModifiers(modifiers) {
  if (modifiers === undefined || modifiers === null) return EMPTY_MODIFIERS;

  if (typeof modifiers === 'string') {
    const key = modifiers.toLowerCase();
    const result = { ...EMPTY_MODIFIERS };
    if (key === 'toggle' || key === 'ctrl' || key === 'meta' || key === 'cmd') {
      result.toggle = true;
    } else if (key === 'range' || key === 'shift') {
      result.range = true;
    } else if (key === 'add' || key === 'additive' || key === 'union') {
      result.additive = true;
    } else if (key === 'subtract' || key === 'subtractive' || key === 'difference') {
      result.subtractive = true;
    } else if (key === 'range-add' || key === 'shift-add') {
      result.range = true;
      result.additive = true;
    }
    return result;
  }

  if (typeof modifiers !== 'object') return EMPTY_MODIFIERS;

  const result = { ...EMPTY_MODIFIERS };
  if (modifiers.toggle === true) result.toggle = true;
  if (modifiers.range === true) result.range = true;
  if (modifiers.additive === true) result.additive = true;
  if (modifiers.subtractive === true) result.subtractive = true;

  if (modifiers.shiftKey === true) result.range = true;
  if (modifiers.ctrlKey === true || modifiers.metaKey === true) result.toggle = true;
  if (modifiers.altKey === true) result.subtractive = true;

  if (modifiers.mode === RUBBERBAND_MODES.ADD) result.additive = true;
  if (modifiers.mode === RUBBERBAND_MODES.SUBTRACT) result.subtractive = true;

  return result;
}

export { normalizeModifiers };

function normalizeState(rawState) {
  const selectedIds = [];
  const seen = new Set();
  if (rawState && Array.isArray(rawState.selectedIds)) {
    for (const id of rawState.selectedIds) {
      if (!isValidId(id) || seen.has(id)) continue;
      seen.add(id);
      selectedIds.push(id);
    }
  }
  const anchorId =
    rawState && isValidId(rawState.anchorId) ? rawState.anchorId : null;
  return { selectedIds, anchorId };
}

function freezeState(selectedIds, anchorId) {
  return Object.freeze({
    selectedIds: Object.freeze([...selectedIds]),
    anchorId: anchorId ?? null,
  });
}

/** Compute added/removed id lists between two id collections. */
export function diffSelection(prevIds, nextIds) {
  const prev = Array.isArray(prevIds) ? prevIds : [];
  const next = Array.isArray(nextIds) ? nextIds : [];
  const prevSet = new Set(prev);
  const nextSet = new Set(next);
  const added = [];
  const removed = [];
  const addedSeen = new Set();
  const removedSeen = new Set();

  for (const id of next) {
    if (!prevSet.has(id) && !addedSeen.has(id)) {
      addedSeen.add(id);
      added.push(id);
    }
  }
  for (const id of prev) {
    if (!nextSet.has(id) && !removedSeen.has(id)) {
      removedSeen.add(id);
      removed.push(id);
    }
  }
  return { added, removed };
}

/** Create an immutable selection state. */
export function createSelectionState(initial = {}) {
  const state = normalizeState(initial);
  return freezeState(state.selectedIds, state.anchorId);
}

function sortSelectedIds(ids, index) {
  const unique = [];
  const seen = new Set();
  for (const id of ids) {
    if (!isValidId(id) || seen.has(id) || !index.byId.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  const order = new Map();
  index.list.forEach((entry, position) => order.set(entry.id, position));
  unique.sort((a, b) => order.get(a) - order.get(b));
  return unique;
}

function buildResult(prevState, nextIds, nextAnchor, index) {
  const selectedIds = sortSelectedIds(nextIds, index);
  const anchorId =
    selectedIds.length > 0 && isValidId(nextAnchor) && index.byId.has(nextAnchor)
      ? nextAnchor
      : null;
  const changes = diffSelection(prevState.selectedIds, selectedIds);
  const selectionChanged = changes.added.length > 0 || changes.removed.length > 0;
  const changed = selectionChanged || prevState.anchorId !== anchorId;
  return {
    state: freezeState(selectedIds, anchorId),
    changes,
    changed,
    selectionChanged,
  };
}

function normalizeStateForIndex(rawState) {
  // Keep stale ids in prevState so commands/prune report them as removed.
  return normalizeState(rawState);
}

/** Normalize/clean an arbitrary state against the current clip list. */
export function normalizeSelectionState(state, clips) {
  const index = indexClips(clips);
  const base = normalizeState(state);
  const selectedIds = sortSelectedIds(base.selectedIds, index);
  const anchorId =
    selectedIds.length > 0 &&
    base.anchorId !== null &&
    index.byId.has(base.anchorId)
      ? base.anchorId
      : null;
  return freezeState(selectedIds, anchorId);
}

/** Remove ids (and anchor) that no longer exist in clips. */
export function pruneSelection(state, clips) {
  const index = indexClips(clips);
  const prev = normalizeStateForIndex(state);
  return buildResult(prev, prev.selectedIds, prev.anchorId, index);
}

/** Replace the selection programmatically (AI / API path). */
export function setSelection(state, clips, ids, options = {}) {
  const index = indexClips(clips);
  const prev = normalizeStateForIndex(state, index);
  const inputIds = Array.isArray(ids) ? ids : [];

  let nextAnchor;
  if (Object.prototype.hasOwnProperty.call(options, 'anchorId')) {
    nextAnchor = options.anchorId;
  } else {
    nextAnchor = prev.anchorId;
  }
  return buildResult(prev, inputIds, nextAnchor, index);
}

/** Click on empty timeline area: clears selection unless toggle modifier held. */
export function clickEmpty(state, clips, modifiers) {
  const index = indexClips(clips);
  const prev = normalizeStateForIndex(state, index);
  const mods = normalizeModifiers(modifiers);
  if (mods.toggle || mods.additive) {
    return buildResult(prev, prev.selectedIds, prev.anchorId, index);
  }
  return buildResult(prev, [], null, index);
}

function rangeIdsBetween(anchorId, targetId, list) {
  const anchorPos = list.findIndex((entry) => entry.id === anchorId);
  const targetPos = list.findIndex((entry) => entry.id === targetId);
  if (anchorPos === -1 || targetPos === -1) return [];
  const lo = Math.min(anchorPos, targetPos);
  const hi = Math.max(anchorPos, targetPos);
  return list.slice(lo, hi + 1).map((entry) => entry.id);
}

/**
 * Single click on a clip with optional modifiers.
 * - none: replace selection with the clip, anchor = clip
 * - toggle (ctrl/meta): toggle the clip, anchor = clip
 * - range (shift): select anchor..clip in timeline order; add modifier keeps existing
 * - unknown/empty id: behaves like clickEmpty
 */
export function selectClip(state, clips, clipId, modifiers) {
  const index = indexClips(clips);
  const prev = normalizeStateForIndex(state, index);
  const mods = normalizeModifiers(modifiers);

  if (!isValidId(clipId) || !index.byId.has(clipId)) {
    if (mods.toggle || mods.additive) {
      return buildResult(prev, prev.selectedIds, prev.anchorId, index);
    }
    return buildResult(prev, [], null, index);
  }

  if (mods.range) {
    const anchorId =
      prev.anchorId !== null && index.byId.has(prev.anchorId) ? prev.anchorId : clipId;
    const rangeIds = rangeIdsBetween(anchorId, clipId, index.list);
    const nextIds =
      mods.toggle || mods.additive
        ? [...prev.selectedIds, ...rangeIds]
        : rangeIds;
    return buildResult(prev, nextIds, anchorId, index);
  }

  if (mods.subtractive) {
    const nextIds = prev.selectedIds.filter((id) => id !== clipId);
    return buildResult(prev, nextIds, prev.anchorId, index);
  }

  if (mods.toggle) {
    const nextIds = prev.selectedIds.includes(clipId)
      ? prev.selectedIds.filter((id) => id !== clipId)
      : [...prev.selectedIds, clipId];
    return buildResult(prev, nextIds, clipId, index);
  }

  if (mods.additive) {
    return buildResult(prev, [...prev.selectedIds, clipId], clipId, index);
  }

  return buildResult(prev, [clipId], clipId, index);
}

/** Toggle a single clip selection (convenience wrapper). */
export function toggleClip(state, clips, clipId) {
  return selectClip(state, clips, clipId, 'toggle');
}

/** Shift-range selection from the current anchor to targetId. */
export function selectRange(state, clips, targetId, modifiers) {
  const mods = normalizeModifiers(modifiers);
  return selectClip(state, clips, targetId, { ...mods, range: true });
}

function normalizeRangeBound(value) {
  if (isFiniteNumber(value)) return value;
  if (typeof value === 'string' && value.length > 0) return value;
  return null;
}

/**
 * Rubberband (marquee) selection.
 * rect: { start, end, trackStart, trackEnd }
 * - time bounds are finite numbers; reversed bounds are swapped
 * - track bounds are finite numbers or track id strings; reversed bounds are swapped
 * - invalid rect (missing/NaN bounds) returns the state unchanged
 * - overlap is inclusive on both time and track bounds
 * - modes: replace (default), add (union), subtract (difference)
 */
export function applyRubberband(state, clips, rect, modifiers) {
  const index = indexClips(clips);
  const prev = normalizeStateForIndex(state, index);
  const mods = normalizeModifiers(modifiers);

  if (!rect || typeof rect !== 'object') {
    return buildResult(prev, prev.selectedIds, prev.anchorId, index);
  }

  const start = rect.start;
  const end = rect.end;
  if (!isFiniteNumber(start) || !isFiniteNumber(end)) {
    return buildResult(prev, prev.selectedIds, prev.anchorId, index);
  }

  const trackStart = normalizeRangeBound(rect.trackStart);
  const trackEnd = normalizeRangeBound(rect.trackEnd);
  if (trackStart === null || trackEnd === null) {
    return buildResult(prev, prev.selectedIds, prev.anchorId, index);
  }

  const timeLo = Math.min(start, end);
  const timeHi = Math.max(start, end);
  const trackLo = compareTrack(trackStart, trackEnd) <= 0 ? trackStart : trackEnd;
  const trackHi = trackLo === trackStart ? trackEnd : trackStart;

  const hits = [];
  for (const entry of index.list) {
    if (entry.end < timeLo || entry.start > timeHi) continue;
    if (compareTrack(entry.track, trackLo) < 0) continue;
    if (compareTrack(entry.track, trackHi) > 0) continue;
    hits.push(entry.id);
  }

  let mode = RUBBERBAND_MODES.REPLACE;
  if (mods.subtractive) {
    mode = RUBBERBAND_MODES.SUBTRACT;
  } else if (mods.additive || mods.toggle || mods.range) {
    mode = RUBBERBAND_MODES.ADD;
  }
  if (modifiers && typeof modifiers === 'object' && typeof modifiers.mode === 'string') {
    const requested = modifiers.mode.toLowerCase();
    if (requested === RUBBERBAND_MODES.ADD) mode = RUBBERBAND_MODES.ADD;
    else if (requested === RUBBERBAND_MODES.SUBTRACT) mode = RUBBERBAND_MODES.SUBTRACT;
    else if (requested === RUBBERBAND_MODES.REPLACE) mode = RUBBERBAND_MODES.REPLACE;
  }

  if (mode === RUBBERBAND_MODES.ADD) {
    return buildResult(prev, [...prev.selectedIds, ...hits], prev.anchorId, index);
  }

  if (mode === RUBBERBAND_MODES.SUBTRACT) {
    const hitSet = new Set(hits);
    const nextIds = prev.selectedIds.filter((id) => !hitSet.has(id));
    return buildResult(prev, nextIds, prev.anchorId, index);
  }

  const nextAnchor = hits.length > 0 ? hits[0] : null;
  return buildResult(prev, hits, nextAnchor, index);
}

/** Selected clip objects in deterministic timeline order. */
export function getSelectedClips(state, clips) {
  const index = indexClips(clips);
  return sortSelectedIds(normalizeStateForIndex(state).selectedIds, index).map(
    (id) => index.byId.get(id).clip,
  );
}

/** Selected ids in deterministic timeline order (invalid ids removed). */
export function getSelectedIds(state, clips) {
  const index = indexClips(clips);
  return sortSelectedIds(normalizeStateForIndex(state).selectedIds, index);
}

/** Check whether a clip id is currently selected. */
export function isSelected(state, clipId) {
  return Boolean(
    state && Array.isArray(state.selectedIds) && state.selectedIds.includes(clipId),
  );
}

/** Deterministic ordering of clip ids for a given clip list. */
export function sortIdsByTimeline(ids, clips) {
  const index = indexClips(clips);
  return sortSelectedIds(Array.isArray(ids) ? ids : [], index);
}
