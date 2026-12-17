// pan-balance-ui.mjs — DOM-free stereo pan / balance state + gain calculation
// Pure ES module. No dependencies. Safe for UI, worker, or AI tool use.

export const PAN_MIN = -1;
export const PAN_MAX = 1;
export const MODES = Object.freeze(['pan', 'balance']);
export const LAWS = Object.freeze(['constant-power', 'linear', 'minus3db', 'minus6db']);
export const DEFAULT_LAW = 'constant-power';
export const SERIAL_VERSION = 1;

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

export function assertFinite(value, name = 'value') {
  if (!isFiniteNumber(value)) throw new TypeError(`${name} must be a finite number`);
  return value;
}

export function clampPan(value, name = 'pan') {
  assertFinite(value, name);
  return Math.min(PAN_MAX, Math.max(PAN_MIN, value));
}

function assertMode(mode) {
  if (!MODES.includes(mode)) throw new RangeError(`unknown mode: ${mode}`);
  return mode;
}

function assertLaw(law) {
  if (!LAWS.includes(law)) throw new RangeError(`unknown law: ${law}`);
  return law;
}

function normalizeKeyframes(list) {
  if (!Array.isArray(list)) throw new TypeError('keyframes must be an array');
  const byTime = new Map();
  for (const k of list) {
    if (!k || typeof k !== 'object') throw new TypeError('keyframe must be an object');
    const time = assertFinite(k.time, 'keyframe.time');
    const value = clampPan(k.value, 'keyframe.value');
    byTime.set(time, { time, value });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/** Create a validated, normalized state. Defaults to pan mode, center, no keyframes. */
export function createPanBalance(init = {}) {
  if (!init || typeof init !== 'object') throw new TypeError('state must be an object');
  return {
    mode: assertMode(init.mode === undefined ? 'pan' : init.mode),
    law: assertLaw(init.law === undefined ? DEFAULT_LAW : init.law),
    value: clampPan(init.value === undefined ? 0 : init.value),
    keyframes: normalizeKeyframes(init.keyframes === undefined ? [] : init.keyframes),
  };
}

function cloneState(state) {
  return createPanBalance(state);
}

/**
 * Left/right linear gains for a pan value (-1 = full left, +1 = full right).
 * - pan + constant-power / minus3db: equal-power (cos/sin, center ≈ 0.7071, -3 dB)
 * - pan + linear: 0 dB center, opposite channel attenuates linearly
 * - pan + minus6db: linear taper with 0.5 center (-6 dB), unity at hard pan
 * - balance: stereo-source L/R attenuation only, gains never exceed 1
 */
export function gainsFor(value, { law = DEFAULT_LAW, mode = 'pan' } = {}) {
  const p = clampPan(value);
  assertMode(mode);
  assertLaw(law);
  if (mode === 'balance' || law === 'linear') {
    return { left: 1 - Math.max(0, p), right: 1 + Math.min(0, p) };
  }
  if (law === 'minus6db') {
    return { left: (1 - p) / 2, right: (1 + p) / 2 };
  }
  const angle = ((p + 1) * Math.PI) / 4; // constant-power / minus3db
  return { left: Math.cos(angle), right: Math.sin(angle) };
}

/** Sample pan value at `time`. Static value when no keyframes; linear between keyframes; clamped ends. */
export function samplePan(state, time) {
  const s = cloneState(state);
  const k = s.keyframes;
  if (k.length === 0) return s.value;
  if (k.length === 1) return k[0].value;
  assertFinite(time, 'time');
  if (time <= k[0].time) return k[0].value;
  if (time >= k[k.length - 1].time) return k[k.length - 1].value;
  for (let i = 0; i < k.length - 1; i += 1) {
    const a = k[i];
    const b = k[i + 1];
    if (time >= a.time && time <= b.time) {
      const span = b.time - a.time;
      if (span === 0) return b.value;
      return a.value + ((b.value - a.value) * (time - a.time)) / span;
    }
  }
  return s.value;
}

/** Sample pan value and resulting left/right gains at `time`. */
export function sampleGains(state, time) {
  const s = cloneState(state);
  const pan = samplePan(s, time);
  const g = gainsFor(pan, { law: s.law, mode: s.mode });
  return { pan, left: g.left, right: g.right };
}

/** Build sampled points in [start, end] at `step` intervals (always includes end). */
export function panPointsInRange(state, start, end, step) {
  const s = cloneState(state);
  assertFinite(start, 'start');
  assertFinite(end, 'end');
  assertFinite(step, 'step');
  if (step <= 0) throw new RangeError('step must be > 0');
  if (end < start) throw new RangeError('end must be >= start');
  const times = [];
  for (let t = start; t <= end + 1e-9; t += step) times.push(Math.min(t, end));
  if (times.length === 0 || times[times.length - 1] < end) times.push(end);
  return times.map((time) => {
    const g = sampleGains(s, time);
    return { time, pan: g.pan, left: g.left, right: g.right };
  });
}

/** Mutations return { state, inverse }; inverse is plain JSON for undo stacks. */
export function setPan(state, value) {
  const prev = cloneState(state);
  return {
    state: { ...prev, value: clampPan(value) },
    inverse: { field: 'value', previous: prev.value },
  };
}

export function centerPan(state) {
  return setPan(state, 0);
}

export function setMode(state, mode) {
  const prev = cloneState(state);
  return {
    state: { ...prev, mode: assertMode(mode) },
    inverse: { field: 'mode', previous: prev.mode },
  };
}

export function setLaw(state, law) {
  const prev = cloneState(state);
  return {
    state: { ...prev, law: assertLaw(law) },
    inverse: { field: 'law', previous: prev.law },
  };
}

export function setKeyframes(state, keyframes) {
  const prev = cloneState(state);
  return {
    state: { ...prev, keyframes: normalizeKeyframes(keyframes) },
    inverse: { field: 'keyframes', previous: prev.keyframes },
  };
}

export function resetPanBalance(state) {
  const prev = cloneState(state);
  return {
    state: createPanBalance(),
    inverse: { field: 'state', previous: prev },
  };
}

/** Apply an inverse returned by any mutation above. */
export function applyInverse(state, inverse) {
  const cur = cloneState(state);
  if (!inverse || typeof inverse !== 'object') throw new TypeError('inverse must be an object');
  switch (inverse.field) {
    case 'state':
      return cloneState(inverse.previous);
    case 'value':
      return { ...cur, value: clampPan(inverse.previous) };
    case 'mode':
      return { ...cur, mode: assertMode(inverse.previous) };
    case 'law':
      return { ...cur, law: assertLaw(inverse.previous) };
    case 'keyframes':
      return { ...cur, keyframes: normalizeKeyframes(inverse.previous) };
    default:
      throw new RangeError(`unknown inverse field: ${inverse.field}`);
  }
}

/** Canonical JSON string for persistence / project files. */
export function serializePanBalance(state) {
  const s = cloneState(state);
  return JSON.stringify({
    version: SERIAL_VERSION,
    mode: s.mode,
    law: s.law,
    value: s.value,
    keyframes: s.keyframes,
  });
}

/** Parse and validate serialized state. Rejects malformed JSON, version, NaN, unknown enums. */
export function deserializePanBalance(json) {
  if (typeof json !== 'string') throw new TypeError('json must be a string');
  let raw;
  try {
    raw = JSON.parse(json);
  } catch (err) {
    throw new SyntaxError(`invalid pan-balance JSON: ${err.message}`);
  }
  if (!raw || typeof raw !== 'object' || raw.version !== SERIAL_VERSION) {
    throw new RangeError('unsupported pan-balance payload');
  }
  return createPanBalance(raw);
}
