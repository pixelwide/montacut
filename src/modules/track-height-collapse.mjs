// Pure timeline track height / collapse state module (no DOM or framework deps).
// Every transition is immutable and returns the original state reference when nothing changes.

export const STATE_VERSION = 1;
export const DEFAULT_MIN_HEIGHT = 32;
export const DEFAULT_MAX_HEIGHT = 240;
export const DEFAULT_TRACK_HEIGHT = 72;
export const DEFAULT_COLLAPSED_HEIGHT = 24;

export const TRACK_LAYOUT_COMMAND_TYPES = Object.freeze([
  'setHeight',
  'collapse',
  'expand',
  'toggleCollapse',
  'setCollapsed',
  'collapseAll',
  'expandAll',
  'soloExpand',
]);

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isPositive = (v) => isNumber(v) && v > 0;
const isValidId = (id) =>
  (typeof id === 'string' && id.length > 0) || (typeof id === 'number' && Number.isFinite(id));

function normalizeOptions(options = {}) {
  const src = options && typeof options === 'object' ? options : {};
  const minHeight = isPositive(src.minHeight) ? src.minHeight : DEFAULT_MIN_HEIGHT;
  const maxHeight =
    isPositive(src.maxHeight) && src.maxHeight >= minHeight
      ? src.maxHeight
      : Math.max(DEFAULT_MAX_HEIGHT, minHeight);
  const requestedCollapsed = isPositive(src.collapsedHeight)
    ? src.collapsedHeight
    : DEFAULT_COLLAPSED_HEIGHT;
  const collapsedHeight = Math.min(requestedCollapsed, maxHeight);
  const requestedDefault = isPositive(src.defaultHeight)
    ? src.defaultHeight
    : DEFAULT_TRACK_HEIGHT;
  const defaultHeight = Math.min(maxHeight, Math.max(minHeight, requestedDefault));
  return { minHeight, maxHeight, collapsedHeight, defaultHeight };
}

