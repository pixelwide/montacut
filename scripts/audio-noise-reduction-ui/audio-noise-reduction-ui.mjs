// Pure, DOM-free noise-reduction settings model for the MontaCut audio UI.
// Deterministic and side-effect free: safe for UI state, API handlers and AI recipes.

export const BAND_IDS = Object.freeze(['low', 'mid', 'high']);

export const LIMITS = Object.freeze({
  strength: [0, 1],
  voicePreservation: [0, 1],
  attackMs: [0, 500],
  releaseMs: [0, 2000],
  attenuationDb: [0, 24],
  inputLevelDb: [-60, 0],
  frequencyHz: [20, 20000],
});

export const DEFAULT_EDGES = Object.freeze({
  minHz: 20,
  lowMaxHz: 250,
  midMaxHz: 4000,
  maxHz: 20000,
});

const EDGE_KEYS = Object.freeze(['minHz', 'lowMaxHz', 'midMaxHz', 'maxHz']);
const PRESET_NAMES = Object.freeze(['weak', 'medium', 'strong']);
const DEFAULT_PRESET = 'medium';

// How strongly voice preservation holds back attenuation in each band (mid carries the voice).
const VOICE_SENSITIVITY = Object.freeze({ low: 0.1, mid: 0.5, high: 0.2 });
// Even a very quiet input still gets partial reduction; full input gets full reduction.
const LEVEL_FLOOR_FACTOR = 0.35;
const DEFAULT_INPUT_LEVEL_DB = -30;

const BASE = {
  strength: 0.6,
  voicePreservation: 0.5,
  attackMs: 20,
  releaseMs: 180,
  bands: { low: 12, mid: 6, high: 9 },
  edges: DEFAULT_EDGES,
};

