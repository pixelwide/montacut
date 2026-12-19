// Pure, DOM-free adjustment-layer state/ops. start/duration/time use caller's consistent unit.
export const VERSION = 1;
export const MIN_DURATION = 1;
export const DEFAULT_OPACITY = 1;
const clone = (v) => JSON.parse(JSON.stringify(v));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, l) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${l} must be a finite number`); return v; };
const bool = (v, l) => { if (typeof v !== 'boolean') throw new TypeError(`${l} must be a boolean`); return v; };
const str = (v, l) => { if (typeof v !== 'string' || v.trim() === '') throw new TypeError(`${l} must be a non-empty string`); return v.trim(); };
function normalizeSpecs(specs) {
  if (specs == null) return {};
  if (!isObj(specs)) throw new TypeError('effectSpecs must be an object');
  const out = {};
  for (const [type, def] of Object.entries(specs)) {
    if (!isObj(def)) throw new TypeError(`effect spec ${type} must be an object`);
    out[type] = {};
    for (const [key, rule] of Object.entries(def)) {
      if (!isObj(rule)) throw new TypeError(`param spec ${type}.${key} must be an object`);
      const min = num(rule.min ?? 0, `spec ${type}.${key}.min`), max = num(rule.max ?? 1, `spec ${type}.${key}.max`);
      if (min > max) throw new RangeError(`spec ${type}.${key}: min > max`);
      out[type][key] = { min, max, default: clamp(num(rule.default ?? min, `spec ${type}.${key}.default`), min, max) };
    }
  }
  return out;
}
const getSpec = (state, type) => {
  if (typeof type !== 'string' || !Object.hasOwn(state.effectSpecs, type)) throw new RangeError(`Unknown effect type: ${type}`);
  return state.effectSpecs[type];
};
// Fills defaults, rejects unknown keys, clamps numeric values into the spec range.
function normalizeParams(spec, params) {
  const input = params ?? {};
  if (!isObj(input)) throw new TypeError('params must be an object');
  for (const key of Object.keys(input)) if (!Object.hasOwn(spec, key)) throw new RangeError(`Unknown param: ${key}`);
  const out = {};
  for (const [key, rule] of Object.entries(spec)) out[key] = clamp(num(Object.hasOwn(input, key) ? input[key] : rule.default, `param ${key}`), rule.min, rule.max);
  return out;
}
export function createState({ minDuration = MIN_DURATION, timelineDuration = null, effectSpecs = {} } = {}) {
  minDuration = num(minDuration, 'minDuration');
  if (minDuration <= 0) throw new RangeError('minDuration must be > 0');
  if (timelineDuration != null) {
    timelineDuration = num(timelineDuration, 'timelineDuration');
    if (timelineDuration < minDuration) throw new RangeError('timelineDuration must be >= minDuration');
  }
  return { version: VERSION, nextId: 1, minDuration, timelineDuration, effectSpecs: normalizeSpecs(effectSpecs), layers: [] };
}
function clampSpan(state, start, duration) {
  start = num(start, 'start'); duration = num(duration, 'duration');
  let s = Math.max(0, start), d = Math.max(state.minDuration, duration);
  if (state.timelineDuration != null) { const limit = state.timelineDuration; d = clamp(d, state.minDuration, limit); s = clamp(s, 0, limit - d); }
  return { start: s, duration: d };
}
function findLayer(state, id) {
  const i = state.layers.findIndex((l) => l.id === id); if (i < 0) throw new RangeError(`Unknown layer: ${id}`);
  return [i, state.layers[i]];
}
function findEffect(layer, id) {
  const i = layer.effects.findIndex((e) => e.id === id); if (i < 0) throw new RangeError(`Unknown effect: ${id}`);
  return [i, layer.effects[i]];
}
function assertNoOverlap(state, trackId, start, duration, excludeId) {
  const end = start + duration;
  for (const l of state.layers) if (l.id !== excludeId && l.trackId === trackId && start < l.start + l.duration && end > l.start) throw new RangeError(`Layer ${l.id} overlaps on track ${trackId}`);
}
function patchLayer(state, layerId, changes) {
  const [index, prev] = findLayer(state, layerId);
  const prevChanges = Object.fromEntries(Object.keys(changes).map((key) => [key, prev[key]]));
  const layers = state.layers.slice(); layers[index] = { ...prev, ...changes };
  return { state: { ...state, layers }, inverse: { type: 'updateLayer', layerId, changes: prevChanges } };
}
function setEffects(state, layerId, effects, nextId = state.nextId) {
  const [index, prev] = findLayer(state, layerId); const layers = state.layers.slice(); layers[index] = { ...prev, effects: clone(effects) };
  return { state: { ...state, layers, nextId }, inverse: { type: 'setEffects', layerId, effects: clone(prev.effects), nextId: state.nextId } };
}
export function createLayer(state, { name, trackId, start = 0, duration, opacity = DEFAULT_OPACITY, enabled = true, effects = [] } = {}) {
  trackId = str(trackId, 'trackId'); enabled = bool(enabled, 'enabled');
  const span = clampSpan(state, start, duration), opacityValue = clamp(num(opacity, 'opacity'), 0, 1);
  if (!Array.isArray(effects)) throw new TypeError('effects must be an array');
  const id = `al${state.nextId}`; let nextId = state.nextId + 1;
  const fx = effects.map((e) => {
    if (!isObj(e)) throw new TypeError('effect must be an object');
    const spec = getSpec(state, e.type), fxEnabled = e.enabled === undefined ? true : bool(e.enabled, 'effect.enabled');
    return { id: `fx${nextId++}`, type: e.type, enabled: fxEnabled, params: normalizeParams(spec, e.params) };
  });
  const layer = { id, name: name === undefined ? `Adjustment ${state.nextId}` : str(name, 'name'), trackId, start: span.start, duration: span.duration, enabled, opacity: opacityValue, effects: fx };
  assertNoOverlap(state, trackId, span.start, span.duration, null);
  return { state: { ...state, layers: [...state.layers, layer], nextId }, layer: clone(layer), inverse: { type: 'deleteLayer', layerId: id, nextId: state.nextId } };
}
export function duplicateLayer(state, layerId, { trackId, start, name } = {}) {
  const [, src] = findLayer(state, layerId); let nextId = state.nextId;
  const effects = src.effects.map((e) => ({ id: `fx${nextId++}`, type: e.type, enabled: e.enabled, params: clone(e.params) }));
  const id = `al${nextId++}`;
  const span = clampSpan(state, start === undefined ? src.start + src.duration : start, src.duration);
  const layer = { id, name: name === undefined ? `${src.name} copy` : str(name, 'name'), trackId: trackId === undefined ? src.trackId : str(trackId, 'trackId'), start: span.start, duration: span.duration, enabled: src.enabled, opacity: src.opacity, effects };
  assertNoOverlap(state, layer.trackId, layer.start, layer.duration, null);
  return { state: { ...state, layers: [...state.layers, layer], nextId }, layer: clone(layer), inverse: { type: 'deleteLayer', layerId: id, nextId: state.nextId } };
}
export function deleteLayer(state, layerId) {
  const [index, layer] = findLayer(state, layerId); const layers = state.layers.slice(); layers.splice(index, 1);
  return { state: { ...state, layers }, inverse: { type: 'restoreLayer', layer: clone(layer), index, nextId: state.nextId } };
}
export function renameLayer(state, layerId, name) { return patchLayer(state, layerId, { name: str(name, 'name') }); }
export function setLayerEnabled(state, layerId, enabled) { return patchLayer(state, layerId, { enabled: bool(enabled, 'enabled') }); }
export function setOpacity(state, layerId, opacity) { return patchLayer(state, layerId, { opacity: clamp(num(opacity, 'opacity'), 0, 1) }); }
export function moveLayer(state, layerId, start) {
  const [, layer] = findLayer(state, layerId); const span = clampSpan(state, start, layer.duration);
  assertNoOverlap(state, layer.trackId, span.start, span.duration, layerId);
  return patchLayer(state, layerId, span);
}
export function trimLayer(state, layerId, { start, duration } = {}) {
  const [, layer] = findLayer(state, layerId);
  if (start === undefined && duration === undefined) throw new TypeError('trim requires start or duration');
  const span = clampSpan(state, start === undefined ? layer.start : start, duration === undefined ? layer.duration : duration);
  assertNoOverlap(state, layer.trackId, span.start, span.duration, layerId);
  return patchLayer(state, layerId, span);
}
// Duplicate effect types are allowed on one layer.
export function addEffect(state, layerId, { type, params, enabled = true, index } = {}) {
  const [, layer] = findLayer(state, layerId), spec = getSpec(state, type);
  const effect = { id: `fx${state.nextId}`, type, enabled: bool(enabled, 'enabled'), params: normalizeParams(spec, params) };
  const effects = layer.effects.slice(), at = index === undefined ? effects.length : num(index, 'index');
  if (!Number.isInteger(at)) throw new TypeError('index must be an integer');
  if (at < 0 || at > effects.length) throw new RangeError('index out of range');
  effects.splice(at, 0, effect);
  return { ...setEffects(state, layerId, effects, state.nextId + 1), effect: clone(effect) };
}
export function removeEffect(state, layerId, effectId) {
  const [, layer] = findLayer(state, layerId), [ei] = findEffect(layer, effectId);
  const effects = layer.effects.slice(); effects.splice(ei, 1);
  return setEffects(state, layerId, effects);
}
export function reorderEffect(state, layerId, effectId, toIndex) {
  const [, layer] = findLayer(state, layerId), [from] = findEffect(layer, effectId), to = num(toIndex, 'toIndex');
  if (!Number.isInteger(to)) throw new TypeError('toIndex must be an integer');
  const effects = layer.effects.slice(), [item] = effects.splice(from, 1);
  effects.splice(clamp(to, 0, effects.length), 0, item);
  return setEffects(state, layerId, effects);
}
export function setEffectEnabled(state, layerId, effectId, enabled) {
  const [, layer] = findLayer(state, layerId), [ei, effect] = findEffect(layer, effectId);
  const effects = layer.effects.slice(); effects[ei] = { ...effect, enabled: bool(enabled, 'enabled') };
  return setEffects(state, layerId, effects);
}
export function setEffectParam(state, layerId, effectId, param, value) {
  const [, layer] = findLayer(state, layerId), [ei, effect] = findEffect(layer, effectId), spec = getSpec(state, effect.type);
  if (!Object.hasOwn(spec, param)) throw new RangeError(`Unknown param: ${param}`);
  const effects = layer.effects.slice();
  effects[ei] = { ...effect, params: { ...effect.params, [param]: clamp(num(value, 'value'), spec[param].min, spec[param].max) } };
  return setEffects(state, layerId, effects);
}
function maxId(layers) {
  let max = 0;
  const take = (id) => { const n = Number(String(id).replace(/^\D+/, '')); if (Number.isFinite(n)) max = Math.max(max, n); };
  for (const l of layers) { take(l.id); for (const e of l.effects) take(e.id); }
  return max;
}
// Replays an operation descriptor returned as `inverse` (also enables redo).
export function applyOp(state, op) {
  if (!isObj(op)) throw new TypeError('op must be an object');
  switch (op.type) {
    case 'deleteLayer': {
      const [index, layer] = findLayer(state, op.layerId); const layers = state.layers.slice(); layers.splice(index, 1);
      return { state: { ...state, layers, nextId: op.nextId ?? state.nextId }, inverse: { type: 'restoreLayer', layer: clone(layer), index, nextId: state.nextId } };
    }
    case 'restoreLayer': {
      if (!isObj(op.layer)) throw new TypeError('op.layer is required');
      const index = num(op.index, 'index');
      if (!Number.isInteger(index) || index < 0 || index > state.layers.length) throw new RangeError('index out of range');
      const layers = state.layers.slice(); layers.splice(index, 0, clone(op.layer));
      return { state: { ...state, layers, nextId: Math.max(op.nextId ?? state.nextId, maxId(layers) + 1) }, inverse: { type: 'deleteLayer', layerId: op.layer.id, nextId: state.nextId } };
    }
    case 'updateLayer': if (!isObj(op.changes)) throw new TypeError('op.changes is required'); return patchLayer(state, op.layerId, op.changes);
    case 'setEffects': if (!Array.isArray(op.effects)) throw new TypeError('op.effects must be an array'); return setEffects(state, op.layerId, op.effects, op.nextId ?? state.nextId);
    case 'restoreState': {
      if (!Array.isArray(op.layers)) throw new TypeError('op.layers must be an array');
      return { state: { ...state, layers: clone(op.layers), nextId: num(op.nextId ?? state.nextId, 'nextId') }, inverse: { type: 'restoreState', layers: clone(state.layers), nextId: state.nextId } };
    }
    default: throw new RangeError(`Unknown op type: ${op.type}`);
  }
}
export function resetState(state) {
  return { state: { ...state, layers: [], nextId: 1 }, inverse: { type: 'restoreState', layers: clone(state.layers), nextId: state.nextId } };
}
export function serialize(state) { return JSON.stringify(state); }
export function deserialize(json) {
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  if (!isObj(data)) throw new TypeError('state must be an object');
  if (data.version !== VERSION) throw new RangeError(`Unsupported version: ${data.version}`);
  const base = createState({ minDuration: data.minDuration, timelineDuration: data.timelineDuration ?? null, effectSpecs: data.effectSpecs ?? {} });
  let nextId = num(data.nextId, 'nextId');
  if (!Number.isInteger(nextId) || nextId < 1) throw new RangeError('nextId must be a positive integer');
  if (!Array.isArray(data.layers)) throw new TypeError('layers must be an array');
  const ids = new Set();
  const layers = data.layers.map((raw) => {
    if (!isObj(raw)) throw new TypeError('layer must be an object');
    const id = str(raw.id, 'layer.id');
    if (ids.has(id)) throw new RangeError(`Duplicate layer id: ${id}`);
    ids.add(id);
    const trackId = str(raw.trackId, 'layer.trackId'), span = clampSpan(base, raw.start, raw.duration);
    if (span.start !== raw.start || span.duration !== raw.duration) throw new RangeError(`Layer ${id} span out of range`);
    const opacity = num(raw.opacity, 'layer.opacity');
    if (opacity < 0 || opacity > 1) throw new RangeError(`Layer ${id} opacity out of range`);
    if (!Array.isArray(raw.effects)) throw new TypeError('effects must be an array');
    const fxIds = new Set();
    const effects = raw.effects.map((e) => {
      if (!isObj(e)) throw new TypeError('effect must be an object');
      const eid = str(e.id, 'effect.id');
      if (fxIds.has(eid)) throw new RangeError(`Duplicate effect id: ${eid}`);
      fxIds.add(eid);
      const spec = getSpec(base, e.type);
      for (const [key, rule] of Object.entries(spec)) {
        if (e.params?.[key] === undefined) throw new RangeError(`Effect ${eid} missing param ${key}`);
        const v = num(e.params[key], `param ${key}`);
        if (v < rule.min || v > rule.max) throw new RangeError(`Effect ${eid} param ${key} out of range`);
      }
      return { id: eid, type: e.type, enabled: bool(e.enabled, 'effect.enabled'), params: normalizeParams(spec, e.params) };
    });
    return { id, name: str(raw.name, 'layer.name'), trackId, start: span.start, duration: span.duration, enabled: bool(raw.enabled, 'layer.enabled'), opacity, effects };
  });
  if (nextId <= maxId(layers)) throw new RangeError('nextId must exceed existing ids');
  const temp = { ...base, layers: [] };
  for (const layer of layers) { assertNoOverlap(temp, layer.trackId, layer.start, layer.duration, layer.id); temp.layers.push(layer); }
  return { ...base, layers, nextId };
}
// Active layers in application order (bottom track -> top track) and clips they affect.
// A layer affects clips on tracks strictly below its track; active interval is [start, start+duration).
export function computeTargets(state, timeline, time) {
  time = num(time, 'time');
  if (!isObj(timeline) || !Array.isArray(timeline.tracks) || !Array.isArray(timeline.clips)) throw new TypeError('timeline requires tracks and clips arrays');
  const order = new Map(timeline.tracks.map((t, i) => [t, i]));
  const active = state.layers
    .filter((l) => l.enabled && order.has(l.trackId) && time >= l.start && time < l.start + l.duration)
    .sort((a, b) => (order.get(a.trackId) - order.get(b.trackId)) || (a.start - b.start) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const layers = active.map((l) => ({
    layerId: l.id, trackId: l.trackId, trackIndex: order.get(l.trackId), opacity: l.opacity,
    effects: l.effects.filter((e) => e.enabled).map((e) => ({ effectId: e.id, type: e.type, params: clone(e.params) })),
  }));
  const clips = timeline.clips.map((c) => {
    const ci = order.get(c.trackId);
    if (ci === undefined) return null;
    const start = num(c.start, 'clip.start'), duration = num(c.duration, 'clip.duration');
    if (!(time >= start && time < start + duration)) return null;
    const layerIds = active.filter((l) => order.get(l.trackId) > ci).map((l) => l.id);
    return layerIds.length === 0 ? null : { clipId: c.id, trackId: c.trackId, trackIndex: ci, layerIds };
  }).filter(Boolean).sort((a, b) => (a.trackIndex - b.trackIndex) || (a.clipId < b.clipId ? -1 : a.clipId > b.clipId ? 1 : 0));
  return { time, layers, clips };
}
