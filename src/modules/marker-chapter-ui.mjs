// @ts-nocheck
/**
 * monta-cut marker / chapter editing UI core (pure, DOM-free)
 *
 * - All times are in seconds on the timeline (0 .. duration).
 * - Every function is pure: it never mutates inputs and returns plain objects.
 * - Plans returned by plan* functions are executed by the caller
 *   (applyMarkerPlan is provided as an optional convenience).
 */

export const MARKER_TYPES = Object.freeze({
  POINT: 'point',
  RANGE: 'range',
});

export const MARKER_KINDS = Object.freeze({
  CHAPTER: 'chapter',
  HIGHLIGHT: 'highlight',
  NOTE: 'note',
  CUT: 'cut',
});

export const MARKER_COLORS = Object.freeze({
  chapter: '#2563eb',
  highlight: '#f59e0b',
  note: '#10b981',
  cut: '#ef4444',
});

export const DEFAULT_MIN_CHAPTER_LENGTH = 10;
export const DEFAULT_SNAP_THRESHOLD = 0.15;

const EPSILON = 1e-6;

function roundTime(value) {
  return Math.round(value * 1e6) / 1e6;
}

function toFiniteNumber(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function clampTime(value, max) {
  const upper = Number.isFinite(max) ? max : Infinity;
  return Math.min(Math.max(value, 0), upper);
}

function resolveDuration(duration, markers) {
  if (Number.isFinite(duration) && duration >= 0) return roundTime(duration);
  let max = 0;
  for (const marker of markers || []) {
    if (!marker || typeof marker !== 'object') continue;
    max = Math.max(max, markerEnd(marker));
  }
  return roundTime(max);
}

export function markerStart(marker) {
  if (!marker || typeof marker !== 'object') return 0;
  const raw = marker.type === MARKER_TYPES.RANGE ? marker.start : marker.time;
  return Number.isFinite(raw) ? raw : 0;
}

export function markerEnd(marker) {
  if (!marker || typeof marker !== 'object') return 0;
  if (marker.type === MARKER_TYPES.RANGE) {
    const start = markerStart(marker);
    const end = Number.isFinite(marker.end) ? marker.end : start;
    return Math.max(start, end);
  }
  return markerStart(marker);
}

/**
 * Normalize a single marker (point or range) and clamp it to [0, duration].
 */
export function normalizeMarker(marker, { duration = Infinity } = {}) {
  if (!marker || typeof marker !== 'object') {
    throw new TypeError('marker must be an object');
  }
  const max = Number.isFinite(duration) && duration >= 0 ? duration : Infinity;
  const type = marker.type === MARKER_TYPES.RANGE ? MARKER_TYPES.RANGE : MARKER_TYPES.POINT;
  const kind = typeof marker.kind === 'string' && marker.kind.trim()
    ? marker.kind.trim()
    : MARKER_KINDS.NOTE;
  const color = typeof marker.color === 'string' && marker.color.trim()
    ? marker.color.trim()
    : (MARKER_COLORS[kind] || '#2563eb');
  const label = typeof marker.label === 'string' ? marker.label.trim() : '';
  const id = typeof marker.id === 'string' ? marker.id : '';

  const base = { ...marker, id, type, kind, color, label };

  if (type === MARKER_TYPES.RANGE) {
    let start = toFiniteNumber(marker.start, toFiniteNumber(marker.time, 0));
    let end = toFiniteNumber(marker.end, start);
    if (end < start) [start, end] = [end, start];
    start = clampTime(start, max);
    end = clampTime(end, max);
    delete base.time;
    return { ...base, start: roundTime(start), end: roundTime(end) };
  }

  const time = clampTime(toFiniteNumber(marker.time, toFiniteNumber(marker.start, 0)), max);
  delete base.start;
  delete base.end;
  return { ...base, time: roundTime(time) };
}

function compareMarkers(a, b) {
  const as = markerStart(a);
  const bs = markerStart(b);
  if (as !== bs) return as - bs;
  const ae = markerEnd(a);
  const be = markerEnd(b);
  if (ae !== be) return ae - be;
  if (a.type !== b.type) return a.type === MARKER_TYPES.POINT ? -1 : 1;
  return String(a.id).localeCompare(String(b.id));
}

export function sortMarkers(markers = [], { direction = 'asc' } = {}) {
  const dir = direction === 'desc' ? -1 : 1;
  return [...markers].sort((a, b) => compareMarkers(a, b) * dir);
}

function mergeLabels(a, b) {
  const parts = [];
  for (const raw of [a, b]) {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) continue;
    for (const piece of text.split(' / ')) {
      const p = piece.trim();
      if (p && !parts.includes(p)) parts.push(p);
    }
  }
  return parts.join(' / ');
}

function duplicateKey(marker, mergeBy) {
  const geometry = marker.type === MARKER_TYPES.RANGE
    ? `range|${roundTime(marker.start)}|${roundTime(marker.end)}`
    : `point|${roundTime(marker.time)}`;
  return mergeBy === 'geometry' ? geometry : `${geometry}|${marker.kind}`;
}

