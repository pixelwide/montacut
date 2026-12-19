// Pure DOM-free state for undoing/redoing a batch sound-align (1..100 clips).
// Immutable transitions; throws Error with .code for rejected input.

export const UNDO_SCHEMA_VERSION = 1;
export const MAX_BATCH_ITEMS = 100;
export const DEFAULT_TTL_MS = 10 * 60 * 1000;

const fz = Object.freeze;
const fail = (code, message) => {
  const err = new Error(message);
  err.code = code;
  return err;
};
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function normPlace(p, label) {
  if (!p || typeof p !== 'object') throw fail('INVALID_INPUT', `${label} must be an object`);
  if (!isStr(p.trackId)) throw fail('INVALID_INPUT', `${label}.trackId required`);
  if (!isNum(p.start) || p.start < 0) throw fail('OUT_OF_RANGE', `${label}.start must be >= 0`);
  const duration = p.duration == null ? 0 : p.duration;
  if (!isNum(duration) || duration < 0) throw fail('OUT_OF_RANGE', `${label}.duration must be >= 0`);
  return fz({ trackId: p.trackId, start: p.start, duration });
}

function normList(list, label) {
  if (!Array.isArray(list)) throw fail('INVALID_INPUT', `${label} must be an array`);
  if (list.length < 1 || list.length > MAX_BATCH_ITEMS) {
    throw fail('OUT_OF_RANGE', `${label} must have 1..${MAX_BATCH_ITEMS} items`);
  }
  const seen = new Set();
  return list.map((item) => {
    if (!item || typeof item !== 'object') throw fail('INVALID_INPUT', `${label} item invalid`);
    if (!isStr(item.clipId)) throw fail('INVALID_INPUT', `${label} clipId required`);
    if (seen.has(item.clipId)) throw fail('INVALID_INPUT', `duplicate clipId: ${item.clipId}`);
    seen.add(item.clipId);
    return { clipId: item.clipId, place: normPlace(item, `${label}[${item.clipId}]`) };
  });
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== UNDO_SCHEMA_VERSION) {
    throw fail('INVALID_INPUT', 'unsupported undo state');
  }
  if (!isStr(raw.batchId) || !isNum(raw.createdAt) || !isNum(raw.ttlMs) || raw.ttlMs <= 0 || !isNum(raw.expiresAt)) {
    throw fail('INVALID_INPUT', 'invalid snapshot metadata');
  }
  if (!Array.isArray(raw.items) || raw.items.length < 1 || raw.items.length > MAX_BATCH_ITEMS) {
    throw fail('OUT_OF_RANGE', `items must have 1..${MAX_BATCH_ITEMS} entries`);
  }
  const ids = new Set();
  const items = raw.items.map((it) => {
    if (!it || typeof it !== 'object' || !isStr(it.clipId) || ids.has(it.clipId)) {
      throw fail('INVALID_INPUT', 'invalid snapshot item');
    }
    ids.add(it.clipId);
    return fz({
      clipId: it.clipId,
      before: normPlace(it.before, 'before'),
      after: normPlace(it.after, 'after'),
    });
  });
  if (!Array.isArray(raw.undone)) throw fail('INVALID_INPUT', 'undone must be an array');
  const undoneSeen = new Set();
  for (const id of raw.undone) {
    if (!ids.has(id) || undoneSeen.has(id)) throw fail('OUT_OF_RANGE', `undone clip out of range: ${id}`);
    undoneSeen.add(id);
  }
  return fz({
    version: UNDO_SCHEMA_VERSION,
    batchId: raw.batchId,
    createdAt: raw.createdAt,
    expiresAt: raw.expiresAt,
    ttlMs: raw.ttlMs,
    items: fz(items),
    undone: fz([...raw.undone]),
  });
}

