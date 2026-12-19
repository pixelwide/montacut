// Monta audio ducking UI prep: pure ducking policy module (no DOM, no WebAudio).
// Units: intervals / duration / envelope time in seconds; attack / release / hold in ms.

export const LIMITS = Object.freeze({
  duckDb: Object.freeze({ min: -48, max: 0 }),
  attackMs: Object.freeze({ min: 0, max: 2000 }),
  releaseMs: Object.freeze({ min: 0, max: 3000 }),
  holdMs: Object.freeze({ min: 0, max: 5000 }),
});

export const DEFAULTS = Object.freeze({
  duckDb: -12, attackMs: 200, releaseMs: 400, holdMs: 500,
});

const SETTING_KEYS = ['duckDb', 'attackMs', 'releaseMs', 'holdMs'];
const RECIPE_KEYS = [...SETTING_KEYS, 'intervals'];
const EPS = 1e-9;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPositive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** dB -> linear gain. */
export const dbToGain = (db) => 10 ** (db / 20);

function checkNumber(value, key) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${key} must be a finite number`);
  const { min, max } = LIMITS[key];
  if (value < min || value > max) throw new RangeError(`${key} out of range [${min}, ${max}]: ${value}`);
  return value === 0 ? 0 : value;
}

/** Validate settings; rejects unknown keys, wrong types and out-of-range values. */
export function validateSettings(input, base = DEFAULTS) {
  if (!isObj(input)) throw new TypeError('settings must be an object');
  if (!isObj(base)) throw new TypeError('base settings must be an object');
  for (const key of Object.keys(input)) {
    if (!SETTING_KEYS.includes(key)) throw new RangeError(`unknown setting: ${key}`);
  }
  const out = {};
  for (const key of SETTING_KEYS) out[key] = checkNumber(key in input ? input[key] : base[key], key);
  return Object.freeze(out);
}

/** Validate, sort and merge overlapping/touching voice intervals. */
export function mergeIntervals(intervals, { duration } = {}) {
  if (!Array.isArray(intervals)) throw new TypeError('intervals must be an array');
  if (duration !== undefined && !isPositive(duration)) throw new RangeError('duration must be a positive finite number');
  const clean = intervals.map((iv, i) => {
    if (!isObj(iv)) throw new TypeError(`interval[${i}] must be an object`);
    const { start, end } = iv;
    if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)) {
      throw new TypeError(`interval[${i}] start/end must be finite numbers`);
    }
    if (start < 0) throw new RangeError(`interval[${i}] start must be >= 0`);
    if (end <= start) throw new RangeError(`interval[${i}] end must be > start`);
    if (duration !== undefined && end > duration) throw new RangeError(`interval[${i}] end ${end} exceeds duration ${duration}`);
    return { start, end };
  });
  clean.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const iv of clean) {
    const last = merged[merged.length - 1];
    if (last && iv.start <= last.end + EPS) last.end = Math.max(last.end, iv.end);
    else merged.push({ ...iv });
  }
  return merged;
}

/** Build ducking regions (seconds) with attack/hold/release envelopes merged on overlap. */
export function buildRegions(voiceIntervals, settings, { duration } = {}) {
  const s = validateSettings(settings);
  const intervals = mergeIntervals(voiceIntervals, { duration });
  const attack = s.attackMs / 1000, release = s.releaseMs / 1000, hold = s.holdMs / 1000;
  const raw = [];
  for (const iv of intervals) {
    const attackEnd = iv.start + attack;
    const holdEnd = Math.max(iv.end, attackEnd) + hold;
    const releaseEnd = Math.min(holdEnd + release, duration ?? Infinity);
    const prev = raw[raw.length - 1];
    if (prev && iv.start <= prev.releaseEnd + EPS) {
      prev.end = Math.max(prev.end, iv.end);
      prev.attackEnd = Math.min(prev.attackEnd, attackEnd);
      prev.holdEnd = Math.max(prev.holdEnd, holdEnd);
      prev.releaseEnd = Math.max(prev.releaseEnd, releaseEnd);
    } else raw.push({ start: iv.start, end: iv.end, attackEnd, holdEnd, releaseEnd });
  }
  return raw.map((r) => Object.freeze({
    start: r.start, end: r.end,
    attackEnd: Math.min(r.attackEnd, r.releaseEnd),
    holdEnd: Math.min(Math.max(r.holdEnd, r.attackEnd), r.releaseEnd),
    releaseEnd: r.releaseEnd,
    duckDb: s.duckDb, gain: dbToGain(s.duckDb),
  }));
}

/** Generate volume envelope as sorted { time, gain } pairs. */
export function buildEnvelope(regions, { duration } = {}) {
  if (!Array.isArray(regions)) throw new TypeError('regions must be an array');
  if (duration !== undefined && !isPositive(duration)) throw new RangeError('duration must be a positive finite number');
  const pts = [];
  const push = (time, gain) => {
    if (duration !== undefined) {
      if (time < -EPS || time > duration + EPS) return;
      time = Math.min(duration, Math.max(0, time));
    }
    pts.push({ time, gain });
  };
  if (duration !== undefined || regions.length > 0) push(0, 1);
  for (const r of regions) {
    push(r.start, 1); push(r.attackEnd, r.gain); push(r.holdEnd, r.gain); push(r.releaseEnd, 1);
  }
  if (duration !== undefined) push(duration, 1);
  pts.sort((a, b) => a.time - b.time);
  const out = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.time - p.time) <= EPS) last.gain = p.gain;
    else out.push(p);
  }
  return out;
}

/** Apply an AI/API recipe (object or JSON string) onto base settings. */
export function applyRecipe(baseSettings, recipe) {
  const base = validateSettings(baseSettings ?? DEFAULTS);
  let src = recipe;
  if (typeof src === 'string') {
    try { src = JSON.parse(src); } catch { throw new SyntaxError('recipe is not valid JSON'); }
  }
  if (!isObj(src)) throw new TypeError('recipe must be an object or JSON string');
  for (const key of Object.keys(src)) {
    if (!RECIPE_KEYS.includes(key)) throw new RangeError(`unknown recipe key: ${key}`);
  }
  const patch = {};
  for (const key of SETTING_KEYS) if (key in src) patch[key] = src[key];
  const settings = validateSettings(patch, base);
  return 'intervals' in src ? { settings, intervals: mergeIntervals(src.intervals) } : { settings };
}

/** Serialize { settings, intervals } to a JSON string (round-trip safe). */
export function serializeConfig(config) {
  if (!isObj(config)) throw new TypeError('config must be an object');
  const settings = validateSettings(config.settings ?? DEFAULTS);
  const intervals = mergeIntervals(config.intervals ?? []);
  return JSON.stringify({ version: 1, settings, intervals });
}

/** Parse and validate a serialized config; returns { settings, intervals }. */
export function deserializeConfig(input) {
  const text = typeof input === 'string' ? input : JSON.stringify(input);
  let data;
  try { data = JSON.parse(text); } catch { throw new SyntaxError('config is not valid JSON'); }
  if (!isObj(data) || data.version !== 1) throw new RangeError('unsupported config version');
  return { settings: validateSettings(data.settings ?? DEFAULTS), intervals: mergeIntervals(data.intervals ?? []) };
}
