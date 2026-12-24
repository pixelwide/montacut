// @ts-nocheck
// MontaCut timeline marquee (drag range) selection pure module.
// No DOM, no I/O, no platform APIs. Coordinates/sizes are CSS px.
// Clip geometry is a pixel-space rect; the host maps frames/rows -> px.
// Every state transition returns a new JSON-serializable object.

export const TIMELINE_MARQUEE_SELECT_VERSION = 1;
export const DEFAULT_MIN_DRAG_DISTANCE_PX = 4;

export const MARQUEE_SELECT_MODES = Object.freeze({
  INTERSECT: 'intersect',
  CONTAIN: 'contain',
});

export const MARQUEE_SELECTION_ACTIONS = Object.freeze({
  REPLACE: 'replace',
  ADD: 'add',
  SUBTRACT: 'subtract',
});

export const MARQUEE_EXCLUSION_REASONS = Object.freeze({
  LOCKED_TRACK: 'locked-track',
  DISABLED_CLIP: 'disabled-clip',
  INVALID_BOUNDS: 'invalid-bounds',
});

export const MARQUEE_BLOCK_REASONS = Object.freeze({
  INVALID_STATE: 'INVALID_STATE',
  INVALID_COMMAND: 'INVALID_COMMAND',
  UNKNOWN_COMMAND: 'UNKNOWN_COMMAND',
  NO_ACTIVE_DRAG: 'NO_ACTIVE_DRAG',
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_RECIPE: 'INVALID_RECIPE',
});

export const MARQUEE_SELECT_API = Object.freeze({
  version: TIMELINE_MARQUEE_SELECT_VERSION,
  commands: Object.freeze([
    'begin',
    'move',
    'finish',
    'cancel',
    'select',
    'setMode',
    'setMinDragDistance',
    'evaluate',
    'serialize',
    'deserialize',
  ]),
  modes: Object.freeze([MARQUEE_SELECT_MODES.INTERSECT, MARQUEE_SELECT_MODES.CONTAIN]),
  actions: Object.freeze([
    MARQUEE_SELECTION_ACTIONS.REPLACE,
    MARQUEE_SELECTION_ACTIONS.ADD,
    MARQUEE_SELECTION_ACTIONS.SUBTRACT,
  ]),
});

