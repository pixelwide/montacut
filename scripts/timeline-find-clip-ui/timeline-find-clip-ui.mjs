// timeline-find-clip-ui.mjs — DOM-independent timeline clip find/navigate state module.
const STATE_VERSION = 1;
const FILTER_KEYS = new Set(['query', 'tags', 'kind', 'trackId']);

function fail(message) {
  throw new TypeError(`timeline-find-clip-ui: ${message}`);
}
function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}
function isNonNegNum(v) {
  return isFiniteNum(v) && v >= 0;
}

function normalizeClip(raw, index) {
  if (!isObj(raw)) fail(`clip[${index}] must be an object`);
  const { id, trackId, startMs, durationMs, name = '', tags = [], kind = '' } = raw;
  if (typeof id !== 'string' || !id.trim()) fail(`clip[${index}].id must be a non-empty string`);
  if (typeof trackId !== 'string' || !trackId.trim()) fail(`clip[${index}].trackId must be a non-empty string`);
  if (!isNonNegNum(startMs)) fail(`clip[${index}].startMs must be a non-negative finite number`);
  if (!isFiniteNum(durationMs) || durationMs <= 0) fail(`clip[${index}].durationMs must be a positive finite number`);
  if (typeof name !== 'string') fail(`clip[${index}].name must be a string`);
  if (!Array.isArray(tags) || tags.some((t) => typeof t !== 'string')) fail(`clip[${index}].tags must be an array of strings`);
  if (typeof kind !== 'string') fail(`clip[${index}].kind must be a string`);
  const cleanTags = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
  return { id: id.trim(), trackId: trackId.trim(), startMs, durationMs, name, tags: cleanTags, kind: kind.trim() };
}

function normalizeFilter(raw) {
  if (!isObj(raw)) fail('filter must be an object');
  for (const key of Object.keys(raw)) {
    if (!FILTER_KEYS.has(key)) fail(`unknown filter key: ${key}`);
  }
  const { query = '', tags = [], kind = null, trackId = null } = raw;
  if (typeof query !== 'string') fail('filter.query must be a string');
  if (!Array.isArray(tags) || tags.some((t) => typeof t !== 'string')) fail('filter.tags must be an array of strings');
  if (kind !== null && (typeof kind !== 'string' || !kind.trim())) fail('filter.kind must be a non-empty string or null');
  if (trackId !== null && (typeof trackId !== 'string' || !trackId.trim())) fail('filter.trackId must be a non-empty string or null');
  return {
    query: query.trim().toLowerCase(),
    tags: [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))],
    kind: kind === null ? null : kind.trim().toLowerCase(),
    trackId: trackId === null ? null : trackId.trim(),
  };
}

function matches(clip, filter) {
  if (filter.trackId !== null && clip.trackId !== filter.trackId) return false;
  if (filter.kind !== null && clip.kind.toLowerCase() !== filter.kind) return false;
  if (filter.tags.length > 0 && !filter.tags.every((t) => clip.tags.some((ct) => ct.toLowerCase() === t))) return false;
  if (filter.query) {
    const haystack = [clip.name, clip.kind, ...clip.tags].map((s) => s.toLowerCase());
    if (!haystack.some((s) => s.includes(filter.query))) return false;
  }
  return true;
}

function compareClips(a, b) {
  return a.startMs - b.startMs || a.trackId.localeCompare(b.trackId) || a.id.localeCompare(b.id);
}

function computeResults(clips, filter) {
  return clips.filter((c) => matches(c, filter)).sort(compareClips).map((c) => c.id);
}

function assertState(state) {
  if (!isObj(state)) fail('state must be an object');
  if (state.version !== STATE_VERSION) fail(`unsupported state version: ${state.version}`);
  if (!Array.isArray(state.clips)) fail('state.clips must be an array');
  if (!Array.isArray(state.results)) fail('state.results must be an array');
  if (!isObj(state.filter)) fail('state.filter must be an object');
  if (state.currentClipId !== null && typeof state.currentClipId !== 'string') fail('state.currentClipId must be a string or null');
  if (!isNonNegNum(state.playheadMs)) fail('state.playheadMs must be a non-negative finite number');
}

function clipById(clips, id) {
  return clips.find((c) => c.id === id);
}

export function createFindState(input = {}) {
  if (!isObj(input)) fail('state input must be an object');
  const rawClips = input.clips ?? [];
  if (!Array.isArray(rawClips)) fail('clips must be an array');
  const clips = rawClips.map(normalizeClip);
  const seen = new Set();
  for (const clip of clips) {
    if (seen.has(clip.id)) fail(`duplicate clip id: ${clip.id}`);
    seen.add(clip.id);
  }
  const filter = normalizeFilter(input.filter ?? {});
  const playheadMs = input.playheadMs ?? 0;
  if (!isNonNegNum(playheadMs)) fail('playheadMs must be a non-negative finite number');
  const results = computeResults(clips, filter);
  let currentClipId = input.currentClipId ?? null;
  if (currentClipId !== null && !results.includes(currentClipId)) currentClipId = null;
  return { version: STATE_VERSION, clips, filter, results, currentClipId, playheadMs };
}