function clampValue(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function clampTrackHeight(value, stateOrOptions = {}) {
  const opts = normalizeOptions(stateOrOptions);
  if (!isNumber(value)) return opts.minHeight;
  return clampValue(value, opts.minHeight, opts.maxHeight);
}

function cloneTimeline(value) {
  if (value === null || typeof value !== 'object') return value ?? null;
  if (Array.isArray(value)) return value.map(cloneTimeline);
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = cloneTimeline(item);
  return out;
}

function makeTrack(state, input) {
  const kind = typeof input.kind === 'string' && input.kind.length > 0 ? input.kind : 'video';
  const rawRestore = isPositive(input.restoreHeight)
    ? input.restoreHeight
    : isPositive(input.height)
      ? input.height
      : state.defaultHeight;
  const restoreHeight = clampValue(rawRestore, state.minHeight, state.maxHeight);
  const collapsed = Boolean(input.collapsed);
  return {
    id: input.id,
    kind,
    collapsed,
    height: collapsed ? state.collapsedHeight : restoreHeight,
    restoreHeight,
  };
}

export function createTrackLayoutState(tracks = [], options = {}) {
  const opts = normalizeOptions(options);
  const state = {
    version: STATE_VERSION,
    ...opts,
    tracks: [],
    timeline:
      options && typeof options === 'object' && options.timeline && typeof options.timeline === 'object'
        ? cloneTimeline(options.timeline)
        : null,
  };
  const seen = new Set();
  for (const item of Array.isArray(tracks) ? tracks : []) {
    if (!item || typeof item !== 'object' || !isValidId(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    state.tracks.push(makeTrack(state, item));
  }
  return state;
}

export function getTrackLayoutTrack(state, id) {
  return state.tracks.find((t) => t.id === id) ?? null;
}

function replaceTrack(state, index, nextTrack) {
  const prev = state.tracks[index];
  if (
    prev.kind === nextTrack.kind &&
    prev.collapsed === nextTrack.collapsed &&
    prev.height === nextTrack.height &&
    prev.restoreHeight === nextTrack.restoreHeight
  ) {
    return state;
  }
  const tracks = state.tracks.slice();
  tracks[index] = nextTrack;
  return { ...state, tracks };
}

function expandedHeight(state, value) {
  return clampValue(isPositive(value) ? value : state.defaultHeight, state.minHeight, state.maxHeight);
}

export function setTrackLayoutHeight(state, id, height) {
  const index = state.tracks.findIndex((t) => t.id === id);
  if (index === -1) return state;
  if (!isPositive(height)) return state;
  const track = state.tracks[index];
  const nextHeight = expandedHeight(state, height);
  return replaceTrack(state, index, {
    ...track,
    collapsed: false,
    height: nextHeight,
    restoreHeight: nextHeight,
  });
}

export function collapseTrackLayout(state, id) {
  const index = state.tracks.findIndex((t) => t.id === id);
  if (index === -1) return state;
  const track = state.tracks[index];
  if (track.collapsed && track.height === state.collapsedHeight) return state;
  const restoreHeight = expandedHeight(state, track.restoreHeight ?? track.height);
  return replaceTrack(state, index, {
    ...track,
    collapsed: true,
    height: state.collapsedHeight,
    restoreHeight,
  });
}

export function expandTrackLayout(state, id) {
  const index = state.tracks.findIndex((t) => t.id === id);
  if (index === -1) return state;
  const track = state.tracks[index];
  if (!track.collapsed) return state;
  const restoreHeight = expandedHeight(state, track.restoreHeight ?? track.height);
  return replaceTrack(state, index, {
    ...track,
    collapsed: false,
    height: restoreHeight,
    restoreHeight,
  });
}

export function toggleTrackLayoutCollapsed(state, id) {
  const track = getTrackLayoutTrack(state, id);
  if (!track) return state;
  return track.collapsed ? expandTrackLayout(state, id) : collapseTrackLayout(state, id);
}

export function collapseAllTrackLayouts(state) {
  if (state.tracks.length === 0) return state;
  if (state.tracks.every((t) => t.collapsed && t.height === state.collapsedHeight)) return state;
  const tracks = state.tracks.map((track) => {
    if (track.collapsed && track.height === state.collapsedHeight) return track;
    const restoreHeight = expandedHeight(state, track.restoreHeight ?? track.height);
    return {
      ...track,
      collapsed: true,
      height: state.collapsedHeight,
      restoreHeight,
    };
  });
  return { ...state, tracks };
}

export function expandAllTrackLayouts(state) {
  if (state.tracks.length === 0) return state;
  if (state.tracks.every((t) => !t.collapsed)) return state;
  const tracks = state.tracks.map((track) => {
    if (!track.collapsed) return track;
    const restoreHeight = expandedHeight(state, track.restoreHeight ?? track.height);
    return {
      ...track,
      collapsed: false,
      height: restoreHeight,
      restoreHeight,
    };
  });
  return { ...state, tracks };
}

export function soloExpandTrackLayout(state, id) {
  if (!getTrackLayoutTrack(state, id)) return state;
  let changed = false;
  const tracks = state.tracks.map((track) => {
    if (track.id === id) {
      if (!track.collapsed) return track;
      changed = true;
      const restoreHeight = expandedHeight(state, track.restoreHeight ?? track.height);
      return { ...track, collapsed: false, height: restoreHeight, restoreHeight };
    }
    if (track.collapsed && track.height === state.collapsedHeight) return track;
    changed = true;
    const restoreHeight = expandedHeight(state, track.restoreHeight ?? track.height);
    return { ...track, collapsed: true, height: state.collapsedHeight, restoreHeight };
  });
  return changed ? { ...state, tracks } : state;
}

export function getCollapsedTrackLayoutIds(state) {
  return state.tracks.filter((t) => t.collapsed).map((t) => t.id);
}

export function getExpandedTrackLayoutIds(state) {
  return state.tracks.filter((t) => !t.collapsed).map((t) => t.id);
}

export function isSoloTrackLayoutView(state, id) {
  const expanded = state.tracks.filter((t) => !t.collapsed);
  if (expanded.length !== 1) return false;
  return id === undefined ? true : expanded[0].id === id;
}

export function getTrackHeaderToggleModel(state, id) {
  const track = getTrackLayoutTrack(state, id);
  if (!track) return null;
  const nextHeight = track.collapsed
    ? expandedHeight(state, track.restoreHeight)
    : state.collapsedHeight;
  return {
    trackId: track.id,
    collapsed: track.collapsed,
    icon: track.collapsed ? 'chevron-right' : 'chevron-down',
    iconOnly: true,
    pressed: !track.collapsed,
    ariaLabel: track.collapsed ? '트랙 펼치기' : '트랙 접기',
    height: track.height,
    nextHeight,
  };
}

export function getTrackLayoutToolbarModel(state) {
  const total = state.tracks.length;
  const collapsedCount = state.tracks.filter((t) => t.collapsed).length;
  const allCollapsed = total > 0 && collapsedCount === total;
  const anyCollapsed = collapsedCount > 0;
  return {
    iconOnly: true,
    total,
    collapsedCount,
    allCollapsed,
    anyCollapsed,
    collapseAll: {
      icon: 'chevrons-down',
      ariaLabel: '모든 트랙 접기',
      disabled: total === 0 || allCollapsed,
    },
    expandAll: {
      icon: 'chevrons-up',
      ariaLabel: '모든 트랙 펼치기',
      disabled: total === 0 || !anyCollapsed,
    },
  };
}

export function serializeTrackHeightState(state) {
  return JSON.stringify({
    version: STATE_VERSION,
    minHeight: state.minHeight,
    maxHeight: state.maxHeight,
    collapsedHeight: state.collapsedHeight,
    defaultHeight: state.defaultHeight,
    tracks: state.tracks.map((t) => ({
      id: t.id,
      kind: t.kind,
      collapsed: t.collapsed,
      height: t.height,
      restoreHeight: t.restoreHeight,
    })),
    timeline: state.timeline ?? null,
  });
}

export function deserializeTrackHeightState(input) {
  let parsed = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.tracks)) {
    return null;
  }
  if (parsed.version !== undefined && parsed.version !== STATE_VERSION) return null;
  return createTrackLayoutState(parsed.tracks, {
    minHeight: parsed.minHeight,
    maxHeight: parsed.maxHeight,
    collapsedHeight: parsed.collapsedHeight,
    defaultHeight: parsed.defaultHeight,
    timeline: parsed.timeline,
  });
}

export function executeTrackLayoutCommand(state, command) {
  if (!command || typeof command !== 'object') return state;
  const type = command.type ?? command.action;
  const id = command.trackId ?? command.id;
  switch (type) {
    case 'setHeight':
      return setTrackLayoutHeight(state, id, command.height);
    case 'collapse':
      return collapseTrackLayout(state, id);
    case 'expand':
      return expandTrackLayout(state, id);
    case 'toggleCollapse':
      return toggleTrackLayoutCollapsed(state, id);
    case 'setCollapsed':
      if (typeof command.collapsed !== 'boolean') return state;
      return command.collapsed
        ? collapseTrackLayout(state, id)
        : expandTrackLayout(state, id);
    case 'collapseAll':
      return collapseAllTrackLayouts(state);
    case 'expandAll':
      return expandAllTrackLayouts(state);
    case 'soloExpand':
      return soloExpandTrackLayout(state, id);
    default:
      return state;
  }
}

export function runTrackLayoutRecipe(state, recipe) {
  const steps = Array.isArray(recipe)
    ? recipe
    : recipe && typeof recipe === 'object' && Array.isArray(recipe.steps)
      ? recipe.steps
      : null;
  if (!steps) return state;
  if (recipe && !Array.isArray(recipe) && recipe.version !== undefined && recipe.version !== STATE_VERSION) {
    return state;
  }
  let next = state;
  for (const step of steps) next = executeTrackLayoutCommand(next, step);
  return next;
}
