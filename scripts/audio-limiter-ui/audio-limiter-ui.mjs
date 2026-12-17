/**
 * monta-audio-limiter-ui.mjs
 * Pure limiter settings + gain-reduction estimation module (no DOM dependency).
 */

export const LIMITER_LIMITS = Object.freeze({
  ceilingDb: Object.freeze({ min: -12, max: 0, fallback: -1 }),
  releaseMs: Object.freeze({ min: 10, max: 1000, fallback: 200 }),
  inputGainDb: Object.freeze({ min: -24, max: 24, fallback: 0 }),
});

export const LIMITER_FIELDS = Object.freeze(Object.keys(LIMITER_LIMITS));

export const LIMITER_PRESETS = Object.freeze({
  broadcast: Object.freeze({ ceilingDb: -1, releaseMs: 100, inputGainDb: 0 }),
  youtube: Object.freeze({ ceilingDb: -1, releaseMs: 200, inputGainDb: 0 }),
  music: Object.freeze({ ceilingDb: -0.3, releaseMs: 300, inputGainDb: 0 }),
});

export const DEFAULT_LIMITER_PRESET = 'broadcast';

export const DEFAULT_LIMITER_SETTINGS = Object.freeze({
  ...LIMITER_PRESETS[DEFAULT_LIMITER_PRESET],
});

function toFiniteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function clamp(value, { min, max, fallback }) {
  const num = toFiniteNumber(value);
  if (num === null) return fallback;
  if (num < min) return min;
  if (num > max) return max;
  return num;
}

/**
 * Clamp/validate raw settings. Unknown keys are dropped, non-numeric values
 * fall back to per-field defaults. Always returns a fresh normalized object.
 */
export function normalizeSettings(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const field of LIMITER_FIELDS) {
    out[field] = clamp(source[field], LIMITER_LIMITS[field]);
  }
  return out;
}

/**
 * Report which fields were out of range or non-numeric before normalization.
 */
export function validateSettings(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const issues = [];
  for (const field of LIMITER_FIELDS) {
    const { min, max } = LIMITER_LIMITS[field];
    const raw = source[field];
    const num = toFiniteNumber(raw);
    if (num === null) {
      issues.push({ field, reason: 'not-a-number', value: raw });
    } else if (num < min || num > max) {
      issues.push({ field, reason: 'out-of-range', value: num, min, max });
    }
  }
  return { valid: issues.length === 0, issues };
}

export function listPresets() {
  return Object.keys(LIMITER_PRESETS);
}

export function isPresetName(name) {
  return typeof name === 'string' && Object.hasOwn(LIMITER_PRESETS, name);
}

/**
 * Apply a named preset. Unknown preset names fall back to the default preset.
 */
export function applyPreset(name) {
  const key = isPresetName(name) ? name : DEFAULT_LIMITER_PRESET;
  return normalizeSettings(LIMITER_PRESETS[key]);
}

export function getPreset(name) {
  const key = isPresetName(name) ? name : DEFAULT_LIMITER_PRESET;
  return { name: key, settings: normalizeSettings(LIMITER_PRESETS[key]) };
}

/**
 * Estimate limiter output peak and gain reduction for a single input peak.
 * Only the amount above the ceiling is attenuated. Input gain is applied
 * before limiting. Non-numeric input peaks fall back to 0 dBFS.
 * -Infinity (digital silence) is preserved and yields 0 dB reduction.
 */
export function estimateLimiter(inputPeakDb, settings = {}) {
  const { ceilingDb, inputGainDb } = normalizeSettings(settings);
  let peak;
  if (inputPeakDb === -Infinity) {
    peak = -Infinity;
  } else {
    const num = toFiniteNumber(inputPeakDb);
    peak = num === null ? 0 : num;
  }
  const effectivePeakDb = peak === -Infinity ? -Infinity : peak + inputGainDb;
  const outputPeakDb = effectivePeakDb === -Infinity
    ? -Infinity
    : Math.min(effectivePeakDb, ceilingDb);
  const gainReductionDb = effectivePeakDb === -Infinity
    ? 0
    : Math.max(0, effectivePeakDb - ceilingDb);
  return {
    inputPeakDb: peak,
    effectivePeakDb,
    ceilingDb,
    outputPeakDb,
    gainReductionDb,
  };
}

export function serializeSettings(settings = {}) {
  return JSON.stringify(normalizeSettings(settings));
}

export function deserializeSettings(json) {
  if (typeof json !== 'string') return normalizeSettings(DEFAULT_LIMITER_SETTINGS);
  try {
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return normalizeSettings(DEFAULT_LIMITER_SETTINGS);
    }
    return normalizeSettings(parsed);
  } catch {
    return normalizeSettings(DEFAULT_LIMITER_SETTINGS);
  }
}
