// stabilizer-ui.mjs — DOM-free clip stabilizer state, analysis machine & edge/range planner (MontaCut)
export const VERSION = 1;
export const METHODS = Object.freeze({
  smooth: Object.freeze({ id: 'smooth', label: '부드럽게', defaultIntensity: 50, zoomBase: 1.02, zoomGain: 0.10, maxZoom: 1.25, smoothing: 0.6 }),
  locked: Object.freeze({ id: 'locked', label: '고정 카메라', defaultIntensity: 75, zoomBase: 1.04, zoomGain: 0.16, maxZoom: 1.5, smoothing: 0.85 }),
  perspective: Object.freeze({ id: 'perspective', label: '원근 보정', defaultIntensity: 60, zoomBase: 1.03, zoomGain: 0.14, maxZoom: 1.4, smoothing: 0.7 }),
});
export const ANALYSIS_STATUS = Object.freeze({
  IDLE: 'idle', ANALYZING: 'analyzing', DONE: 'done', FAILED: 'failed', NEEDS_REANALYSIS: 'needs-reanalysis',
});
const METHOD_ALIASES = Object.freeze({
  smooth: 'smooth', '부드럽게': 'smooth',
  locked: 'locked', lock: 'locked', fixed: 'locked', '고정 카메라': 'locked',
  perspective: 'perspective', persp: 'perspective', '원근 보정': 'perspective',
});
const STATUSES = new Set(Object.values(ANALYSIS_STATUS));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const round4 = (v) => Math.round(v * 10000) / 10000;
export function normalizeMethod(method = 'smooth') {
  const key = typeof method === 'string' ? method.trim().toLowerCase() : '';
  const id = METHOD_ALIASES[key] ?? METHOD_ALIASES[method];
  if (!id || !METHODS[id]) throw new RangeError(`unknown stabilizer method: ${JSON.stringify(method)}`);
  return id;
}
export function normalizeIntensity(value, fallback = 50) {
  const raw = value === undefined ? fallback : value;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new RangeError('intensity must be finite');
  return clamp(n, 0, 100);
}
export function normalizeSource(input = {}) {
  if (!isObj(input)) throw new TypeError('source must be an object');
  const duration = input.duration ?? 10;
  const start = input.in ?? 0, end = input.out ?? duration, speed = input.speed ?? 1;
  if (![duration, start, end, speed].every(Number.isFinite)) throw new RangeError('source values must be finite');
  if (duration <= 0) throw new RangeError('duration must be > 0');
  if (start < 0 || end <= start || end > duration) throw new RangeError('invalid source in/out range');
  if (speed <= 0) throw new RangeError('speed must be > 0');
  return { duration, in: start, out: end, speed };
}
export function clipDuration(source) {
  const s = normalizeSource(source);
  return (s.out - s.in) / s.speed;
}
const sourceKey = (s) => `${s.in}|${s.out}|${s.speed}|${s.duration}`;
function normalizeEdge(input = {}, method = 'smooth') {
  if (!isObj(input)) throw new TypeError('edge must be an object');
  const autoZoom = input.autoZoom === undefined ? true : Boolean(input.autoZoom);
  const allowBlackBorders = input.allowBlackBorders === undefined ? false : Boolean(input.allowBlackBorders);
  const maxZoom = input.maxZoom ?? METHODS[method].maxZoom;
  if (!Number.isFinite(maxZoom) || maxZoom < 1 || maxZoom > 8) throw new RangeError('maxZoom must be in [1,8]');
  return { autoZoom, allowBlackBorders, maxZoom };
}
function normalizeRange(input, dur) {
  if (!isObj(input)) throw new TypeError('range must be an object');
  const mode = input.mode ?? 'full', boundary = input.boundary ?? 'ease', feather = input.feather ?? 0.25;
  if (mode !== 'full' && mode !== 'partial') throw new RangeError('range mode must be full or partial');
  if (boundary !== 'hard' && boundary !== 'ease') throw new RangeError('boundary must be hard or ease');
  if (!Number.isFinite(feather) || feather < 0) throw new RangeError('feather must be >= 0');
  if (mode === 'full') return { mode, start: 0, end: dur, boundary, feather };
  const start = Number(input.start), end = Number(input.end);
  if (![start, end].every(Number.isFinite) || start < 0 || end <= start || end > dur + 1e-9) {
    throw new RangeError('invalid partial range');
  }
  return { mode, start, end: Math.min(end, dur), boundary, feather };
}
function normalizeAnalysis(input, source) {
  const a = isObj(input) ? input : {};
  const status = a.status ?? ANALYSIS_STATUS.IDLE;
  if (!STATUSES.has(status)) throw new RangeError(`unknown analysis status: ${status}`);
  const progress = status === ANALYSIS_STATUS.DONE ? 100 : clamp(Number(a.progress) || 0, 0, 100);
  return {
    status, progress,
    error: a.error === undefined ? null : a.error,
    reason: a.reason === undefined ? null : a.reason,
    sourceKey: a.sourceKey ?? (status === ANALYSIS_STATUS.DONE ? sourceKey(source) : null),
  };
}
export function createStabilizer(input = {}) {
  if (!isObj(input)) throw new TypeError('stabilizer state must be an object');
  const source = normalizeSource(input.source);
  const method = normalizeMethod(input.method ?? 'smooth');
  const intensity = normalizeIntensity(input.intensity, METHODS[method].defaultIntensity);
  const edge = normalizeEdge(input.edge, method);
  const range = normalizeRange(input.range ?? { mode: 'full' }, clipDuration(source));
  const analysis = normalizeAnalysis(input.analysis, source);
  return { version: VERSION, enabled: Boolean(input.enabled), method, intensity, edge, range, source, analysis };
}
export function setEnabled(state, enabled) {
  return createStabilizer({ ...createStabilizer(state), enabled: Boolean(enabled) });
}
export function setIntensity(state, intensity) {
  const prev = createStabilizer(state);
  return createStabilizer({ ...prev, intensity: normalizeIntensity(intensity, prev.intensity) });
}
export function setMethod(state, method) {
  const prev = createStabilizer(state);
  const next = normalizeMethod(method);
  if (next === prev.method) return prev;
  return createStabilizer({ ...prev, method: next, edge: { ...prev.edge, maxZoom: METHODS[next].maxZoom } });
}
export function setEdgeOptions(state, patch = {}) {
  const prev = createStabilizer(state);
  return createStabilizer({ ...prev, edge: normalizeEdge({ ...prev.edge, ...patch }, prev.method) });
}
export function setRange(state, patch = {}) {
  const prev = createStabilizer(state);
  return createStabilizer({ ...prev, range: normalizeRange({ ...prev.range, ...patch }, clipDuration(prev.source)) });
}
export function setSource(state, patch = {}) {
  const prev = createStabilizer(state);
  const source = normalizeSource({ ...prev.source, ...patch });
  const changed = sourceKey(source) !== sourceKey(prev.source);
  const dur = clipDuration(source);
  let range = prev.range;
  if (range.mode === 'full') range = { ...range, start: 0, end: dur };
  else {
    const start = Math.min(range.start, dur), end = Math.min(range.end, dur);
    range = end > start ? { ...range, start, end } : { ...range, mode: 'full', start: 0, end: dur };
  }
  let analysis = prev.analysis;
  if (changed && (analysis.status === ANALYSIS_STATUS.DONE || analysis.status === ANALYSIS_STATUS.ANALYZING)) {
    analysis = { status: ANALYSIS_STATUS.NEEDS_REANALYSIS, progress: 0, error: null, reason: 'source-changed', sourceKey: null };
  }
  return createStabilizer({ ...prev, source, range, analysis });
}
function requireAnalyzing(state, op) {
  if (state.analysis.status !== ANALYSIS_STATUS.ANALYZING) throw new Error(`${op} requires analyzing state`);
}
export function beginAnalysis(state) {
  const prev = createStabilizer(state);
  if (prev.analysis.status === ANALYSIS_STATUS.ANALYZING) throw new Error('analysis already in progress');
  return createStabilizer({
    ...prev, analysis: { status: ANALYSIS_STATUS.ANALYZING, progress: 0, error: null, reason: null, sourceKey: sourceKey(prev.source) },
  });
}
export function updateAnalysisProgress(state, progress) {
  const prev = createStabilizer(state);
  requireAnalyzing(prev, 'updateAnalysisProgress');
  if (!Number.isFinite(Number(progress))) throw new RangeError('progress must be finite');
  const p = Math.max(prev.analysis.progress, clamp(Number(progress), 0, 100));
  return createStabilizer({ ...prev, analysis: { ...prev.analysis, progress: p } });
}
export function completeAnalysis(state) {
  const prev = createStabilizer(state);
  requireAnalyzing(prev, 'completeAnalysis');
  return createStabilizer({
    ...prev, analysis: { status: ANALYSIS_STATUS.DONE, progress: 100, error: null, reason: null, sourceKey: sourceKey(prev.source) },
  });
}
export function failAnalysis(state, message = 'analysis failed') {
  const prev = createStabilizer(state);
  requireAnalyzing(prev, 'failAnalysis');
  return createStabilizer({
    ...prev, analysis: { status: ANALYSIS_STATUS.FAILED, progress: prev.analysis.progress, error: String(message), reason: null, sourceKey: null },
  });
}
export function cancelAnalysis(state) {
  const prev = createStabilizer(state);
  if (prev.analysis.status === ANALYSIS_STATUS.IDLE) return prev;
  return createStabilizer({ ...prev, analysis: { status: ANALYSIS_STATUS.IDLE, progress: 0, error: null, reason: null, sourceKey: null } });
}
export function markNeedsReanalysis(state, reason = 'source-changed') {
  const prev = createStabilizer(state);
  if (prev.analysis.status === ANALYSIS_STATUS.IDLE) return prev;
  return createStabilizer({ ...prev, analysis: { status: ANALYSIS_STATUS.NEEDS_REANALYSIS, progress: 0, error: null, reason, sourceKey: null } });
}
export function computeEdgeHandling(state) {
  const s = createStabilizer(state), def = METHODS[s.method];
  const requiredZoom = round4(def.zoomBase + (s.intensity / 100) * def.zoomGain);
  const capped = requiredZoom > s.edge.maxZoom + 1e-9;
  const zoom = s.edge.autoZoom ? Math.min(requiredZoom, s.edge.maxZoom) : 1;
  const blackBorders = !s.edge.autoZoom || (capped && s.edge.allowBlackBorders);
  return {
    requiredZoom, zoom: round4(zoom), maxZoom: s.edge.maxZoom,
    autoZoom: s.edge.autoZoom, allowBlackBorders: s.edge.allowBlackBorders,
    capped, blackBorders, status: capped ? 'warning' : 'ok',
    warning: capped ? 'zoom-cap-exceeded' : null,
  };
}
export function computeApplication(state) {
  const s = createStabilizer(state), edge = computeEdgeHandling(s), dur = clipDuration(s.source), r = s.range;
  const ready = s.analysis.status === ANALYSIS_STATUS.DONE;
  const needsReanalysis = s.analysis.status === ANALYSIS_STATUS.NEEDS_REANALYSIS;
  let fadeIn = null, fadeOut = null;
  if (r.mode === 'partial' && r.boundary === 'ease' && r.feather > 0) {
    const f = Math.min(r.feather, (r.end - r.start) / 2);
    if (f > 0) { fadeIn = { start: r.start, end: r.start + f }; fadeOut = { start: r.end - f, end: r.end }; }
  }
  let status = 'ready';
  if (!s.enabled) status = 'disabled';
  else if (needsReanalysis) status = 'needs-reanalysis';
  else if (!ready) status = 'not-ready';
  else if (edge.warning) status = 'warning';
  return {
    active: s.enabled && ready && s.intensity > 0, ready, needsReanalysis, status,
    method: s.method, intensity: s.intensity, clipDuration: dur, range: { ...r }, edge, fadeIn, fadeOut,
  };
}
export function applyStabilizerRecipe(state, recipe = {}) {
  if (!isObj(recipe)) throw new TypeError('recipe must be an object');
  let next = createStabilizer(state);
  if (recipe.source) next = setSource(next, recipe.source);
  if (recipe.method !== undefined) next = setMethod(next, recipe.method);
  if (recipe.intensity !== undefined) next = setIntensity(next, recipe.intensity);
  if (recipe.edge) next = setEdgeOptions(next, recipe.edge);
  if (recipe.range) next = setRange(next, recipe.range);
  if (recipe.enabled !== undefined) next = setEnabled(next, recipe.enabled);
  if (recipe.analysis) next = createStabilizer({ ...next, analysis: recipe.analysis });
  return next;
}
export function serializeStabilizer(state) {
  return JSON.stringify(createStabilizer(state));
}
export function deserializeStabilizer(json) {
  const parsed = typeof json === 'string' ? JSON.parse(json) : json;
  if (!isObj(parsed) || parsed.version !== VERSION) throw new RangeError('unsupported stabilizer version');
  return createStabilizer(parsed);
}
export function createUndoInfo(before, after) {
  return { version: VERSION, type: 'stabilizer-undo', before: createStabilizer(before), after: createStabilizer(after) };
}
function assertUndoInfo(info) {
  if (!isObj(info) || info.version !== VERSION || info.type !== 'stabilizer-undo') {
    throw new RangeError('invalid stabilizer undo info');
  }
}
export function applyUndo(state, undoInfo) {
  assertUndoInfo(undoInfo);
  return createStabilizer(undoInfo.before);
}
export function applyRedo(state, undoInfo) {
  assertUndoInfo(undoInfo);
  return createStabilizer(undoInfo.after);
}
export function resetStabilizer(input = {}) {
  if (!isObj(input)) throw new TypeError('reset input must be an object');
  const src = input.source ?? input;
  return createStabilizer({
    source: src, enabled: false, method: 'smooth', intensity: METHODS.smooth.defaultIntensity,
    edge: { autoZoom: true, allowBlackBorders: false, maxZoom: METHODS.smooth.maxZoom },
    range: { mode: 'full', boundary: 'ease', feather: 0.25 },
    analysis: { status: ANALYSIS_STATUS.IDLE },
  });
}
