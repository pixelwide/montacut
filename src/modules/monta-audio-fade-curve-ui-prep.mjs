// monta-audio-fade-curve-ui-prep.mjs
// DOM-free fade length/curve editing for MontaCut audio clips.
// Pure functions; returned values are frozen; invalid input throws.

export const CURVES = Object.freeze(['linear', 'exponential', 's-curve']);
export const DEFAULT_CURVE = 'linear';
export const SERIALIZATION_VERSION = 1;
export const EPSILON = 1e-9;

const CHANNELS = ['in', 'out'];
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const assertKeys = (obj, allowed, label) => {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) throw new RangeError(`${label}: unknown key "${key}"`);
  }
};
const assertDuration = (d) => {
  if (!isNum(d) || d < 0) throw new RangeError('clipDuration must be a finite number >= 0');
};
const assertCurve = (c, label = 'curve') => {
  if (!CURVES.includes(c)) throw new RangeError(`${label}: unknown curve "${String(c)}"`);
  return c;
};
const assertChannel = (c) => {
  if (c !== 'in' && c !== 'out') throw new RangeError('channel must be "in" or "out"');
  return c;
};
const assertOverflowMode = (m) => {
  if (m !== 'clamp' && m !== 'reject') throw new RangeError('onOverflow must be "clamp" or "reject"');
  return m;
};

export function clampFadeLength(length, clipDuration, options = {}) {
  if (!isPlain(options)) throw new TypeError('options must be an object');
  assertKeys(options, ['onOverflow'], 'options');
  const onOverflow = assertOverflowMode(options.onOverflow ?? 'clamp');
  assertDuration(clipDuration);
  if (!isNum(length) || length < 0) throw new RangeError('length must be a finite number >= 0');
  const clamped = length > clipDuration;
  if (clamped && onOverflow === 'reject') {
    throw new RangeError(`fade length ${length} exceeds clipDuration ${clipDuration}`);
  }
  return Object.freeze({ length: clamped ? clipDuration : length, requested: length, clamped });
}
function normalizeSide(side, label, clipDuration, onOverflow) {
  if (!isPlain(side)) throw new TypeError(`${label}: expected object`);
  assertKeys(side, ['length', 'curve'], label);
  if (!('length' in side) || !('curve' in side)) {
    throw new RangeError(`${label}: "length" and "curve" are required`);
  }
  const curve = assertCurve(side.curve, `${label}.curve`);
  const { length } = clampFadeLength(side.length, clipDuration, { onOverflow });
  return { length, curve };
}

export function normalizeFadeState(state, options = {}) {
  if (!isPlain(state)) throw new TypeError('state must be an object');
  if (!isPlain(options)) throw new TypeError('options must be an object');
  assertKeys(options, ['onOverflow'], 'options');
  assertKeys(state, ['clipDuration', 'in', 'out'], 'state');
  const onOverflow = assertOverflowMode(options.onOverflow ?? 'clamp');
  const { clipDuration } = state;
  assertDuration(clipDuration);
  const fadeIn = normalizeSide(state.in, 'state.in', clipDuration, onOverflow);
  const fadeOut = normalizeSide(state.out, 'state.out', clipDuration, onOverflow);
  const total = fadeIn.length + fadeOut.length;
  if (total > clipDuration + EPSILON) {
    if (onOverflow === 'reject') throw new RangeError('fadeIn + fadeOut exceeds clipDuration');
    const factor = clipDuration / total;
    fadeIn.length *= factor;
    fadeOut.length *= factor;
  }
  return Object.freeze({ clipDuration, in: Object.freeze(fadeIn), out: Object.freeze(fadeOut) });
}
export function createFadeState(init = {}) {
  if (!isPlain(init)) throw new TypeError('init must be an object');
  assertKeys(init, ['clipDuration', 'in', 'out'], 'init');
  const empty = { length: 0, curve: DEFAULT_CURVE };
  return normalizeFadeState({
    clipDuration: init.clipDuration ?? 0,
    in: init.in ?? empty,
    out: init.out ?? empty,
  });
}

