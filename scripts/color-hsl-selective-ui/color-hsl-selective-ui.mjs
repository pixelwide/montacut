// Pure, DOM-free selective HSL color adjustment module.
// 8 color bands, adjacent-band blending, clamping, validation, serialization.

export const BAND_NAMES = Object.freeze([
  'red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta',
]);

export const BAND_CENTERS = Object.freeze({
  red: 0, orange: 30, yellow: 60, green: 120,
  aqua: 180, blue: 240, purple: 270, magenta: 300,
});

export const LIMITS = Object.freeze({
  hue: Object.freeze([-180, 180]),
  saturation: Object.freeze([0, 2]),
  lightness: Object.freeze([0, 2]),
});

export const DEFAULTS = Object.freeze({ hue: 0, saturation: 1, lightness: 1 });
export const SCHEMA_VERSION = 1;

const FIELDS = ['hue', 'saturation', 'lightness'];

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function wrapHue(hue) {
  const wrapped = hue % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function normalizeBandName(name) {
  if (typeof name !== 'string') return null;
  const key = name.trim().toLowerCase();
  return BAND_NAMES.includes(key) ? key : null;
}

function defaultBand() {
  return { ...DEFAULTS };
}

function clampField(field, value) {
  if (!isFiniteNumber(value)) return DEFAULTS[field];
  const [min, max] = LIMITS[field];
  return clamp(value, min, max);
}

export function createDefaultState() {
  const bands = {};
  for (const name of BAND_NAMES) bands[name] = defaultBand();
  return { bands };
}

// Fills missing bands/fields with defaults and clamps out-of-range numbers.
// Unknown band names are ignored here (reported by validateSelectiveColorState).
export function normalizeSelectiveColorState(input) {
  const source = input && typeof input === 'object' && input.bands && typeof input.bands === 'object'
    ? input.bands
    : {};
  const bands = {};
  for (const name of BAND_NAMES) {
    const raw = source[name] && typeof source[name] === 'object' ? source[name] : {};
    bands[name] = {};
    for (const field of FIELDS) bands[name][field] = clampField(field, raw[field]);
  }
  return { bands };
}

export function validateSelectiveColorState(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || !input.bands || typeof input.bands !== 'object') {
    return { valid: false, errors: [{ band: null, field: null, code: 'invalid_state' }] };
  }
  for (const key of Object.keys(input.bands)) {
    if (!normalizeBandName(key)) errors.push({ band: key, field: null, code: 'unknown_band' });
  }
  for (const name of BAND_NAMES) {
    const band = input.bands[name];
    if (!band || typeof band !== 'object') {
      errors.push({ band: name, field: null, code: 'missing_band' });
      continue;
    }
    for (const field of FIELDS) {
      const value = band[field];
      if (!isFiniteNumber(value)) {
        errors.push({ band: name, field, code: 'invalid_number' });
        continue;
      }
      const [min, max] = LIMITS[field];
      if (value < min || value > max) errors.push({ band: name, field, code: 'out_of_range' });
    }
  }
  return { valid: errors.length === 0, errors };
}

export function setSelectiveColorBand(state, bandName, patch = {}) {
  const name = normalizeBandName(bandName);
  if (!name) throw new RangeError(`Unknown color band: ${String(bandName)}`);
  const next = normalizeSelectiveColorState(state);
  if (patch && typeof patch === 'object') {
    for (const field of FIELDS) {
      if (Object.prototype.hasOwnProperty.call(patch, field)) {
        next.bands[name][field] = clampField(field, patch[field]);
      }
    }
  }
  return next;
}

export function resetSelectiveColorBand(state, bandName) {
  return setSelectiveColorBand(state, bandName, DEFAULTS);
}

export function resetSelectiveColorState() {
  return createDefaultState();
}

// Returns normalized weights over all 8 bands; linear blend between the two
// adjacent band centers surrounding the hue (cyclic hue circle), sum === 1.
export function computeBandWeights(hue) {
  if (!isFiniteNumber(hue)) throw new TypeError('hue must be a finite number');
  const h = wrapHue(hue);
  const weights = {};
  for (const name of BAND_NAMES) weights[name] = 0;
  const n = BAND_NAMES.length;
  for (let i = 0; i < n; i += 1) {
    const current = BAND_NAMES[i];
    const next = BAND_NAMES[(i + 1) % n];
    const start = BAND_CENTERS[current];
    const end = i + 1 < n ? BAND_CENTERS[next] : 360;
    if (h >= start && h < end) {
      const t = (h - start) / (end - start);
      weights[current] = 1 - t;
      weights[next] = t;
      return weights;
    }
  }
  // Numerically unreachable for h in [0, 360), but keep red as a safe fallback.
  weights.red = 1;
  return weights;
}

// Applies selective adjustments to one HSL pixel (h: 0..360, s/l: 0..1).
export function applySelectiveColor(hsl, state) {
  if (!hsl || typeof hsl !== 'object') throw new TypeError('hsl must be an object');
  if (!isFiniteNumber(hsl.h) || !isFiniteNumber(hsl.s) || !isFiniteNumber(hsl.l)) {
    throw new TypeError('hsl.h, hsl.s and hsl.l must be finite numbers');
  }
  const normalized = normalizeSelectiveColorState(state);
  const h = wrapHue(hsl.h);
  const s = clamp(hsl.s, 0, 1);
  const l = clamp(hsl.l, 0, 1);
  if (s === 0) return { h, s, l };

  const weights = computeBandWeights(h);
  let hueShift = 0;
  let saturationScale = 0;
  let lightnessScale = 0;
  for (const name of BAND_NAMES) {
    const w = weights[name];
    if (w === 0) continue;
    const band = normalized.bands[name];
    hueShift += w * band.hue;
    saturationScale += w * band.saturation;
    lightnessScale += w * band.lightness;
  }
  return {
    h: wrapHue(h + hueShift),
    s: clamp(s * saturationScale, 0, 1),
    l: clamp(l * lightnessScale, 0, 1),
  };
}

export function serializeSelectiveColorState(state) {
  const normalized = normalizeSelectiveColorState(state);
  const bands = {};
  for (const name of BAND_NAMES) bands[name] = { ...normalized.bands[name] };
  return JSON.stringify({ version: SCHEMA_VERSION, bands });
}

export function deserializeSelectiveColorState(json) {
  if (typeof json !== 'string') throw new TypeError('serialized state must be a JSON string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new TypeError(`Invalid selective color state JSON: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('selective color state must be a JSON object');
  }
  if (parsed.version !== undefined && parsed.version !== SCHEMA_VERSION) {
    throw new RangeError(`Unsupported selective color schema version: ${String(parsed.version)}`);
  }
  return normalizeSelectiveColorState(parsed);
}
