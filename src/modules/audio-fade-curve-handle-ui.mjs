// Pure fade-handle state logic for MontaCut audio clips.
// No DOM dependencies: UI and AI recipes call the same functions.

export const CURVES = Object.freeze(['linear', 'exponential', 's-curve']);
export const DEFAULT_CURVE = 'linear';
export const EPSILON = 1e-9;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function normalizeCurve(name) {
  return CURVES.includes(name) ? name : null;
}

export function emptyFadeState() {
  return { fadeIn: 0, fadeOut: 0, curveIn: DEFAULT_CURVE, curveOut: DEFAULT_CURVE };
}

// Validate and sanitize a fade state against clip context.
export function validateFade(state, { clipDuration, maxSumRatio = 1 } = {}) {
  const errors = [];
  if (!isNum(clipDuration) || clipDuration < 0) {
    errors.push('clipDuration must be a finite number >= 0');
  }
  const clip = isNum(clipDuration) && clipDuration >= 0 ? clipDuration : 0;
  if (!isNum(maxSumRatio) || maxSumRatio <= 0) {
    errors.push('maxSumRatio must be a finite number > 0');
  }
  const ratio = isNum(maxSumRatio) && maxSumRatio > 0 ? maxSumRatio : 1;
  const src = state && typeof state === 'object' ? state : {};

  const rawIn = src.fadeIn ?? 0;
  const rawOut = src.fadeOut ?? 0;
  if (!isNum(rawIn) || rawIn < 0) errors.push('fadeIn must be a finite number >= 0');
  if (!isNum(rawOut) || rawOut < 0) errors.push('fadeOut must be a finite number >= 0');

  const safeIn = isNum(rawIn) && rawIn >= 0 ? rawIn : 0;
  const safeOut = isNum(rawOut) && rawOut >= 0 ? rawOut : 0;
  const fadeIn = clamp(safeIn, 0, clip);
  const fadeOut = clamp(safeOut, 0, clip);

  if (safeIn > clip + EPSILON) errors.push('fadeIn exceeds clipDuration');
  if (safeOut > clip + EPSILON) errors.push('fadeOut exceeds clipDuration');
  if (safeIn + safeOut > clip * ratio + EPSILON) {
    errors.push('fadeIn + fadeOut exceeds allowed sum');
  }

  const curveIn = normalizeCurve(src.curveIn ?? DEFAULT_CURVE);
  const curveOut = normalizeCurve(src.curveOut ?? DEFAULT_CURVE);
  if (!curveIn) errors.push(`unknown curveIn: ${String(src.curveIn)}`);
  if (!curveOut) errors.push(`unknown curveOut: ${String(src.curveOut)}`);

  return {
    ok: errors.length === 0,
    errors,
    state: {
      fadeIn,
      fadeOut,
      curveIn: curveIn ?? DEFAULT_CURVE,
      curveOut: curveOut ?? DEFAULT_CURVE,
    },
  };
}

// Handle pixel position (measured inward from the clip edge) <-> fade length.
export function positionToLength(position, clipPixelWidth, clipDuration) {
  if (!isNum(clipDuration) || clipDuration <= 0) return 0;
  if (!isNum(clipPixelWidth) || clipPixelWidth <= 0) return 0;
  return clamp((position / clipPixelWidth) * clipDuration, 0, clipDuration);
}

export function lengthToPosition(length, clipDuration, clipPixelWidth) {
  if (!isNum(clipDuration) || clipDuration <= 0) return 0;
  if (!isNum(clipPixelWidth) || clipPixelWidth <= 0) return 0;
  return clamp((length / clipDuration) * clipPixelWidth, 0, clipPixelWidth);
}

// Candidate snap points in seconds: 0, clip end, 0.5s grid, and beat grid.
export function snapPoints({ clipDuration, bpm, beatSubdivision = 1 } = {}) {
  if (!isNum(clipDuration) || clipDuration <= 0) return [0];
  const pts = [0, clipDuration];
  for (let t = 0.5; t < clipDuration - EPSILON; t += 0.5) pts.push(t);
  if (isNum(bpm) && bpm > 0 && isNum(beatSubdivision) && beatSubdivision > 0) {
    const step = 60 / bpm / beatSubdivision;
    for (let t = step; t < clipDuration - EPSILON; t += step) pts.push(t);
  }
  const rounded = pts.map((t) => Math.round(t * 1e6) / 1e6);
  return [...new Set(rounded)].sort((a, b) => a - b);
}

// Snap a length to the nearest point only when within tolerance.
export function snapLength(length, { tolerance = 0.08, ...ctx } = {}) {
  if (!isNum(length)) return 0;
  const points = snapPoints(ctx);
  let best = points[0];
  for (const p of points) {
    if (Math.abs(p - length) < Math.abs(best - length)) best = p;
  }
  const tol = isNum(tolerance) && tolerance >= 0 ? tolerance : 0.08;
  return Math.abs(best - length) <= tol ? best : clamp(length, 0, ctx.clipDuration ?? length);
}

