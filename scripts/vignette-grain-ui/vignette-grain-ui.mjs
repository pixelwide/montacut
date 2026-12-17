// monta vignette + film grain pure module (DOM-free, usable by UI, AI API, recipe)
export const RANGES = Object.freeze({
  vignetteIntensity: Object.freeze([0, 1]),
  vignetteRadius: Object.freeze([0.3, 1.5]),
  vignetteSoftness: Object.freeze([0, 1]),
  grainIntensity: Object.freeze([0, 1]),
  grainSize: Object.freeze([0.5, 4]),
});

export const PRESETS = Object.freeze({
  cinema: Object.freeze({
    vignette: Object.freeze({ intensity: 0.35, radius: 0.9, softness: 0.6 }),
    grain: Object.freeze({ intensity: 0.2, size: 1.5, monochrome: true }),
  }),
  vintage: Object.freeze({
    vignette: Object.freeze({ intensity: 0.6, radius: 0.75, softness: 0.35 }),
    grain: Object.freeze({ intensity: 0.45, size: 2.5, monochrome: false }),
  }),
  fine: Object.freeze({
    vignette: Object.freeze({ intensity: 0.15, radius: 1.1, softness: 0.8 }),
    grain: Object.freeze({ intensity: 0.1, size: 0.8, monochrome: true }),
  }),
});

export const PRESET_NAMES = Object.freeze(Object.keys(PRESETS));

export const DEFAULT_PARAMS = Object.freeze({
  vignette: Object.freeze({ intensity: 0.3, radius: 0.9, softness: 0.5 }),
  grain: Object.freeze({ intensity: 0.2, size: 1.5, monochrome: true }),
});

export const SCHEMA_VERSION = 1;

const clampNum = (value, [min, max], fallback) => {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};
const clamp01 = (n) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));

/** Clamp/normalize arbitrary input into canonical {vignette, grain} params. */
export function normalizeParams(raw = {}) {
  const v = raw && typeof raw === 'object' ? raw.vignette || {} : {};
  const g = raw && typeof raw === 'object' ? raw.grain || {} : {};
  const dv = DEFAULT_PARAMS.vignette;
  const dg = DEFAULT_PARAMS.grain;
  return {
    vignette: {
      intensity: clampNum(v.intensity, RANGES.vignetteIntensity, dv.intensity),
      radius: clampNum(v.radius, RANGES.vignetteRadius, dv.radius),
      softness: clampNum(v.softness, RANGES.vignetteSoftness, dv.softness),
    },
    grain: {
      intensity: clampNum(g.intensity, RANGES.grainIntensity, dg.intensity),
      size: clampNum(g.size, RANGES.grainSize, dg.size),
      monochrome: g.monochrome === undefined ? dg.monochrome : Boolean(g.monochrome),
    },
  };
}

/** Strict range/type check. Returns { ok, errors }. */
export function validateParams(raw = {}) {
  const errors = [];
  const v = raw && typeof raw === 'object' ? raw.vignette : undefined;
  const g = raw && typeof raw === 'object' ? raw.grain : undefined;
  if (!v || typeof v !== 'object') errors.push('vignette must be an object');
  if (!g || typeof g !== 'object') errors.push('grain must be an object');
  const check = (label, value, [min, max]) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push(`${label} must be a finite number`);
    } else if (value < min || value > max) {
      errors.push(`${label} out of range [${min}, ${max}]: ${value}`);
    }
  };
  if (v && typeof v === 'object') {
    check('vignette.intensity', v.intensity, RANGES.vignetteIntensity);
    check('vignette.radius', v.radius, RANGES.vignetteRadius);
    check('vignette.softness', v.softness, RANGES.vignetteSoftness);
  }
  if (g && typeof g === 'object') {
    check('grain.intensity', g.intensity, RANGES.grainIntensity);
    check('grain.size', g.size, RANGES.grainSize);
    if (typeof g.monochrome !== 'boolean') errors.push('grain.monochrome must be boolean');
  }
  return { ok: errors.length === 0, errors };
}

/** Apply a named preset, optionally overriding fields, then normalize. */
export function applyPreset(name, overrides = {}) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(PRESETS, name)) {
    throw new Error(`Unknown vignette/grain preset: ${String(name)}`);
  }
  const preset = PRESETS[name];
  const ov = overrides && typeof overrides === 'object' ? overrides : {};
  return normalizeParams({
    vignette: { ...preset.vignette, ...(ov.vignette || {}) },
    grain: { ...preset.grain, ...(ov.grain || {}) },
  });
}

/** Round-trip helpers for recipe/API payloads. */
export function serializeParams(raw = {}) {
  return JSON.stringify({ version: SCHEMA_VERSION, ...normalizeParams(raw) });
}

export function deserializeParams(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Invalid vignette/grain payload: not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.version !== SCHEMA_VERSION) {
    throw new Error(`Invalid vignette/grain payload: unsupported version`);
  }
  return normalizeParams(parsed);
}

/**
 * Vignette attenuation at normalized coords (0..1, 0..1).
 * Center => 1, edges/corners reduced toward 1 - intensity.
 * radius controls how far the falloff starts; softness blends linear -> smoothstep.
 */
export function vignetteFactor(params, x, y) {
  const { vignette } = normalizeParams(params);
  const px = clamp01(Number(x));
  const py = clamp01(Number(y));
  if (vignette.intensity === 0) return 1;
  const dn = Math.hypot(px - 0.5, py - 0.5) / Math.hypot(0.5, 0.5);
  const inner = vignette.radius * 0.5;
  const outer = vignette.radius;
  const t = clamp01((dn - inner) / Math.max(1e-6, outer - inner));
  const smooth = t * t * (3 - 2 * t);
  const curve = t + (smooth - t) * vignette.softness;
  return clamp01(1 - vignette.intensity * curve);
}

// Deterministic integer hash -> [0, 1)
function hash01(a, b, c, d) {
  let h = (c | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (a | 0), 0x85ebca6b);
  h = Math.imul(h ^ (b | 0), 0xc2b2ae35);
  h = Math.imul(h ^ (d | 0), 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/**
 * Deterministic grain sample at normalized coords for a given seed/frame.
 * Returns { r, g, b } in [-1, 1] scaled by grain intensity (intensity 0 => all 0).
 * Particle size coarsens the sampling grid; monochrome shares one value per cell.
 */
export function grainSample(params, x, y, seed = 0, frame = 0) {
  const { grain } = normalizeParams(params);
  if (grain.intensity === 0) return { r: 0, g: 0, b: 0 };
  const px = clamp01(Number(x));
  const py = clamp01(Number(y));
  const grid = Math.max(1, Math.round(64 / grain.size));
  const cx = Math.min(grid - 1, Math.floor(px * grid));
  const cy = Math.min(grid - 1, Math.floor(py * grid));
  const s = seed | 0;
  const f = frame | 0;
  const toSigned = (u) => (u * 2 - 1) * grain.intensity;
  if (grain.monochrome) {
    const value = toSigned(hash01(cx, cy, s, f));
    return { r: value, g: value, b: value };
  }
  return {
    r: toSigned(hash01(cx, cy, s, f)),
    g: toSigned(hash01(cx, cy, s + 101, f + 17)),
    b: toSigned(hash01(cx, cy, s + 211, f + 43)),
  };
}