/**
 * Merge duplicate markers at the same geometry.
 * - point markers at the same time (and kind by default)
 * - range markers with identical start/end (and kind by default)
 * Merged marker keeps the first id/color/kind and combines unique labels.
 */
export function mergeDuplicateMarkers(markers = [], { mergeBy = 'geometry+kind' } = {}) {
  const sorted = sortMarkers(markers, { direction: 'asc' });
  const result = [];
  const indexByKey = new Map();

  for (const marker of sorted) {
    const key = duplicateKey(marker, mergeBy);
    if (!indexByKey.has(key)) {
      indexByKey.set(key, result.length);
      result.push({ ...marker });
      continue;
    }
    const existing = result[indexByKey.get(key)];
    existing.label = mergeLabels(existing.label, marker.label);
    const existingIds = existing.mergedIds ? [...existing.mergedIds] : [existing.id];
    const incomingIds = Array.isArray(marker.mergedIds) ? marker.mergedIds : [marker.id];
    for (const id of incomingIds) {
      if (!existingIds.includes(id)) existingIds.push(id);
    }
    existing.mergedIds = existingIds;
    existing.mergedCount = (existing.mergedCount || 1) + (marker.mergedCount || 1);
  }

  return result;
}

/**
 * Normalize, clamp, sort, and (optionally) merge duplicates.
 */
export function normalizeMarkers(markers = [], {
  duration = Infinity,
  mergeDuplicates = true,
  mergeBy = 'geometry+kind',
} = {}) {
  if (!Array.isArray(markers)) return [];
  const usedIds = new Set(markers.filter(m => m && typeof m === 'object' && m.id).map(m => m.id));
  let autoIndex = 1;
  const normalized = [];
  for (const raw of markers) {
    if (!raw || typeof raw !== 'object') continue;
    let id = raw.id;
    if (typeof id !== 'string' || !id) {
      while (usedIds.has(`marker-${autoIndex}`)) autoIndex += 1;
      id = `marker-${autoIndex}`;
      usedIds.add(id);
      autoIndex += 1;
    }
    normalized.push(normalizeMarker({ ...raw, id }, { duration }));
  }
  let result = sortMarkers(normalized, { direction: 'asc' });
  if (mergeDuplicates) result = mergeDuplicateMarkers(result, { mergeBy });
  return result;
}

/**
 * Create a normalized marker with deterministic id generation.
 */
export function createMarker(input = {}, { duration = Infinity, existingMarkers = [] } = {}) {
  const usedIds = new Set(
    (existingMarkers || []).filter(m => m && typeof m.id === 'string').map(m => m.id),
  );
  let id = typeof input.id === 'string' && input.id ? input.id : null;
  if (!id) {
    let n = 1;
    while (usedIds.has(`marker-${n}`)) n += 1;
    id = `marker-${n}`;
  }
  return normalizeMarker({ ...input, id }, { duration });
}

function mergeShortChapters(chapters, minLength) {
  const list = chapters.map(c => ({ ...c }));
  let guard = 0;
  while (list.length > 1 && guard < 1000) {
    guard += 1;
    const idx = list.findIndex(c => c.length < minLength - EPSILON);
    if (idx === -1) break;
    if (idx === 0) {
      const first = list[0];
      const next = list[1];
      first.end = next.end;
      first.length = roundTime(first.end - first.start);
      if (!first.label && next.label) first.label = next.label;
      list.splice(1, 1);
    } else {
      const prev = list[idx - 1];
      const cur = list[idx];
      prev.end = cur.end;
      prev.length = roundTime(prev.end - prev.start);
      if (!prev.label && cur.label) prev.label = cur.label;
      list.splice(idx, 1);
    }
  }
  return list;
}

/**
 * Derive ordered chapter segments from markers.
 * Point markers (optionally filtered by kind) and range markers of kind "chapter"
 * provide chapter boundaries. A chapter at 0s is always present.
 */
