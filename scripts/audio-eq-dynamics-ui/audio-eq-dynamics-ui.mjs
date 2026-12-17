// MontaCut audio EQ + dynamics pure module (no DOM, no Web Audio nodes).
// State in -> state out. All functions are pure and JSON-serializable.

export const SCHEMA_VERSION = 1;
export const GATE_CLOSED_DB = -80;

export const PARAM_RANGES = {
  'eq.lowGain': [-12, 12],
  'eq.midGain': [-12, 12],
  'eq.highGain': [-12, 12],
  'eq.midFreq': [200, 5000],
  'eq.midQ': [0.3, 8],
  'eq.highpass': [20, 2000],
  'eq.lowpass': [1000, 20000],
  'dynamics.threshold': [-60, 0],
  'dynamics.ratio': [1, 20],
  'dynamics.attack': [0.1, 100],
  'dynamics.release': [10, 1000],
  'dynamics.makeup': [0, 24],
  'dynamics.gateThreshold': [-80, 0],
  'dynamics.gateHold': [0, 200],
};

export const EQ_BANDS = ['low', 'mid', 'high', 'highpass', 'lowpass'];

export const PRESETS = {
  flat: { label: '평탄', eq: { lowGain: 0, midGain: 0, highGain: 0, midFreq: 1000, midQ: 1, highpass: 20, lowpass: 20000 } },
  voice: { label: '목소리 선명', eq: { lowGain: -2, midGain: 4, highGain: 2, midFreq: 2800, midQ: 1.2, highpass: 90, lowpass: 12000 } },
  bass: { label: '저음 강조', eq: { lowGain: 6, midGain: -1, highGain: 1, midFreq: 500, midQ: 0.9, highpass: 40, lowpass: 16000 } },
  phone: { label: '전화', eq: { lowGain: -6, midGain: 5, highGain: -4, midFreq: 1500, midQ: 1.5, highpass: 300, lowpass: 3400 } },
  radio: { label: '라디오', eq: { lowGain: -3, midGain: 3, highGain: 2, midFreq: 1800, midQ: 1.1, highpass: 80, lowpass: 8000 } },
};

export const DYNAMICS_DEFAULTS = {
  threshold: -18, ratio: 4, attack: 10, release: 120, makeup: 0, gateThreshold: -50, gateHold: 50,
};

const clone = (v) => structuredClone(v);
const getPath = (obj, path) => path.split('.').reduce((o, k) => o[k], obj);
const setPath = (obj, path, value) => {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((o, k) => o[k], obj)[last] = value;
};

export function createState() {
  return {
    version: SCHEMA_VERSION,
    preset: 'flat',
    eq: { ...PRESETS.flat.eq, bypass: Object.fromEntries(EQ_BANDS.map((b) => [b, false])) },
    dynamics: { ...DYNAMICS_DEFAULTS },
  };
}

// Rule: non-finite or non-number is always rejected (TypeError).
// Rule: finite out-of-range is clamped by default; { strict: true } rejects (RangeError).
export function clampParam(path, value) {
  const range = PARAM_RANGES[path];
  if (!range) throw new RangeError(`unknown param: ${path}`);
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${path} must be a finite number`);
  return Math.min(range[1], Math.max(range[0], value));
}

export function setParam(state, path, value, { strict = false } = {}) {
  const range = PARAM_RANGES[path];
  if (!range) throw new RangeError(`unknown param: ${path}`);
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${path} must be a finite number`);
  if (strict && (value < range[0] || value > range[1])) {
    throw new RangeError(`${path}=${value} out of [${range[0]}, ${range[1]}]`);
  }
  const next = clone(state);
  setPath(next, path, clampParam(path, value));
  if (path.startsWith('eq.')) next.preset = 'custom';
  return next;
}

export function toggleBypass(state, band, force) {
  if (!EQ_BANDS.includes(band)) throw new RangeError(`unknown band: ${band}`);
  const next = clone(state);
  next.eq.bypass[band] = typeof force === 'boolean' ? force : !next.eq.bypass[band];
  next.preset = 'custom';
  return next;
}

export function applyPreset(state, name) {
  const preset = PRESETS[name];
  if (!preset) throw new RangeError(`unknown preset: ${name}`);
  const next = clone(state);
  next.eq = { ...preset.eq, bypass: Object.fromEntries(EQ_BANDS.map((b) => [b, false])) };
  next.preset = name;
  return next;
}

// --- Frequency response (RBJ biquad magnitudes, dB) ---
const SHELF_Q = Math.SQRT1_2;