const PRESET_DEFS = {
  weak: { strength: 0.3, voicePreservation: 0.8, attackMs: 10, releaseMs: 120, bands: { low: 6, mid: 3, high: 4 } },
  medium: BASE,
  strong: { strength: 0.9, voicePreservation: 0.25, attackMs: 35, releaseMs: 260, bands: { low: 18, mid: 10, high: 14 } },
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// Accepts finite numbers and non-empty numeric strings; everything else is "missing".
function toFinite(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function num(value, [min, max], fallback) {
  const n = toFinite(value);
  return n === null ? clamp(fallback, min, max) : clamp(n, min, max);
}

// Validates band edges. Returns the usable edges, or the defaults when invalid.
export function validateBandEdges(edges) {
  const src = isObject(edges) ? edges : {};
  const errors = [];
  const out = {};
  for (const key of EDGE_KEYS) {
    const n = toFinite(src[key]);
    if (n === null) errors.push(`${key}:not-a-number`);
    else if (n < LIMITS.frequencyHz[0] || n > LIMITS.frequencyHz[1]) errors.push(`${key}:out-of-range`);
    else out[key] = n;
  }
  if (errors.length === 0) {
    if (out.minHz >= out.lowMaxHz) errors.push('low:not-ascending');
    if (out.lowMaxHz >= out.midMaxHz) errors.push('mid:not-ascending');
    if (out.midMaxHz >= out.maxHz) errors.push('high:not-ascending');
  }
  const valid = errors.length === 0;
  return { valid, errors, edges: valid ? out : { ...DEFAULT_EDGES } };
}

function edgesFrom(...candidates) {
  for (const candidate of candidates) {
    const check = validateBandEdges(candidate);
    if (check.valid) return check.edges;
  }
  return { ...DEFAULT_EDGES };
}

// Normalizes arbitrary input onto `base` (defaults to the medium preset).
// Out-of-range numbers clamp; non-numeric values fall back to the base value.
export function normalizeSettings(input, base = DEFAULT_SETTINGS) {
  const src = isObject(input) ? input : {};
  const fb = isObject(base) ? base : BASE;
  const fbBands = isObject(fb.bands) ? fb.bands : BASE.bands;
  const srcBands = isObject(src.bands) ? src.bands : {};
  const bands = {};
  for (const id of BAND_IDS) {
    const range = LIMITS.attenuationDb;
    bands[id] = num(srcBands[id], range, num(fbBands[id], range, BASE.bands[id]));
  }
  return {
    strength: num(src.strength, LIMITS.strength, num(fb.strength, LIMITS.strength, BASE.strength)),
    voicePreservation: num(src.voicePreservation, LIMITS.voicePreservation, num(fb.voicePreservation, LIMITS.voicePreservation, BASE.voicePreservation)),
    attackMs: num(src.attackMs, LIMITS.attackMs, num(fb.attackMs, LIMITS.attackMs, BASE.attackMs)),
    releaseMs: num(src.releaseMs, LIMITS.releaseMs, num(fb.releaseMs, LIMITS.releaseMs, BASE.releaseMs)),
    bands,
    edges: edgesFrom(src.edges, fb.edges),
  };
}

const freezeSettings = (s) => Object.freeze({
  ...s,
  bands: Object.freeze({ ...s.bands }),
  edges: Object.freeze({ ...s.edges }),
});

export const PRESETS = Object.freeze(
  Object.fromEntries(PRESET_NAMES.map((name) => [name, freezeSettings(normalizeSettings(PRESET_DEFS[name], BASE))])),
);

export const DEFAULT_SETTINGS = PRESETS[DEFAULT_PRESET];

// Applies a named preset; unknown/missing names fall back to "medium".
export function applyPreset(name, overrides) {
  const key = typeof name === 'string' ? name.trim().toLowerCase() : '';
  const preset = Object.hasOwn(PRESETS, key) ? PRESETS[key] : PRESETS[DEFAULT_PRESET];
  return normalizeSettings(overrides, preset);
}

// Recipe form for API/AI callers: { preset?: 'weak'|'medium'|'strong', ...overrides }.
export function resolveRecipe(recipe) {
  const src = isObject(recipe) ? recipe : {};
  return applyPreset(src.preset, src);
}

// Bands are half-open: [minHz, lowMaxHz) low, [lowMaxHz, midMaxHz) mid, [midMaxHz, maxHz] high.
export function bandForFrequency(hz, edges = DEFAULT_EDGES) {
  const e = edgesFrom(edges);
  const n = toFinite(hz);
  if (n === null) return 'mid';
  const f = clamp(n, LIMITS.frequencyHz[0], LIMITS.frequencyHz[1]);
  if (f < e.lowMaxHz) return 'low';
  if (f < e.midMaxHz) return 'mid';
  return 'high';
}

// Predicts how much attenuation (dB) a band will apply for a given input level.
export function estimateAttenuation({ inputLevelDb, frequencyHz, settings } = {}) {
  const cfg = normalizeSettings(settings);
  const band = bandForFrequency(frequencyHz, cfg.edges);
  const level = num(inputLevelDb, LIMITS.inputLevelDb, DEFAULT_INPUT_LEVEL_DB);
  const [floor, ceil] = LIMITS.inputLevelDb;
  const levelFactor = round(LEVEL_FLOOR_FACTOR + (1 - LEVEL_FLOOR_FACTOR) * ((level - floor) / (ceil - floor)));
  const voiceScale = round(1 - cfg.voicePreservation * VOICE_SENSITIVITY[band]);
  const bandAttenuationDb = cfg.bands[band];
  const effectiveAttenuationDb = round(
    clamp(bandAttenuationDb * cfg.strength * levelFactor * voiceScale, 0, LIMITS.attenuationDb[1]),
  );
  return {
    band,
    inputLevelDb: level,
    bandAttenuationDb,
    strength: cfg.strength,
    voicePreservation: cfg.voicePreservation,
    levelFactor,
    voiceScale,
    effectiveAttenuationDb,
    outputLevelDb: round(level - effectiveAttenuationDb),
  };
}

export function serializeSettings(settings) {
  return JSON.stringify(normalizeSettings(settings));
}

// Invalid JSON, non-strings and non-objects fall back to the default settings.
export function deserializeSettings(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return normalizeSettings({});
  try {
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return normalizeSettings({});
  }
}