export function buildChapters(markers = [], {
  duration = null,
  minChapterLength = DEFAULT_MIN_CHAPTER_LENGTH,
  kinds = null,
  includeRanges = true,
  defaultFirstTitle = '인트로',
  mergeShort = true,
} = {}) {
  const resolvedDuration = resolveDuration(duration, markers);
  if (!(resolvedDuration > 0)) return [];

  const normalized = normalizeMarkers(markers, {
    duration: resolvedDuration,
    mergeDuplicates: true,
    mergeBy: 'geometry+kind',
  });
  const kindSet = kinds == null
    ? null
    : new Set(Array.isArray(kinds) ? kinds : [kinds]);

  const points = [];
  for (const marker of normalized) {
    if (marker.type === MARKER_TYPES.POINT) {
      if (kindSet && !kindSet.has(marker.kind)) continue;
      points.push({
        time: marker.time,
        label: marker.label,
        markerId: marker.id,
        kind: marker.kind,
      });
    } else if (
      includeRanges
      && marker.kind === MARKER_KINDS.CHAPTER
      && (!kindSet || kindSet.has(marker.kind))
    ) {
      points.push({
        time: marker.start,
        label: marker.label,
        markerId: marker.id,
        kind: marker.kind,
      });
    }
  }
  points.sort((a, b) => a.time - b.time);

  const boundaries = [];
  for (const point of points) {
    const last = boundaries[boundaries.length - 1];
    if (last && Math.abs(last.time - point.time) <= EPSILON) {
      if (!last.label && point.label) last.label = point.label;
      continue;
    }
    boundaries.push({ ...point });
  }

  if (!boundaries.length || boundaries[0].time > EPSILON) {
    boundaries.unshift({
      time: 0,
      label: defaultFirstTitle,
      markerId: null,
      kind: MARKER_KINDS.CHAPTER,
      implicit: true,
    });
  } else if (Math.abs(boundaries[0].time) <= EPSILON) {
    boundaries[0].time = 0;
    if (!boundaries[0].label) boundaries[0].label = defaultFirstTitle;
  }

  const usable = boundaries.filter(b => b.time < resolvedDuration - EPSILON || b.time === 0);

  let chapters = [];
  for (let i = 0; i < usable.length; i += 1) {
    const start = usable[i].time;
    const end = i + 1 < usable.length ? usable[i + 1].time : resolvedDuration;
    if (end - start <= EPSILON) continue;
    chapters.push({
      start: roundTime(start),
      end: roundTime(end),
      length: roundTime(end - start),
      label: usable[i].label || '',
      markerId: usable[i].markerId ?? null,
      implicit: Boolean(usable[i].implicit),
      sourceKind: usable[i].kind ?? MARKER_KINDS.CHAPTER,
    });
  }

  if (!chapters.length) {
    chapters = [{
      start: 0,
      end: resolvedDuration,
      length: resolvedDuration,
      label: defaultFirstTitle,
      markerId: null,
      implicit: true,
      sourceKind: MARKER_KINDS.CHAPTER,
    }];
  }

  if (mergeShort && Number.isFinite(minChapterLength) && minChapterLength > 0) {
    chapters = mergeShortChapters(chapters, minChapterLength);
  }

  return chapters.map((chapter, i) => ({ ...chapter, index: i + 1 }));
}

export function formatTimestamp(seconds) {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  return `${m}:${ss}`;
}

export function formatYouTubeChapters(chapters = [], {
  fallbackTitle = (index) => `챕터 ${index}`,
} = {}) {
  return chapters
    .map((chapter) => {
      const title = typeof chapter.label === 'string' && chapter.label.trim()
        ? chapter.label.trim()
        : fallbackTitle(chapter.index);
      return `${formatTimestamp(chapter.start)} ${title}`;
    })
    .join('\n');
}

export function formatChapterText(chapters = [], options = {}) {
  return formatYouTubeChapters(chapters, options);
}

/**
 * Chapter plan: segments + YouTube-ready text + validation issues.
 */
export function buildChapterPlan(markers = [], options = {}) {
  const {
    duration = null,
    minChapterLength = DEFAULT_MIN_CHAPTER_LENGTH,
    minChapters = 3,
    ...rest
  } = options;
  const resolvedDuration = resolveDuration(duration, markers);
  const chapters = buildChapters(markers, {
    ...rest,
    duration: resolvedDuration,
    minChapterLength,
  });
  const text = formatYouTubeChapters(chapters);
  const issues = [];

  if (!(resolvedDuration > 0)) {
    issues.push({
      code: 'invalid_duration',
      message: '타임라인 길이가 0보다 커야 합니다.',
    });
  }
  if (chapters.length < minChapters) {
    issues.push({
      code: 'too_few_chapters',
      message: `YouTube 챕터는 최소 ${minChapters}개가 필요합니다 (현재 ${chapters.length}개).`,
    });
  }
  if (chapters.length && Math.abs(chapters[0].start) > EPSILON) {
    issues.push({
      code: 'first_chapter_not_zero',
      message: '첫 챕터는 0초에서 시작해야 합니다.',
    });
  }
  for (const chapter of chapters) {
    if (chapters.length > 1 && chapter.length < minChapterLength - EPSILON) {
      issues.push({
        code: 'chapter_too_short',
        chapterIndex: chapter.index,
        message: `챕터 ${chapter.index} 길이가 ${minChapterLength}초 미만입니다.`,
      });
    }
  }

  return {
    duration: resolvedDuration,
    chapters,
    text,
    lines: text ? text.split('\n') : [],
    valid: issues.length === 0,
    issues,
    minChapterLength,
  };
}

/**
 * Pure selection planner (multi-select).
 * actions: replace, select, add, toggle, remove, clear, all, range
 */
