// Pure timeline track height / collapse / pin layout module (no DOM deps).

export const STAGE_ORDER = ['collapsed', 'small', 'normal', 'large'];
export const DEFAULT_STAGE_HEIGHTS = { collapsed: 24, small: 48, normal: 72, large: 120 };
export const STATE_VERSION = 1;

const DEFAULT_OPTIONS = { minHeight: 20, maxHeight: 240, snapThreshold: 6 };

const isFinitePositive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isValidId = (id) =>
  (typeof id === 'string' && id.length > 0) || (typeof id === 'number' && Number.isFinite(id));

function normalizeOptions(options = {}) {
  const src = options && typeof options === 'object' ? options : {};
  const stageHeights = {};
  for (const stage of STAGE_ORDER) {
    const raw = src.stageHeights && src.stageHeights[stage];
    stageHeights[stage] = isFinitePositive(raw) ? raw : DEFAULT_STAGE_HEIGHTS[stage];
  }
  const minHeight = isFinitePositive(src.minHeight) ? src.minHeight : DEFAULT_OPTIONS.minHeight;
  const maxHeight =
    isFinitePositive(src.maxHeight) && src.maxHeight >= minHeight
      ? src.maxHeight
      : Math.max(DEFAULT_OPTIONS.maxHeight, minHeight);
  const snapThreshold =
    typeof src.snapThreshold === 'number' && Number.isFinite(src.snapThreshold) && src.snapThreshold >= 0
      ? src.snapThreshold
      : DEFAULT_OPTIONS.snapThreshold;
  return { stageHeights, minHeight, maxHeight, snapThreshold };
}

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export function nearestStage(state, height) {
  let best = STAGE_ORDER[0];
  let bestDiff = Infinity;
  for (const stage of STAGE_ORDER) {
    const diff = Math.abs(state.stageHeights[stage] - height);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = stage;
    }
  }
  return best;
}

function resolveHeight(state, value) {
  return clamp(value, state.minHeight, state.maxHeight);
}

function makeTrack(state, input) {
  const kind = typeof input.kind === 'string' && input.kind.length > 0 ? input.kind : 'video';
  let height;
  if (typeof input.height === 'number' && Number.isFinite(input.height) && input.height >= 0) {
    height = resolveHeight(state, input.height);
  } else if (STAGE_ORDER.includes(input.stage)) {
    height = resolveHeight(state, state.stageHeights[input.stage]);
  } else if (isFinitePositive(input.defaultHeight)) {
    height = resolveHeight(state, input.defaultHeight);
  } else {
    height = resolveHeight(state, state.stageHeights.normal);
  }
  return {
    id: input.id,
    kind,
    pinned: Boolean(input.pinned),
    stage: nearestStage(state, height),
    height,
  };
}