export function recordBatchAlign({ batchId = 'align-batch', before, after, now = Date.now(), ttlMs = DEFAULT_TTL_MS } = {}) {
  if (!isStr(batchId)) throw fail('INVALID_INPUT', 'batchId required');
  if (!isNum(now) || now < 0) throw fail('OUT_OF_RANGE', 'now must be >= 0');
  if (!isNum(ttlMs) || ttlMs <= 0) throw fail('OUT_OF_RANGE', 'ttlMs must be > 0');
  const b = normList(before, 'before');
  const a = normList(after, 'after');
  const afterMap = new Map(a.map((x) => [x.clipId, x.place]));
  if (b.length !== a.length || b.some((x) => !afterMap.has(x.clipId))) {
    throw fail('OUT_OF_RANGE', 'before and after clipIds must match');
  }
  return normalizeState({
    version: UNDO_SCHEMA_VERSION,
    batchId,
    createdAt: now,
    expiresAt: now + ttlMs,
    ttlMs,
    items: b.map((x) => ({ clipId: x.clipId, before: x.place, after: afterMap.get(x.clipId) })),
    undone: [],
  });
}

function assertAlive(state, now) {
  const s = normalizeState(state);
  if (!isNum(now)) throw fail('OUT_OF_RANGE', 'now must be a finite number');
  if (now >= s.expiresAt) throw fail('SNAPSHOT_EXPIRED', `snapshot expired at ${s.expiresAt}`);
  return s;
}

function resolveTargets(state, clipIds) {
  if (clipIds == null) return new Set(state.items.map((i) => i.clipId));
  if (!Array.isArray(clipIds) || clipIds.length === 0) {
    throw fail('OUT_OF_RANGE', 'clipIds must be a non-empty array');
  }
  const known = new Set(state.items.map((i) => i.clipId));
  const targets = new Set();
  for (const id of clipIds) {
    if (!known.has(id)) throw fail('CLIP_OUT_OF_RANGE', `unknown clipId: ${id}`);
    targets.add(id);
  }
  return targets;
}

function transition(state, { clipIds, now = Date.now(), direction }) {
  const s = assertAlive(state, now);
  const targets = resolveTargets(s, clipIds);
  const undone = new Set(s.undone);
  const nextUndone = new Set(s.undone);
  const changes = [];
  for (const item of s.items) {
    if (!targets.has(item.clipId)) continue;
    if (direction === 'undo' && !undone.has(item.clipId)) {
      changes.push(fz({ clipId: item.clipId, from: item.after, to: item.before }));
      nextUndone.add(item.clipId);
    } else if (direction === 'redo' && undone.has(item.clipId)) {
      changes.push(fz({ clipId: item.clipId, from: item.before, to: item.after }));
      nextUndone.delete(item.clipId);
    }
  }
  if (changes.length === 0) {
    throw fail(direction === 'undo' ? 'NOTHING_TO_UNDO' : 'NOTHING_TO_REDO', `nothing to ${direction}`);
  }
  const orderedUndone = s.items.map((i) => i.clipId).filter((id) => nextUndone.has(id));
  const next = fz({ ...s, undone: fz(orderedUndone) });
  return fz({ state: next, changes: fz(changes) });
}

export const undoBatch = (state, options = {}) => transition(state, { ...options, direction: 'undo' });
export const redoBatch = (state, options = {}) => transition(state, { ...options, direction: 'redo' });

export function getUndoUiState(state, now = Date.now()) {
  const s = normalizeState(state);
  if (!isNum(now)) throw fail('OUT_OF_RANGE', 'now must be a finite number');
  const expired = now >= s.expiresAt;
  const undoneCount = s.undone.length;
  const appliedCount = s.items.length - undoneCount;
  return fz({
    batchId: s.batchId,
    expired,
    canUndo: !expired && appliedCount > 0,
    canRedo: !expired && undoneCount > 0,
    undoReason: expired ? 'SNAPSHOT_EXPIRED' : appliedCount === 0 ? 'ALREADY_UNDONE' : null,
    redoReason: expired ? 'SNAPSHOT_EXPIRED' : undoneCount === 0 ? 'NOTHING_TO_REDO' : null,
    undoneCount,
    appliedCount,
  });
}

export function serializeUndoState(state) {
  return JSON.stringify(normalizeState(state));
}

export function parseUndoState(json) {
  if (typeof json !== 'string') throw fail('INVALID_INPUT', 'json string required');
  let raw;
  try {
    raw = JSON.parse(json);
  } catch {
    throw fail('INVALID_INPUT', 'invalid JSON');
  }
  return normalizeState(raw);
}