export function planSelection(currentSelectedIds = [], action = {}, { markers = null } = {}) {
  const validIds = markers ? new Set(markers.map(m => m.id)) : null;
  const current = [];
  const seen = new Set();
  for (const id of Array.isArray(currentSelectedIds) ? currentSelectedIds : []) {
    if (typeof id !== 'string' || seen.has(id)) continue;
    if (validIds && !validIds.has(id)) continue;
    seen.add(id);
    current.push(id);
  }

  const exists = (id) => typeof id === 'string' && (!validIds || validIds.has(id));
  const orderIds = (ids) => {
    if (!markers) return ids;
    const order = new Map(sortMarkers(markers).map((m, i) => [m.id, i]));
    return [...ids].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  };

  const type = action && typeof action.type === 'string' ? action.type : 'replace';
  let next = [...current];

  if (type === 'clear') {
    next = [];
  } else if (type === 'all') {
    next = markers ? sortMarkers(markers).map(m => m.id) : current;
  } else if (type === 'replace') {
    next = (action.ids || []).filter(exists);
  } else if (type === 'select') {
    next = action.id && exists(action.id) ? [action.id] : [];
  } else if (type === 'add' || type === 'toggle') {
    const ids = action.ids ?? (action.id ? [action.id] : []);
    for (const id of ids) {
      if (!exists(id)) continue;
      const idx = next.indexOf(id);
      if (type === 'add') {
        if (idx === -1) next.push(id);
      } else if (idx === -1) {
        next.push(id);
      } else {
        next.splice(idx, 1);
      }
    }
  } else if (type === 'remove') {
    const removeIds = new Set(action.ids ?? (action.id ? [action.id] : []));
    next = current.filter(id => !removeIds.has(id));
  } else if (type === 'range') {
    if (!markers) {
      next = current;
    } else {
      const ordered = sortMarkers(markers);
      const fromIdx = ordered.findIndex(m => m.id === action.fromId);
      const toIdx = ordered.findIndex(m => m.id === action.toId);
      if (fromIdx === -1 || toIdx === -1) {
        next = current;
      } else {
        const [lo, hi] = fromIdx <= toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx];
        const rangeIds = ordered.slice(lo, hi + 1).map(m => m.id);
        next = action.additive ? Array.from(new Set([...current, ...rangeIds])) : rangeIds;
      }
    }
  }

  const final = [];
  const finalSeen = new Set();
  for (const id of next) {
    if (!finalSeen.has(id) && exists(id)) {
      finalSeen.add(id);
      final.push(id);
    }
  }
  const selectedIds = orderIds(final);
  const addedIds = selectedIds.filter(id => !current.includes(id));
  const removedIds = current.filter(id => !selectedIds.includes(id));

  return {
    selectedIds,
    addedIds,
    removedIds,
    changed: addedIds.length > 0 || removedIds.length > 0,
  };
}

function collectSnapTargets({ markers, selectedIdSet, playhead, clipBoundaries }) {
  const targets = [];
  if (Number.isFinite(playhead)) {
    targets.push({ type: 'playhead', time: roundTime(playhead), id: null, priority: 0 });
  }
  for (const boundary of clipBoundaries || []) {
    const time = typeof boundary === 'number' ? boundary : boundary && boundary.time;
    if (Number.isFinite(time)) {
      targets.push({ type: 'clip', time: roundTime(time), id: null, priority: 1 });
    }
  }
  for (const marker of markers || []) {
    if (!marker || selectedIdSet.has(marker.id)) continue;
    if (marker.type === MARKER_TYPES.RANGE) {
      targets.push({
        type: 'marker',
        time: roundTime(markerStart(marker)),
        id: marker.id,
        edge: 'start',
        priority: 2,
      });
      targets.push({
        type: 'marker',
        time: roundTime(markerEnd(marker)),
        id: marker.id,
        edge: 'end',
        priority: 2,
      });
    } else {
      targets.push({
        type: 'marker',
        time: roundTime(markerStart(marker)),
        id: marker.id,
        edge: 'time',
        priority: 2,
      });
    }
  }
  return targets;
}

/**
 * Produce a move plan (does not mutate markers).
 * Snaps the anchor marker's edge to playhead, clip boundaries, or other markers,
 * then clamps the whole selection group into [0, duration].
 */
