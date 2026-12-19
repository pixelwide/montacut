// Pure video-transition state + geometry + blend coefficients (no DOM).
// State: { [cutId]: TransitionRecord }. All mutators return { ok, state, inverse? }.

export const TRANSITION_TYPES = Object.freeze(['crossDissolve', 'fade', 'wipe', 'slide']);
export const ALIGNMENTS = Object.freeze(['center', 'prevEnd', 'nextStart']);
export const SCHEMA_VERSION = 1;

const fail = (error, state) => ({ ok: false, error, state });
const isNonNegInt = (n) => Number.isInteger(n) && n >= 0;
const cloneState = (state) => ({ ...state });

function normHandles(ctx = {}) {
  const prevOut = ctx.prevOut ?? 0;
  const nextIn = ctx.nextIn ?? 0;
  return isNonNegInt(prevOut) && isNonNegInt(nextIn) ? { prevOut, nextIn } : null;
}

export function maxDuration(alignment, ctx) {
  const h = normHandles(ctx);
  if (!h || !ALIGNMENTS.includes(alignment)) return 0;
  if (alignment === 'prevEnd') return h.prevOut;
  if (alignment === 'nextStart') return h.nextIn;
  return Math.min(2 * h.prevOut, 2 * h.nextIn + 1);
}

// Returns overlap geometry relative to the cut frame, or null when impossible.
// Overlap covers [startFrame, endFrame); length === duration.
export function planOverlap(cut, alignment, duration, ctx) {
  const h = normHandles(ctx);
  if (!h || !ALIGNMENTS.includes(alignment) || !Number.isInteger(cut)) return null;
  if (!Number.isInteger(duration) || duration < 1) return null;
  const max = maxDuration(alignment, h);
  if (max < 1) return null;
  const d = Math.min(duration, max);
  const prevFrames = alignment === 'prevEnd' ? d : alignment === 'nextStart' ? 0 : Math.ceil(d / 2);
  const nextFrames = d - prevFrames;
  return {
    duration: d, requested: duration, clamped: d < duration, maxDuration: max,
    prevFrames, nextFrames, startFrame: cut - prevFrames, endFrame: cut + nextFrames,
  };
}

function buildRecord(prev, spec, overlap) {
  return {
    cutId: spec.cutId, prevClipId: spec.prevClipId ?? null, nextClipId: spec.nextClipId ?? null,
    cut: spec.cut, type: spec.type, alignment: spec.alignment,
    duration: overlap.duration, prevFrames: overlap.prevFrames, nextFrames: overlap.nextFrames,
    startFrame: overlap.startFrame, endFrame: overlap.endFrame, maxDuration: overlap.maxDuration,
  };
}

function updateRecord(state, cutId, patch, ctx) {
  const old = state[cutId];
  if (!old) return fail('not-found', state);
  const next = { ...old, ...patch };
  const overlap = planOverlap(next.cut, next.alignment, next.duration, ctx);
  if (!overlap) return fail('insufficient-handle', state);
  const rec = buildRecord(old, next, overlap);
  return { ok: true, state: { ...state, [cutId]: rec }, transition: rec,
    clamped: overlap.clamped, inverse: { cutId, previous: old } };
}

export function createTransition(state, spec) {
  const { cutId, cut, type, duration, alignment = 'center' } = spec;
  if (!cutId || typeof cutId !== 'string') return fail('invalid-id', state);
  if (state[cutId]) return fail('duplicate', state);
  if (!TRANSITION_TYPES.includes(type)) return fail('unknown-type', state);
  if (!ALIGNMENTS.includes(alignment)) return fail('unknown-alignment', state);
  if (!Number.isInteger(cut)) return fail('invalid-cut', state);
  if (!Number.isInteger(duration) || duration < 1) return fail('invalid-duration', state);
  const overlap = planOverlap(cut, alignment, duration, spec);
  if (!overlap) return fail('insufficient-handle', state);
  const rec = buildRecord(null, spec, overlap);
  return { ok: true, state: { ...state, [cutId]: rec }, transition: rec,
    clamped: overlap.clamped, inverse: { cutId, previous: null } };
}

