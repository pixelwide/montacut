// @ts-nocheck
// monta-cut clip crop margin / aspect-lock pure module (DOM-free, immutable state).
// state={source:{width,height},crop:{left,top,right,bottom},aspect}; margins 0..1; aspect = PIXEL w/h.
export const ASPECT_PRESETS = Object.freeze({ free: null, '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5 });
export const EDGES = Object.freeze(['left', 'top', 'right', 'bottom']);
export const MIN_CROP_SIZE = 0.05;
export const SCHEMA_VERSION = 1;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
function assertMinSize(minSize) {
  if (typeof minSize !== 'number' || !Number.isFinite(minSize) || minSize <= 0 || minSize > 1) throw new RangeError(`minSize must be in (0, 1]: ${String(minSize)}`);
  return minSize;
}
function assertSource(source) {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) throw new TypeError('source must be {width, height}');
  for (const key of ['width', 'height']) {
    const v = source[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new RangeError(`source.${key} must be a positive finite number: ${String(v)}`);
  }
}
function assertAspect(aspect) {
  if (typeof aspect !== 'string' || !(aspect in ASPECT_PRESETS)) throw new RangeError(`unknown aspect preset: ${String(aspect)}`);
  return aspect;
}
function freezeState(source, crop, aspect) {
  return Object.freeze({
    source: Object.freeze({ width: source.width, height: source.height }),
    crop: Object.freeze({ left: crop.left, top: crop.top, right: crop.right, bottom: crop.bottom }),
    aspect,
  });
}
// Normalize margins: finite 0..1, then proportionally clamp each axis to leave >= minSize. */
export function normalizeCrop(crop = {}, { minSize = MIN_CROP_SIZE } = {}) {
  if (crop === null || typeof crop !== 'object' || Array.isArray(crop)) throw new TypeError('crop must be an object');
  const min = assertMinSize(minSize), out = {};
  for (const edge of EDGES) {
    const v = crop[edge] ?? 0;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`crop.${edge} must be a finite number: ${String(v)}`);
    if (v < 0 || v > 1) throw new RangeError(`crop.${edge} out of range: ${v}`);
    out[edge] = v;
  }
  const maxSum = 1 - min;
  for (const [a, b] of [['left', 'right'], ['top', 'bottom']]) {
    const sum = out[a] + out[b];
    if (sum > maxSum && sum > 0) { const f = maxSum / sum; out[a] *= f; out[b] *= f; }
  }
  return Object.freeze(out);
}
function normalizeState(state) {
  if (state === null || typeof state !== 'object' || Array.isArray(state)) throw new TypeError('state must be an object');
  assertSource(state.source);
  const aspect = assertAspect(state.aspect ?? 'free');
  return freezeState(state.source, normalizeCrop(state.crop ?? {}), aspect);
}
function normAspect(aspect, source) {
  const ratio = ASPECT_PRESETS[aspect];
  return ratio == null ? null : ratio * (source.height / source.width);
}
// Resize around fixed center so nw/nh === k; drive axis keeps its size, other axis follows.
function fitRect(cx, cy, nw, nh, k, min, drive) {
  if (drive === 'x') {
    nw = clamp(nw, min, 1); nh = nw / k;
    if (nh > 1) { nh = 1; nw = k * nh; } else if (nh < min) { nh = min; nw = k * nh; }
    if (nw > 1) { nw = 1; nh = nw / k; }
  } else {
    nh = clamp(nh, min, 1); nw = nh * k;
    if (nw > 1) { nw = 1; nh = nw / k; } else if (nw < min) { nw = min; nh = nw / k; }
    if (nh > 1) { nh = 1; nw = k * nh; }
  }
  nw = clamp(nw, 0, 1); nh = clamp(nh, 0, 1);
  cx = clamp(cx, nw / 2, 1 - nw / 2); cy = clamp(cy, nh / 2, 1 - nh / 2);
  return {
    left: Math.max(0, cx - nw / 2), right: Math.max(0, 1 - (cx + nw / 2)),
    top: Math.max(0, cy - nh / 2), bottom: Math.max(0, 1 - (cy + nh / 2)),
  };
}
// Fit current crop inside itself at target aspect, preserving center (shrink only).
function applyAspectToCrop(crop, aspect, source, min) {
  const c = normalizeCrop(crop, { minSize: min });
  const k = normAspect(aspect, source);
  if (k == null) return c;
  const nw = 1 - c.left - c.right, nh = 1 - c.top - c.bottom;
  if (Math.abs(nw / nh - k) <= 1e-9) return c;
  const cx = (c.left + 1 - c.right) / 2, cy = (c.top + 1 - c.bottom) / 2;
  const drive = nw / nh > k ? 'y' : 'x';
  return normalizeCrop(fitRect(cx, cy, nw, nh, k, min, drive), { minSize: min });
}
/** Create normalized state. Locked aspect fits inside the (default full) crop, centered. */
export function createState({ source, crop = {}, aspect = 'free' } = {}) {
  assertSource(source);
  const name = assertAspect(aspect);
  return freezeState(source, applyAspectToCrop(crop, name, source, MIN_CROP_SIZE), name);
}
/** Apply aspect preset ('free' unlocks; locked presets fit inside current crop, centered). */
export function setAspect(state, aspect, { minSize = MIN_CROP_SIZE } = {}) {
  const s = normalizeState(state), min = assertMinSize(minSize), name = assertAspect(aspect);
  return freezeState(s.source, applyAspectToCrop(s.crop, name, s.source, min), name);
}
/** Set all four margins; locked aspect re-fits centered by dominant size change. */
export function setMargins(state, margins, { minSize = MIN_CROP_SIZE } = {}) {
  const s = normalizeState(state), min = assertMinSize(minSize), c = normalizeCrop(margins, { minSize: min });
  const k = normAspect(s.aspect, s.source);
  if (k == null) return freezeState(s.source, c, s.aspect);
  const oldNw = 1 - s.crop.left - s.crop.right, oldNh = 1 - s.crop.top - s.crop.bottom;
  const nw = 1 - c.left - c.right, nh = 1 - c.top - c.bottom;
  if (Math.abs(nw / nh - k) <= 1e-9) return freezeState(s.source, c, s.aspect);
  const cx = (c.left + 1 - c.right) / 2, cy = (c.top + 1 - c.bottom) / 2;
  const drive = Math.abs(nw - oldNw) >= Math.abs(nh - oldNh) ? 'x' : 'y';
  const fitted = normalizeCrop(fitRect(cx, cy, nw, nh, k, min, drive), { minSize: min });
  return freezeState(s.source, fitted, s.aspect);
}
/** Drag one edge margin by delta (positive shrinks). Locked aspect adjusts opposite axis centered. */
export function adjustMargin(state, edge, delta, { minSize = MIN_CROP_SIZE } = {}) {
  const s = normalizeState(state), min = assertMinSize(minSize);
  if (!EDGES.includes(edge)) throw new RangeError(`unknown edge: ${String(edge)}`);
  if (typeof delta !== 'number' || !Number.isFinite(delta)) throw new TypeError(`delta must be a finite number: ${String(delta)}`);
  const horizontal = edge === 'left' || edge === 'right';
  const other = edge === 'left' ? 'right' : edge === 'right' ? 'left' : edge === 'top' ? 'bottom' : 'top';
  const next = { ...s.crop };
  next[edge] = clamp(next[edge] + delta, 0, Math.max(0, 1 - min - next[other]));
  const c = normalizeCrop(next, { minSize: min });
  const k = normAspect(s.aspect, s.source);
  if (k == null) return freezeState(s.source, c, s.aspect);
  const nw = 1 - c.left - c.right, nh = 1 - c.top - c.bottom;
  const cx = (c.left + 1 - c.right) / 2, cy = (c.top + 1 - c.bottom) / 2;
  const fitted = normalizeCrop(fitRect(cx, cy, nw, nh, k, min, horizontal ? 'x' : 'y'), { minSize: min });
  return freezeState(s.source, fitted, s.aspect);
}
/** Convert normalized margins to a source-pixel rect; rounded rect stays inside source. */
export function toPixelRect(state, { round = true } = {}) {
  const s = normalizeState(state), { width: W, height: H } = s.source;
  if (!round) {
    return Object.freeze({
      x: s.crop.left * W, y: s.crop.top * H,
      width: (1 - s.crop.left - s.crop.right) * W, height: (1 - s.crop.top - s.crop.bottom) * H,
    });
  }
  const x0 = Math.round(s.crop.left * W), x1 = Math.round((1 - s.crop.right) * W);
  const y0 = Math.round(s.crop.top * H), y1 = Math.round((1 - s.crop.bottom) * H);
  const width = Math.max(1, x1 - x0), height = Math.max(1, y1 - y0);
  return Object.freeze({ x: clamp(x0, 0, Math.max(0, W - width)), y: clamp(y0, 0, Math.max(0, H - height)), width, height });
}
export function serializeState(state) {
  const s = normalizeState(state);
  return JSON.stringify({ version: SCHEMA_VERSION, source: s.source, crop: s.crop, aspect: s.aspect });
}
export function deserializeState(json) {
  if (typeof json !== 'string') throw new TypeError('json must be a string');
  let raw;
  try { raw = JSON.parse(json); } catch (err) { throw new SyntaxError(`invalid state JSON: ${err.message}`); }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('state JSON must be an object');
  if (raw.version !== SCHEMA_VERSION) throw new RangeError(`unsupported state version: ${String(raw.version)}`);
  if (raw.crop === null || typeof raw.crop !== 'object' || Array.isArray(raw.crop)) throw new TypeError('state JSON missing crop');
  return createState({ source: raw.source, crop: raw.crop, aspect: raw.aspect });
}
/** AI/automation action API: same operations as direct calls. */
export function applyAction(state, action) {
  if (action === null || typeof action !== 'object' || Array.isArray(action)) throw new TypeError('action must be an object');
  switch (action.type) {
    case 'adjustMargin': return adjustMargin(state, action.edge, action.delta, action.options);
    case 'setAspect': return setAspect(state, action.aspect, action.options);
    case 'setMargins': return setMargins(state, action.margins, action.options);
    default: throw new RangeError(`unknown action type: ${String(action.type)}`);
  }
}
/** Run an ordered recipe; supports {type:'query', query:'pixelRect'|'state'}. */
export function runRecipe(state, actions) {
  if (!Array.isArray(actions)) throw new TypeError('actions must be an array');
  let current = normalizeState(state);
  const steps = [];
  for (const action of actions) {
    if (action && action.type === 'query') {
      if (action.query === 'pixelRect') steps.push({ type: 'query', result: toPixelRect(current) });
      else if (action.query === 'state') steps.push({ type: 'query', result: current });
      else throw new RangeError(`unknown query: ${String(action.query)}`);
      continue;
    }
    current = applyAction(current, action);
    steps.push({ type: action.type, state: current });
  }
  return { state: current, steps };
}
