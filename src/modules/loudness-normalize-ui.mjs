// loudness-normalize-ui.mjs — 클립·시퀀스 라우드니스 목표/게인/측정 상태 순수 모듈 (DOM 의존 없음)
export const SCHEMA_VERSION = 1;

export const LIMITS = {
  targetLufs: [-30, -8],
  truePeakCeiling: [-6, 0],
  measurement: { integratedLufs: [-70, 0], truePeakDb: [-60, 6] },
  volumeDb: [-24, 24],
  deviationWarnLufs: 1.5,
};

export const PRESETS = {
  youtube: { label: '유튜브', lufs: -14, truePeakCeiling: -1 },
  broadcast: { label: '방송', lufs: -23, truePeakCeiling: -1 },
  podcast: { label: '팟캐스트', lufs: -16, truePeakCeiling: -1 },
};

export const SCOPES = ['clip', 'track', 'sequence'];
export const MEASURE_STATUS = ['idle', 'measuring', 'done', 'failed'];
export const DEFAULT_PRESET = 'youtube';
export const DEFAULT_SCOPE = 'sequence';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => structuredClone(v);
const num = (name, v) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${name} must be a finite number`);
  return v;
};
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
const round2 = (v) => Math.round(v * 100) / 100;
const byStart = (a, b) => a.startSec - b.startSec || a.clipId.localeCompare(b.clipId);
const withUndo = (prev, next) => ({ ...next, undo: clone(prev) });
const EMPTY_MEASUREMENT = { status: 'idle', progress: 0, error: null, needsRemeasure: false, integratedLufs: null, truePeakDb: null };

function invalidateMeasurement(m) {
  return (m.status !== 'idle' || m.integratedLufs !== null || m.truePeakDb !== null) ? { ...EMPTY_MEASUREMENT, needsRemeasure: true } : m;
}

function validateMeasurement(m) {
  if (!isObj(m)) throw new TypeError('measurement must be an object');
  const integratedLufs = num('integratedLufs', m.integratedLufs);
  const truePeakDb = num('truePeakDb', m.truePeakDb);
  const [lLo, lHi] = LIMITS.measurement.integratedLufs, [pLo, pHi] = LIMITS.measurement.truePeakDb;
  if (integratedLufs < lLo || integratedLufs > lHi) throw new RangeError(`integratedLufs out of [${lLo}, ${lHi}]`);
  if (truePeakDb < pLo || truePeakDb > pHi) throw new RangeError(`truePeakDb out of [${pLo}, ${pHi}]`);
  return { integratedLufs, truePeakDb };
}

function readTarget(target) {
  if (!isObj(target)) throw new TypeError('target must be an object');
  const lufs = clamp(num('target.lufs', target.lufs), LIMITS.targetLufs);
  return { lufs, truePeakCeiling: clamp(num('target.truePeakCeiling', target.truePeakCeiling), LIMITS.truePeakCeiling) };
}

export function createState() {
  const p = PRESETS[DEFAULT_PRESET];
  return { preset: DEFAULT_PRESET, target: { lufs: p.lufs, truePeakCeiling: p.truePeakCeiling }, scope: DEFAULT_SCOPE, measurement: { ...EMPTY_MEASUREMENT }, clips: [], undo: null };
}
export function resetState() { return createState(); }

// --- Target / preset / scope ---
export function applyPreset(state, name) {
  const p = PRESETS[name];
  if (!p) throw new RangeError(`unknown preset: ${name}`);
  return withUndo(state, { ...state, preset: name, target: { lufs: p.lufs, truePeakCeiling: p.truePeakCeiling } });
}
// Rule: non-finite/non-number -> TypeError; finite out of range -> clamp; unknown key -> RangeError.
// Rule: any actual change after a preset marks preset='custom'.
export function setTarget(state, patch) {
  if (!isObj(patch)) throw new TypeError('target patch must be an object');
  const target = { ...state.target };
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'lufs') target.lufs = clamp(num('lufs', value), LIMITS.targetLufs);
    else if (key === 'truePeakCeiling') target.truePeakCeiling = clamp(num('truePeakCeiling', value), LIMITS.truePeakCeiling);
    else throw new RangeError(`unknown target param: ${key}`);
  }
  const next = { ...state, target };
  if (target.lufs !== state.target.lufs || target.truePeakCeiling !== state.target.truePeakCeiling) next.preset = 'custom';
  return withUndo(state, next);
}
export function setScope(state, scope) {
  if (!SCOPES.includes(scope)) throw new RangeError(`unknown scope: ${scope}`);
  if (state.scope === scope) return state;
  return withUndo(state, { ...state, scope, measurement: invalidateMeasurement(state.measurement) });
}

// --- Gain calculation ---
export function computeGain(measurement, target) {
  if (!isObj(measurement)) throw new TypeError('measurement must be an object');
  const { integratedLufs, truePeakDb } = validateMeasurement(measurement);
  const t = readTarget(target);
  const desiredGainDb = t.lufs - integratedLufs, peakHeadroomDb = t.truePeakCeiling - truePeakDb;
  const gainDb = Math.min(desiredGainDb, peakHeadroomDb);
  const limitedByPeak = desiredGainDb > peakHeadroomDb + 1e-9;
  const afterLufs = round2(integratedLufs + gainDb), afterTruePeakDb = round2(truePeakDb + gainDb);
  return {
    desiredGainDb: round2(desiredGainDb), gainDb: round2(gainDb), peakHeadroomDb: round2(peakHeadroomDb),
    limitedByPeak, limiterNeeded: limitedByPeak, shortfallLufs: Math.max(0, round2(t.lufs - afterLufs)),
    before: { integratedLufs, truePeakDb }, after: { integratedLufs: afterLufs, truePeakDb: afterTruePeakDb },
  };
}
export function computeNormalization(state) {
  const m = state.measurement;
  if (m.status !== 'done' || m.integratedLufs === null || m.truePeakDb === null) return { ready: false };
  return { ready: true, ...computeGain({ integratedLufs: m.integratedLufs, truePeakDb: m.truePeakDb }, state.target) };
}

// --- Measurement state machine: idle -> measuring -> done | failed ---
export function startMeasurement(state) {
  if (state.measurement.status === 'measuring') throw new Error('measurement already running');
  return withUndo(state, { ...state, measurement: { ...EMPTY_MEASUREMENT, status: 'measuring' } });
}
export function advanceMeasurement(state, progress) {
  if (state.measurement.status !== 'measuring') throw new Error('measurement is not running');
  const p = clamp(num('progress', progress), [0, 100]);
  return withUndo(state, { ...state, measurement: { ...state.measurement, progress: p, error: null } });
}
export function completeMeasurement(state, result) {
  if (state.measurement.status !== 'measuring') throw new Error('measurement is not running');
  const { integratedLufs, truePeakDb } = validateMeasurement(result);
  const measurement = { status: 'done', progress: 100, error: null, needsRemeasure: false, integratedLufs, truePeakDb };
  return withUndo(state, { ...state, measurement });
}
export function failMeasurement(state, message = '측정 실패') {
  if (state.measurement.status !== 'measuring') throw new Error('measurement is not running');
  return withUndo(state, { ...state, measurement: { ...state.measurement, status: 'failed', error: String(message) } });
}
export function cancelMeasurement(state) {
  if (state.measurement.status !== 'measuring') return state;
  return withUndo(state, { ...state, measurement: { ...EMPTY_MEASUREMENT, needsRemeasure: true } });
}
export function markRemeasureNeeded(state) {
  return withUndo(state, { ...state, measurement: { ...EMPTY_MEASUREMENT, needsRemeasure: true } });
}
export function resetMeasurement(state) {
  return withUndo(state, { ...state, measurement: { ...EMPTY_MEASUREMENT } });
}

// --- Clip list ---
function clipFields(raw) {
  if (!isObj(raw)) throw new TypeError('clip must be an object');
  if (typeof raw.clipId !== 'string' || raw.clipId.length === 0) throw new TypeError('clipId must be a non-empty string');
  const startSec = num('startSec', raw.startSec);
  if (startSec < 0) throw new RangeError('startSec must be >= 0');
  const endSec = num('endSec', raw.endSec);
  if (endSec <= startSec) throw new RangeError('endSec must be greater than startSec');
  const volumeDb = clamp(num('volumeDb', raw.volumeDb ?? 0), LIMITS.volumeDb);
  return { clipId: raw.clipId, startSec, endSec, volumeDb };
}
// Range/volume change (or add/remove) clears that clip's measurement and invalidates the overall one.
export function upsertClip(state, raw) {
  const c = clipFields(raw);
  const prev = state.clips.find((x) => x.clipId === c.clipId);
  if (prev && prev.startSec === c.startSec && prev.endSec === c.endSec && prev.volumeDb === c.volumeDb) return state;
  const entry = { ...c, integratedLufs: null, truePeakDb: null };
  const clips = [...state.clips.filter((x) => x.clipId !== c.clipId), entry].sort(byStart);
  return withUndo(state, { ...state, clips, measurement: invalidateMeasurement(state.measurement) });
}
export function removeClip(state, clipId) {
  if (typeof clipId !== 'string' || clipId.length === 0) throw new TypeError('clipId must be a non-empty string');
  if (!state.clips.some((x) => x.clipId === clipId)) throw new RangeError(`unknown clip: ${clipId}`);
  const clips = state.clips.filter((x) => x.clipId !== clipId);
  return withUndo(state, { ...state, clips, measurement: invalidateMeasurement(state.measurement) });
}
export function setClipMeasurement(state, clipId, result) {
  if (!state.clips.some((x) => x.clipId === clipId)) throw new RangeError(`unknown clip: ${clipId}`);
  const { integratedLufs, truePeakDb } = validateMeasurement(result);
  const clips = state.clips.map((x) => (x.clipId === clipId ? { ...x, integratedLufs, truePeakDb } : x));
  return withUndo(state, { ...state, clips });
}
// Sorted by startSec then clipId. Deviation is measured - target; |deviation| > warnLufs warns.
export function listClipMeasurements(state, { warnLufs = LIMITS.deviationWarnLufs } = {}) {
  const warn = num('warnLufs', warnLufs);
  if (warn < 0) throw new RangeError('warnLufs must be >= 0');
  return [...state.clips].sort(byStart).map((c) => {
    const measured = c.integratedLufs !== null && c.truePeakDb !== null;
    const deviationLufs = measured ? round2(c.integratedLufs - state.target.lufs) : null;
    return {
      clipId: c.clipId, startSec: c.startSec, endSec: c.endSec, volumeDb: c.volumeDb,
      integratedLufs: c.integratedLufs, truePeakDb: c.truePeakDb, measured, needsRemeasure: !measured,
      deviationLufs, warning: measured && Math.abs(deviationLufs) > warn,
    };
  });
}

// --- Serialization / undo / reset ---
export function serializeState(state) { return JSON.stringify({ version: SCHEMA_VERSION, state }); }

function parseClip(raw) {
  if (!isObj(raw)) throw new RangeError('invalid clip');
  const { clipId } = raw;
  if (typeof clipId !== 'string' || clipId.length === 0) throw new RangeError('invalid clipId');
  const startSec = num('startSec', raw.startSec), endSec = num('endSec', raw.endSec);
  if (startSec < 0 || endSec <= startSec) throw new RangeError('invalid clip range');
  const volumeDb = clamp(num('volumeDb', raw.volumeDb ?? 0), LIMITS.volumeDb);
  let integratedLufs = null, truePeakDb = null;
  if (raw.integratedLufs != null && raw.truePeakDb != null) {
    integratedLufs = clamp(num('integratedLufs', raw.integratedLufs), LIMITS.measurement.integratedLufs);
    truePeakDb = clamp(num('truePeakDb', raw.truePeakDb), LIMITS.measurement.truePeakDb);
  }
  return { clipId, startSec, endSec, volumeDb, integratedLufs, truePeakDb };
}

function parseState(raw) {
  if (!isObj(raw)) throw new RangeError('invalid state');
  const base = createState();
  const rt = isObj(raw.target) ? raw.target : {};
  const target = {
    lufs: clamp(num('target.lufs', rt.lufs ?? base.target.lufs), LIMITS.targetLufs),
    truePeakCeiling: clamp(num('target.truePeakCeiling', rt.truePeakCeiling ?? base.target.truePeakCeiling), LIMITS.truePeakCeiling),
  };
  const p = PRESETS[raw.preset];
  const preset = p && p.lufs === target.lufs && p.truePeakCeiling === target.truePeakCeiling ? raw.preset : 'custom';
  if (!SCOPES.includes(raw.scope)) throw new RangeError(`invalid scope: ${raw.scope}`);
  const m = raw.measurement;
  if (!isObj(m) || !MEASURE_STATUS.includes(m.status)) throw new RangeError('invalid measurement state');
  const measurement = {
    status: m.status, progress: clamp(num('progress', m.progress ?? 0), [0, 100]),
    error: m.error == null ? null : String(m.error), needsRemeasure: Boolean(m.needsRemeasure),
    integratedLufs: m.integratedLufs == null ? null : clamp(num('integratedLufs', m.integratedLufs), LIMITS.measurement.integratedLufs),
    truePeakDb: m.truePeakDb == null ? null : clamp(num('truePeakDb', m.truePeakDb), LIMITS.measurement.truePeakDb),
  };
  if ((measurement.integratedLufs === null) !== (measurement.truePeakDb === null)) measurement.integratedLufs = measurement.truePeakDb = null;
  if (raw.clips != null && !Array.isArray(raw.clips)) throw new RangeError('clips must be an array');
  const clips = [], ids = new Set();
  for (const rawClip of raw.clips ?? []) {
    const clip = parseClip(rawClip);
    if (ids.has(clip.clipId)) throw new RangeError(`duplicate clipId: ${clip.clipId}`);
    ids.add(clip.clipId);
    clips.push(clip);
  }
  clips.sort(byStart);
  const state = { preset, target, scope: raw.scope, measurement, clips, undo: null };
  if (isObj(raw.undo)) state.undo = parseState(raw.undo);
  return state;
}

export function deserializeState(json) {
  if (typeof json !== 'string') throw new TypeError('serialized state must be a string');
  let parsed;
  try { parsed = JSON.parse(json); } catch { throw new SyntaxError('invalid state JSON'); }
  if (!isObj(parsed) || parsed.version !== SCHEMA_VERSION || !isObj(parsed.state)) throw new RangeError('unsupported state payload');
  return parseState(parsed.state);
}
export function undo(state) { return state.undo ? clone(state.undo) : state; }
