// Audio ducking UI prep: pure state + interval/gain math (no DOM, no WebAudio).
// Times: intervals/regions in seconds, fade times in milliseconds.

export const LIMITS = Object.freeze({
  duckDb: Object.freeze({ min: -48, max: 0 }),
  attackMs: Object.freeze({ min: 0, max: 2000 }),
  releaseMs: Object.freeze({ min: 0, max: 3000 }),
  thresholdDb: Object.freeze({ min: -60, max: 0 }),
});

export const DEFAULTS = Object.freeze({
  targetTrackId: null,
  voiceTrackId: null,
  duckDb: -12,
  attackMs: 200,
  releaseMs: 400,
  thresholdDb: -35,
});

const EPS = 1e-9;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function clampNumber(value, fallback, min, max, { round = false } = {}) {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  let out = Math.min(max, Math.max(min, n));
  if (round) out = Math.round(out);
  return out === 0 ? 0 : out;
}

function normTrackId(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const id = value.trim();
  return id ? id : fallback;
}

/** Normalize settings; invalid/NaN/out-of-range values fall back or clamp. */
export function normalizeSettings(input, base = DEFAULTS) {
  const b = isObj(base) ? base : DEFAULTS;
  const src = isObj(input) ? input : {};
  const pick = (key) => (key in src ? src[key] : b[key]);
  return {
    targetTrackId: normTrackId(pick('targetTrackId'), normTrackId(b.targetTrackId, null)),
    voiceTrackId: normTrackId(pick('voiceTrackId'), normTrackId(b.voiceTrackId, null)),
    duckDb: clampNumber(pick('duckDb'), DEFAULTS.duckDb, LIMITS.duckDb.min, LIMITS.duckDb.max),
    attackMs: clampNumber(pick('attackMs'), DEFAULTS.attackMs, LIMITS.attackMs.min, LIMITS.attackMs.max, { round: true }),
    releaseMs: clampNumber(pick('releaseMs'), DEFAULTS.releaseMs, LIMITS.releaseMs.min, LIMITS.releaseMs.max, { round: true }),
    thresholdDb: clampNumber(pick('thresholdDb'), DEFAULTS.thresholdDb, LIMITS.thresholdDb.min, LIMITS.thresholdDb.max),
  };
}

export function defaultSettings() {
  return normalizeSettings(DEFAULTS);
}

export function settingsEqual(a, b) {
  if (!isObj(a) || !isObj(b)) return false;
  return (
    a.targetTrackId === b.targetTrackId &&
    a.voiceTrackId === b.voiceTrackId &&
    a.duckDb === b.duckDb &&
    a.attackMs === b.attackMs &&
    a.releaseMs === b.releaseMs &&
    a.thresholdDb === b.thresholdDb
  );
}

function validDuration(duration) {
  return typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration : null;
}

/** Sanitize voice intervals, clamp to [0, duration] if given, sort and merge overlaps/adjacency. */
export function normalizeVoiceIntervals(intervals, { duration } = {}) {
  if (!Array.isArray(intervals)) return [];
  const clipEnd = validDuration(duration);
  const cleaned = [];
  for (const item of intervals) {
    let start, end;
    if (Array.isArray(item)) [start, end] = item;
    else if (isObj(item)) ({ start, end } = item);
    else continue;
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    start = Math.max(0, start);
    end = clipEnd === null ? end : Math.min(clipEnd, end);
    if (end - start <= EPS) continue;
    cleaned.push({ start, end });
  }
  cleaned.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const cur of cleaned) {
    const last = merged[merged.length - 1];
    if (last && cur.start <= last.end + EPS) last.end = Math.max(last.end, cur.end);
    else merged.push({ ...cur });
  }
  return merged;
}

/**
 * Build ducked regions with attack/release fades inside each region.
 * Fades are clamped to the region and scaled proportionally if the region is too short.
 */
