// Pure (DOM-free) transition-duration drag + overlap-limit logic.
// Overlap model: a transition of duration d at boundary offset o consumes
// leftUsed = d + o from the left clip and rightUsed = d - o from the right clip.
// Both clips must be able to supply their side; max duration at offset o is
// min(L - o, R + o), and absolute max is (L + R) / 2 (o = (L - R) / 2).

export const PRESET_DURATIONS = Object.freeze([0.25, 0.5, 1, 2]);
export const MIN_DURATION = 0.05;
export const SNAP_THRESHOLD = 0.08;
export const CORRECTION_MODES = Object.freeze(['split', 'fixed-left', 'fixed-right']);

const EPS = 1e-9;
const DEFAULTS = Object.freeze({
  duration: 0.5,
  leftClipDuration: 1,
  rightClipDuration: 1,
  pxPerSecond: 100,
  boundaryOffset: 0,
  mode: 'split',
  snap: false,
  snapThreshold: SNAP_THRESHOLD,
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function num(value, fallback, min = -Infinity) {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(min, n);
}

export function normalizeState(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  return {
    duration: num(src.duration, DEFAULTS.duration, 0),
    leftClipDuration: num(src.leftClipDuration, DEFAULTS.leftClipDuration, 0),
    rightClipDuration: num(src.rightClipDuration, DEFAULTS.rightClipDuration, 0),
    pxPerSecond: num(src.pxPerSecond, DEFAULTS.pxPerSecond),
    boundaryOffset: num(src.boundaryOffset, DEFAULTS.boundaryOffset),
    mode: CORRECTION_MODES.includes(src.mode) ? src.mode : DEFAULTS.mode,
    snap: Boolean(src.snap),
    snapThreshold: num(src.snapThreshold, DEFAULTS.snapThreshold, 0),
  };
}

// Convert a horizontal drag delta (px) into seconds using the current zoom.
export function secondsFromDrag(deltaPx, pxPerSecond = DEFAULTS.pxPerSecond) {
  const px = typeof deltaPx === 'number' && Number.isFinite(deltaPx) ? deltaPx : 0;
  const scale = typeof pxPerSecond === 'number' && Number.isFinite(pxPerSecond) && pxPerSecond > 0
    ? pxPerSecond
    : DEFAULTS.pxPerSecond;
  return px / scale;
}

// Snap a duration to the nearest preset when within threshold; otherwise unchanged.
export function snapDuration(duration, threshold = SNAP_THRESHOLD) {
  const d = num(duration, 0, 0);
  const t = num(threshold, SNAP_THRESHOLD, 0);
  let best = d;
  let bestDist = t + EPS;
  for (const preset of PRESET_DURATIONS) {
    const dist = Math.abs(d - preset);
    if (dist <= bestDist) {
      best = preset;
      bestDist = dist;
    }
  }
  return best;
}

export function maxDurationFor(leftClipDuration, rightClipDuration, boundaryOffset = 0) {
  const L = Math.max(0, num(leftClipDuration, 0));
  const R = Math.max(0, num(rightClipDuration, 0));
  const o = num(boundaryOffset, 0);
  return Math.max(0, Math.min(L - o, R + o));
}

function blocked(state, L, R) {
  return {
    ...state,
    duration: 0,
    leftUsed: 0,
    rightUsed: 0,
    leftRemaining: Math.max(0, L),
    rightRemaining: Math.max(0, R),
    maxDuration: 0,
    clamped: true,
    corrected: false,
    status: 'blocked',
    warnings: ['zero-clip-length'],
  };
}

// Clamp duration to [MIN_DURATION, capacity] and fix boundary overflow per mode.
export function resolveOverlap(input) {
  const s = normalizeState(input);
  const L = s.leftClipDuration;
  const R = s.rightClipDuration;
  if (L <= EPS || R <= EPS) return blocked(s, L, R);

  const warnings = [];
  let clamped = false;
  let corrected = false;
  let d = s.duration;
  let o = clamp(s.boundaryOffset, -d, d);
  if (o !== s.boundaryOffset) corrected = true;

  const leftUsed0 = d + o;
  const rightUsed0 = d - o;
  if (leftUsed0 > L + EPS || rightUsed0 > R + EPS) {
    corrected = true;
    warnings.push('overlap-corrected');
    if (s.mode === 'fixed-left') {
      const leftUsed = Math.min(leftUsed0, L);
      d = Math.min(d, (leftUsed + R) / 2);
      o = leftUsed - d;
    } else if (s.mode === 'fixed-right') {
      const rightUsed = Math.min(rightUsed0, R);
      d = Math.min(d, (rightUsed + L) / 2);
      o = d - rightUsed;
    } else {
      d = Math.min(d, L - o, R + o);
      if (d < 0) { d = 0; o = 0; }
    }
    clamped = true;
  }

  if (d > (L + R) / 2 + EPS) {
    d = (L + R) / 2;
    clamped = true;
  }

  const minD = Math.min(MIN_DURATION, Math.min(L, R));
  if (d < minD - EPS) {
    d = minD;
    o = clamp(o, d - R, L - d);
    clamped = true;
    warnings.push('clamped-min');
  } else if (d > maxDurationFor(L, R, o) + EPS) {
    d = maxDurationFor(L, R, o);
    clamped = true;
    warnings.push('clamped-max');
  }

  o = clamp(o, -d, d);
  const leftUsed = d + o;
  const rightUsed = d - o;
  if (clamped && !warnings.includes('clamped-max') && !warnings.includes('clamped-min')) {
    warnings.push('clamped-max');
  }
  return {
    ...s,
    duration: d,
    boundaryOffset: o,
    leftUsed,
    rightUsed,
    leftRemaining: Math.max(0, L - leftUsed),
    rightRemaining: Math.max(0, R - rightUsed),
    maxDuration: (L + R) / 2,
    clamped,
    corrected,
    status: warnings.length ? 'warning' : 'ok',
    warnings,
  };
}

// Main drag handler: delta px -> seconds (zoom aware) -> snap -> clamp/correct.
export function dragDuration(input, deltaPx, options = {}) {
  const s = normalizeState(input);
  const deltaSeconds = secondsFromDrag(deltaPx, s.pxPerSecond);
  let next = Math.max(0, s.duration + deltaSeconds);
  const useSnap = options.snap ?? s.snap;
  let snapped = false;
  if (useSnap) {
    const snappedValue = snapDuration(next, options.snapThreshold ?? s.snapThreshold);
    if (snappedValue !== next) { next = snappedValue; snapped = true; }
  }
  const res = resolveOverlap({ ...s, duration: next });
  const warnings = snapped ? [...res.warnings, 'snapped'] : [...res.warnings];
  return {
    ...res,
    snapped,
    status: warnings.length ? (res.status === 'blocked' ? 'blocked' : 'warning') : 'ok',
    warnings,
  };
}

export function applyPreset(input, preset) {
  if (!PRESET_DURATIONS.includes(preset)) {
    throw new RangeError(`Unknown preset duration: ${preset}`);
  }
  const s = normalizeState(input);
  const res = resolveOverlap({ ...s, duration: preset });
  return { ...res, snapped: res.duration === preset };
}

export function serializeState(input) {
  return JSON.stringify(normalizeState(input));
}

export function deserializeState(json) {
  if (typeof json !== 'string') throw new TypeError('Expected JSON string');
  const parsed = JSON.parse(json);
  if (!parsed || typeof parsed !== 'object') throw new TypeError('Expected JSON object');
  return normalizeState(parsed);
}
