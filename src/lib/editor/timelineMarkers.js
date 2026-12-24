/**
 * monta-cut user timeline markers (point + range), pure/DOM-free.
 *
 * - frame based (frames on the timeline, 0 .. totalFrames)
 * - every function is pure: inputs are never mutated, results are new objects
 * - markers live in `project.marker_layer.user_markers` (NOT in the IR
 *   `timeline.markers` beat/section data) and are excluded from render output.
 *
 * @typedef {'point' | 'range'} MarkerKind
 * @typedef {{ id: string, label: string, hex: string }} MarkerColor
 * @typedef {Object} UserMarker
 * @property {string} id
 * @property {MarkerKind} kind
 * @property {number} startFrame
 * @property {number} endFrame
 * @property {string} name
 * @property {string} color
 * @property {string} source
 * @typedef {Object} MarkerInput
 * @property {string} [id]
 * @property {string} [kind]
 * @property {number} [frame]
 * @property {number} [startFrame]
 * @property {number} [endFrame]
 * @property {string} [name]
 * @property {string} [color]
 * @property {string} [source]
 * @typedef {Object} MarkerOptions
 * @property {number | null} [totalFrames]
 * @property {string} [fallbackId]
 * @property {string} [source]
 * @typedef {MarkerInput & {
 *   action?: string,
 *   op?: string,
 *   type?: string,
 *   ids?: string[],
 *   deltaFrames?: number
 * }} MarkerRecipeStep
 * @typedef {Object} MarkerLayerStored
 * @property {string} [marker_id]
 * @property {string} [id]
 * @property {string} [kind]
 * @property {number} [start_frame]
 * @property {number} [startFrame]
 * @property {number} [end_frame]
 * @property {number} [endFrame]
 * @property {string} [name]
 * @property {string} [color]
 * @property {string} [source]
 * @typedef {Object} MarkerLayer
 * @property {number} [schema_version]
 * @property {boolean} [render_include]
 * @property {MarkerLayerStored[]} [markers]
 * @typedef {Object} MarkerPanelOptions
 * @property {MarkerInput[]} [markers]
 * @property {number} [playheadFrame]
 * @property {number | null} [totalFrames]
 * @property {string[]} [selectedIds]
 * @property {string} [query]
 */

export const USER_MARKER_SCHEMA_VERSION = 1;

/** @type {readonly MarkerColor[]} */
export const MARKER_COLORS = Object.freeze([
  { id: 'yellow', label: '노랑', hex: '#f5c518' },
  { id: 'blue', label: '파랑', hex: '#3b82f6' },
  { id: 'green', label: '초록', hex: '#22c55e' },
  { id: 'red', label: '빨강', hex: '#ef4444' },
  { id: 'purple', label: '보라', hex: '#a855f7' },
  { id: 'pink', label: '분홍', hex: '#ec4899' },
]);

export const DEFAULT_MARKER_COLOR = 'yellow';
/** @type {Readonly<{ POINT: 'point', RANGE: 'range' }>} */
export const MARKER_KINDS = Object.freeze({ POINT: 'point', RANGE: 'range' });
export const MAX_MARKER_NAME_LENGTH = 60;

/** @type {Map<string, string>} */
const COLOR_MAP = new Map(MARKER_COLORS.map((c) => [c.id, c.hex]));

/**
 * @param {unknown} value
 * @param {number} [fallback]
 * @returns {number}
 */
function finite(value, fallback = 0) {
  return Number.isFinite(value) ? /** @type {number} */ (value) : fallback;
}

/**
 * @param {unknown} color
 * @returns {string}
 */
export function normalizeColor(color) {
  const id = typeof color === 'string' ? color.trim().toLowerCase() : '';
  if (COLOR_MAP.has(id)) return id;
  if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(id)) return id;
  return DEFAULT_MARKER_COLOR;
}

/**
 * @param {unknown} color
 * @returns {string}
 */
export function colorHex(color) {
  const id = normalizeColor(color);
  return COLOR_MAP.get(id) ?? id;
}

/**
 * @param {unknown} name
 * @param {string} [fallback]
 * @returns {string}
 */
export function normalizeMarkerName(name, fallback = '') {
  const raw = typeof name === 'string' ? name.trim() : '';
  if (!raw) return fallback;
  return raw.slice(0, MAX_MARKER_NAME_LENGTH);
}

/**
 * @param {unknown} value
 * @param {number | null} [totalFrames]
 * @returns {number}
 */