export function setFilter(state, patch) {
  assertState(state);
  if (!isObj(patch)) fail('filter patch must be an object');
  const filter = normalizeFilter({ ...state.filter, ...patch });
  const results = computeResults(state.clips, filter);
  const currentClipId = state.currentClipId !== null && results.includes(state.currentClipId) ? state.currentClipId : null;
  return { ...state, filter, results, currentClipId };
}

export function navigate(state, direction, playheadMs = state.playheadMs) {
  assertState(state);
  if (direction !== 'next' && direction !== 'prev') fail("direction must be 'next' or 'prev'");
  if (!isNonNegNum(playheadMs)) fail('playheadMs must be a non-negative finite number');
  const { results, clips } = state;
  if (results.length === 0) return { ...state, playheadMs, currentClipId: null };
  let index;
  if (state.currentClipId !== null) {
    const current = results.indexOf(state.currentClipId);
    index = direction === 'next' ? (current + 1) % results.length : (current - 1 + results.length) % results.length;
  } else {
    const starts = results.map((id) => clipById(clips, id).startMs);
    if (direction === 'next') {
      index = starts.findIndex((s) => s > playheadMs);
      if (index === -1) index = 0;
    } else {
      index = starts.length - 1;
      for (let i = starts.length - 1; i >= 0; i -= 1) {
        if (starts[i] < playheadMs) {
          index = i;
          break;
        }
      }
    }
  }
  return { ...state, playheadMs, currentClipId: results[index] };
}

export function selectResult(state, index) {
  assertState(state);
  if (state.results.length === 0) {
    if (index !== null) fail('cannot select an index when there are no results');
    return { ...state, currentClipId: null };
  }
  if (!Number.isInteger(index) || index < 0 || index >= state.results.length) fail(`result index out of range: ${index}`);
  return { ...state, currentClipId: state.results[index] };
}

export function removeClips(state, clipIds) {
  assertState(state);
  if (!Array.isArray(clipIds) || clipIds.some((id) => typeof id !== 'string')) fail('clipIds must be an array of strings');
  const removed = new Set(clipIds);
  const clips = state.clips.filter((c) => !removed.has(c.id));
  const results = computeResults(clips, state.filter);
  let currentClipId = state.currentClipId;
  if (currentClipId !== null && !results.includes(currentClipId)) {
    const prevIndex = state.results.indexOf(currentClipId);
    currentClipId = results.length === 0 ? null : results[Math.min(Math.max(prevIndex, 0), results.length - 1)];
  }
  return { ...state, clips, results, currentClipId };
}

export function getResultClips(state) {
  assertState(state);
  return state.results.map((id) => ({ ...clipById(state.clips, id) }));
}

export function getStatus(state) {
  assertState(state);
  const total = state.results.length;
  const index = state.currentClipId === null ? -1 : state.results.indexOf(state.currentClipId);
  return {
    total,
    index,
    position: index >= 0 ? index + 1 : 0,
    currentClipId: index >= 0 ? state.currentClipId : null,
    hasResults: total > 0,
    hasSelection: index >= 0,
  };
}

export function computeTargetViewport(state, options = {}) {
  assertState(state);
  if (!isObj(options)) fail('viewport options must be an object');
  const { viewportWidthPx = 1000, minPixelsPerMs = 0.0001, maxPixelsPerMs = 2, paddingRatio = 0.15 } = options;
  if (!isFiniteNum(viewportWidthPx) || viewportWidthPx <= 0) fail('viewportWidthPx must be a positive finite number');
  if (!isFiniteNum(minPixelsPerMs) || minPixelsPerMs <= 0) fail('minPixelsPerMs must be a positive finite number');
  if (!isFiniteNum(maxPixelsPerMs) || maxPixelsPerMs < minPixelsPerMs) fail('maxPixelsPerMs must be >= minPixelsPerMs');
  if (!isFiniteNum(paddingRatio) || paddingRatio < 0 || paddingRatio >= 1) fail('paddingRatio must be in [0, 1)');
  if (state.currentClipId === null) return null;
  const clip = clipById(state.clips, state.currentClipId);
  if (!clip) return null;
  const usablePx = viewportWidthPx * (1 - paddingRatio);
  const pixelsPerMs = Math.min(maxPixelsPerMs, Math.max(minPixelsPerMs, usablePx / clip.durationMs));
  const visibleMs = viewportWidthPx / pixelsPerMs;
  const centerMs = clip.startMs + clip.durationMs / 2;
  const startMs = Math.max(0, centerMs - visibleMs / 2);
  return { clipId: clip.id, startMs, pixelsPerMs, visibleMs };
}

export function serializeFindState(state) {
  assertState(state);
  return JSON.stringify({
    version: STATE_VERSION,
    clips: state.clips,
    filter: state.filter,
    playheadMs: state.playheadMs,
    currentClipId: state.currentClipId,
  });
}

export function deserializeFindState(json) {
  if (typeof json !== 'string') fail('serialized state must be a string');
  let raw;
  try {
    raw = JSON.parse(json);
  } catch {
    fail('serialized state is not valid JSON');
  }
  if (!isObj(raw)) fail('serialized state must be a JSON object');
  if (raw.version !== STATE_VERSION) fail(`unsupported state version: ${raw.version}`);
  return createFindState({
    clips: raw.clips,
    filter: raw.filter,
    playheadMs: raw.playheadMs,
    currentClipId: raw.currentClipId,
  });
}
