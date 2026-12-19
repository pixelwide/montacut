// Pure, DOM-free clip zoom/pan (Ken Burns) start/end keyframe module.
// Crop = { cx, cy, scale }: normalized center 0..1, scale 1..4, clamped in-frame.
export const SCALE_MIN = 1;
export const SCALE_MAX = 4;
export const SERIAL_VERSION = 1;
export const DEFAULT_CROP = Object.freeze({ cx: 0.5, cy: 0.5, scale: 1 });

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const lerp = (a, b, t) => a + (b - a) * t;
const assertFinite = (v, label) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${label} must be finite (got ${String(v)})`);
  return v;
};
const assertObject = (v, label) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new TypeError(`${label} must be an object`);
  return v;
};

export const EASINGS = Object.freeze({
  linear: (t) => t,
  'ease-in-out': (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
});
export const EASING_NAMES = Object.freeze(Object.keys(EASINGS));

const crop = (cx, cy, scale) => Object.freeze({ cx, cy, scale });
export const PRESETS = Object.freeze({
  'zoom-in': Object.freeze({ start: crop(0.5, 0.5, 1), end: crop(0.5, 0.5, 2) }),
  'zoom-out': Object.freeze({ start: crop(0.5, 0.5, 2), end: crop(0.5, 0.5, 1) }),
  'pan-left-to-right': Object.freeze({ start: crop(0.34, 0.5, 1.5), end: crop(0.66, 0.5, 1.5) }),
  'pan-right-to-left': Object.freeze({ start: crop(0.66, 0.5, 1.5), end: crop(0.34, 0.5, 1.5) }),
});
export const PRESET_NAMES = Object.freeze(Object.keys(PRESETS));

function validateScale(scale) {
  assertFinite(scale, 'crop.scale');
  if (scale < SCALE_MIN || scale > SCALE_MAX) {
    throw new RangeError(`crop.scale must be within ${SCALE_MIN}..${SCALE_MAX} (got ${scale})`);
  }
  return scale;
}

export function clampCenter(cx, cy, scale) {
  assertFinite(cx, 'crop.cx');
  assertFinite(cy, 'crop.cy');
  const margin = 1 / (2 * validateScale(scale));
  return { cx: clamp(cx, margin, 1 - margin), cy: clamp(cy, margin, 1 - margin) };
}

export function normalizeCrop(input = {}) {
  assertObject(input, 'crop');
  const scale = validateScale(input.scale ?? DEFAULT_CROP.scale);
  const cx = assertFinite(input.cx ?? DEFAULT_CROP.cx, 'crop.cx');
  const cy = assertFinite(input.cy ?? DEFAULT_CROP.cy, 'crop.cy');
  const { cx: x, cy: y } = clampCenter(cx, cy, scale);
  return { cx: x, cy: y, scale };
}

export function resolveEasing(name = 'linear') {
  if (typeof name !== 'string' || !Object.hasOwn(EASINGS, name)) {
    throw new RangeError(`Unknown easing "${String(name)}" (expected: ${EASING_NAMES.join(', ')})`);
  }
  return EASINGS[name];
}

export function applyPreset(name, overrides = {}) {
  if (typeof name !== 'string' || !Object.hasOwn(PRESETS, name)) {
    throw new RangeError(`Unknown preset "${String(name)}" (expected: ${PRESET_NAMES.join(', ')})`);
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

/** Build an immutable clip zoom/pan spec from a preset or explicit start/end. */
export function createClipZoomPan(spec = {}) {
  assertObject(spec, 'zoom/pan spec');
  const easing = spec.easing ?? 'linear';
  resolveEasing(easing);
  const preset = spec.preset ?? null;
  let start;
  let end;
  if (preset != null) {
    const base = applyPreset(preset, { easing });
    start = { ...base.start, ...(spec.start ?? {}) };
    end = { ...base.end, ...(spec.end ?? {}) };
  } else {
    if (spec.start == null || spec.end == null) {
      throw new TypeError('createClipZoomPan requires a preset or both start and end crops');
    }
    start = spec.start;
    end = spec.end;
  }
  return Object.freeze({
    preset,
    easing,
    start: Object.freeze(normalizeCrop(start)),
    end: Object.freeze(normalizeCrop(end)),
  });
}

export function validateClipZoomPan(spec) {
  try {
    return { ok: true, value: createClipZoomPan(spec) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/** AI/recipe command entry point: same operations as the UI API. */
export function applyCommand(command) {
  assertObject(command, 'command');
  const { command: kind, ...payload } = command;
  if (kind != null && kind !== 'clip-zoom-pan') {
    throw new RangeError(`Unknown command "${String(kind)}"`);
  }
  return createClipZoomPan(payload);
}

export function applyEasing(name, progress) {
  const ease = resolveEasing(name);
  assertFinite(progress, 'progress');
  return ease(clamp(progress, 0, 1));
}

/** Sample the interpolated crop at progress; center is clamped to the frame. */
export function sampleKeyframe(spec, progress = 0) {
  if (typeof spec !== 'object' || spec === null || !spec.start || !spec.end) {
    throw new TypeError('spec must have start and end crops');
  }
  assertFinite(progress, 'progress');
  const { start, end } = createClipZoomPan(spec);
  if (progress <= 0) return { ...start };
  if (progress >= 1) return { ...end };
  const t = applyEasing(spec.easing ?? 'linear', progress);
  const scale = clamp(lerp(start.scale, end.scale, t), SCALE_MIN, SCALE_MAX);
  const { cx, cy } = clampCenter(lerp(start.cx, end.cx, t), lerp(start.cy, end.cy, t), scale);
  return { cx, cy, scale };
}

export function cropRect(input) {
  const { cx, cy, scale } = normalizeCrop(input);
  const w = 1 / scale;
  const h = 1 / scale;
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
}

export function sampleRect(spec, progress = 0) {
  return cropRect(sampleKeyframe(spec, progress));
}

export function serializeClipZoomPan(spec) {
  const pz = createClipZoomPan(spec);
  const { preset, easing, start, end } = pz;
  return JSON.stringify({ version: SERIAL_VERSION, preset, easing, start, end });
}

export function deserializeClipZoomPan(text) {
  if (typeof text !== 'string') {
    throw new TypeError('serialized zoom/pan must be a JSON string');
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new SyntaxError(`Invalid zoom/pan JSON: ${error.message}`);
  }
  assertObject(data, 'serialized zoom/pan');
  if (data.version !== SERIAL_VERSION) {
    throw new RangeError(`Unsupported zoom/pan version ${String(data.version)}`);
  }
  return createClipZoomPan(data);
}