export function planMove({
  markers = [],
  selectedIds = [],
  delta = 0,
  playhead = null,
  clipBoundaries = [],
  snapThreshold = DEFAULT_SNAP_THRESHOLD,
  snapEnabled = true,
  duration = null,
  anchorId = null,
} = {}) {
  const selectedSet = new Set(selectedIds);
  const selected = sortMarkers(markers.filter(m => m && selectedSet.has(m.id)));
  const requestedDelta = roundTime(toFiniteNumber(delta, 0));

  if (!selected.length) {
    return {
      operations: [],
      requestedDelta,
      delta: 0,
      clamped: false,
      snap: { snapped: false },
      selectedIds: [],
      anchorId: null,
    };
  }

  const anchor = selected.find(m => m.id === anchorId) || selected[0];
  let appliedDelta = requestedDelta;
  let snap = { snapped: false };

  if (snapEnabled && Number.isFinite(snapThreshold) && snapThreshold >= 0) {
    const targets = collectSnapTargets({
      markers,
      selectedIdSet: selectedSet,
      playhead,
      clipBoundaries,
    });
    const edges = anchor.type === MARKER_TYPES.RANGE
      ? [
        { edge: 'start', time: markerStart(anchor) },
        { edge: 'end', time: markerEnd(anchor) },
      ]
      : [{ edge: 'time', time: markerStart(anchor) }];

    let best = null;
    for (const edge of edges) {
      const proposed = roundTime(edge.time + requestedDelta);
      for (const target of targets) {
        const distance = Math.abs(target.time - proposed);
        if (distance > snapThreshold + EPSILON) continue;
        const better = !best
          || distance < best.distance - EPSILON
          || (
            Math.abs(distance - best.distance) <= EPSILON
            && target.priority < best.target.priority
          );
        if (better) {
          best = { distance, target, edge: edge.edge, proposed };
        }
      }
    }

    if (best) {
      const adjustment = roundTime(best.target.time - best.proposed);
      appliedDelta = roundTime(requestedDelta + adjustment);
      snap = {
        snapped: true,
        markerId: anchor.id,
        markerEdge: best.edge,
        targetType: best.target.type,
        targetId: best.target.id,
        targetTime: best.target.time,
        distance: roundTime(best.distance),
        adjustment,
      };
    }
  }

  const preClampDelta = appliedDelta;
  const origMinStart = Math.min(...selected.map(m => markerStart(m)));
  const origMaxEnd = Math.max(...selected.map(m => markerEnd(m)));
  const maxDuration = Number.isFinite(duration) && duration >= 0 ? duration : Infinity;

  let finalDelta = appliedDelta;
  if (Number.isFinite(maxDuration)) {
    const minAllowed = -origMinStart;
    const maxAllowed = maxDuration - origMaxEnd;
    if (maxAllowed < minAllowed) {
      // Group wider than timeline: align group start to 0.
      finalDelta = minAllowed;
    } else {
      finalDelta = Math.min(Math.max(finalDelta, minAllowed), maxAllowed);
    }
  } else if (origMinStart + finalDelta < 0) {
    finalDelta = -origMinStart;
  }
  finalDelta = roundTime(finalDelta);

  const clamped = Math.abs(finalDelta - preClampDelta) > EPSILON;
  if (clamped) snap = { ...snap, clamped: true };

  const operations = selected.map(marker => ({
    type: 'move',
    id: marker.id,
    from: { start: markerStart(marker), end: markerEnd(marker) },
    to: {
      start: roundTime(markerStart(marker) + finalDelta),
      end: roundTime(markerEnd(marker) + finalDelta),
    },
    delta: finalDelta,
  }));

  return {
    operations,
    requestedDelta,
    delta: finalDelta,
    clamped,
    snap,
    selectedIds: selected.map(m => m.id),
    anchorId: anchor.id,
  };
}

export function planDelete({ markers = [], selectedIds = [] } = {}) {
  const selectedSet = new Set(selectedIds);
  const selected = sortMarkers(markers.filter(m => m && selectedSet.has(m.id)));
  const operations = selected.map(marker => ({
    type: 'delete',
    id: marker.id,
    marker: { ...marker },
  }));
  return {
    operations,
    deletedIds: operations.map(op => op.id),
    selectedIds: [],
  };
}

export function planDuplicate({
  markers = [],
  selectedIds = [],
  offset = 1,
  duration = null,
  idFactory = null,
} = {}) {
  const selectedSet = new Set(selectedIds);
  const selected = sortMarkers(markers.filter(m => m && selectedSet.has(m.id)));
  if (!selected.length) {
    return { operations: [], newMarkers: [], selectedIds: [] };
  }

  const usedIds = new Set(markers.filter(m => m && m.id).map(m => m.id));
  const maxDuration = Number.isFinite(duration) && duration >= 0 ? duration : Infinity;
  const shift = toFiniteNumber(offset, 1);
  const operations = [];
  const newMarkers = [];
  const newSelectedIds = [];

  for (const marker of selected) {
    let newId = null;
    if (typeof idFactory === 'function') {
      let n = 1;
      while (n < 10000) {
        const candidate = idFactory(marker, n);
        n += 1;
        if (typeof candidate === 'string' && candidate && !usedIds.has(candidate)) {
          newId = candidate;
          break;
        }
      }
    }
    if (!newId) {
      newId = `${marker.id}-copy`;
      let n = 2;
      while (usedIds.has(newId)) {
        newId = `${marker.id}-copy-${n}`;
        n += 1;
      }
    }
    usedIds.add(newId);

    const rawCopy = { ...marker, id: newId };
    let copy;
    if (marker.type === MARKER_TYPES.RANGE) {
      copy = normalizeMarker({
        ...rawCopy,
        start: markerStart(marker) + shift,
        end: markerEnd(marker) + shift,
      }, { duration: maxDuration });
    } else {
      copy = normalizeMarker({
        ...rawCopy,
        time: markerStart(marker) + shift,
      }, { duration: maxDuration });
    }
    delete copy.mergedIds;
    delete copy.mergedCount;

    operations.push({
      type: 'duplicate',
      sourceId: marker.id,
      id: newId,
      marker: copy,
    });
    newMarkers.push(copy);
    newSelectedIds.push(newId);
  }

  return {
    operations,
    newMarkers,
    selectedIds: newSelectedIds,
  };
}