export function createTrackHeightState(tracks = [], options = {}) {
  const opts = normalizeOptions(options);
  const base = { version: STATE_VERSION, ...opts, tracks: [] };
  const list = Array.isArray(tracks) ? tracks : [];
  const seen = new Set();
  for (const item of list) {
    if (!item || typeof item !== 'object' || !isValidId(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    base.tracks.push(makeTrack(base, item));
  }
  return base;
}

export function getTrack(state, id) {
  return state.tracks.find((t) => t.id === id) ?? null;
}

function replaceTrack(state, id, patch) {
  const idx = state.tracks.findIndex((t) => t.id === id);
  if (idx === -1) return state;
  const next = { ...state.tracks[idx], ...patch };
  const tracks = state.tracks.slice();
  tracks[idx] = next;
  return { ...state, tracks };
}

export function setStage(state, id, stage) {
  if (!STAGE_ORDER.includes(stage)) return state;
  const track = getTrack(state, id);
  if (!track) return state;
  const height = resolveHeight(state, state.stageHeights[stage]);
  if (track.stage === stage && track.height === height) return state;
  return replaceTrack(state, id, { stage, height });
}

export function setTrackHeight(state, id, height) {
  if (!getTrack(state, id)) return state;
  if (typeof height !== 'number' || !Number.isFinite(height) || height < 0) return state;
  let snapped = resolveHeight(state, height);
  let stage = nearestStage(state, snapped);
  for (const candidate of STAGE_ORDER) {
    const target = state.stageHeights[candidate];
    if (Math.abs(target - snapped) <= state.snapThreshold) {
      snapped = resolveHeight(state, target);
      stage = candidate;
      break;
    }
  }
  return replaceTrack(state, id, { stage, height: snapped });
}

export function setPinned(state, id, pinned) {
  const track = getTrack(state, id);
  if (!track) return state;
  const value = Boolean(pinned);
  if (track.pinned === value) return state;
  return replaceTrack(state, id, { pinned: value });
}

export function togglePinned(state, id) {
  const track = getTrack(state, id);
  if (!track) return state;
  return setPinned(state, id, !track.pinned);
}

function applyAll(state, stage) {
  if (!STAGE_ORDER.includes(stage)) return state;
  const height = resolveHeight(state, state.stageHeights[stage]);
  let changed = false;
  const tracks = state.tracks.map((t) => {
    if (t.stage === stage && t.height === height) return t;
    changed = true;
    return { ...t, stage, height };
  });
  return changed ? { ...state, tracks } : state;
}

export const collapseAll = (state) => applyAll(state, 'collapsed');
export const expandAll = (state) => applyAll(state, 'normal');
export const unifyHeights = (state, stage = 'normal') => applyAll(state, stage);

export function computeLayout(state, viewportHeight) {
  const tracks = [];
  let pinnedHeight = 0;
  let scrollHeight = 0;
  for (const t of state.tracks) {
    if (!t.pinned) continue;
    tracks.push({ id: t.id, kind: t.kind, pinned: true, region: 'pinned', height: t.height, y: pinnedHeight });
    pinnedHeight += t.height;
  }
  for (const t of state.tracks) {
    if (t.pinned) continue;
    tracks.push({ id: t.id, kind: t.kind, pinned: false, region: 'scroll', height: t.height, y: scrollHeight });
    scrollHeight += t.height;
  }
  const totalHeight = pinnedHeight + scrollHeight;
  const vh = typeof viewportHeight === 'number' && Number.isFinite(viewportHeight) ? viewportHeight : null;
  const visibleScrollHeight =
    vh === null ? scrollHeight : Math.min(scrollHeight, Math.max(0, vh - pinnedHeight));
  return {
    pinnedHeight,
    scrollHeight,
    totalHeight,
    visibleScrollHeight,
    scrollable: scrollHeight > visibleScrollHeight,
    tracks,
  };
}

export function suggestAutoShrink(state, viewportHeight) {
  const beforeHeight = computeLayout(state).totalHeight;
  if (typeof viewportHeight !== 'number' || !Number.isFinite(viewportHeight) || viewportHeight < 0) {
    return { fits: false, beforeHeight, totalHeight: beforeHeight, viewportHeight, changes: [], state };
  }
  let next = state;
  const original = new Map(state.tracks.map((t) => [t.id, t.stage]));
  const changes = new Map();
  const maxSteps = state.tracks.length * (STAGE_ORDER.length + 1);
  for (let step = 0; step < maxSteps; step++) {
    const layout = computeLayout(next);
    if (layout.totalHeight <= viewportHeight) break;
    const scrollCandidates = next.tracks.filter((t) => !t.pinned && STAGE_ORDER.indexOf(t.stage) > 0);
    const pinnedCandidates = next.tracks.filter((t) => t.pinned && STAGE_ORDER.indexOf(t.stage) > 0);
    const pool = scrollCandidates.length > 0 ? scrollCandidates : pinnedCandidates;
    if (pool.length === 0) break;
    let target = pool[0];
    for (const t of pool) if (t.height > target.height) target = t;
    const newStage = STAGE_ORDER[STAGE_ORDER.indexOf(target.stage) - 1];
    next = setStage(next, target.id, newStage);
    if (!changes.has(target.id)) {
      changes.set(target.id, { id: target.id, from: original.get(target.id), to: newStage, height: 0 });
    }
    const entry = changes.get(target.id);
    entry.to = newStage;
    entry.height = getTrack(next, target.id).height;
  }
  const totalHeight = computeLayout(next).totalHeight;
  return {
    fits: totalHeight <= viewportHeight,
    beforeHeight,
    totalHeight,
    viewportHeight,
    changes: [...changes.values()],
    state: next,
  };
}

export function serializeState(state) {
  return JSON.stringify(state);
}

export function deserializeState(input) {
  let parsed = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tracks)) return null;
  return createTrackHeightState(parsed.tracks, {
    stageHeights: parsed.stageHeights,
    minHeight: parsed.minHeight,
    maxHeight: parsed.maxHeight,
    snapThreshold: parsed.snapThreshold,
  });
}
