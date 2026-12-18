// MontaCut session restore view state (playhead / selection / scroll / zoom).
// Pure, DOM-free ESM. Time unit: seconds. zoom unit: pixels per second.
// UI, AI API, and recipes share the same operations via runOperation/runInstruction.

export const CURRENT_VERSION = 2;
export const LEGACY_VERSIONS = Object.freeze([1]);
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 1000;
export const DEFAULT_VIEW = Object.freeze({
  playhead: 0,
  selectedClipId: null,
  scrollLeft: 0,
  zoom: 100,
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function fail(message, ErrorType = TypeError) {
  throw new ErrorType(`invalid view state: ${message}`);
}

function requireNonNeg(value, name) {
  if (!isNum(value) || value < 0) fail(`${name} must be a non-negative finite number`);
  return value;
}

function requirePositive(value, name) {
  if (!isNum(value) || value <= 0) fail(`${name} must be a positive finite number`);
  return value;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function normalizeClipIds(clips) {
  if (clips === undefined) return new Set();
  if (!Array.isArray(clips)) fail('context.clips must be an array');
  const ids = new Set();
  for (const clip of clips) {
    const id = typeof clip === 'string' ? clip : isObj(clip) ? clip.id : undefined;
    if (typeof id !== 'string' || !id.trim()) fail('each clip must be a non-empty string or {id}');
    ids.add(id);
  }
  return ids;
}

/** Validate saved view state. Legacy v1 (or unversioned) saves fill missing fields with defaults. */
export function normalizeViewState(raw) {
  if (!isObj(raw)) fail('state must be an object');
  const version = raw.version === undefined ? 1 : raw.version;
  if (!Number.isInteger(version) || (version !== CURRENT_VERSION && !LEGACY_VERSIONS.includes(version))) {
    fail(`unsupported version: ${String(version)}`, RangeError);
  }
  const legacy = version < CURRENT_VERSION;
  const fields = ['playhead', 'selectedClipId', 'scrollLeft', 'zoom'];
  if (!legacy) {
    for (const key of fields) {
      if (!(key in raw)) fail(`missing field: ${key}`);
    }
  }
  const pick = (key) => (raw[key] === undefined ? DEFAULT_VIEW[key] : raw[key]);
  const playhead = requireNonNeg(pick('playhead'), 'playhead');
  const scrollLeft = requireNonNeg(pick('scrollLeft'), 'scrollLeft');
  const zoom = requirePositive(pick('zoom'), 'zoom');
  const selectedClipId = pick('selectedClipId');
  if (selectedClipId !== null && (typeof selectedClipId !== 'string' || !selectedClipId.trim())) {
    fail('selectedClipId must be a non-empty string or null');
  }
  return { version: CURRENT_VERSION, playhead, selectedClipId, scrollLeft, zoom };
}

/**
 * Resolve a saved view state against the reopened project.
 * Clamps playhead to duration, zoom to [minZoom, maxZoom], scrollLeft to
 * [0, duration * zoom - viewportWidth], and clears selection if the clip is gone.
 */
export function restoreViewState(raw, context = {}) {
  const state = normalizeViewState(raw);
  if (!isObj(context)) fail('context must be an object');
  const duration = requireNonNeg(context.duration, 'context.duration');
  const viewportWidth = context.viewportWidth === undefined
    ? 0
    : requireNonNeg(context.viewportWidth, 'context.viewportWidth');
  const minZoom = context.minZoom === undefined
    ? MIN_ZOOM
    : requirePositive(context.minZoom, 'context.minZoom');
  const maxZoom = context.maxZoom === undefined
    ? MAX_ZOOM
    : requirePositive(context.maxZoom, 'context.maxZoom');
  if (minZoom > maxZoom) fail('context.minZoom must be <= context.maxZoom', RangeError);
  const clipIds = normalizeClipIds(context.clips);

  const zoom = clamp(state.zoom, minZoom, maxZoom);
  const playhead = clamp(state.playhead, 0, duration);
  const maxScrollLeft = Math.max(0, duration * zoom - viewportWidth);
  const scrollLeft = clamp(state.scrollLeft, 0, maxScrollLeft);
  const selectionExists = state.selectedClipId !== null && clipIds.has(state.selectedClipId);
  const selectedClipId = selectionExists ? state.selectedClipId : null;

  return {
    playhead,
    selectedClipId,
    scrollLeft,
    zoom,
    maxScrollLeft,
    flags: {
      playheadClamped: playhead !== state.playhead,
      scrollClamped: scrollLeft !== state.scrollLeft,
      zoomClamped: zoom !== state.zoom,
      selectionCleared: state.selectedClipId !== null && !selectionExists,
    },
  };
}

export function serializeViewState(state) {
  return JSON.stringify(normalizeViewState(state));
}

export function parseViewState(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch (error) {
      fail(`json parse error: ${error.message}`);
    }
  }
  return normalizeViewState(raw);
}

export const OPERATIONS = Object.freeze({
  normalize: (payload) => normalizeViewState(payload.state),
  restore: (payload) => restoreViewState(payload.state, payload.context),
  serialize: (payload) => serializeViewState(payload.state),
  parse: (payload) => parseViewState(payload.json),
});

export function runOperation(op, payload = {}) {
  if (typeof op !== 'string' || !Object.hasOwn(OPERATIONS, op)) {
    fail(`unknown operation: ${String(op)}`);
  }
  if (!isObj(payload)) fail('payload must be an object');
  return OPERATIONS[op](payload);
}

/** Recipe/AI instruction entry point: JSON string {"op": ..., "payload": ...}. */
export function runInstruction(json) {
  if (typeof json !== 'string') fail('instruction must be a JSON string');
  let instruction;
  try {
    instruction = JSON.parse(json);
  } catch (error) {
    fail(`instruction parse error: ${error.message}`);
  }
  if (!isObj(instruction)) fail('instruction must be an object with op and payload');
  return runOperation(instruction.op, instruction.payload ?? {});
}