function clampFrame(value, totalFrames) {
  const frame = Math.round(finite(value, 0));
  const max = typeof totalFrames === 'number' && Number.isFinite(totalFrames) && totalFrames >= 0
    ? Math.round(totalFrames)
    : Infinity;
  if (frame < 0) return 0;
  if (frame > max) return max;
  return frame;
}

/**
 * Normalize one marker into either a point or a range marker.
 * @param {MarkerInput} marker
 * @param {MarkerOptions} [options]
 * @returns {UserMarker}
 */
export function normalizeUserMarker(marker, { totalFrames = null, fallbackId = 'marker-1' } = {}) {
  if (!marker || typeof marker !== 'object') {
    throw new TypeError('marker must be an object');
  }
  const isRange = marker.kind === MARKER_KINDS.RANGE || marker.kind === 'range'
    || (marker.kind !== MARKER_KINDS.POINT && marker.kind !== 'point'
      && Number.isFinite(marker.endFrame) && marker.endFrame !== (marker.startFrame ?? marker.frame));
  const color = normalizeColor(marker.color);
  const id = typeof marker.id === 'string' && marker.id ? marker.id : fallbackId;
  const name = normalizeMarkerName(marker.name, '');
  if (isRange) {
    let start = clampFrame(marker.startFrame ?? marker.frame, totalFrames);
    let end = clampFrame(marker.endFrame ?? start, totalFrames);
    if (end < start) [start, end] = [end, start];
    return { id, kind: MARKER_KINDS.RANGE, startFrame: start, endFrame: end, name, color, source: marker.source ?? 'user' };
  }
  const frame = clampFrame(marker.startFrame ?? marker.frame, totalFrames);
  return { id, kind: MARKER_KINDS.POINT, startFrame: frame, endFrame: frame, name, color, source: marker.source ?? 'user' };
}

/**
 * @param {MarkerInput | null | undefined} marker
 * @returns {number}
 */
export function markerStart(marker) {
  return finite(marker?.startFrame ?? marker?.frame, 0);
}

/**
 * @param {MarkerInput | null | undefined} marker
 * @returns {number}
 */
export function markerEnd(marker) {
  if (marker?.kind === MARKER_KINDS.RANGE) return Math.max(markerStart(marker), finite(marker.endFrame, markerStart(marker)));
  return markerStart(marker);
}

/**
 * @template {MarkerInput} T
 * @param {T[]} [markers]
 * @returns {T[]}
 */
export function sortMarkers(markers = []) {
  return [...markers]
    .filter((m) => m && typeof m === 'object')
    .sort((a, b) => {
      const d = markerStart(a) - markerStart(b);
      if (d !== 0) return d;
      const e = markerEnd(a) - markerEnd(b);
      if (e !== 0) return e;
      return String(a.id).localeCompare(String(b.id));
    });
}

/**
 * @param {MarkerInput[]} [markers]
 * @param {MarkerOptions} [options]
 * @returns {UserMarker[]}
 */
export function normalizeUserMarkers(markers = [], options = {}) {
  const list = Array.isArray(markers) ? markers : [];
  /** @type {UserMarker[]} */
  const normalized = [];
  const seen = new Set();
  list.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object') return;
    const m = normalizeUserMarker(raw, { totalFrames: options.totalFrames, fallbackId: `marker-${index + 1}` });
    let id = m.id;
    let n = 1;
    while (seen.has(id)) id = `${m.id}-${n++}`;
    seen.add(id);
    normalized.push({ ...m, id });
  });
  return sortMarkers(normalized);
}

/**
 * @param {UserMarker[]} markers
 * @returns {string}
 */
function nextId(markers) {
  const used = new Set(markers.map((m) => m.id));
  let n = markers.length + 1;
  while (used.has(`marker-${n}`)) n += 1;
  return `marker-${n}`;
}

/**
 * @param {UserMarker[]} markers
 * @returns {string}
 */
function autoName(markers) {
  const names = new Set(markers.map((m) => m.name));
  let n = markers.length + 1;
  while (names.has(`마커 ${n}`)) n += 1;
  return `마커 ${n}`;
}

/**
 * Add a marker. `input` may be a frame number, { frame } point, or
 * { startFrame, endFrame } range. Returns { markers, marker }.
 * @param {MarkerInput[]} [markers]
 * @param {number | MarkerInput | null} [input]
 * @param {MarkerOptions} [options]
 * @returns {{ markers: UserMarker[], marker: UserMarker }}
 */
