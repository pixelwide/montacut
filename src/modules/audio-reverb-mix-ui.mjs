// Pure, DOM-free reverb mix parameter module (monta-cut audio reverb mix UI prep).
// All public functions are deterministic and never mutate their inputs.

export const PARAM_RANGES = Object.freeze({
  roomSize: Object.freeze({ min: 0, max: 1, step: 0.01 }),
  decayTime: Object.freeze({ min: 0.1, max: 10, step: 0.05 }), // seconds
  preDelayMs: Object.freeze({ min: 0, max: 200, step: 1 }), // milliseconds
  mix: Object.freeze({ min: 0, max: 1, step: 0.01 }), // 0 = dry, 1 = wet
});

export const DEFAULT_PARAMS = Object.freeze({
  roomSize: 0.35,
  decayTime: 1.5,
  preDelayMs: 20,
  mix: 0.3,
});

export const DEFAULT_PRESET = 'room';

export const PRESETS = Object.freeze({
  room: Object.freeze({ roomSize: 0.25, decayTime: 0.6, preDelayMs: 8, mix: 0.25 }),
  hall: Object.freeze({ roomSize: 0.85, decayTime: 3.2, preDelayMs: 35, mix: 0.35 }),
  plate: Object.freeze({ roomSize: 0.6, decayTime: 1.8, preDelayMs: 5, mix: 0.3 }),
});

export const PARAM_KEYS = Object.freeze(Object.keys(PARAM_RANGES));

export function clampNumber(value, min, max, fallback) {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function isValidPreset(name) {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(PRESETS, name);
}

// Clamp / fill every parameter; unknown keys are dropped.
export function normalizeParams(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const key of PARAM_KEYS) {
    const range = PARAM_RANGES[key];
    out[key] = clampNumber(src[key], range.min, range.max, DEFAULT_PARAMS[key]);
  }
  return out;
}

// Validate raw input and return normalized value alongside field errors.
export function validateParams(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const errors = [];
  for (const key of PARAM_KEYS) {
    const range = PARAM_RANGES[key];
    const raw = src[key];
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (raw === undefined || raw === null) {
      errors.push(`${key}: missing`);
    } else if (!Number.isFinite(n)) {
      errors.push(`${key}: not a finite number`);
    } else if (n < range.min || n > range.max) {
      errors.push(`${key}: out of range [${range.min}, ${range.max}]`);
    }
  }
  return { valid: errors.length === 0, errors, value: normalizeParams(src) };
}

// Unknown preset names fall back to DEFAULT_PRESET (never throws).
export function getPreset(name) {
  const key = isValidPreset(name) ? name : DEFAULT_PRESET;
  return { ...PRESETS[key] };
}

export function applyPreset(name, overrides = {}) {
  const key = isValidPreset(name) ? name : DEFAULT_PRESET;
  const base = PRESETS[key];
  const extra = overrides && typeof overrides === 'object' ? overrides : {};
  return { preset: key, ...normalizeParams({ ...base, ...extra }) };
}

// Derive audio coefficients from normalized params.
// decayCoefficient is a per-sample multiplier so RT60 hits -60 dB after decayTime.
export function computeReverb(input = {}, options = {}) {
  const params = normalizeParams(input);
  const sampleRate = clampNumber(options.sampleRate, 8000, 192000, 48000);
  const decaySamples = params.decayTime * sampleRate;
  const decayCoefficient = Math.pow(10, -3 / decaySamples);
  const theta = (params.mix * Math.PI) / 2; // equal-power dry/wet law
  return {
    params,
    sampleRate,
    preDelaySamples: Math.round((params.preDelayMs * sampleRate) / 1000),
    roomDelaySamples: Math.round(((20 + params.roomSize * 80) * sampleRate) / 1000),
    decaySamples,
    decayCoefficient,
    decayDbPerSecond: -60 / params.decayTime,
    dryGain: Math.cos(theta),
    wetGain: Math.sin(theta),
  };
}

export const SERIALIZATION_VERSION = 1;

export function serializeParams(input = {}) {
  return JSON.stringify({ version: SERIALIZATION_VERSION, ...normalizeParams(input) });
}

// Accepts a JSON string or object; malformed input safely yields defaults.
export function deserializeParams(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return normalizeParams(DEFAULT_PARAMS);
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return normalizeParams(DEFAULT_PARAMS);
  }
  return normalizeParams(data);
}