/**
 * Convenience executor for move/delete/duplicate plans. Returns a new marker array.
 */
export function applyMarkerPlan(markers = [], plan = {}) {
  const operations = Array.isArray(plan) ? plan : (plan.operations || []);
  const byId = new Map();
  for (const marker of markers) {
    if (marker && marker.id) byId.set(marker.id, { ...marker });
  }
  const appended = [];

  for (const op of operations) {
    if (!op || typeof op !== 'object') continue;
    if (op.type === 'move') {
      const cur = byId.get(op.id);
      if (!cur || !op.to) continue;
      if (cur.type === MARKER_TYPES.RANGE) {
        byId.set(op.id, { ...cur, start: op.to.start, end: op.to.end });
      } else {
        byId.set(op.id, { ...cur, time: op.to.start });
      }
    } else if (op.type === 'delete') {
      byId.delete(op.id);
    } else if (op.type === 'duplicate') {
      if (op.marker) appended.push({ ...op.marker });
    }
  }

  return [...byId.values(), ...appended];
}

export function isMarkerActive(marker, playhead, { tolerance = 0.05 } = {}) {
  if (!marker || !Number.isFinite(playhead)) return false;
  const tol = Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : 0;
  if (marker.type === MARKER_TYPES.RANGE) {
    return markerStart(marker) - tol <= playhead && playhead <= markerEnd(marker) + tol;
  }
  return Math.abs(markerStart(marker) - playhead) <= tol;
}

/**
 * Pick the active marker at the playhead.
 * Containing range markers win (innermost/latest start first), otherwise the
 * nearest point marker within tolerance.
 */
export function findActiveMarker(markers = [], playhead, { tolerance = 0.05 } = {}) {
  if (!Number.isFinite(playhead)) return null;
  const tol = Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : 0;
  const containingRanges = [];
  const nearbyPoints = [];

  for (const marker of markers) {
    if (!marker || typeof marker !== 'object') continue;
    if (marker.type === MARKER_TYPES.RANGE) {
      if (markerStart(marker) - tol <= playhead && playhead <= markerEnd(marker) + tol) {
        containingRanges.push(marker);
      }
    } else {
      const distance = Math.abs(markerStart(marker) - playhead);
      if (distance <= tol) nearbyPoints.push({ marker, distance });
    }
  }

  if (containingRanges.length) {
    containingRanges.sort((a, b) => {
      const startDiff = markerStart(b) - markerStart(a);
      if (startDiff !== 0) return startDiff;
      const endDiff = markerEnd(a) - markerEnd(b);
      if (endDiff !== 0) return endDiff;
      return String(a.id).localeCompare(String(b.id));
    });
    return containingRanges[0];
  }

  if (nearbyPoints.length) {
    nearbyPoints.sort((a, b) => {
      const diff = a.distance - b.distance;
      if (diff !== 0) return diff;
      return String(a.marker.id).localeCompare(String(b.marker.id));
    });
    return nearbyPoints[0].marker;
  }

  return null;
}

/**
 * Marker panel display state:
 * active marker, search/kind filters, sort direction, and counts.
 */