export function addMarker(markers = [], input = {}, options = {}) {
  const list = normalizeUserMarkers(markers, options);
  /** @type {MarkerInput} */
  const raw = typeof input === 'number' ? { frame: input } : input ?? {};
  /** @type {MarkerInput} */
  const draft = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : nextId(list),
    color: normalizeColor(raw.color),
    name: normalizeMarkerName(raw.name, autoName(list)),
    source: raw.source ?? 'user',
    ...(Number.isFinite(raw.endFrame) || raw.kind === MARKER_KINDS.RANGE
      ? { kind: MARKER_KINDS.RANGE, startFrame: raw.startFrame ?? raw.frame, endFrame: raw.endFrame }
      : { kind: MARKER_KINDS.POINT, startFrame: raw.startFrame ?? raw.frame }),
  };
  const marker = normalizeUserMarker(draft, { totalFrames: options.totalFrames, fallbackId: nextId(list) });
  return { markers: sortMarkers([...list, marker]), marker };
}

/**
 * Range marker from an in/out pair.
 * @param {MarkerInput[]} [markers]
 * @param {Pick<MarkerInput, 'startFrame' | 'endFrame' | 'name' | 'color'>} [input]
 * @param {MarkerOptions} [options]
 * @returns {{ markers: UserMarker[], marker: UserMarker }}
 */
export function addRangeMarker(markers = [], { startFrame, endFrame, name, color } = {}, options = {}) {
  return addMarker(
    markers,
    { kind: MARKER_KINDS.RANGE, startFrame, endFrame, name, color, source: options.source ?? 'user' },
    options,
  );
}

/**
 * @param {MarkerInput[]} [markers]
 * @param {string} [id]
 * @returns {{ markers: UserMarker[], removed: boolean }}
 */
export function removeMarker(markers = [], id) {
  const list = normalizeUserMarkers(markers);
  const next = list.filter((m) => m.id !== id);
  return { markers: next, removed: next.length !== list.length };
}

/**
 * @param {MarkerInput[]} [markers]
 * @param {string} [id]
 * @param {unknown} [name]
 * @returns {{ markers: UserMarker[], changed: boolean }}
 */
export function renameMarker(markers = [], id, name) {
  const list = normalizeUserMarkers(markers);
  let found = false;
  const next = list.map((m) => {
    if (m.id !== id) return m;
    found = true;
    return { ...m, name: normalizeMarkerName(name, m.name) };
  });
  return { markers: next, changed: found };
}

/**
 * @param {MarkerInput[]} [markers]
 * @param {string} [id]
 * @param {unknown} [color]
 * @returns {{ markers: UserMarker[], changed: boolean }}
 */
export function setMarkerColor(markers = [], id, color) {
  const list = normalizeUserMarkers(markers);
  let found = false;
  const next = list.map((m) => {
    if (m.id !== id) return m;
    found = true;
    return { ...m, color: normalizeColor(color) };
  });
  return { markers: next, changed: found };
}

/**
 * Move a marker (all selected ids) by a frame delta, clamped to [0, totalFrames].
 * @param {MarkerInput[]} [markers]
 * @param {string[]} [ids]
 * @param {number} [deltaFrames]
 * @param {MarkerOptions} [options]
 * @returns {{ markers: UserMarker[], delta: number, moved: boolean }}
 */
export function moveMarkers(markers = [], ids = [], deltaFrames = 0, options = {}) {
  const list = normalizeUserMarkers(markers, options);
  const set = new Set(ids);
  const selected = list.filter((m) => set.has(m.id));
  const delta = Math.round(finite(deltaFrames, 0));
  if (selected.length === 0) return { markers: list, delta: 0, moved: false };
  const minStart = Math.min(...selected.map(markerStart));
  const maxEnd = Math.max(...selected.map(markerEnd));
  const total = options.totalFrames;
  let applied = delta;
  if (typeof total === 'number' && Number.isFinite(total)) {
    applied = Math.min(Math.max(applied, -minStart), total - maxEnd);
  } else if (minStart + applied < 0) {
    applied = -minStart;
  }
  const next = list.map((m) => {
    if (!set.has(m.id)) return m;
    const startFrame = clampFrame(markerStart(m) + applied, total);
    const endFrame = clampFrame(markerEnd(m) + applied, total);
    return { ...m, startFrame, endFrame };
  });
  return { markers: sortMarkers(next), delta: applied, moved: applied !== 0 };
}