export function setDuration(state, cutId, duration, ctx) {
  if (!Number.isInteger(duration) || duration < 1) return fail('invalid-duration', state);
  return updateRecord(state, cutId, { duration }, ctx);
}

export function adjustDuration(state, cutId, delta, ctx) {
  const old = state[cutId];
  if (!old) return fail('not-found', state);
  if (!Number.isInteger(delta)) return fail('invalid-delta', state);
  const target = old.duration + delta;
  if (target < 1) return fail('duration-too-small', state);
  return updateRecord(state, cutId, { duration: target }, ctx);
}

export function setType(state, cutId, type) {
  if (!TRANSITION_TYPES.includes(type)) return fail('unknown-type', state);
  const old = state[cutId];
  if (!old) return fail('not-found', state);
  const rec = { ...old, type };
  return { ok: true, state: { ...state, [cutId]: rec }, transition: rec,
    inverse: { cutId, previous: old } };
}

export function setAlignment(state, cutId, alignment, ctx) {
  if (!ALIGNMENTS.includes(alignment)) return fail('unknown-alignment', state);
  return updateRecord(state, cutId, { alignment }, ctx);
}

export function removeTransition(state, cutId) {
  const old = state[cutId];
  if (!old) return fail('not-found', state);
  const next = cloneState(state);
  delete next[cutId];
  return { ok: true, state: next, removed: old, inverse: { cutId, previous: old } };
}

// Inverse of any mutator result: restores the previous record (or absence).
export function applyInverse(state, inverse) {
  const next = cloneState(state);
  if (inverse.previous == null) delete next[inverse.cutId];
  else next[inverse.cutId] = inverse.previous;
  return next;
}

export function clearTransitions() {
  return {};
}

export function serializeTransitions(state) {
  return JSON.stringify({ version: SCHEMA_VERSION, transitions: Object.values(state) });
}

function isValidRecord(r) {
  return r && typeof r.cutId === 'string' && Number.isInteger(r.cut) &&
    TRANSITION_TYPES.includes(r.type) && ALIGNMENTS.includes(r.alignment) &&
    Number.isInteger(r.duration) && r.duration >= 1 &&
    isNonNegInt(r.prevFrames) && isNonNegInt(r.nextFrames) &&
    r.prevFrames + r.nextFrames === r.duration &&
    r.startFrame === r.cut - r.prevFrames && r.endFrame === r.cut + r.nextFrames;
}

export function deserializeTransitions(json) {
  let data;
  try { data = JSON.parse(json); } catch { return fail('invalid-json', {}); }
  if (!data || data.version !== SCHEMA_VERSION || !Array.isArray(data.transitions)) {
    return fail('invalid-schema', {});
  }
  const state = {};
  for (const r of data.transitions) {
    if (!isValidRecord(r) || state[r.cutId]) return fail('invalid-record', {});
    state[r.cutId] = { ...r };
  }
  return { ok: true, state };
}

// Blend coefficients for progress t in [0, 1].
export function blendAt(type, progress) {
  if (!TRANSITION_TYPES.includes(type)) throw new Error(`unknown transition type: ${type}`);
  const t = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  switch (type) {
    case 'crossDissolve':
      return { from: 1 - t, to: t };
    case 'fade':
      return { from: Math.max(0, 1 - 2 * t), to: Math.max(0, 2 * t - 1),
        black: 1 - Math.abs(2 * t - 1) };
    case 'wipe':
      return { from: 1, to: 1, edge: t };
    case 'slide':
      return { from: 1, to: 1, offset: t };
  }
}

export function progressAt(transition, frame) {
  const span = transition.endFrame - transition.startFrame;
  if (span <= 0) return 0;
  return Math.min(1, Math.max(0, (frame - transition.startFrame) / span));
}

export function blendAtFrame(transition, frame) {
  return blendAt(transition.type, progressAt(transition, frame));
}
