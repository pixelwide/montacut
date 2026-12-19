/**
 * audio-compressor-ratio-ui.mjs
 * Pure (DOM-free) compressor parameter model + gain-reduction math.
 * Units: threshold/knee/makeup in dB, ratio as N:1, attack/release in ms.
 */

export const PARAM_RANGES = Object.freeze({
  threshold: { min: -60, max: 0, step: 0.1, default: -18 },
  ratio: { min: 1, max: 20, step: 0.1, default: 3 },
  knee: { min: 0, max: 24, step: 0.1, default: 6 },
  attack: { min: 0, max: 1000, step: 0.1, default: 5 },
  release: { min: 0, max: 2000, step: 1, default: 120 },
  makeup: { min: 0, max: 24, step: 0.1, default: 4 },
});

export const PARAM_KEYS = Object.freeze(Object.keys(PARAM_RANGES));
export const SCHEMA_VERSION = 1;

export const PRESETS = Object.freeze({
  speech: Object.freeze({ threshold: -18, ratio: 3, knee: 6, attack: 5, release: 120, makeup: 4 }),
  music: Object.freeze({ threshold: -12, ratio: 2.5, knee: 12, attack: 20, release: 250, makeup: 2 }),
  limiter: Object.freeze({ threshold: -1, ratio: 20, knee: 0, attack: 0.1, release: 50, makeup: 0 }),
});

export function getPresetNames() {
  return Object.keys(PRESETS);
}

export function clampParam(key, value) {
  const range = PARAM_RANGES[key];
  if (!range) throw new RangeError(`Unknown compressor param: ${key}`);
  if (typeof value !== 'number' || Number.isNaN(value)) return range.default;
  return Math.min(range.max, Math.max(range.min, value));
}

/** Fill defaults and clamp every field into its allowed range. */
export function normalizeParams(partial = {}) {
  const src = partial && typeof partial === 'object' ? partial : {};
  const out = {};
  for (const key of PARAM_KEYS) {
    out[key] = clampParam(key, src[key]);
  }
  return out;
}

/** Strict structural + range check (no clamping). */
export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== 'object') {
    return { ok: false, errors: ['params must be an object'] };
  }
  for (const key of PARAM_KEYS) {
    const { min, max } = PARAM_RANGES[key];
    const v = params[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors.push(`${key}: must be a finite number`);
    } else if (v < min || v > max) {
      errors.push(`${key}: ${v} out of range [${min}, ${max}]`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/** Apply a named preset, optionally overriding some fields. Throws on unknown name. */
export function applyPreset(name, overrides = {}) {
  if (!Object.prototype.hasOwnProperty.call(PRESETS, name)) {
    throw new RangeError(`Unknown preset: ${String(name)} (expected one of ${getPresetNames().join(', ')})`);
  }
  return normalizeParams({ ...PRESETS[name], ...overrides });
}

/**
 * Soft-knee static gain reduction in positive dB for an input level (dBFS).
 * Below (threshold - knee/2): 0 dB. Above (threshold + knee/2): linear ratio slope.
 */
export function computeGainReduction(inputDb, params) {
  const p = normalizeParams(params);
  if (!Number.isFinite(inputDb)) return 0;
  const slope = 1 - 1 / p.ratio;
  const delta = inputDb - p.threshold;
  if (p.knee <= 0) {
    return delta > 0 ? slope * delta : 0;
  }
  const half = p.knee / 2;
  if (delta <= -half) return 0;
  if (delta >= half) return slope * delta;
  return (slope * (delta + half) ** 2) / (2 * p.knee);
}

/** Output level (dB) = input + makeup - gain reduction. */
export function computeOutputLevel(inputDb, params) {
  const p = normalizeParams(params);
  if (!Number.isFinite(inputDb)) return 0;
  return inputDb + p.makeup - computeGainReduction(inputDb, p);
}

function timeCoeff(ms, rateHz) {
  if (ms <= 0) return 0;
  return Math.exp(-1 / ((ms / 1000) * rateHz));
}

/**
 * Simulate attack/release envelope smoothing over a level series (dBFS).
 * options: { sampleRate = 48000, blockMs }  (blockMs overrides effective rate)
 * Returns { gainReductionDb[], outputDb[], maxGainReductionDb, rateHz }.
 */
export function simulateEnvelope(inputLevelsDb, params, options = {}) {
  const p = normalizeParams(params);
  const series = Array.isArray(inputLevelsDb) ? inputLevelsDb : [];
  const blockMs = options.blockMs;
  const rateHz =
    typeof blockMs === 'number' && blockMs > 0 ? 1000 / blockMs : options.sampleRate ?? 48000;
  const aA = timeCoeff(p.attack, rateHz);
  const aR = timeCoeff(p.release, rateHz);

  const gainReductionDb = [];
  const outputDb = [];
  let env = 0;
  let maxGr = 0;
  for (const level of series) {
    const target = computeGainReduction(level, p);
    const coeff = target > env ? aA : aR;
    env = coeff * env + (1 - coeff) * target;
    if (env < 1e-9) env = 0;
    gainReductionDb.push(env);
    outputDb.push(Number.isFinite(level) ? level + p.makeup - env : 0);
    if (env > maxGr) maxGr = env;
  }
  return { gainReductionDb, outputDb, maxGainReductionDb: maxGr, rateHz };
}

/** Serialize params to a versioned JSON string (always normalized). */
export function serializeParams(params) {
  return JSON.stringify({ version: SCHEMA_VERSION, params: normalizeParams(params) });
}

/** Parse + strictly validate serialized params. Throws on any mismatch. */
export function deserializeParams(json) {
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new SyntaxError('Invalid compressor params JSON');
  }
  if (!parsed || typeof parsed !== 'object') throw new TypeError('Compressor payload must be an object');
  if (parsed.version !== SCHEMA_VERSION) {
    throw new RangeError(`Unsupported schema version: ${String(parsed.version)}`);
  }
  const { ok, errors } = validateParams(parsed.params);
  if (!ok) throw new RangeError(`Invalid compressor params: ${errors.join('; ')}`);
  return normalizeParams(parsed.params);
}