export function computeDuckRegions(voiceIntervals, settings, { duration } = {}) {
  const s = normalizeSettings(settings);
  const clipEnd = validDuration(duration);
  const merged = normalizeVoiceIntervals(voiceIntervals, { duration });
  const duckDb = s.duckDb;
  const attackSec = s.attackMs / 1000;
  const releaseSec = s.releaseMs / 1000;

  return merged.map(({ start: rawStart, end: rawEnd }) => {
    const start = clipEnd === null ? rawStart : Math.max(0, Math.min(clipEnd, rawStart));
    const end = clipEnd === null ? rawEnd : Math.max(0, Math.min(clipEnd, rawEnd));
    const span = Math.max(0, end - start);
    let fadeIn = Math.min(attackSec, span);
    let fadeOut = Math.min(releaseSec, span);
    const total = fadeIn + fadeOut;
    if (total > span + EPS && total > 0) {
      const scale = span / total;
      fadeIn *= scale;
      fadeOut *= scale;
    }
    fadeIn = Math.max(0, Math.min(fadeIn, span));
    fadeOut = Math.max(0, Math.min(fadeOut, span));
    const fadeInEnd = Math.min(end, start + fadeIn);
    const fadeOutStart = Math.max(fadeInEnd, end - fadeOut);
    return {
      start,
      end,
      fadeInEnd,
      fadeOutStart,
      duckDb,
    };
  });
}

/** Gain in dB at time t; linear interpolation in fade spans, 0 dB outside regions. */
export function sampleGainDb(time, regions) {
  if (!Number.isFinite(time) || !Array.isArray(regions)) return 0;
  for (const r of regions) {
    if (!isObj(r)) continue;
    const { start, end, fadeInEnd, fadeOutStart, duckDb } = r;
    if (![start, end, fadeInEnd, fadeOutStart, duckDb].every(Number.isFinite)) continue;
    if (time < start || time >= end) continue;
    let gain;
    if (time < fadeInEnd) {
      const span = fadeInEnd - start;
      gain = span > 0 ? duckDb * ((time - start) / span) : duckDb;
    } else if (time >= fadeOutStart) {
      const span = end - fadeOutStart;
      gain = span > 0 ? duckDb * (1 - (time - fadeOutStart) / span) : duckDb;
    } else {
      gain = duckDb;
    }
    return gain === 0 ? 0 : gain;
  }
  return 0;
}

export function sampleGainCurve(regions, times) {
  if (!Array.isArray(times)) return [];
  return times.map((t) => sampleGainDb(t, regions));
}

// ---------- Presets ----------

export const BUILTIN_PRESETS = Object.freeze([
  { id: 'podcast', name: '팟캐스트', settings: { duckDb: -14, attackMs: 250, releaseMs: 500, thresholdDb: -35 } },
  { id: 'vlog', name: '브이로그', settings: { duckDb: -10, attackMs: 400, releaseMs: 700, thresholdDb: -30 } },
  { id: 'shorts', name: '쇼츠', settings: { duckDb: -18, attackMs: 120, releaseMs: 250, thresholdDb: -28 } },
]);

const copyPreset = (p) => ({ id: p.id, name: p.name, settings: { ...p.settings } });

function slugify(text, fallback = 'preset') {
  const slug = String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}

export function normalizePreset(input, fallbackId) {
  const src = isObj(input) ? input : {};
  const rawSettings = isObj(src.settings) ? src.settings : src;
  const settings = normalizeSettings(rawSettings, DEFAULTS);
  // Presets only carry track ids when explicitly specified.
  const rawTracks = isObj(src.settings) ? src.settings : src;
  if (!normTrackId(rawTracks.targetTrackId, null)) delete settings.targetTrackId;
  if (!normTrackId(rawTracks.voiceTrackId, null)) delete settings.voiceTrackId;

  const name = typeof src.name === 'string' && src.name.trim() ? src.name.trim() : '';
  const id = (typeof src.id === 'string' && src.id.trim()) || slugify(name || fallbackId || 'preset');
  return { id, name: name || id, settings };
}

export function serializePresets(presets) {
  const list = Array.isArray(presets) ? presets.map((p, i) => normalizePreset(p, `preset-${i + 1}`)) : [];
  return JSON.stringify({ version: 1, presets: list });
}

function parsePresetsPayload(input) {
  let parsed = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      return { valid: false, presets: [] };
    }
  }
  let rawList;
  if (Array.isArray(parsed)) rawList = parsed;
  else if (isObj(parsed) && Array.isArray(parsed.presets)) rawList = parsed.presets;
  else return { valid: false, presets: [] };

  const byId = new Map();
  for (const item of rawList) {
    if (!isObj(item)) continue;
    const preset = normalizePreset(item);
    byId.set(preset.id, preset);
  }
  return { valid: true, presets: [...byId.values()] };
}