/**
 * Move a single marker to an exact frame (AI/API absolute move).
 * @param {MarkerInput[]} [markers]
 * @param {string} [id]
 * @param {unknown} [frame]
 * @param {MarkerOptions} [options]
 * @returns {{ markers: UserMarker[], delta: number, moved: boolean }}
 */
export function moveMarkerTo(markers = [], id, frame, options = {}) {
  const list = normalizeUserMarkers(markers, options);
  const target = list.find((m) => m.id === id);
  if (!target) return { markers: list, moved: false, delta: 0 };
  const delta = Math.round(finite(frame, markerStart(target))) - markerStart(target);
  const res = moveMarkers(list, [target.id], delta, options);
  return { markers: res.markers, delta: res.delta, moved: res.moved };
}

/**
 * Nearest marker strictly before `frame`.
 * @param {MarkerInput[]} [markers]
 * @param {number} [frame]
 * @returns {UserMarker | null}
 */
export function findPreviousMarker(markers = [], frame = 0) {
  const list = sortMarkers(normalizeUserMarkers(markers, { totalFrames: null }));
  const current = Math.round(finite(frame, 0));
  /** @type {UserMarker | null} */
  let found = null;
  for (const m of list) {
    if (markerStart(m) < current) found = m;
    else break;
  }
  return found;
}

/**
 * Nearest marker strictly after `frame`.
 * @param {MarkerInput[]} [markers]
 * @param {number} [frame]
 * @returns {UserMarker | null}
 */
export function findNextMarker(markers = [], frame = 0) {
  const list = sortMarkers(normalizeUserMarkers(markers, { totalFrames: null }));
  const current = Math.round(finite(frame, 0));
  for (const m of list) {
    if (markerStart(m) > current) return m;
  }
  return null;
}

/**
 * Marker active at `frame`: containing range wins, then nearest point within tolerance.
 * @param {MarkerInput[]} [markers]
 * @param {number} [frame]
 * @param {{ toleranceFrames?: number }} [options]
 * @returns {UserMarker | null}
 */
export function findActiveMarker(markers = [], frame = 0, { toleranceFrames = 0 } = {}) {
  if (!Number.isFinite(frame)) return null;
  const tol = Number.isFinite(toleranceFrames) && toleranceFrames >= 0 ? toleranceFrames : 0;
  const list = normalizeUserMarkers(markers, { totalFrames: null });
  const ranges = list.filter((m) => m.kind === MARKER_KINDS.RANGE && markerStart(m) - tol <= frame && frame <= markerEnd(m) + tol);
  if (ranges.length > 0) {
    ranges.sort((a, b) => markerStart(b) - markerStart(a) || markerEnd(a) - markerEnd(b));
    return ranges[0];
  }
  /** @type {{ m: UserMarker, d: number } | null} */
  let best = null;
  for (const m of list) {
    const d = Math.abs(markerStart(m) - frame);
    if (d <= tol && (!best || d < best.d)) best = { m, d };
  }
  return best ? best.m : null;
}

/**
 * Chapter/segment list built from markers (start frame .. next marker).
 * @param {MarkerInput[]} [markers]
 * @param {number | null} [totalFrames]
 * @returns {{ index: number, markerId: string, name: string, color: string, startFrame: number, endFrame: number, durationFrames: number }[]}
 */
export function buildMarkerSegments(markers = [], totalFrames = null) {
  const list = normalizeUserMarkers(markers, { totalFrames });
  if (list.length === 0) return [];
  const end = typeof totalFrames === 'number' && Number.isFinite(totalFrames)
    ? totalFrames
    : markerEnd(list[list.length - 1]);
  return list.map((m, index) => {
    const start = markerStart(m);
    const segEnd = Math.max(start, index + 1 < list.length ? markerStart(list[index + 1]) : end);
    return { index, markerId: m.id, name: m.name, color: m.color, startFrame: start, endFrame: segEnd, durationFrames: segEnd - start };
  });
}

/**
 * Panel view model: sorted markers + active flags + counts.
 * @param {MarkerPanelOptions} [options]
 * @returns {{
 *   version: number,
 *   markers: (UserMarker & { colorHex: string, isActive: boolean, isSelected: boolean })[],
 *   activeMarkerId: string | null,
 *   totalCount: number,
 *   visibleCount: number,
 *   durationFrames: number | null
 * }}
 */