// Curve gain at normalized progress t in [0, 1].
export function gainAt(curve, t) {
  if (!normalizeCurve(curve)) throw new RangeError(`unknown curve: ${String(curve)}`);
  const x = clamp(isNum(t) ? t : 0, 0, 1);
  if (curve === 'linear') return x;
  if (curve === 'exponential') return x * x;
  return x * x * (3 - 2 * x); // s-curve (smoothstep)
}

export function sampleCurve(curve, count = 5) {
  if (!normalizeCurve(curve)) throw new RangeError(`unknown curve: ${String(curve)}`);
  if (!isNum(count) || count < 2) return [gainAt(curve, 0)];
  const n = Math.floor(count);
  const out = [];
  for (let i = 0; i < n; i++) out.push(gainAt(curve, i / (n - 1)));
  return out;
}

// Crossfade pair: incoming rises with the curve, outgoing is its complement.
export function crossfadePair(curve, count = 9) {
  const gains = sampleCurve(curve, count);
  const n = gains.length;
  const samples = gains.map((g, i) => {
    const t = n > 1 ? i / (n - 1) : 0;
    return { t, in: g, out: 1 - g, sum: 1 };
  });
  const maxDeviation = Math.max(...samples.map((s) => Math.abs(s.in + s.out - 1)));
  return { samples, constant: maxDeviation <= EPSILON, maxDeviation };
}

export function serializeFade(state) {
  const s = state ?? {};
  return JSON.stringify({
    v: 1,
    fadeIn: s.fadeIn ?? 0,
    fadeOut: s.fadeOut ?? 0,
    curveIn: s.curveIn ?? DEFAULT_CURVE,
    curveOut: s.curveOut ?? DEFAULT_CURVE,
  });
}

export function deserializeFade(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      return { ok: false, errors: ['invalid JSON'], state: null };
    }
  }
  if (!data || typeof data !== 'object') {
    return { ok: false, errors: ['expected object'], state: null };
  }
  const errors = [];
  if (!isNum(data.fadeIn) || data.fadeIn < 0) errors.push('fadeIn must be a finite number >= 0');
  if (!isNum(data.fadeOut) || data.fadeOut < 0) errors.push('fadeOut must be a finite number >= 0');
  const curveIn = normalizeCurve(data.curveIn ?? DEFAULT_CURVE);
  const curveOut = normalizeCurve(data.curveOut ?? DEFAULT_CURVE);
  if (!curveIn) errors.push(`unknown curveIn: ${String(data.curveIn)}`);
  if (!curveOut) errors.push(`unknown curveOut: ${String(data.curveOut)}`);
  if (errors.length) return { ok: false, errors, state: null };
  return {
    ok: true,
    errors,
    state: { fadeIn: data.fadeIn, fadeOut: data.fadeOut, curveIn, curveOut },
  };
}

// Edit operations return { state, inverse } for undo.
export function applyFadeLength(state, handle, length, { clipDuration, maxSumRatio = 1 } = {}) {
  if (handle !== 'in' && handle !== 'out') throw new RangeError(`unknown handle: ${String(handle)}`);
  const key = handle === 'in' ? 'fadeIn' : 'fadeOut';
  const otherKey = handle === 'in' ? 'fadeOut' : 'fadeIn';
  const base = validateFade(state, { clipDuration, maxSumRatio }).state;
  const clip = isNum(clipDuration) && clipDuration > 0 ? clipDuration : 0;
  const ratio = isNum(maxSumRatio) && maxSumRatio > 0 ? maxSumRatio : 1;
  const maxForHandle = Math.max(0, Math.min(clip, clip * ratio - base[otherKey]));
  const nextLen = clamp(isNum(length) ? length : 0, 0, maxForHandle);
  const next = { ...base, [key]: nextLen };
  const inverse = { type: 'length', handle, value: base[key] };
  return { state: next, inverse };
}

export function setFadeCurve(state, which, curve) {
  if (which !== 'in' && which !== 'out') throw new RangeError(`unknown side: ${String(which)}`);
  const normalized = normalizeCurve(curve);
  if (!normalized) throw new RangeError(`unknown curve: ${String(curve)}`);
  const key = which === 'in' ? 'curveIn' : 'curveOut';
  const prev = normalizeCurve(state?.[key]) ?? DEFAULT_CURVE;
  const next = { ...emptyFadeState(), ...state, [key]: normalized };
  return { state: next, inverse: { type: 'curve', which, value: prev } };
}

export function undoFade(state, inverse) {
  if (!inverse || typeof inverse !== 'object') return { ...emptyFadeState(), ...state };
  if (inverse.type === 'length') {
    const key = inverse.handle === 'in' ? 'fadeIn' : 'fadeOut';
    return { ...emptyFadeState(), ...state, [key]: inverse.value };
  }
  if (inverse.type === 'curve') {
    const key = inverse.which === 'in' ? 'curveIn' : 'curveOut';
    return { ...emptyFadeState(), ...state, [key]: inverse.value };
  }
  return { ...emptyFadeState(), ...state };
}