/** Accepts JSON string, {presets:[...]} or array. Invalid input returns []. */
export function deserializePresets(input) {
  return parsePresetsPayload(input).presets;
}

function findPreset(presets, id) {
  if (!id) return null;
  if (presets instanceof PresetStore) return presets.get(id);
  if (Array.isArray(presets)) {
    const found = presets.find((p) => p && p.id === id);
    return found ? normalizePreset(found) : null;
  }
  if (isObj(presets) && typeof presets.get === 'function') return presets.get(id);
  return null;
}

export class PresetStore {
  constructor(presets = BUILTIN_PRESETS) {
    this._presets = new Map();
    const list = deserializePresets(presets);
    for (const p of list) this._presets.set(p.id, p);
  }

  list() {
    return [...this._presets.values()].map(copyPreset);
  }

  get(id) {
    const p = this._presets.get(id);
    return p ? copyPreset(p) : null;
  }

  save(input) {
    let preset = normalizePreset(input);
    if (!isObj(input) || typeof input.id !== 'string' || !input.id.trim()) {
      const base = preset.id;
      let n = 2;
      while (this._presets.has(preset.id)) preset.id = `${base}-${n++}`;
    }
    this._presets.set(preset.id, preset);
    return copyPreset(preset);
  }

  delete(id) {
    return this._presets.delete(id);
  }

  /** Merge preset params onto current settings (track ids kept unless preset defines them). */
  apply(id, currentSettings) {
    const base = normalizeSettings(currentSettings);
    const preset = this.get(id);
    if (!preset) return base;
    return normalizeSettings({ ...base, ...preset.settings }, base);
  }

  toJSON() {
    return serializePresets(this.list());
  }

  static fromJSON(input) {
    const { valid, presets } = parsePresetsPayload(input);
    return new PresetStore(valid ? presets : BUILTIN_PRESETS);
  }
}

// ---------- State transitions ----------

export function createDuckingState(settings = DEFAULTS) {
  return { committed: normalizeSettings(settings), preview: null };
}

export function activeSettings(state) {
  if (!isObj(state)) return defaultSettings();
  return state.preview ?? state.committed ?? defaultSettings();
}

/** Edit settings into preview. Returns the same state object when nothing changes. */
export function changeSettings(state, patch) {
  const base = activeSettings(state);
  const next = normalizeSettings(patch, base);
  if (settingsEqual(next, base)) return state;
  return { committed: state.committed, preview: next };
}

/** Commit preview into committed settings. No preview => same object. */
export function commitPreview(state) {
  if (!state.preview) return state;
  if (settingsEqual(state.preview, state.committed)) return { committed: state.committed, preview: null };
  return { committed: state.preview, preview: null };
}

/** Cancel preview and restore previous committed settings. No preview => same object. */
export function cancelPreview(state) {
  if (!state.preview) return state;
  return { committed: state.committed, preview: null };
}

export function applyPreset(state, preset) {
  if (!isObj(preset)) return state;
  return changeSettings(state, normalizePreset(preset).settings);
}

export function applyPresetById(state, store, id) {
  const preset = findPreset(store, id);
  return preset ? applyPreset(state, preset) : state;
}

export function applyRecipe(state, recipe, presets = BUILTIN_PRESETS) {
  const next = applyDuckingRecipe(activeSettings(state), recipe, presets);
  return changeSettings(state, next);
}

export function computeActiveRegions(state, voiceIntervals, options = {}) {
  return computeDuckRegions(voiceIntervals, activeSettings(state), options);
}

/**
 * Resolve an AI/API recipe onto base settings.
 * recipe: preset id string, or { presetId | preset, ...patch }.
 */
export function applyDuckingRecipe(base, recipe, presets = BUILTIN_PRESETS) {
  const current = normalizeSettings(base);
  if (typeof recipe === 'string') {
    const preset = findPreset(presets, recipe);
    return preset ? normalizeSettings({ ...current, ...preset.settings }, current) : current;
  }
  if (!isObj(recipe)) return current;
  let merged = { ...current };
  const presetKey = recipe.presetId ?? recipe.preset;
  if (typeof presetKey === 'string') {
    const preset = findPreset(presets, presetKey);
    if (preset) merged = { ...merged, ...preset.settings };
  }
  const patch = { ...recipe };
  delete patch.presetId;
  delete patch.preset;
  return normalizeSettings({ ...merged, ...patch }, current);
}
