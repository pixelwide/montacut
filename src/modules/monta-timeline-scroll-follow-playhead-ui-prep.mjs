// Pure, DOM-free follow-playhead scroll planner. Time in ms, zoom in px/ms, margin in px.
export const FOLLOW_MODES = Object.freeze(['off', 'page', 'continuous']);
export const FOLLOW_STATE_VERSION = 1;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function assertFinite(name, v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${name} must be a finite number`);
}
export function assertPositive(name, v) {
  assertFinite(name, v);
  if (v <= 0) throw new RangeError(`${name} must be > 0`);
}
export function assertRange(name, v, min, max) {
  assertFinite(name, v);
  if (v < min || v > max) throw new RangeError(`${name} out of range [${min}, ${max}]`);
}
function assertMode(mode) {
  if (!FOLLOW_MODES.includes(mode)) throw new TypeError(`mode must be one of ${FOLLOW_MODES.join(', ')}`);
}
function validateViewport(viewport, duration, name = 'viewport') {
  if (!isObj(viewport)) throw new TypeError(`${name} must be an object`);
  assertFinite(`${name}.start`, viewport.start);
  assertFinite(`${name}.end`, viewport.end);
  if (viewport.start < 0 || viewport.end > duration || viewport.end < viewport.start) {
    throw new RangeError(`${name} must satisfy 0 <= start <= end <= duration`);
  }
  if (viewport.end === viewport.start && duration > 0) throw new RangeError(`${name} must have positive width`);
  return { start: viewport.start, end: viewport.end };
}
function validateLoop(loop, duration) {
  if (loop === null || loop === undefined) return null;
  if (!isObj(loop)) throw new TypeError('loop must be an object or null');
  assertFinite('loop.start', loop.start);
  assertFinite('loop.end', loop.end);
  if (loop.start < 0 || loop.end > duration || loop.start >= loop.end) {
    throw new RangeError('loop must satisfy 0 <= start < end <= duration');
  }
  return { start: loop.start, end: loop.end };
}
function validateState(state) {
  if (!isObj(state)) throw new TypeError('state must be an object');
  assertRange('duration', state.duration, 0, Number.MAX_SAFE_INTEGER);
  validateViewport(state.viewport, state.duration);
  assertMode(state.mode);
  assertPositive('zoom', state.zoom);
  assertFinite('marginPx', state.marginPx);
  if (state.marginPx < 0) throw new RangeError('marginPx must be >= 0');
  assertFinite('resumeAfterMs', state.resumeAfterMs);
  if (state.resumeAfterMs < 0) throw new RangeError('resumeAfterMs must be >= 0');
  if (state.manualPausedAt !== null) assertFinite('manualPausedAt', state.manualPausedAt);
  validateLoop(state.loop, state.duration);
  return state;
}

export function createFollowState(options = {}) {
  if (!isObj(options)) throw new TypeError('options must be an object');
  const duration = options.duration ?? 0;
  const mode = options.mode ?? 'continuous';
  const zoom = options.zoom ?? 1;
  const marginPx = options.marginPx ?? 80;
  const resumeAfterMs = options.resumeAfterMs ?? 1500;
  assertRange('duration', duration, 0, Number.MAX_SAFE_INTEGER);
  const viewport = options.viewport ?? (duration === 0 ? { start: 0, end: 0 } : { start: 0, end: duration });
  return validateState({
    duration, viewport: validateViewport(viewport, duration), mode, zoom, marginPx,
    resumeAfterMs, manualPausedAt: options.manualPausedAt ?? null, loop: validateLoop(options.loop ?? null, duration),
  });
}

export function setFollowMode(state, mode) {
  validateState(state); assertMode(mode);
  return { ...state, mode };
}
export function setZoom(state, zoom) {
  validateState(state); assertPositive('zoom', zoom);
  return { ...state, zoom };
}
export function setMarginPx(state, marginPx) {
  validateState(state); assertFinite('marginPx', marginPx);
  if (marginPx < 0) throw new RangeError('marginPx must be >= 0');
  return { ...state, marginPx };
}
export function setLoop(state, loop) {
  validateState(state);
  return { ...state, loop: validateLoop(loop, state.duration) };
}
export function manualScroll(state, input) {
  validateState(state);
  if (!isObj(input)) throw new TypeError('manualScroll input must be an object');
  assertFinite('at', input.at);
  if (input.at < 0) throw new RangeError('at must be >= 0');
  return { ...state, viewport: validateViewport(input.viewport, state.duration), manualPausedAt: input.at };
}
export function resumeFollow(state) {
  validateState(state);
  return { ...state, manualPausedAt: null };
}

function clampViewport(start, width, duration) {
  let s = clamp(start, 0, Math.max(0, duration - width));
  let e = Math.min(duration, s + width);
  if (e - s < width) { s = Math.max(0, e - width); }
  return { start: s, end: e };
}

export function tickFollow(state, input) {
  validateState(state);
  if (!isObj(input)) throw new TypeError('tick input must be an object');
  assertRange('playhead', input.playhead, 0, state.duration);
  assertFinite('now', input.now);
  if (input.now < 0) throw new RangeError('now must be >= 0');
  if (state.manualPausedAt !== null && input.now < state.manualPausedAt) {
    throw new RangeError('now must be >= manualPausedAt');
  }
  const unchanged = { state, viewport: state.viewport, scrolled: false, paused: false };
  if (state.mode === 'off') return unchanged;
  let base = state;
  if (base.manualPausedAt !== null) {
    if (input.now - base.manualPausedAt < base.resumeAfterMs) {
      return { state, viewport: state.viewport, scrolled: false, paused: true };
    }
    base = { ...base, manualPausedAt: null };
  }
  const { duration, zoom, marginPx, mode } = base;
  const width = base.viewport.end - base.viewport.start;
  const margin = marginPx / zoom;
  const { start, end } = base.viewport;
  let target = start;
  if (mode === 'continuous') {
    if (input.playhead > end - margin) target = input.playhead - width + margin;
    else if (input.playhead < start + margin) target = input.playhead - margin;
  } else if (mode === 'page') {
    if (input.playhead > end - margin || input.playhead < start + margin) target = input.playhead - margin;
  }
  if (base.loop) target = clamp(target, base.loop.start, Math.max(base.loop.start, base.loop.end - width));
  const viewport = clampViewport(target, width, duration);
  const scrolled = viewport.start !== base.viewport.start || viewport.end !== base.viewport.end;
  return { state: scrolled ? { ...base, viewport } : base, viewport, scrolled, paused: false };
}

export function applyFollowAction(state, action) {
  if (!isObj(action)) throw new TypeError('action must be an object');
  switch (action.type) {
    case 'setMode': return setFollowMode(state, action.mode);
    case 'setMargin': return setMarginPx(state, action.marginPx);
    case 'setZoom': return setZoom(state, action.zoom);
    case 'setLoop': return setLoop(state, action.loop);
    case 'manualScroll': return manualScroll(state, action);
    case 'resume': return resumeFollow(state);
    case 'tick': return tickFollow(state, action);
    default: throw new TypeError(`unknown action type: ${String(action.type)}`);
  }
}

export function serializeFollowState(state) {
  validateState(state);
  return JSON.stringify({ version: FOLLOW_STATE_VERSION, ...state });
}

export function parseFollowState(json) {
  if (typeof json !== 'string') throw new TypeError('json must be a string');
  let raw;
  try { raw = JSON.parse(json); } catch { throw new SyntaxError('invalid JSON'); }
  if (!isObj(raw)) throw new TypeError('serialized state must be an object');
  if (raw.version !== FOLLOW_STATE_VERSION) throw new RangeError(`unsupported version: ${String(raw.version)}`);
  const { version, ...state } = raw;
  return { ...validateState(state), viewport: { ...state.viewport }, loop: state.loop ? { ...state.loop } : null };
}
