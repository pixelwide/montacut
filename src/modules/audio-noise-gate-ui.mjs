// Pure, DOM-free noise gate settings + level simulation for MontaCut UI.
// Units: time in milliseconds, level/threshold in dBFS.
// gainReductionDb is positive attenuation: 0 = fully open, MAX_ATTENUATION_DB = closed.
export const VERSION = 1;
export const MAX_ATTENUATION_DB = 60;
export const LIMITS = Object.freeze({
  thresholdDb: Object.freeze({ min: -60, max: 0, default: -40 }),
  attackMs: Object.freeze({ min: 0, max: 1000, default: 5 }),
  holdMs: Object.freeze({ min: 0, max: 2000, default: 120 }),
  releaseMs: Object.freeze({ min: 0, max: 5000, default: 250 }),
});
export const DEFAULTS = Object.freeze({
  thresholdDb: LIMITS.thresholdDb.default,
  attackMs: LIMITS.attackMs.default,
  holdMs: LIMITS.holdMs.default,
  releaseMs: LIMITS.releaseMs.default,
});
export const PRESETS = Object.freeze({
  voice: Object.freeze({ thresholdDb: -42, attackMs: 3, holdMs: 150, releaseMs: 200 }),
  music: Object.freeze({ thresholdDb: -50, attackMs: 10, holdMs: 300, releaseMs: 400 }),
  field: Object.freeze({ thresholdDb: -35, attackMs: 5, holdMs: 100, releaseMs: 250 }),
});
export const PRESET_NAMES = Object.freeze(Object.keys(PRESETS));

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finiteOr = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

// Lenient normalization: fills missing/invalid fields from `base`, clamps to LIMITS.
export function normalizeSettings(input = {}, base = DEFAULTS) {
  const src = isObj(input) ? input : {};
  const b = isObj(base) ? base : DEFAULTS;
  const out = {};
  for (const [key, lim] of Object.entries(LIMITS)) {
    const raw = finiteOr(src[key], finiteOr(b[key], lim.default));
    out[key] = clamp(raw, lim.min, lim.max);
  }
  return out;
}

export function validateSettings(settings) {
  const errors = [];
  if (!isObj(settings)) return { ok: false, errors: [{ field: null, message: 'settings must be an object' }] };
  for (const [key, lim] of Object.entries(LIMITS)) {
    const v = settings[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors.push({ field: key, message: `${key} must be a finite number` });
    } else if (v < lim.min || v > lim.max) {
      errors.push({ field: key, message: `${key} must be within ${lim.min}..${lim.max}` });
    }
  }
  return { ok: errors.length === 0, errors };
}

export function applyPreset(preset, base = DEFAULTS) {
  const key = typeof preset === 'string' ? preset.trim() : '';
  if (!Object.hasOwn(PRESETS, key)) throw new RangeError(`Unknown preset: ${String(preset)}`);
  return normalizeSettings({ ...normalizeSettings(base), ...PRESETS[key] });
}

// AI/API recipe: a preset name or { preset?, thresholdDb?, attackMs?, holdMs?, releaseMs? }.
export function applyRecipe(base = DEFAULTS, recipe = {}) {
  if (typeof recipe === 'string') return applyPreset(recipe, base);
  if (!isObj(recipe)) throw new TypeError('recipe must be a preset name or an object');
  const { preset, ...patch } = recipe;
  const start = preset === undefined ? normalizeSettings(base) : applyPreset(preset, base);
  return normalizeSettings(patch, start);
}

export function serializeSettings(settings) {
  return JSON.stringify({ version: VERSION, ...normalizeSettings(settings) });
}

export function deserializeSettings(input) {
  const raw = typeof input === 'string' ? JSON.parse(input) : input;
  if (!isObj(raw)) throw new TypeError('settings payload must be an object');
  if (raw.version !== undefined && raw.version !== VERSION) {
    throw new RangeError(`Unsupported settings version: ${String(raw.version)}`);
  }
  return normalizeSettings(raw);
}

// Meter scale: -60..0 dBFS -> 0..1 (clamped). Non-finite or <= -60 maps to 0.
export function dbToPosition(db) {
  if (typeof db !== 'number' || Number.isNaN(db)) return 0;
  const lo = LIMITS.thresholdDb.min;
  if (db <= lo) return 0;
  if (db >= 0) return 1;
  return (db - lo) / -lo;
}

