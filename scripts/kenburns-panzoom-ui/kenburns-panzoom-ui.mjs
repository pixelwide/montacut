/**
 * kenburns-panzoom-ui.mjs
 * Pure, DOM-free Ken Burns pan/zoom keyframe model.
 * Crop = { cx, cy, scale } where cx/cy are normalized frame centers (0..1)
 * and scale is 1..4 (1 = full frame, 4 = 4x zoom-in).
 */

export const SCALE_MIN = 1;
export const SCALE_MAX = 4;
export const DEFAULT_CROP = Object.freeze({ cx: 0.5, cy: 0.5, scale: 1 });
export const SERIAL_VERSION = 1;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const assertFinite = (value, label) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number (got ${String(value)})`);
  }
  return value;
};

export const EASINGS = Object.freeze({
  linear: (t) => t,
  'ease-in-out': (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
});

export const PRESETS = Object.freeze({
  'zoom-in': Object.freeze({
    start: Object.freeze({ cx: 0.5, cy: 0.5, scale: 1 }),
    end: Object.freeze({ cx: 0.5, cy: 0.5, scale: 2 }),
  }),
  'zoom-out': Object.freeze({
    start: Object.freeze({ cx: 0.5, cy: 0.5, scale: 2 }),
    end: Object.freeze({ cx: 0.5, cy: 0.5, scale: 1 }),
  }),
  'pan-left-to-right': Object.freeze({
    start: Object.freeze({ cx: 0.34, cy: 0.5, scale: 1.5 }),
    end: Object.freeze({ cx: 0.66, cy: 0.5, scale: 1.5 }),
  }),
  'pan-right-to-left': Object.freeze({
    start: Object.freeze({ cx: 0.66, cy: 0.5, scale: 1.5 }),
    end: Object.freeze({ cx: 0.34, cy: 0.5, scale: 1.5 }),
  }),
});

export const PRESET_NAMES = Object.freeze(Object.keys(PRESETS));
export const EASING_NAMES = Object.freeze(Object.keys(EASINGS));

/** Clamp a crop into valid ranges. Missing fields fall back to DEFAULT_CROP. */
export function normalizeCrop(crop = {}) {
  if (typeof crop !== 'object' || crop === null || Array.isArray(crop)) {
    throw new TypeError('crop must be an object');
  }
  const cx = assertFinite(crop.cx ?? DEFAULT_CROP.cx, 'crop.cx');
  const cy = assertFinite(crop.cy ?? DEFAULT_CROP.cy, 'crop.cy');
  const scale = assertFinite(crop.scale ?? DEFAULT_CROP.scale, 'crop.scale');
  return {
    cx: clamp(cx, 0, 1),
    cy: clamp(cy, 0, 1),
    scale: clamp(scale, SCALE_MIN, SCALE_MAX),
  };
}

/** Resolve an easing name to its function; throws on unknown names. */
export function resolveEasing(name = 'linear') {
  if (typeof name !== 'string' || !Object.hasOwn(EASINGS, name)) {
    throw new RangeError(
      `Unknown easing "${String(name)}" (expected one of: ${EASING_NAMES.join(', ')})`,
    );
  }
  return EASINGS[name];
}

/** Apply a named preset, optionally overriding start/end/easing fields. */
export function applyPreset(name, overrides = {}) {
  if (typeof name !== 'string' || !Object.hasOwn(PRESETS, name)) {
    throw new RangeError(
      `Unknown preset "${String(name)}" (expected one of: ${PRESET_NAMES.join(', ')})`,
    );
  }
  const base = PRESETS[name];
  const easing = overrides.easing ?? 'linear';
  resolveEasing(easing);
  return {
    preset: name,
    easing,
    start: normalizeCrop({ ...base.start, ...(overrides.start ?? {}) }),
    end: normalizeCrop({ ...base.end, ...(overrides.end ?? {}) }),
  };
}

/** Validate + normalize a pan/zoom spec into an immutable keyframe object. */
export function createPanZoom(spec = {}) {
  if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) {
    throw new TypeError('pan/zoom spec must be an object');
  }
  const easing = spec.easing ?? 'linear';
  resolveEasing(easing);

  if (spec.preset != null) {
    const base = applyPreset(spec.preset, { easing });
    return Object.freeze({
      preset: spec.preset,
      easing,
      start: Object.freeze(normalizeCrop({ ...base.start, ...(spec.start ?? {}) })),
      end: Object.freeze(normalizeCrop({ ...base.end, ...(spec.end ?? {}) })),
    });
  }
  if (spec.start == null || spec.end == null) {
    throw new TypeError('createPanZoom requires a preset or both start and end crops');
  }
  return Object.freeze({
    preset: null,
    easing,
    start: Object.freeze(normalizeCrop(spec.start)),
    end: Object.freeze(normalizeCrop(spec.end)),
  });
}

/** Validate a spec without throwing. */
export function validatePanZoom(spec) {
  try {
    return { ok: true, value: createPanZoom(spec) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/** Apply easing to a progress value, clamping progress into 0..1. */
export function applyEasing(name, progress) {
  const ease = resolveEasing(name);
  if (typeof progress !== 'number' || Number.isFinite(progress) === false) {
    throw new TypeError(`progress must be a finite number (got ${String(progress)})`);
  }
  return ease(clamp(progress, 0, 1));
}

const lerp = (from, to, t) => from + (to - from) * t;

/** Sample the interpolated crop at progress (clamped to 0..1). */
export function samplePanZoom(panzoom, progress = 0) {
  if (typeof panzoom !== 'object' || panzoom === null || !panzoom.start || !panzoom.end) {
    throw new TypeError('panzoom must be a pan/zoom object with start and end crops');
  }
  if (typeof progress !== 'number' || !Number.isFinite(progress)) {
    throw new TypeError(`progress must be a finite number (got ${String(progress)})`);
  }
  const { start, end } = panzoom;
  if (progress <= 0) return { cx: start.cx, cy: start.cy, scale: start.scale };
  if (progress >= 1) return { cx: end.cx, cy: end.cy, scale: end.scale };
  const t = applyEasing(panzoom.easing ?? 'linear', progress);
  return {
    cx: clamp(lerp(start.cx, end.cx, t), 0, 1),
    cy: clamp(lerp(start.cy, end.cy, t), 0, 1),
    scale: clamp(lerp(start.scale, end.scale, t), SCALE_MIN, SCALE_MAX),
  };
}

/** Convert a crop into a normalized source rect { x, y, w, h } inside the frame. */
export function cropRect(crop) {
  const { cx, cy, scale } = normalizeCrop(crop);
  const w = 1 / scale;
  const h = 1 / scale;
  return {
    x: clamp(cx - w / 2, 0, 1 - w),
    y: clamp(cy - h / 2, 0, 1 - h),
    w,
    h,
  };
}

/** Sample the normalized source rect directly at progress. */
export function sampleRect(panzoom, progress = 0) {
  return cropRect(samplePanZoom(panzoom, progress));
}

/** Serialize a pan/zoom object to a JSON string. */
export function serializePanZoom(panzoom) {
  const pz = createPanZoom(panzoom);
  return JSON.stringify({
    version: SERIAL_VERSION,
    preset: pz.preset,
    easing: pz.easing,
    start: pz.start,
    end: pz.end,
  });
}

/** Parse and validate a serialized pan/zoom JSON string. */
export function deserializePanZoom(text) {
  if (typeof text !== 'string') {
    throw new TypeError('serialized pan/zoom must be a JSON string');
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new SyntaxError(`Invalid pan/zoom JSON: ${error.message}`);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new TypeError('Serialized pan/zoom must be a JSON object');
  }
  if (data.version !== SERIAL_VERSION) {
    throw new RangeError(
      `Unsupported pan/zoom version ${String(data.version)} (expected ${SERIAL_VERSION})`,
    );
  }
  return createPanZoom({
    preset: data.preset ?? undefined,
    easing: data.easing ?? 'linear',
    start: data.start,
    end: data.end,
  });
}
