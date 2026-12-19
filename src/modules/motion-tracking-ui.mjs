// motion-tracking-ui.mjs — DOM-free motion tracking state & operations.
// Frames/ranges: non-negative ints; invalid throws. Keys must lie in [start,end].
// Outside range: clamp=true clamps to range, clamp=false -> null. Interpolation clamps
// scale >= 0.01, confidence = min neighbors. Manual key beats auto at same frame.
// Progress clamps [0,1]; failedRanges clip to range. Resolve: offset additive px;
// scale/rotation apply only when linked.
export const VERSION = 1;
export const DIRECTIONS = ['forward', 'backward', 'both'];
export const TARGET_TYPES = ['text', 'sticker', 'mask'];
export const STATUSES = ['idle', 'analyzing', 'done', 'failed', 'partial'];
export const LOW_CONFIDENCE = 0.5;
const clone = (v) => structuredClone(v);
const fail = (msg) => { throw new Error(msg); };
const assert = (cond, msg) => { if (!cond) fail(msg); };
const isFrame = (n) => Number.isInteger(n) && n >= 0;
const round = (n) => Math.round(n * 1e6) / 1e6;
const assertRange = (s, e) => assert(isFrame(s) && isFrame(e) && e >= s, 'invalid range');
const snapshotPoint = (state, id) => (state.points[id] ? clone(state.points[id]) : null);
const findTarget = (p, type, id) => p.targets.find((t) => t.targetType === type && t.targetId === id) ?? null;
function mutatePoint(state, id, fn) {
  const prev = snapshotPoint(state, id);
  assert(prev, `unknown point: ${id}`);
  const next = clone(state);
  fn(next.points[id]);
  return { state: next, inverse: { type: 'restorePoint', id, point: prev } };
}
function normalizeKey(k, point, manualDefault = false) {
  assert(k && isFrame(k.frame), 'invalid key frame');
  assert(k.frame >= point.start && k.frame <= point.end, 'key outside range');
  const scale = k.scale ?? 1, rotation = k.rotation ?? 0, confidence = k.confidence ?? 1;
  assert([k.x, k.y, scale, rotation].every(Number.isFinite), 'invalid key values');
  assert(Number.isFinite(confidence) && confidence >= 0 && confidence <= 1, 'invalid confidence');
  return {
    frame: k.frame, x: round(k.x), y: round(k.y), scale: round(Math.max(0.01, scale)),
    rotation: round(rotation), confidence: round(confidence), manual: Boolean(k.manual ?? manualDefault),
  };
}
function normalizeTarget(t) {
  assert(t && TARGET_TYPES.includes(t.targetType), 'invalid targetType');
  assert(typeof t.targetId === 'string' && t.targetId.length > 0, 'invalid targetId');
  const offset = t.offset ?? { x: 0, y: 0 };
  assert(Number.isFinite(offset.x) && Number.isFinite(offset.y), 'invalid offset');
  return {
    targetType: t.targetType, targetId: t.targetId, offset: { x: round(offset.x), y: round(offset.y) },
    linkScale: Boolean(t.linkScale), linkRotation: Boolean(t.linkRotation),
  };
}
export function createState() { return { version: VERSION, nextId: 1, points: {} }; }
export function createPoint(state, { name, start, end, direction = 'forward' } = {}) {
  assertRange(start, end);
  assert(DIRECTIONS.includes(direction), 'invalid direction');
  const id = `pt_${state.nextId}`;
  const label = typeof name === 'string' && name.trim() ? name.trim() : `포인트 ${state.nextId}`;
  const point = { id, name: label, start, end, direction, status: 'idle', progress: 0, failedRanges: [], keys: [], targets: [] };
  const next = clone(state);
  next.nextId += 1; next.points[id] = point;
  return { state: next, point: clone(point), inverse: { type: 'restorePoint', id, point: null } };
}
export function deletePoint(state, id) {
  const prev = snapshotPoint(state, id);
  assert(prev, `unknown point: ${id}`);
  const next = clone(state);
  delete next.points[id];
  return { state: next, inverse: { type: 'restorePoint', id, point: prev } };
}
export function renamePoint(state, id, name) {
  assert(typeof name === 'string' && name.trim().length > 0, 'invalid name');
  return mutatePoint(state, id, (p) => { p.name = name.trim(); });
}
export function setTrackingRange(state, id, { start, end, direction } = {}) {
  const p0 = state.points[id];
  assert(p0, `unknown point: ${id}`);
  const s = start ?? p0.start, e = end ?? p0.end, d = direction ?? p0.direction;
  assertRange(s, e); assert(DIRECTIONS.includes(d), 'invalid direction');
  return mutatePoint(state, id, (p) => {
    p.start = s; p.end = e; p.direction = d; p.status = 'idle'; p.progress = 0;
    p.failedRanges = p.failedRanges.map((r) => ({ start: Math.max(s, r.start), end: Math.min(e, r.end) }))
      .filter((r) => r.start <= r.end);
  });
}
export function startAnalysis(state, id) {
  assert(state.points[id], `unknown point: ${id}`);
  return mutatePoint(state, id, (p) => {
    p.status = 'analyzing'; p.progress = 0; p.failedRanges = [];
    p.keys = p.keys.filter((k) => k.manual);
  });
}
export function updateAnalysisProgress(state, id, progress) {
  const p0 = state.points[id];
  assert(p0, `unknown point: ${id}`); assert(p0.status === 'analyzing', 'not analyzing');
  assert(Number.isFinite(progress), 'invalid progress');
  const value = round(Math.min(1, Math.max(0, progress)));
  return mutatePoint(state, id, (p) => { p.progress = value; });
}
export function finishAnalysis(state, id, { failedRanges = [], failed = false } = {}) {
  const p0 = state.points[id];
  assert(p0, `unknown point: ${id}`); assert(p0.status === 'analyzing', 'not analyzing');
  assert(Array.isArray(failedRanges), 'invalid failedRanges');
  const ranges = failedRanges.map((r) => {
    assert(r && isFrame(r.start) && isFrame(r.end) && r.end >= r.start, 'invalid failedRange');
    const start = Math.max(p0.start, r.start), end = Math.min(p0.end, r.end);
    return start <= end ? { start, end } : null;
  }).filter(Boolean).sort((a, b) => a.start - b.start);
  const status = failed ? 'failed' : ranges.length ? 'partial' : 'done';
  return mutatePoint(state, id, (p) => { p.status = status; if (!failed) p.progress = 1; p.failedRanges = ranges; });
}
export function cancelAnalysis(state, id) {
  const p0 = state.points[id];
  assert(p0, `unknown point: ${id}`); assert(p0.status === 'analyzing', 'not analyzing');
  return mutatePoint(state, id, (p) => { p.status = 'idle'; p.progress = 0; p.failedRanges = []; });
}
export function upsertKey(state, id, key) {
  const p0 = state.points[id];
  assert(p0, `unknown point: ${id}`);
  const k = normalizeKey(key, p0, false);
  const existing = p0.keys.find((e) => e.frame === k.frame);
  if (existing && existing.manual && !k.manual) return { state, inverse: { type: 'noop' } };
  return mutatePoint(state, id, (p) => {
    p.keys = p.keys.filter((e) => e.frame !== k.frame).concat(k).sort((a, b) => a.frame - b.frame);
  });
}
export function correctKey(state, id, key) { return upsertKey(state, id, { ...key, manual: true }); }
export function removeKey(state, id, frame) {
  const p0 = state.points[id];
  assert(p0, `unknown point: ${id}`); assert(p0.keys.some((k) => k.frame === frame), 'key not found');
  return mutatePoint(state, id, (p) => { p.keys = p.keys.filter((k) => k.frame !== frame); });
}
export function getPathAt(point, frame, { clamp = true } = {}) {
  assert(point && Array.isArray(point.keys), 'invalid point');
  assert(Number.isFinite(frame), 'invalid frame');
  if (point.keys.length === 0) return null;
  let f = frame;
  if (f < point.start || f > point.end) {
    if (!clamp) return null;
    f = f < point.start ? point.start : point.end;
  }
  const keys = point.keys, first = keys[0], last = keys[keys.length - 1];
  if (f <= first.frame) return { ...first };
  if (f >= last.frame) return { ...last };
  const idx = keys.findIndex((k) => k.frame > f);
  const a = keys[idx - 1], b = keys[idx];
  if (a.frame === f) return { ...a };
  const t = (f - a.frame) / (b.frame - a.frame);
  return {
    frame: f, x: round(a.x + (b.x - a.x) * t), y: round(a.y + (b.y - a.y) * t),
    scale: round(Math.max(0.01, a.scale + (b.scale - a.scale) * t)),
    rotation: round(a.rotation + (b.rotation - a.rotation) * t),
    confidence: round(Math.min(a.confidence, b.confidence)), manual: a.manual && b.manual,
  };
}
export function getLowConfidenceRanges(point, threshold = LOW_CONFIDENCE) {
  assert(point && Array.isArray(point.keys), 'invalid point');
  assert(Number.isFinite(threshold) && threshold >= 0 && threshold <= 1, 'invalid threshold');
  const ranges = [];
  let cur = null;
  for (const k of point.keys) {
    if (k.confidence < threshold) {
      if (cur && k.frame <= cur.end + 1) cur.end = k.frame;
      else { cur = { start: k.frame, end: k.frame }; ranges.push(cur); }
    } else cur = null;
  }
  return ranges;
}
export function attachTarget(state, pointId, config = {}) {
  const p0 = state.points[pointId];
  assert(p0, `unknown point: ${pointId}`);
  const att = normalizeTarget(config);
  assert(!findTarget(p0, att.targetType, att.targetId), 'already attached');
  return mutatePoint(state, pointId, (p) => { p.targets.push(att); });
}
export function detachTarget(state, pointId, targetType, targetId) {
  const p0 = state.points[pointId];
  assert(p0, `unknown point: ${pointId}`);
  assert(findTarget(p0, targetType, targetId), 'target not attached');
  return mutatePoint(state, pointId, (p) => {
    p.targets = p.targets.filter((t) => !(t.targetType === targetType && t.targetId === targetId));
  });
}
export function removeTarget(state, targetType, targetId) {
  assert(TARGET_TYPES.includes(targetType), 'invalid targetType');
  const next = clone(state), removed = [];
  for (const p of Object.values(next.points)) {
    const attachments = p.targets.filter((t) => t.targetType === targetType && t.targetId === targetId);
    if (!attachments.length) continue;
    removed.push({ pointId: p.id, attachments });
    p.targets = p.targets.filter((t) => !(t.targetType === targetType && t.targetId === targetId));
  }
  return { state: next, removed, inverse: { type: 'restoreTargets', removed } };
}
export function resolveTarget(point, targetType, targetId, frame, { clamp = true } = {}) {
  const att = point && Array.isArray(point.targets) ? findTarget(point, targetType, targetId) : null;
  const base = att ? getPathAt(point, frame, { clamp }) : null;
  if (!att || !base) return null;
  return {
    frame: base.frame, x: round(base.x + att.offset.x), y: round(base.y + att.offset.y),
    scale: round(att.linkScale ? base.scale : 1),
    rotation: round(att.linkRotation ? base.rotation : 0), confidence: base.confidence,
  };
}
export function serialize(state) { return JSON.stringify({ ...state, version: VERSION }); }
export function deserialize(json) {
  const raw = typeof json === 'string' ? JSON.parse(json) : clone(json);
  assert(raw && raw.version === VERSION && raw.points && typeof raw.points === 'object' && Number.isInteger(raw.nextId) && raw.nextId >= 1, 'invalid tracking state');
  const state = { version: VERSION, nextId: raw.nextId, points: {} };
  let maxId = 0;
  for (const [id, p] of Object.entries(raw.points)) {
    assert(p && p.id === id && typeof p.name === 'string', 'invalid point');
    assertRange(p.start, p.end);
    assert(DIRECTIONS.includes(p.direction) && STATUSES.includes(p.status), 'invalid point state');
    const progress = p.progress ?? 0;
    assert(Number.isFinite(progress) && progress >= 0 && progress <= 1, 'invalid progress');
    const failedRanges = (p.failedRanges ?? []).map((r) => {
      assert(r && isFrame(r.start) && isFrame(r.end) && r.end >= r.start, 'invalid failedRange');
      return { start: r.start, end: r.end };
    });
    const keys = (p.keys ?? []).map((k) => normalizeKey(k, p, false)).sort((a, b) => a.frame - b.frame);
    const targets = (p.targets ?? []).map(normalizeTarget);
    assert(keys.every((k, i) => i === 0 || k.frame !== keys[i - 1].frame), 'duplicate key frame');
    assert(new Set(targets.map((t) => `${t.targetType}:${t.targetId}`)).size === targets.length, 'duplicate target');
    state.points[id] = { ...p, id, name: p.name, start: p.start, end: p.end, direction: p.direction, status: p.status, progress, failedRanges, keys, targets };
    const m = /^pt_(\d+)$/.exec(id);
    if (m) maxId = Math.max(maxId, Number(m[1]));
  }
  state.nextId = Math.max(state.nextId, maxId + 1);
  return state;
}
export function resetState(state) {
  assert(state && state.points, 'invalid state');
  return { state: createState(), inverse: { type: 'restoreState', state: clone(state) } };
}
export function applyInverse(state, inverse) {
  assert(inverse && typeof inverse.type === 'string', 'invalid inverse');
  if (inverse.type === 'noop') return clone(state);
  if (inverse.type === 'restoreState') return clone(inverse.state);
  const next = clone(state);
  if (inverse.type === 'restorePoint') {
    if (inverse.point === null) delete next.points[inverse.id];
    else next.points[inverse.id] = clone(inverse.point);
    return next;
  }
  if (inverse.type === 'restoreTargets') {
    for (const { pointId, attachments } of inverse.removed) {
      const p = next.points[pointId];
      assert(p, `unknown point: ${pointId}`);
      for (const a of attachments) if (!findTarget(p, a.targetType, a.targetId)) p.targets.push(clone(a));
    }
    return next;
  }
  fail(`unknown inverse: ${inverse.type}`);
}