const MODE_SET = new Set(Object.values(MARQUEE_SELECT_MODES));
const ACTION_SET = new Set(Object.values(MARQUEE_SELECTION_ACTIONS));

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidId(value) {
  return (
    (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function assertFinite(value, label) {
  if (typeof value !== 'number') {
    throw new TypeError(`${label}: number required`);
  }
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label}: finite number required`);
  }
  return value;
}

function assertMode(mode) {
  if (!MODE_SET.has(mode)) {
    throw new RangeError(`mode: expected one of ${[...MODE_SET].join(', ')}`);
  }
  return mode;
}

function assertNonNegative(value, label) {
  assertFinite(value, label);
  if (value < 0) {
    throw new RangeError(`${label}: must be >= 0`);
  }
  return value;
}

function readPoint(input, label = 'point') {
  if (!isPlainObject(input)) {
    throw new TypeError(`${label}: object required`);
  }
  const x = input.x ?? input.startX ?? input.px ?? input.left;
  const y = input.y ?? input.startY ?? input.py ?? input.top;
  assertFinite(x, `${label}.x`);
  assertFinite(y, `${label}.y`);
  return { x, y };
}

function readDrag(drag) {
  if (!isPlainObject(drag)) {
    throw new TypeError('drag: object required');
  }
  if (isPlainObject(drag.start) || isPlainObject(drag.current)) {
    const start = readPoint(drag.start, 'drag.start');
    const current = readPoint(drag.current, 'drag.current');
    return {
      startX: start.x,
      startY: start.y,
      currentX: current.x,
      currentY: current.y,
    };
  }
  if ('startX' in drag || 'currentX' in drag || 'x1' in drag || 'x2' in drag) {
    const startX = drag.startX ?? drag.x1;
    const startY = drag.startY ?? drag.y1;
    const currentX = drag.currentX ?? drag.x2 ?? drag.endX;
    const currentY = drag.currentY ?? drag.y2 ?? drag.endY;
    assertFinite(startX, 'drag.startX');
    assertFinite(startY, 'drag.startY');
    assertFinite(currentX, 'drag.currentX');
    assertFinite(currentY, 'drag.currentY');
    return { startX, startY, currentX, currentY };
  }
  throw new TypeError('drag: start/current coordinates required');
}

function normalizeRectObject(rect, label = 'rect') {
  if (!isPlainObject(rect)) {
    throw new TypeError(`${label}: object required`);
  }
  if (
    'left' in rect ||
    'right' in rect ||
    'top' in rect ||
    'bottom' in rect
  ) {
    const left = assertFinite(rect.left, `${label}.left`);
    const top = assertFinite(rect.top, `${label}.top`);
    const right = assertFinite(rect.right, `${label}.right`);
    const bottom = assertFinite(rect.bottom, `${label}.bottom`);
    const minLeft = Math.min(left, right);
    const maxRight = Math.max(left, right);
    const minTop = Math.min(top, bottom);
    const maxBottom = Math.max(top, bottom);
    return {
      left: minLeft,
      top: minTop,
      right: maxRight,
      bottom: maxBottom,
      width: maxRight - minLeft,
      height: maxBottom - minTop,
    };
  }
  if ('x' in rect || 'width' in rect) {
    const x = assertFinite(rect.x, `${label}.x`);
    const y = assertFinite(rect.y, `${label}.y`);
    const width = assertFinite(rect.width, `${label}.width`);
    const height = assertFinite(rect.height, `${label}.height`);
    const minLeft = Math.min(x, x + width);
    const maxRight = Math.max(x, x + width);
    const minTop = Math.min(y, y + height);
    const maxBottom = Math.max(y, y + height);
    return {
      left: minLeft,
      top: minTop,
      right: maxRight,
      bottom: maxBottom,
      width: maxRight - minLeft,
      height: maxBottom - minTop,
    };
  }
  throw new TypeError(`${label}: left/top/right/bottom or x/y/width/height required`);
}

/**
 * Normalizes a marquee drag (start + current pointer position) into an
 * axis-aligned rect. Reverse drags (right-to-left / bottom-to-top) are
 * normalized so left <= right and top <= bottom.
 */
export function normalizeMarqueeRect(drag) {
  const d = readDrag(drag);
  const left = Math.min(d.startX, d.currentX);
  const right = Math.max(d.startX, d.currentX);
  const top = Math.min(d.startY, d.currentY);
  const bottom = Math.max(d.startY, d.currentY);
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

/** Euclidean pointer travel distance of a drag or normalized rect. */
export function getDragDistance(dragOrRect) {
  if (!isPlainObject(dragOrRect)) {
    throw new TypeError('drag: object required');
  }
  if (
    'left' in dragOrRect &&
    'top' in dragOrRect &&
    'right' in dragOrRect &&
    'bottom' in dragOrRect
  ) {
    const rect = normalizeRectObject(dragOrRect, 'rect');
    return Math.hypot(rect.width, rect.height);
  }
  const d = readDrag(dragOrRect);
  return Math.hypot(d.currentX - d.startX, d.currentY - d.startY);
}

/**
 * Normalizes clip pixel bounds. Accepts:
 *   { left, top, right, bottom }
 *   { x, y, width, height }
 *   { rect: ... } or { bounds: ... } wrapping either shape
 * Returns null when bounds are missing or non-finite.
 */
export function normalizeClipBounds(clip) {
  if (!isPlainObject(clip)) return null;
  const source = clip.bounds ?? clip.rect ?? clip;
  if (!isPlainObject(source)) return null;
  try {
    return normalizeRectObject(source, 'clip');
  } catch {
    return null;
  }
}

/**
 * Tests a clip rect against a marquee rect.
 * - 'intersect': partial or full overlap, inclusive of touching edges.
 * - 'contain': marquee must fully contain the clip (inclusive edges).
 */
export function rectsIntersect(clipRect, marqueeRect, mode = MARQUEE_SELECT_MODES.INTERSECT) {
  assertMode(mode);
  const clip = normalizeRectObject(clipRect, 'clipRect');
  const marquee = normalizeRectObject(marqueeRect, 'marqueeRect');
  if (mode === MARQUEE_SELECT_MODES.CONTAIN) {
    return (
      marquee.left <= clip.left &&
      clip.right <= marquee.right &&
      marquee.top <= clip.top &&
      clip.bottom <= marquee.bottom
    );
  }
  return (
    clip.left <= marquee.right &&
    marquee.left <= clip.right &&
    clip.top <= marquee.bottom &&
    marquee.top <= clip.bottom
  );
}

/**
 * Normalizes modifier keys into a selection action.
 * Default = replace, Shift = add, Alt = subtract (Alt wins if both are held).
 */
export function normalizeMarqueeModifiers(modifiers) {
  if (modifiers == null) {
    return {
      shiftKey: false,
      altKey: false,
      action: MARQUEE_SELECTION_ACTIONS.REPLACE,
    };
  }
  if (typeof modifiers === 'string') {
    const key = modifiers.trim().toLowerCase();
    if (key === 'shift' || key === 'add' || key === 'additive') {
      return { shiftKey: true, altKey: false, action: MARQUEE_SELECTION_ACTIONS.ADD };
    }
    if (key === 'alt' || key === 'subtract' || key === 'subtractive') {
      return { shiftKey: false, altKey: true, action: MARQUEE_SELECTION_ACTIONS.SUBTRACT };
    }
    if (key === '' || key === 'none' || key === 'replace') {
      return { shiftKey: false, altKey: false, action: MARQUEE_SELECTION_ACTIONS.REPLACE };
    }
    throw new RangeError(`modifiers: unknown modifier "${modifiers}"`);
  }
  if (!isPlainObject(modifiers)) {
    throw new TypeError('modifiers: object or string required');
  }
  const shiftKey = Boolean(
    modifiers.shiftKey || modifiers.shift || modifiers.additive || modifiers.add
  );
  const altKey = Boolean(
    modifiers.altKey || modifiers.alt || modifiers.subtractive || modifiers.subtract
  );
  const action = altKey
    ? MARQUEE_SELECTION_ACTIONS.SUBTRACT
    : shiftKey
      ? MARQUEE_SELECTION_ACTIONS.ADD
      : MARQUEE_SELECTION_ACTIONS.REPLACE;
  return { shiftKey, altKey, action };
}

function getClipId(clip) {
  if (!isPlainObject(clip)) return null;
  const id = clip.id ?? clip.clipId ?? clip.clip_id;
  return isValidId(id) ? id : null;
}

function getClipTrackId(clip) {
  if (!isPlainObject(clip)) return null;
  return clip.trackId ?? clip.track_id ?? clip.track ?? null;
}

function getTrackLocked(track) {
  if (!isPlainObject(track)) return false;
  return track.locked === true;
}

function buildTrackLockLookup(tracks) {
  const lookup = new Map();
  if (!tracks) return lookup;
  if (Array.isArray(tracks)) {
    for (const track of tracks) {
      if (!isPlainObject(track)) continue;
      const id = track.id ?? track.trackId ?? track.track_id;
      if (isValidId(id)) lookup.set(id, getTrackLocked(track));
    }
    return lookup;
  }
  if (isPlainObject(tracks)) {
    for (const [id, value] of Object.entries(tracks)) {
      if (typeof value === 'boolean') {
        lookup.set(id, value);
      } else if (isPlainObject(value)) {
        lookup.set(id, getTrackLocked(value));
      }
    }
  }
  return lookup;
}

function isTrackLocked(clip, trackLookup) {
  if (!isPlainObject(clip)) return false;
  if (clip.trackLocked === true || clip.locked === true) return true;
  const trackId = getClipTrackId(clip);
  if (isValidId(trackId) && trackLookup.get(trackId) === true) return true;
  if (isPlainObject(clip.track) && clip.track.locked === true) return true;
  return false;
}

function isClipDisabled(clip) {
  if (!isPlainObject(clip)) return false;
  return (
    clip.enabled === false ||
    clip.disabled === true ||
    clip.active === false ||
    clip.inactive === true
  );
}

function isClipSelectable(clip, trackLookup, includeLocked, includeDisabled) {
  if (!isPlainObject(clip)) return false;
  if (!includeLocked && isTrackLocked(clip, trackLookup)) return false;
  if (!includeDisabled && isClipDisabled(clip)) return false;
  return true;
}

function uniqueValidIds(ids) {
  if (!Array.isArray(ids)) return [];
  const seen = new Set();
  const out = [];
  for (const id of ids) {
    if (!isValidId(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function orderIds(ids, orderedIds) {
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) return ids;
  const set = new Set(ids);
  const rank = new Map();
  orderedIds.forEach((id, index) => {
    if (!rank.has(id)) rank.set(id, index);
  });
  return [...ids].sort((a, b) => {
    const ra = rank.has(a) ? rank.get(a) : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(b) ? rank.get(b) : Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return 0;
  });
}

/**
 * Evaluates which clips match the marquee rect, excluding locked tracks and
 * disabled clips. Only clips that geometrically match appear in `excluded`.
 */
export function evaluateClipHits(clips, marqueeRect, options = {}) {
  if (!Array.isArray(clips)) {
    throw new TypeError('clips: array required');
  }
  if (!isPlainObject(options)) {
    throw new TypeError('options: object required');
  }
  const mode = assertMode(options.mode ?? MARQUEE_SELECT_MODES.INTERSECT);
  const marquee = normalizeRectObject(marqueeRect, 'marqueeRect');
  const includeLocked = options.includeLocked === true;
  const includeDisabled = options.includeDisabled === true;
  const trackLookup = buildTrackLockLookup(options.tracks);

  const hits = [];
  const seen = new Set();
  const excluded = [];

  for (const clip of clips) {
    const id = getClipId(clip);
    if (id == null) continue;
    const bounds = normalizeClipBounds(clip);
    if (!bounds) {
      if (!seen.has(id)) {
        seen.add(id);
        excluded.push({ id, reason: MARQUEE_EXCLUSION_REASONS.INVALID_BOUNDS });
      }
      continue;
    }
    if (!rectsIntersect(bounds, marquee, mode)) continue;
    if (!includeLocked && isTrackLocked(clip, trackLookup)) {
      if (!seen.has(id)) {
        seen.add(id);
        excluded.push({ id, reason: MARQUEE_EXCLUSION_REASONS.LOCKED_TRACK });
      }
      continue;
    }
    if (!includeDisabled && isClipDisabled(clip)) {
      if (!seen.has(id)) {
        seen.add(id);
        excluded.push({ id, reason: MARQUEE_EXCLUSION_REASONS.DISABLED_CLIP });
      }
      continue;
    }
    if (!seen.has(id)) {
      seen.add(id);
      hits.push(id);
    }
  }

  return { hits, excluded, mode };
}

/**
 * Resolves the first selectable clip containing a click point (inclusive).
 * Returns the clip id or null. Used for click fallback and plain clicks.
 */
export function resolveClickTargetAtPoint(clips, point, options = {}) {
  if (!Array.isArray(clips)) {
    throw new TypeError('clips: array required');
  }
  if (!isPlainObject(options)) {
    throw new TypeError('options: object required');
  }
  const p = readPoint(point, 'point');
  const includeLocked = options.includeLocked === true;
  const includeDisabled = options.includeDisabled === true;
  const trackLookup = buildTrackLockLookup(options.tracks);

  for (const clip of clips) {
    const id = getClipId(clip);
    if (id == null) continue;
    const bounds = normalizeClipBounds(clip);
    if (!bounds) continue;
    const inside =
      p.x >= bounds.left &&
      p.x <= bounds.right &&
      p.y >= bounds.top &&
      p.y <= bounds.bottom;
    if (!inside) continue;
    if (!isClipSelectable(clip, trackLookup, includeLocked, includeDisabled)) continue;
    return id;
  }
  return null;
}

/**
 * Applies modifier action to the existing selection set.
 * Deterministic order: orderedIds (if provided) then remaining insertion order.
 */
export function applyMarqueeSelection(existingIds, hitIds, modifiers, orderedIds) {
  const existing = uniqueValidIds(existingIds);
  const hits = uniqueValidIds(hitIds);
  const { action } = normalizeMarqueeModifiers(modifiers);
  const existingSet = new Set(existing);
  const hitSet = new Set(hits);

  let selected;
  if (action === MARQUEE_SELECTION_ACTIONS.REPLACE) {
    selected = hits;
  } else if (action === MARQUEE_SELECTION_ACTIONS.ADD) {
    selected = uniqueValidIds([...existing, ...hits]);
  } else {
    selected = existing.filter((id) => !hitSet.has(id));
  }
  selected = uniqueValidIds(orderIds(selected, orderedIds));

  const selectedSet = new Set(selected);
  const added = orderIds(selected.filter((id) => !existingSet.has(id)), orderedIds);
  const removed = orderIds(existing.filter((id) => !selectedSet.has(id)), orderedIds);

  return {
    selectedIds: selected,
    added,
    removed,
    selectionChanged: added.length > 0 || removed.length > 0,
    action,
  };
}

/**
 * Full stateless marquee evaluation:
 * normalizes the rect, applies minimum drag threshold fallback, filters clips,
 * and computes the resulting selection set.
 */
export function computeMarqueeSelection(params = {}) {
  if (!isPlainObject(params)) {
    throw new TypeError('params: object required');
  }
  if (!Array.isArray(params.clips)) {
    throw new TypeError('params.clips: array required');
  }
  const dragInput = params.drag ?? {
    startX: params.startX,
    startY: params.startY,
    currentX: params.currentX ?? params.endX,
    currentY: params.currentY ?? params.endY,
  };
  const drag = readDrag(dragInput);
  const rect = normalizeMarqueeRect(drag);
  const dragDistancePx = getDragDistance(drag);
  const mode = assertMode(params.mode ?? MARQUEE_SELECT_MODES.INTERSECT);
  const minDragDistancePx = assertNonNegative(
    params.minDragDistancePx ?? DEFAULT_MIN_DRAG_DISTANCE_PX,
    'minDragDistancePx'
  );
  const modifiers = normalizeMarqueeModifiers(params.modifiers);
  const existingIds = uniqueValidIds(params.existingIds);
  const includeLocked = params.includeLocked === true;
  const includeDisabled = params.includeDisabled === true;
  const trackLookup = buildTrackLockLookup(params.tracks);
  const orderedClipIds = [];
  for (const clip of params.clips) {
    const id = getClipId(clip);
    if (id != null) orderedClipIds.push(id);
  }

  const fallback = dragDistancePx < minDragDistancePx;
  let hitIds;
  let excluded;
  let clickTargetId = null;

  if (fallback) {
    if ('clickTargetId' in params && params.clickTargetId !== undefined) {
      const candidate = params.clickTargetId;
      if (isValidId(candidate)) {
        const clip = params.clips.find((c) => getClipId(c) === candidate);
        if (
          clip &&
          isClipSelectable(clip, trackLookup, includeLocked, includeDisabled)
        ) {
          clickTargetId = candidate;
        }
      }
    } else {
      clickTargetId = resolveClickTargetAtPoint(
        params.clips,
        { x: drag.startX, y: drag.startY },
        { tracks: params.tracks, includeLocked, includeDisabled }
      );
    }
    hitIds = clickTargetId == null ? [] : [clickTargetId];
    excluded = [];
  } else {
    const evaluated = evaluateClipHits(params.clips, rect, {
      mode,
      tracks: params.tracks,
      includeLocked,
      includeDisabled,
    });
    hitIds = evaluated.hits;
    excluded = evaluated.excluded;
  }

  const selection = applyMarqueeSelection(
    existingIds,
    hitIds,
    modifiers,
    orderedClipIds
  );

  return {
    kind: fallback ? 'click' : 'marquee',
    fallback,
    rect,
    dragDistancePx,
    mode,
    action: modifiers.action,
    hitIds,
    excluded,
    clickTargetId,
    selectedIds: selection.selectedIds,
    added: selection.added,
    removed: selection.removed,
    selectionChanged: selection.selectionChanged,
  };
}

// ---------------------------------------------------------------------------
// State (immutable, JSON-serializable)
// ---------------------------------------------------------------------------

function normalizeDragState(drag) {
  if (drag == null) return null;
  const d = readDrag(drag);
  return {
    startX: d.startX,
    startY: d.startY,
    currentX: d.currentX,
    currentY: d.currentY,
  };
}

function normalizeStateInternal(state) {
  if (!isPlainObject(state)) {
    throw new TypeError('state: object required');
  }
  if (state.version !== TIMELINE_MARQUEE_SELECT_VERSION) {
    throw new RangeError(`state.version: expected ${TIMELINE_MARQUEE_SELECT_VERSION}`);
  }
  if (state.selectedIds !== undefined && !Array.isArray(state.selectedIds)) {
    throw new TypeError('state.selectedIds: array required');
  }
  const selectedIds = uniqueValidIds(state.selectedIds);
  const drag = normalizeDragState(state.drag);
  const mode = assertMode(state.mode ?? MARQUEE_SELECT_MODES.INTERSECT);
  const minDragDistancePx = assertNonNegative(
    state.minDragDistancePx ?? DEFAULT_MIN_DRAG_DISTANCE_PX,
    'state.minDragDistancePx'
  );
  return {
    version: TIMELINE_MARQUEE_SELECT_VERSION,
    selectedIds,
    drag,
    mode,
    minDragDistancePx,
  };
}

export function normalizeMarqueeState(state) {
  return normalizeStateInternal(state);
}

export function createMarqueeState(initial = {}) {
  if (!isPlainObject(initial)) {
    throw new TypeError('initial: object required');
  }
  const merged = {
    version: TIMELINE_MARQUEE_SELECT_VERSION,
    selectedIds: [],
    drag: null,
    mode: MARQUEE_SELECT_MODES.INTERSECT,
    minDragDistancePx: DEFAULT_MIN_DRAG_DISTANCE_PX,
    ...initial,
  };
  return normalizeStateInternal(merged);
}

export function beginMarquee(state, point) {
  const base = normalizeStateInternal(state);
  const p = readPoint(point);
  return {
    ...base,
    drag: {
      startX: p.x,
      startY: p.y,
      currentX: p.x,
      currentY: p.y,
    },
  };
}

export function moveMarquee(state, point) {
  const base = normalizeStateInternal(state);
  if (!base.drag) return base;
  const p = readPoint(point);
  return {
    ...base,
    drag: {
      startX: base.drag.startX,
      startY: base.drag.startY,
      currentX: p.x,
      currentY: p.y,
    },
  };
}

export function cancelMarquee(state) {
  const base = normalizeStateInternal(state);
  if (!base.drag) return base;
  return { ...base, drag: null };
}

export function finishMarquee(state, clips, options = {}) {
  const base = normalizeStateInternal(state);
  if (!isPlainObject(options)) {
    throw new TypeError('options: object required');
  }
  if (!base.drag) {
    return { state: base, result: null };
  }
  const result = computeMarqueeSelection({
    clips,
    drag: base.drag,
    existingIds: base.selectedIds,
    modifiers: options.modifiers,
    mode: options.mode ?? base.mode,
    minDragDistancePx: options.minDragDistancePx ?? base.minDragDistancePx,
    tracks: options.tracks,
    includeLocked: options.includeLocked,
    includeDisabled: options.includeDisabled,
    ...('clickTargetId' in options ? { clickTargetId: options.clickTargetId } : {}),
  });
  return {
    state: { ...base, drag: null, selectedIds: result.selectedIds },
    result,
  };
}

export function setMarqueeSelection(state, selectedIds) {
  const base = normalizeStateInternal(state);
  return { ...base, selectedIds: uniqueValidIds(selectedIds) };
}

export function setMarqueeMode(state, mode) {
  const base = normalizeStateInternal(state);
  return { ...base, mode: assertMode(mode) };
}

export function setMinDragDistance(state, minDragDistancePx) {
  const base = normalizeStateInternal(state);
  return {
    ...base,
    minDragDistancePx: assertNonNegative(minDragDistancePx, 'minDragDistancePx'),
  };
}

export function serializeMarqueeState(state) {
  return JSON.stringify(normalizeStateInternal(state));
}

export function deserializeMarqueeState(jsonOrObject) {
  let raw = jsonOrObject;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(raw)) return null;
  if (raw.version !== TIMELINE_MARQUEE_SELECT_VERSION) return null;
  try {
    return normalizeStateInternal(raw);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// AI / API command + recipe facade
// ---------------------------------------------------------------------------

function blocked(state, reason, result = null) {
  return {
    ok: false,
    status: 'blocked',
    state,
    blocked: true,
    reason,
    result,
  };
}

function ok(state, result = null) {
  return {
    ok: true,
    status: 'ok',
    state,
    blocked: false,
    reason: null,
    result,
  };
}

function pointFromCommand(command) {
  if (isPlainObject(command.point)) return readPoint(command.point);
  if ('x' in command || 'y' in command) return readPoint(command);
  if ('startX' in command || 'startY' in command) return readPoint(command);
  return null;
}

/**
 * Executes one UI/AI command against marquee state.
 * Returns { ok, status, state, blocked, reason, result }.
 * On block the original state reference is preserved.
 */
export function executeMarqueeCommand(state, command) {
  let base;
  try {
    base = normalizeStateInternal(state);
  } catch {
    return blocked(state, MARQUEE_BLOCK_REASONS.INVALID_STATE);
  }
  if (!isPlainObject(command) || typeof command.type !== 'string') {
    return blocked(state, MARQUEE_BLOCK_REASONS.INVALID_COMMAND);
  }

  try {
    switch (command.type) {
      case 'begin': {
        const point = pointFromCommand(command);
        if (!point) return blocked(state, MARQUEE_BLOCK_REASONS.INVALID_INPUT);
        return ok(beginMarquee(base, point));
      }
      case 'move': {
        const point = pointFromCommand(command);
        if (!point) return blocked(state, MARQUEE_BLOCK_REASONS.INVALID_INPUT);
        return ok(moveMarquee(base, point));
      }
      case 'finish': {
        if (!base.drag) {
          return blocked(state, MARQUEE_BLOCK_REASONS.NO_ACTIVE_DRAG);
        }
        if (!Array.isArray(command.clips)) {
          return blocked(state, MARQUEE_BLOCK_REASONS.INVALID_INPUT);
        }
        const { state: nextState, result } = finishMarquee(base, command.clips, {
          modifiers: command.modifiers,
          mode: command.mode,
          minDragDistancePx: command.minDragDistancePx,
          tracks: command.tracks,
          includeLocked: command.includeLocked,
          includeDisabled: command.includeDisabled,
          ...('clickTargetId' in command
            ? { clickTargetId: command.clickTargetId }
            : {}),
        });
        return ok(nextState, result);
      }
      case 'cancel':
        return ok(cancelMarquee(base));
      case 'select': {
        if (!Array.isArray(command.selectedIds)) {
          return blocked(state, MARQUEE_BLOCK_REASONS.INVALID_INPUT);
        }
        return ok(setMarqueeSelection(base, command.selectedIds));
      }
      case 'setMode':
        return ok(setMarqueeMode(base, command.mode));
      case 'setMinDragDistance':
        return ok(
          setMinDragDistance(
            base,
            command.minDragDistancePx ?? command.px
          )
        );
      case 'evaluate': {
        const result = computeMarqueeSelection({
          clips: command.clips,
          drag: command.drag ?? {
            startX: command.startX,
            startY: command.startY,
            currentX: command.currentX ?? command.endX,
            currentY: command.currentY ?? command.endY,
          },
          existingIds: command.existingIds ?? base.selectedIds,
          modifiers: command.modifiers,
          mode: command.mode ?? base.mode,
          minDragDistancePx:
            command.minDragDistancePx ?? base.minDragDistancePx,
          tracks: command.tracks,
          includeLocked: command.includeLocked,
          includeDisabled: command.includeDisabled,
          ...('clickTargetId' in command
            ? { clickTargetId: command.clickTargetId }
            : {}),
        });
        return ok(base, result);
      }
      case 'serialize':
        return ok(base, serializeMarqueeState(base));
      case 'deserialize': {
        const restored = deserializeMarqueeState(
          command.state ?? command.json ?? command.data
        );
        if (!restored) {
          return blocked(state, MARQUEE_BLOCK_REASONS.INVALID_INPUT);
        }
        return ok(restored, restored);
      }
      default:
        return blocked(state, MARQUEE_BLOCK_REASONS.UNKNOWN_COMMAND);
    }
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      return blocked(state, MARQUEE_BLOCK_REASONS.INVALID_INPUT);
    }
    throw error;
  }
}

/**
 * Runs a list of commands in order, stopping at the first blocked step.
 * Recipe input: array of commands, { steps: [...] }, or JSON string of either.
 */
export function runMarqueeRecipe(state, recipe) {
  let steps = recipe;
  if (typeof steps === 'string') {
    try {
      steps = JSON.parse(steps);
    } catch {
      return {
        ok: false,
        status: 'blocked',
        state,
        blocked: true,
        reason: MARQUEE_BLOCK_REASONS.INVALID_RECIPE,
        results: [],
        failedStepIndex: -1,
      };
    }
  }
  if (isPlainObject(steps) && Array.isArray(steps.steps)) {
    steps = steps.steps;
  }
  if (!Array.isArray(steps)) {
    return {
      ok: false,
      status: 'blocked',
      state,
      blocked: true,
      reason: MARQUEE_BLOCK_REASONS.INVALID_RECIPE,
      results: [],
      failedStepIndex: -1,
    };
  }

  let current = state;
  const results = [];
  for (let i = 0; i < steps.length; i += 1) {
    const res = executeMarqueeCommand(current, steps[i]);
    results.push(res);
    if (!res.ok) {
      return {
        ok: false,
        status: 'blocked',
        state: current,
        blocked: true,
        reason: res.reason,
        results,
        failedStepIndex: i,
      };
    }
    current = res.state;
  }
  return {
    ok: true,
    status: 'ok',
    state: current,
    blocked: false,
    reason: null,
    results,
    failedStepIndex: -1,
  };
}