function biquadCoeffs(type, f0, sr, q, gainDb = 0) {
  const A = 10 ** (gainDb / 40);
  const w0 = (2 * Math.PI * f0) / sr;
  const cos = Math.cos(w0), sin = Math.sin(w0), alpha = sin / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'peaking') {
    b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
    a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
  } else if (type === 'lowshelf') {
    const s = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 - (A - 1) * cos + s); b1 = 2 * A * (A - 1 - (A + 1) * cos); b2 = A * (A + 1 - (A - 1) * cos - s);
    a0 = A + 1 + (A - 1) * cos + s; a1 = -2 * (A - 1 + (A + 1) * cos); a2 = A + 1 + (A - 1) * cos - s;
  } else if (type === 'highshelf') {
    const s = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 + (A - 1) * cos + s); b1 = -2 * A * (A - 1 + (A + 1) * cos); b2 = A * (A + 1 + (A - 1) * cos - s);
    a0 = A + 1 - (A - 1) * cos + s; a1 = 2 * (A - 1 - (A + 1) * cos); a2 = A + 1 - (A - 1) * cos - s;
  } else if (type === 'highpass') {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function biquadMagnitudeDb(c, freq, sr) {
  const w = (2 * Math.PI * freq) / sr;
  const cw = Math.cos(w), sw = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = c.b0 + c.b1 * cw + c.b2 * c2, ni = -(c.b1 * sw + c.b2 * s2);
  const dr = 1 + c.a1 * cw + c.a2 * c2, di = -(c.a1 * sw + c.a2 * s2);
  const mag2 = (nr * nr + ni * ni) / (dr * dr + di * di);
  return 10 * Math.log10(Math.max(mag2, 1e-12));
}

export function computeResponse(eq, { points = 64, fMin = 20, fMax = 20000, sampleRate = 48000 } = {}) {
  if (!Number.isInteger(points) || points < 2) throw new RangeError('points must be an integer >= 2');
  if (!(fMin > 0) || !(fMax > fMin)) throw new RangeError('require 0 < fMin < fMax');
  const nyq = sampleRate * 0.49;
  const bp = eq.bypass ?? {};
  const stages = [];
  const add = (type, f0, q, gainDb) => {
    if (f0 < nyq) stages.push(biquadCoeffs(type, f0, sampleRate, q, gainDb));
  };
  if (!bp.low) add('lowshelf', 200, SHELF_Q, eq.lowGain);
  if (!bp.mid) add('peaking', eq.midFreq, eq.midQ, eq.midGain);
  if (!bp.high) add('highshelf', 8000, SHELF_Q, eq.highGain);
  if (!bp.highpass) add('highpass', eq.highpass, SHELF_Q);
  if (!bp.lowpass) add('lowpass', eq.lowpass, SHELF_Q);
  const out = [];
  for (let i = 0; i < points; i++) {
    const t = i / (points - 1);
    const freq = fMin * (fMax / fMin) ** t;
    let gainDb = 0;
    for (const c of stages) gainDb += biquadMagnitudeDb(c, freq, sampleRate);
    out.push({ freq, gainDb });
  }
  return out;
}

// --- Dynamics ---
export function compressorCurve(dynamics, inputDb) {
  if (!Number.isFinite(inputDb)) throw new TypeError('inputDb must be a finite number');
  const over = Math.max(0, inputDb - dynamics.threshold);
  const reductionDb = over * (1 - 1 / dynamics.ratio);
  return { reductionDb, outputDb: inputDb - reductionDb + dynamics.makeup };
}

export function evaluateDynamics(dynamics, inputDb, { heldMs = 0 } = {}) {
  const comp = compressorCurve(dynamics, inputDb);
  const gateOpen = inputDb >= dynamics.gateThreshold || heldMs < dynamics.gateHold;
  const gateGainDb = gateOpen ? 0 : GATE_CLOSED_DB;
  return {
    reductionDb: comp.reductionDb,
    compOutputDb: comp.outputDb,
    gateOpen,
    gateGainDb,
    outputDb: comp.outputDb + gateGainDb,
  };
}

export function smoothReduction(currentDb, targetDb, dtMs, attackMs, releaseMs) {
  const tau = targetDb > currentDb ? attackMs : releaseMs;
  if (!(tau > 0) || !(dtMs > 0)) return targetDb;
  return currentDb + (targetDb - currentDb) * (1 - Math.exp(-dtMs / tau));
}

// --- Serialization ---
export function serializeState(state) {
  return JSON.stringify({
    version: SCHEMA_VERSION, preset: state.preset, eq: state.eq, dynamics: state.dynamics,
  });
}

export function deserializeState(json) {
  const raw = typeof json === 'string' ? JSON.parse(json) : clone(json);
  if (!raw || raw.version !== SCHEMA_VERSION) throw new RangeError(`unsupported version: ${raw?.version}`);
  const next = createState();
  next.preset = PRESETS[raw.preset] ? raw.preset : 'custom';
  for (const path of Object.keys(PARAM_RANGES)) {
    const value = getPath(raw, path);
    if (typeof value === 'number' && Number.isFinite(value)) setPath(next, path, clampParam(path, value));
  }
  for (const band of EQ_BANDS) {
    if (raw.eq?.bypass && typeof raw.eq.bypass[band] === 'boolean') next.eq.bypass[band] = raw.eq.bypass[band];
  }
  return next;
}

// --- Undo/redo inverse info ---
export function diffState(prev, next) {
  const out = [];
  for (const path of Object.keys(PARAM_RANGES)) {
    const before = getPath(prev, path), after = getPath(next, path);
    if (before !== after) out.push({ path, before, after });
  }
  for (const band of EQ_BANDS) {
    const before = !!prev.eq.bypass?.[band], after = !!next.eq.bypass?.[band];
    if (before !== after) out.push({ path: `eq.bypass.${band}`, before, after });
  }
  if (prev.preset !== next.preset) out.push({ path: 'preset', before: prev.preset, after: next.preset });
  return out;
}

export function invertChanges(changes) {
  return changes.map(({ path, before, after }) => ({ path, before: after, after: before }));
}

export function applyChanges(state, changes) {
  const next = clone(state);
  for (const { path, after } of changes) {
    if (path === 'preset') next.preset = after;
    else if (path.startsWith('eq.bypass.')) next.eq.bypass[path.slice(10)] = !!after;
    else if (PARAM_RANGES[path]) setPath(next, path, clampParam(path, after));
    else throw new RangeError(`unknown change path: ${path}`);
  }
  return next;
}
