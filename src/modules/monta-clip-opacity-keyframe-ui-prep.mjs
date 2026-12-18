// Pure (DOM-free, platform-free) clip opacity keyframe editing policy.
export const OPACITY_MIN = 0;
export const OPACITY_MAX = 1;
export const INTERPOLATIONS = Object.freeze(['linear', 'hold']);
export const PRESETS = Object.freeze(['fade-in', 'fade-out']);
export const SERIAL_VERSION = 1;
const EPS = 1e-6;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function assertInterpolation(mode) {
  if (!INTERPOLATIONS.includes(mode)) throw new RangeError(`invalid interpolation: ${mode}`);
}
function normalizeKeyframe(kf) {
  if (!kf || !isNum(kf.time) || !isNum(kf.opacity)) {
    throw new TypeError('keyframe requires finite time and opacity');
  }
  return { time: kf.time, opacity: clamp(kf.opacity, OPACITY_MIN, OPACITY_MAX) };
}
function sortAndMerge(keyframes) {
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  const out = [];
  for (const kf of sorted) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.time - kf.time) <= EPS) {
      out[out.length - 1] = { time: last.time, opacity: kf.opacity };
    } else {
      out.push({ ...kf });
    }
  }
  return out;
}

export function createTrack({
  duration,
  interpolation = 'linear',
  keyframes = [{ time: 0, opacity: 1 }],
} = {}) {
  if (!isNum(duration) || duration <= 0) {
    throw new RangeError('duration must be a positive finite number');
  }
  assertInterpolation(interpolation);
  if (!Array.isArray(keyframes) || keyframes.length === 0) {
    throw new RangeError('at least one keyframe required');
  }
  const normalized = keyframes.map((kf) => {
    const n = normalizeKeyframe(kf);
    if (n.time < 0 || n.time > duration) throw new RangeError(`time out of range: ${n.time}`);
    return n;
  });
  return { duration, interpolation, keyframes: sortAndMerge(normalized) };
}

export function addKeyframe(track, { time, opacity }) {
  const kf = normalizeKeyframe({ time, opacity });
  if (kf.time < 0 || kf.time > track.duration) throw new RangeError(`time out of range: ${kf.time}`);
  return { ...track, keyframes: sortAndMerge([...track.keyframes, kf]) };
}

export function moveKeyframe(track, index, { time, opacity }) {
  if (!Number.isInteger(index) || index < 0 || index >= track.keyframes.length) {
    throw new RangeError(`invalid index: ${index}`);
  }
  const keyframes = track.keyframes.map((k) => ({ ...k }));
  const prev = keyframes[index - 1];
  const next = keyframes[index + 1];
  const cur = keyframes[index];
  if (time !== undefined) {
    if (!isNum(time)) throw new TypeError('time must be finite');
    cur.time = clamp(time, prev ? prev.time : 0, next ? next.time : track.duration);
  }
  if (opacity !== undefined) {
    if (!isNum(opacity)) throw new TypeError('opacity must be finite');
    cur.opacity = clamp(opacity, OPACITY_MIN, OPACITY_MAX);
  }
  return { ...track, keyframes };
}

export function removeKeyframe(track, index) {
  if (!Number.isInteger(index) || index < 0 || index >= track.keyframes.length) {
    throw new RangeError(`invalid index: ${index}`);
  }
  if (track.keyframes.length <= 1) throw new RangeError('at least one keyframe must remain');
  return { ...track, keyframes: track.keyframes.filter((_, i) => i !== index) };
}

export function setInterpolation(track, mode) {
  assertInterpolation(mode);
  return { ...track, interpolation: mode };
}

export function presetKeyframes(name, duration, fadeDuration) {
  if (!isNum(duration) || duration <= 0) {
    throw new RangeError('duration must be a positive finite number');
  }
  if (!isNum(fadeDuration) || fadeDuration <= 0 || fadeDuration > duration) {
    throw new RangeError('fadeDuration must be within (0, duration]');
  }
  if (name === 'fade-in') {
    return [{ time: 0, opacity: 0 }, { time: fadeDuration, opacity: 1 }];
  }
  if (name === 'fade-out') {
    return [{ time: duration - fadeDuration, opacity: 1 }, { time: duration, opacity: 0 }];
  }
  throw new RangeError(`unknown preset: ${name}`);
}

export function applyPreset(track, name, fadeDuration) {
  return createTrack({
    duration: track.duration,
    interpolation: track.interpolation,
    keyframes: presetKeyframes(name, track.duration, fadeDuration),
  });
}

export function evaluateAt(track, time) {
  if (!isNum(time)) throw new TypeError('time must be finite');
  const kfs = track.keyframes;
  if (time <= kfs[0].time) return kfs[0].opacity;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (time < b.time) {
      if (track.interpolation === 'hold') return a.opacity;
      const span = b.time - a.time;
      if (span <= 0) return b.opacity;
      return clamp(a.opacity + ((b.opacity - a.opacity) * (time - a.time)) / span, OPACITY_MIN, OPACITY_MAX);
    }
  }
  return kfs[kfs.length - 1].opacity;
}

export function serializeTrack(track) {
  return JSON.stringify({
    version: SERIAL_VERSION,
    duration: track.duration,
    interpolation: track.interpolation,
    keyframes: track.keyframes.map(({ time, opacity }) => ({ time, opacity })),
  });
}

export function deserializeTrack(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch (error) {
      throw new SyntaxError(`invalid track JSON: ${error.message}`);
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('invalid track payload');
  }
  if (data.version !== SERIAL_VERSION) {
    throw new RangeError(`unsupported track version: ${data.version}`);
  }
  return createTrack(data);
}

export function applyRecipe(track, steps) {
  if (!Array.isArray(steps)) throw new TypeError('recipe must be an array');
  return steps.reduce((state, step, i) => {
    if (!step || typeof step !== 'object') throw new TypeError(`invalid recipe step ${i}`);
    switch (step.op) {
      case 'add':
        return addKeyframe(state, step);
      case 'move':
        return moveKeyframe(state, step.index, step);
      case 'remove':
        return removeKeyframe(state, step.index);
      case 'interpolation':
        return setInterpolation(state, step.value);
      case 'preset':
        return applyPreset(state, step.name, step.fadeDuration);
      default:
        throw new RangeError(`unknown recipe op: ${step.op}`);
    }
  }, track);
}