export function createGateState(settings = DEFAULTS) {
  return {
    version: VERSION,
    settings: normalizeSettings(settings),
    mode: 'closed',
    attenuationDb: MAX_ATTENUATION_DB,
    holdRemainingMs: 0,
    lastTimeMs: null,
  };
}

// Pure reducer: returns { state, view }. Frame: number (levelDb) or { levelDb, timeMs }.
export function stepGate(state, frame) {
  const f = typeof frame === 'number' ? { levelDb: frame } : isObj(frame) ? frame : {};
  const levelDb = typeof f.levelDb === 'number' && Number.isFinite(f.levelDb) ? f.levelDb : -Infinity;
  const timeMs = Number.isFinite(f.timeMs) ? f.timeMs : (state.lastTimeMs ?? 0);
  const dt = state.lastTimeMs == null ? 0 : Math.max(0, timeMs - state.lastTimeMs);
  const { thresholdDb, attackMs, holdMs, releaseMs } = state.settings;
  const above = levelDb >= thresholdDb;
  const attackRate = attackMs > 0 ? MAX_ATTENUATION_DB / attackMs : Infinity;
  const releaseRate = releaseMs > 0 ? MAX_ATTENUATION_DB / releaseMs : Infinity;
  const attackBy = (ms) => (Number.isFinite(attackRate) ? attackRate * ms : Infinity);
  const releaseBy = (ms) => (Number.isFinite(releaseRate) ? releaseRate * ms : Infinity);
  let { mode, attenuationDb, holdRemainingMs } = state;

  if (above) {
    mode = 'open';
    holdRemainingMs = holdMs;
    attenuationDb = Math.max(0, attenuationDb - attackBy(dt));
  } else if (mode === 'closed') {
    holdRemainingMs = 0;
    attenuationDb = Math.min(MAX_ATTENUATION_DB, attenuationDb + releaseBy(dt));
  } else if (mode === 'open') {
    // First below-threshold frame: hold timer starts here, so no hold time has elapsed yet.
    holdRemainingMs = holdMs;
    if (holdMs > 0) {
      mode = 'hold';
      attenuationDb = Math.max(0, attenuationDb - attackBy(dt));
    } else {
      mode = 'closed';
    }
  } else {
    // mode === 'hold': count down elapsed time, then release with any leftover time.
    holdRemainingMs -= dt;
    if (holdRemainingMs > 0) {
      attenuationDb = Math.max(0, attenuationDb - attackBy(dt));
    } else {
      mode = 'closed';
      attenuationDb = Math.min(MAX_ATTENUATION_DB, attenuationDb + releaseBy(Math.max(0, -holdRemainingMs)));
      holdRemainingMs = 0;
    }
  }

  const view = {
    timeMs,
    levelDb,
    mode,
    open: mode !== 'closed',
    gainReductionDb: attenuationDb,
    meter: {
      levelPosition: dbToPosition(levelDb),
      thresholdPosition: dbToPosition(thresholdDb),
      overThreshold: above,
    },
  };
  return {
    state: { ...state, mode, attenuationDb, holdRemainingMs, lastTimeMs: timeMs },
    view,
  };
}

// Simulates a series of levels. Entries: number (levelDb) or { levelDb, timeMs }.
// Numeric entries are spaced by stepMs starting at 0.
export function simulateGate(series, settings = DEFAULTS, { stepMs = 10 } = {}) {
  if (!Array.isArray(series)) throw new TypeError('series must be an array');
  const step = finiteOr(stepMs, 10) > 0 ? finiteOr(stepMs, 10) : 10;
  let state = createGateState(settings);
  const frames = [];
  for (let i = 0; i < series.length; i++) {
    const entry = series[i];
    const obj = isObj(entry);
    const levelDb = obj ? entry.levelDb : entry;
    const timeMs = obj && Number.isFinite(entry.timeMs) ? entry.timeMs : i * step;
    const res = stepGate(state, { levelDb, timeMs });
    state = res.state;
    frames.push(res.view);
  }
  return frames;
}

export function summarizeGate(frames) {
  const list = Array.isArray(frames) ? frames : [];
  const summary = { frameCount: list.length, openFrames: 0, holdFrames: 0, closedFrames: 0, maxGainReductionDb: 0 };
  for (const f of list) {
    if (f.mode === 'open') summary.openFrames++;
    else if (f.mode === 'hold') summary.holdFrames++;
    else summary.closedFrames++;
    if (f.gainReductionDb > summary.maxGainReductionDb) summary.maxGainReductionDb = f.gainReductionDb;
  }
  return summary;
}