export function getPanelState({
  markers = [],
  playhead = 0,
  query = '',
  kinds = null,
  sortDirection = 'asc',
  activeTolerance = 0.05,
  selectedIds = [],
  duration = null,
} = {}) {
  const list = Array.isArray(markers)
    ? markers.filter(m => m && typeof m === 'object')
    : [];
  const direction = sortDirection === 'desc' ? 'desc' : 'asc';
  const normalizedQuery = typeof query === 'string' ? query.trim() : '';
  const needle = normalizedQuery.toLowerCase();
  const kindList = kinds == null
    ? []
    : (Array.isArray(kinds) ? kinds : [kinds]).filter(k => typeof k === 'string' && k);
  const kindSet = kindList.length ? new Set(kindList) : null;
  const selectedSet = new Set(Array.isArray(selectedIds) ? selectedIds : []);

  const activeMarker = findActiveMarker(list, playhead, { tolerance: activeTolerance });
  const activeMarkerIds = [];
  if (Number.isFinite(playhead)) {
    const tol = Number.isFinite(activeTolerance) && activeTolerance >= 0 ? activeTolerance : 0;
    for (const marker of list) {
      if (isMarkerActive(marker, playhead, { tolerance: tol })) {
        activeMarkerIds.push(marker.id);
      }
    }
  }
  const activeSet = new Set(activeMarkerIds);

  const byKind = {};
  for (const marker of list) {
    const kind = marker.kind || MARKER_KINDS.NOTE;
    byKind[kind] = (byKind[kind] || 0) + 1;
  }

  const filtered = list.filter((marker) => {
    if (kindSet && !kindSet.has(marker.kind || MARKER_KINDS.NOTE)) return false;
    if (needle) {
      const haystack = `${marker.label || ''} ${marker.kind || ''} ${marker.id || ''}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
  const sorted = sortMarkers(filtered, { direction });
  const view = sorted.map(marker => ({
    ...marker,
    isActive: activeSet.has(marker.id),
    isSelected: selectedSet.has(marker.id),
  }));

  return {
    markers: view,
    visibleMarkers: view,
    activeMarker,
    activeMarkerId: activeMarker ? activeMarker.id : null,
    activeMarkerIds,
    hasActive: Boolean(activeMarker),
    query: normalizedQuery,
    kinds: kindList,
    sortDirection: direction,
    totalCount: list.length,
    visibleCount: view.length,
    counts: {
      total: list.length,
      visible: view.length,
      byKind,
    },
    hasVisible: view.length > 0,
    duration,
  };
}

/**
 * Chapter list validation (order / minimum length / overlap / duplicate start).
 *
 * Input items are chapter-like objects: { start, end?, label?, index?, markerId? }.
 * Issues are returned as plain objects; nothing is thrown and inputs are not mutated.
 * Issue codes:
 *  - chapter_not_object, invalid_start, start_out_of_range
 *  - out_of_order (start earlier than previous chapter)
 *  - duplicate_start (same start time as previous chapter)
 *  - overlap (starts before previous chapter end)
 *  - chapter_too_short (shorter than minChapterLength)
 *  - invalid_duration
 */
export function validateChapterMarkers(chapters = [], {
  duration = null,
  minChapterLength = DEFAULT_MIN_CHAPTER_LENGTH,
  minChapters = 3,
  includeEnd = true,
} = {}) {
  const issues = [];
  const list = Array.isArray(chapters) ? chapters : [];
  const resolvedDuration = Number.isFinite(duration) && duration >= 0
    ? roundTime(duration)
    : null;
  const minLength = Number.isFinite(minChapterLength) && minChapterLength > 0
    ? minChapterLength
    : 0;

  if (resolvedDuration != null && resolvedDuration <= 0) {
    issues.push({
      code: 'invalid_duration',
      message: '타임라인 길이가 0보다 커야 합니다.',
    });
  }

  const entries = [];
  list.forEach((chapter, position) => {
    const index = position + 1;
    if (!chapter || typeof chapter !== 'object') {
      issues.push({
        code: 'chapter_not_object',
        index,
        message: `챕터 ${index} 항목이 객체가 아닙니다.`,
      });
      return;
    }
    const rawStart = chapter.start;
    if (!Number.isFinite(rawStart)) {
      issues.push({
        code: 'invalid_start',
        index,
        message: `챕터 ${index} 시작 시간이 유효하지 않습니다.`,
      });
      return;
    }
    const start = roundTime(Math.max(0, rawStart));
    if (resolvedDuration != null && start > resolvedDuration + EPSILON) {
      issues.push({
        code: 'start_out_of_range',
        index,
        start,
        message: `챕터 ${index} 시작 시간(${start}초)이 타임라인 길이(${resolvedDuration}초)를 넘습니다.`,
      });
    }
    const rawEnd = includeEnd && Number.isFinite(chapter.end) ? chapter.end : null;
    const end = rawEnd == null ? null : roundTime(Math.max(start, rawEnd));
    const label = typeof chapter.label === 'string' ? chapter.label.trim() : '';
    entries.push({
      index,
      start,
      end,
      label,
      markerId: chapter.markerId ?? null,
    });
  });

  let maxEnd = entries[0]?.end ?? null;
  let maxEndIndex = entries[0]?.index ?? null;
  for (let i = 1; i < entries.length; i += 1) {
    const prev = entries[i - 1];
    const cur = entries[i];
    if (Math.abs(cur.start - prev.start) <= EPSILON) {
      issues.push({
        code: 'duplicate_start',
        index: cur.index,
        previousIndex: prev.index,
        start: cur.start,
        message: `챕터 ${cur.index} 시작 시간이 챕터 ${prev.index}와 중복됩니다.`,
      });
    } else if (cur.start < prev.start - EPSILON) {
      issues.push({
        code: 'out_of_order',
        index: cur.index,
        previousIndex: prev.index,
        start: cur.start,
        message: `챕터 ${cur.index}가 챕터 ${prev.index}보다 이전에 시작합니다.`,
      });
    }
    if (maxEnd != null && cur.start < maxEnd - EPSILON) {
      issues.push({
        code: 'overlap',
        index: cur.index,
        previousIndex: maxEndIndex,
        start: cur.start,
        previousEnd: maxEnd,
        message: `챕터 ${cur.index}가 챕터 ${maxEndIndex}와 겹칩니다.`,
      });
    }
    if (cur.end != null && (maxEnd == null || cur.end > maxEnd)) {
      maxEnd = cur.end;
      maxEndIndex = cur.index;
    }
  }

  if (minLength > 0) {
    entries.forEach((entry, i) => {
      const next = entries[i + 1];
      let end = entry.end;
      if (end == null) {
        if (next) end = next.start;
        else if (resolvedDuration != null) end = resolvedDuration;
      }
      if (end == null) return;
      const length = roundTime(end - entry.start);
      if (length < minLength - EPSILON) {
        issues.push({
          code: 'chapter_too_short',
          index: entry.index,
          length,
          minChapterLength: minLength,
          message: `챕터 ${entry.index} 길이가 ${minLength}초 미만입니다.`,
        });
      }
    });
  }

  if (entries.length < minChapters) {
    issues.push({
      code: 'too_few_chapters',
      message: `YouTube 챕터는 최소 ${minChapters}개가 필요합니다 (현재 ${entries.length}개).`,
    });
  }

  const codeSet = new Set(issues.map(issue => issue.code));
  const hasStructuralIssue = entries.length < list.length
    || codeSet.has('chapter_not_object')
    || codeSet.has('invalid_start');
  const isFirstAtZero = entries.length > 0 && Math.abs(entries[0].start) <= EPSILON;

  return {
    chapters: entries,
    valid: issues.length === 0,
    issues,
    codes: [...codeSet],
    minChapterLength: minLength,
    duration: resolvedDuration,
    hasStructuralIssue,
    firstChapterAtZero: isFirstAtZero && !hasStructuralIssue,
  };
}

/**
 * Generate YouTube chapter text ("00:00 제목" lines) from a chapter/marker list.
 *
 * - Sorts chapters by start time (stable) unless sort: false.
 * - Uses mm:ss (or h:mm:ss for >= 1h) timestamps from formatTimestamp.
 * - Empty labels fall back to `챕터 N` or the defaultTitle option.
 * - Non-object / invalid-start entries are skipped and reported in `skipped`.
 */
export function generateChapterText(chapters = [], {
  sort = true,
  fallbackTitle = (index) => `챕터 ${index}`,
  defaultTitle = null,
  includeValidation = true,
  duration = null,
  minChapterLength = DEFAULT_MIN_CHAPTER_LENGTH,
  minChapters = 3,
} = {}) {
  const list = Array.isArray(chapters) ? chapters : [];
  const skipped = [];
  const entries = [];
  list.forEach((chapter, position) => {
    if (!chapter || typeof chapter !== 'object') {
      skipped.push({ index: position + 1, reason: 'chapter_not_object' });
      return;
    }
    if (!Number.isFinite(chapter.start)) {
      skipped.push({ index: position + 1, reason: 'invalid_start' });
      return;
    }
    entries.push({
      start: roundTime(Math.max(0, chapter.start)),
      end: Number.isFinite(chapter.end) ? roundTime(Math.max(0, chapter.end)) : null,
      label: typeof chapter.label === 'string' ? chapter.label.trim() : '',
      markerId: chapter.markerId ?? null,
      originalIndex: position + 1,
    });
  });

  const ordered = sort
    ? entries
      .map((entry, i) => { entry._order = i; return entry; })
      .sort((a, b) => (a.start - b.start) || (a._order - b._order))
      .map(({ _order, ...rest }) => rest)
    : entries;

  const lines = ordered.map((entry, i) => {
    const index = i + 1;
    let title = entry.label;
    if (!title) {
      const useDefault = index === 1 && typeof defaultTitle === 'string' && defaultTitle.trim();
      const fallback = useDefault
        ? defaultTitle.trim()
        : (typeof fallbackTitle === 'function' ? fallbackTitle(index) : '');
      title = typeof fallback === 'string' && fallback.trim() ? fallback.trim() : `챕터 ${index}`;
    }
    return `${formatTimestamp(entry.start)} ${title}`;
  });

  const text = lines.join('\n');
  const validation = includeValidation
    ? validateChapterMarkers(ordered, { duration, minChapterLength, minChapters })
    : null;

  return {
    text,
    lines,
    chapters: ordered,
    count: ordered.length,
    skipped,
    validation,
    valid: validation ? validation.valid : (skipped.length === 0),
  };
}

/**
 * Convenience: validate markers/chapters and build YouTube chapter text in one call.
 */
export function buildYouTubeChapterText(chapters = [], options = {}) {
  return generateChapterText(chapters, options);
}