export function getMarkerPanelState({ markers = [], playheadFrame = 0, totalFrames = null, selectedIds = [], query = '' } = {}) {
  const list = normalizeUserMarkers(markers, { totalFrames });
  const active = findActiveMarker(list, playheadFrame, { toleranceFrames: 0 });
  const selectedSet = new Set(Array.isArray(selectedIds) ? selectedIds : []);
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const visible = needle
    ? list.filter((m) => `${m.name} ${m.color} ${m.id}`.toLowerCase().includes(needle))
    : list;
  return {
    version: USER_MARKER_SCHEMA_VERSION,
    markers: visible.map((m) => ({
      ...m,
      colorHex: colorHex(m.color),
      isActive: active ? active.id === m.id : false,
      isSelected: selectedSet.has(m.id),
    })),
    activeMarkerId: active ? active.id : null,
    totalCount: list.length,
    visibleCount: visible.length,
    durationFrames: typeof totalFrames === 'number' && Number.isFinite(totalFrames) ? totalFrames : null,
  };
}

/**
 * Apply an ordered marker recipe (AI/API). Supports add/add_range/remove/rename/color/move.
 * @param {MarkerInput[]} [markers]
 * @param {MarkerRecipeStep[]} [recipe]
 * @param {MarkerOptions} [options]
 * @returns {UserMarker[]}
 */
export function applyMarkerRecipe(markers = [], recipe = [], options = {}) {
  if (!Array.isArray(recipe)) throw new TypeError('recipe must be an array');
  let current = normalizeUserMarkers(markers, options);
  for (const [index, step] of recipe.entries()) {
    if (!step || typeof step !== 'object') throw new TypeError(`recipe[${index}] must be an object`);
    const action = step.action ?? step.op ?? step.type;
    switch (action) {
      case 'add':
        current = addMarker(current, step, options).markers;
        break;
      case 'add_range':
      case 'addRange':
        current = addRangeMarker(current, step, options).markers;
        break;
      case 'remove':
      case 'delete': {
        const res = removeMarker(current, step.id);
        current = res.markers;
        break;
      }
      case 'rename':
        current = renameMarker(current, step.id, step.name).markers;
        break;
      case 'color':
        current = setMarkerColor(current, step.id, step.color).markers;
        break;
      case 'move': {
        const res = Number.isFinite(step.frame)
          ? moveMarkerTo(current, step.id, step.frame, options)
          : moveMarkers(current, step.id ? [step.id] : step.ids ?? [], step.deltaFrames ?? 0, options);
        current = res.markers;
        break;
      }
      default:
        throw new RangeError(`unknown marker recipe action: ${String(action)}`);
    }
  }
  return current;
}

/**
 * Persisted layer shape stored at `project.marker_layer`. Never rendered.
 * @param {MarkerInput[]} [markers]
 * @param {Record<string, unknown>} [meta]
 * @returns {{
 *   schema_version: number,
 *   render_include: boolean,
 *   markers: {
 *     marker_id: string,
 *     kind: MarkerKind,
 *     start_frame: number,
 *     end_frame: number,
 *     name: string,
 *     color: string,
 *     source: string
 *   }[]
 * } & Record<string, unknown>}
 */
export function serializeMarkerLayer(markers = [], meta = {}) {
  return {
    schema_version: USER_MARKER_SCHEMA_VERSION,
    render_include: false,
    markers: normalizeUserMarkers(markers).map((m) => ({
      marker_id: m.id,
      kind: m.kind,
      start_frame: m.startFrame,
      end_frame: m.endFrame,
      name: m.name,
      color: m.color,
      source: m.source ?? 'user',
    })),
    ...(meta && typeof meta === 'object' ? meta : {}),
  };
}

/**
 * @param {MarkerLayer | null | undefined} layer
 * @returns {UserMarker[]}
 */
export function deserializeMarkerLayer(layer) {
  if (!layer || typeof layer !== 'object') return [];
  const raw = Array.isArray(layer.markers) ? layer.markers : [];
  return normalizeUserMarkers(
    raw.map((m) => ({
      id: m.marker_id ?? m.id,
      kind: m.kind,
      startFrame: m.start_frame ?? m.startFrame,
      endFrame: m.end_frame ?? m.endFrame,
      name: m.name,
      color: m.color,
      source: m.source,
    })),
  );
}
