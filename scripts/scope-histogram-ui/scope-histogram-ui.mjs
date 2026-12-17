// monta-scope-histogram-ui: DOM-free scope display settings + pixel statistics.
export const SCOPE_KINDS = Object.freeze(['histogram-rgb', 'histogram-luma', 'waveform', 'vectorscope']);
export const DEFAULT_THRESHOLDS = Object.freeze({ highlight: 0.02, shadow: 0.02, broadcastSafe: 0.01, skinTone: 0.5 });
export const SKIN_TONE_ANGLE_DEG = 123;
export const BROADCAST_SAFE = Object.freeze({ min: 16, max: 235 });
const VERSION = 1, HUE_BINS = 36;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const intAtLeast = (v, lo, fallback) => (finite(v) ? Math.max(lo, Math.round(v)) : fallback);

export function normalizeState(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const scopes = Array.isArray(src.scopes)
    ? [...new Set(src.scopes)].filter((k) => SCOPE_KINDS.includes(k))
    : ['histogram-rgb', 'waveform'];
  const th = { ...DEFAULT_THRESHOLDS, ...(src.thresholds || {}) };
  return {
    version: VERSION,
    scopes,
    intensity: finite(src.intensity) ? clamp(src.intensity, 0, 1) : 1,
    grid: src.grid !== false,
    safeLines: src.safeLines !== false,
    stride: intAtLeast(src.stride, 1, 1),
    columns: clamp(intAtLeast(src.columns, 1, 32), 1, 256),
    thresholds: {
      highlight: finite(th.highlight) ? clamp(th.highlight, 0, 1) : DEFAULT_THRESHOLDS.highlight,
      shadow: finite(th.shadow) ? clamp(th.shadow, 0, 1) : DEFAULT_THRESHOLDS.shadow,
      broadcastSafe: finite(th.broadcastSafe) ? clamp(th.broadcastSafe, 0, 1) : DEFAULT_THRESHOLDS.broadcastSafe,
      skinTone: finite(th.skinTone) ? clamp(th.skinTone, 0, 1) : DEFAULT_THRESHOLDS.skinTone,
    },
  };
}

export function createScopeState(overrides = {}) {
  return normalizeState(overrides);
}

export function resetScopeState() {
  return normalizeState({});
}

export function setScopes(state, scopes) {
  if (!Array.isArray(scopes)) throw new TypeError('scopes must be an array');
  const unknown = scopes.find((k) => !SCOPE_KINDS.includes(k));
  if (unknown) throw new RangeError(`unknown scope kind: ${unknown}`);
  return normalizeState({ ...state, scopes });
}

export function setScopeOption(state, key, value) {
  if (!['intensity', 'grid', 'safeLines', 'stride', 'columns'].includes(key)) {
    throw new RangeError(`unknown scope option: ${key}`);
  }
  return normalizeState({ ...state, [key]: value });
}

export function setScopeThresholds(state, thresholds = {}) {
  return normalizeState({ ...state, thresholds: { ...state.thresholds, ...thresholds } });
}

export function applyScopeAction(state, action = {}) {
  const prev = normalizeState(state);
  let next;
  switch (action.type) {
    case 'setScopes': next = setScopes(prev, action.scopes); break;
    case 'setOption': next = setScopeOption(prev, action.key, action.value); break;
    case 'setThresholds': next = setScopeThresholds(prev, action.thresholds); break;
    case 'reset': next = resetScopeState(); break;
    case 'replace': next = normalizeState(action.state); break;
    default: throw new RangeError(`unknown scope action: ${action.type}`);
  }
  return { state: next, inverse: { type: 'replace', state: prev } };
}

export function applyScopeRecipe(state, actions = []) {
  if (!Array.isArray(actions)) throw new TypeError('recipe must be an array of actions');
  let current = normalizeState(state);
  const inverses = [];
  for (const action of actions) {
    const step = applyScopeAction(current, action);
    current = step.state;
    inverses.push(step.inverse);
  }
  return { state: current, inverses };
}

export function serializeScopeState(state) {
  return JSON.stringify(normalizeState(state));
}

export function deserializeScopeState(text) {
  const parsed = typeof text === 'string' ? JSON.parse(text) : text;
  if (!parsed || typeof parsed !== 'object' || parsed.version !== VERSION) {
    throw new RangeError('unsupported scope state version');
  }
  return normalizeState(parsed);
}

export function samplePixels(pixels, stride = 1) {
  const list = pixels == null ? [] : pixels;
  if (!Array.isArray(list)) throw new TypeError('pixels must be an array of [r,g,b]');
  const step = intAtLeast(stride, 1, 1);
  const samples = [];
  let skipped = 0;
  for (let i = 0; i < list.length; i += step) {
    const p = list[i];
    if (!Array.isArray(p) || p.length < 3 || !finite(p[0]) || !finite(p[1]) || !finite(p[2])) {
      skipped += 1;
      continue;
    }
    samples.push({
      i,
      r: clamp(p[0], 0, 255),
      g: clamp(p[1], 0, 255),
      b: clamp(p[2], 0, 255),
    });
  }
  return { samples, skipped, stride: step };
}

const lumaOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const toBin = (v) => clamp(Math.round(v), 0, 255);
const percentile = (hist, n, q) => {
  if (!n) return 0;
  const target = q * (n - 1);
  let cum = 0;
  for (let bin = 0; bin < hist.length; bin += 1) {
    cum += hist[bin];
    if (cum > target) return bin;
  }
  return hist.length - 1;
};
const channelStats = (hist, n) => {
  if (!n) return { mean: 0, median: 0, p05: 0, p95: 0, clipLow: 0, clipHigh: 0 };
  let sum = 0;
  for (let bin = 0; bin < hist.length; bin += 1) sum += bin * hist[bin];
  return {
    mean: sum / n,
    median: percentile(hist, n, 0.5),
    p05: percentile(hist, n, 0.05),
    p95: percentile(hist, n, 0.95),
    clipLow: hist[0] / n,
    clipHigh: hist[255] / n,
  };
};
const emptyResult = (columns) => ({
  empty: true, count: 0, skipped: 0,
  histogram: { r: new Array(256).fill(0), g: new Array(256).fill(0), b: new Array(256).fill(0), luma: new Array(256).fill(0) },
  stats: { r: channelStats([], 0), g: channelStats([], 0), b: channelStats([], 0), luma: channelStats([], 0) },
  waveform: { columns, min: new Array(columns).fill(null), max: new Array(columns).fill(null) },
  vectorscope: { hueBins: new Array(HUE_BINS).fill(0), saturation: { mean: 0, max: 0 }, skin: { lineAngleDeg: SKIN_TONE_ANGLE_DEG, proximity: 0, samples: 0 } },
  warnings: { overexposed: false, shadowCrushed: false, broadcastSafeExceeded: false, skinToneNear: false, values: { highlightClip: 0, shadowClip: 0, broadcastSafeExceed: 0, skinProximity: 0 } },
});

export function analyzePixels(pixels, options = {}) {
  const columns = clamp(intAtLeast(options.columns, 1, 32), 1, 256);
  const thresholds = { ...DEFAULT_THRESHOLDS, ...(options.thresholds || {}) };
  const { samples, skipped } = samplePixels(pixels, options.stride);
  const total = Array.isArray(pixels) ? pixels.length : 0;
  if (!samples.length) return { ...emptyResult(columns), skipped };
  const hist = { r: new Array(256).fill(0), g: new Array(256).fill(0), b: new Array(256).fill(0), luma: new Array(256).fill(0) };
  const wf = { min: new Array(columns).fill(null), max: new Array(columns).fill(null) };
  const hueBins = new Array(HUE_BINS).fill(0);
  let satSum = 0, satMax = 0, skinSum = 0, skinCount = 0, safeExceed = 0;
  for (const s of samples) {
    const { r, g, b } = s;
    const y = lumaOf(r, g, b);
    hist.r[toBin(r)] += 1; hist.g[toBin(g)] += 1; hist.b[toBin(b)] += 1; hist.luma[toBin(y)] += 1;
    const col = Math.min(columns - 1, Math.floor((s.i / total) * columns));
    const yb = toBin(y);
    if (wf.min[col] === null || yb < wf.min[col]) wf.min[col] = yb;
    if (wf.max[col] === null || yb > wf.max[col]) wf.max[col] = yb;
    if (r < BROADCAST_SAFE.min || r > BROADCAST_SAFE.max || g < BROADCAST_SAFE.min || g > BROADCAST_SAFE.max || b < BROADCAST_SAFE.min || b > BROADCAST_SAFE.max) safeExceed += 1;
    const cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
    const angle = (Math.atan2(cr, cb) * 180 / Math.PI + 360) % 360;
    const radius = Math.hypot(cb, cr);
    const sat = Math.min(1, radius / 128);
    hueBins[Math.min(HUE_BINS - 1, Math.floor(angle / (360 / HUE_BINS)))] += 1;
    satSum += sat; satMax = Math.max(satMax, sat);
    if (sat >= 0.05) {
      const d = Math.abs(angle - SKIN_TONE_ANGLE_DEG);
      const dist = Math.min(d, 360 - d);
      skinSum += Math.max(0, 1 - dist / 45);
      skinCount += 1;
    }
  }
  const n = samples.length;
  const stats = { r: channelStats(hist.r, n), g: channelStats(hist.g, n), b: channelStats(hist.b, n), luma: channelStats(hist.luma, n) };
  const skinProximity = skinCount ? skinSum / skinCount : 0;
  const values = {
    highlightClip: Math.max(stats.r.clipHigh, stats.g.clipHigh, stats.b.clipHigh),
    shadowClip: stats.luma.clipLow,
    broadcastSafeExceed: safeExceed / n,
    skinProximity,
  };
  return {
    empty: false, count: n, skipped,
    histogram: hist,
    stats,
    waveform: { columns, min: wf.min, max: wf.max },
    vectorscope: {
      hueBins,
      saturation: { mean: satSum / n, max: satMax },
      skin: { lineAngleDeg: SKIN_TONE_ANGLE_DEG, proximity: skinProximity, samples: skinCount },
    },
    warnings: {
      overexposed: values.highlightClip >= thresholds.highlight,
      shadowCrushed: values.shadowClip >= thresholds.shadow,
      broadcastSafeExceeded: values.broadcastSafeExceed >= thresholds.broadcastSafe,
      skinToneNear: skinProximity >= thresholds.skinTone,
      values,
    },
  };
}