export function applyFadeEdit(state, edit, options = {}) {
  const base = normalizeFadeState(state, options);
  if (!isPlain(edit)) throw new TypeError('edit must be an object');
  assertKeys(edit, ['in', 'out'], 'edit');
  const next = { clipDuration: base.clipDuration, in: { ...base.in }, out: { ...base.out } };
  for (const channel of CHANNELS) {
    const patch = edit[channel];
    if (patch === undefined) continue;
    if (!isPlain(patch)) throw new TypeError(`edit.${channel} must be an object`);
    assertKeys(patch, ['length', 'curve'], `edit.${channel}`);
    if (patch.length !== undefined) {
      if (!isNum(patch.length) || patch.length < 0) {
        throw new RangeError(`edit.${channel}.length must be a finite number >= 0`);
      }
      next[channel].length = patch.length;
    }
    if (patch.curve !== undefined) next[channel].curve = assertCurve(patch.curve, `edit.${channel}.curve`);
  }
  return normalizeFadeState(next, options);
}

export function applyFadeRecipe(state, recipe, options = {}) {
  let parsed = recipe;
  if (typeof recipe === 'string') {
    try {
      parsed = JSON.parse(recipe);
    } catch {
      throw new TypeError('recipe is not valid JSON');
    }
  }
  return applyFadeEdit(state, parsed, options);
}

export function gainAt(curve, progress) {
  assertCurve(curve);
  if (!isNum(progress) || progress < 0 || progress > 1) {
    throw new RangeError('progress must be a finite number in [0, 1]');
  }
  if (curve === 'linear') return progress;
  if (curve === 'exponential') return progress * progress;
  return progress * progress * (3 - 2 * progress); // s-curve (smoothstep)
}

export function sampleFadeGains(curve, count = 5) {
  assertCurve(curve);
  if (!Number.isInteger(count) || count < 2) throw new RangeError('count must be an integer >= 2');
  const samples = [];
  for (let i = 0; i < count; i += 1) {
    const t = i / (count - 1);
    samples.push(Object.freeze({ t, in: gainAt(curve, t), out: gainAt(curve, 1 - t) }));
  }
  return Object.freeze(samples);
}

export function fadeGainAt(state, channel, offsetSeconds) {
  const s = normalizeFadeState(state);
  assertChannel(channel);
  if (!isNum(offsetSeconds)) throw new RangeError('offsetSeconds must be a finite number');
  const t = Math.min(s.clipDuration, Math.max(0, offsetSeconds));
  const fade = s[channel];
  if (fade.length <= 0) return 1;
  if (channel === 'in') return t >= fade.length ? 1 : gainAt(fade.curve, t / fade.length);
  const start = s.clipDuration - fade.length;
  return t <= start ? 1 : gainAt(fade.curve, (s.clipDuration - t) / fade.length);
}

export function serializeFadeState(state) {
  const s = normalizeFadeState(state);
  return JSON.stringify({
    version: SERIALIZATION_VERSION,
    clipDuration: s.clipDuration,
    in: { length: s.in.length, curve: s.in.curve },
    out: { length: s.out.length, curve: s.out.curve },
  });
}

export function deserializeFadeState(json) {
  if (typeof json !== 'string') throw new TypeError('json must be a string');
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    throw new TypeError('json is not valid JSON');
  }
  if (!isPlain(data)) throw new TypeError('serialized state must be an object');
  assertKeys(data, ['version', 'clipDuration', 'in', 'out'], 'serialized state');
  if (data.version !== SERIALIZATION_VERSION) {
    throw new RangeError(`unsupported version: ${String(data.version)}`);
  }
  const { version, ...state } = data;
  return normalizeFadeState(state, { onOverflow: 'reject' });
}
