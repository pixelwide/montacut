// Pure DOM-free decision rules for selective apply/undo/reapply of sound-align results.
// Immutable state + serializable commands usable from UI, AI API, and recipes.

export const UNDO_SCHEMA_VERSION = 1;
export const MAX_CLIPS = 100;
export const DEFAULT_TTL_MS = 10 * 60 * 1000;
export const STATUS = Object.freeze({ PENDING: 'pending', APPLIED: 'applied', EXCLUDED: 'excluded', UNDONE: 'undone' });
const STATUS_SET = new Set(Object.values(STATUS));
export const COMMAND = Object.freeze({ APPLY: 'sound-align.apply', UNDO: 'sound-align.undo', REAPPLY: 'sound-align.reapply' });
const EMPTY_CODE = Object.freeze({ [COMMAND.APPLY]: 'NOTHING_TO_APPLY', [COMMAND.UNDO]: 'NOTHING_TO_UNDO', [COMMAND.REAPPLY]: 'NOTHING_TO_REAPPLY' });
const fz = Object.freeze;
const fail = (code, message) => { const e = new Error(message); e.code = code; return e; };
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
  if (list.length < 1 || list.length > MAX_CLIPS) throw fail('OUT_OF_RANGE', `${label} must have 1..${MAX_CLIPS} items`);
  const seen = new Set();
  return list.map((x) => {
    if (!x || typeof x !== 'object') throw fail('INVALID_INPUT', `${label} item invalid`);
    if (!isStr(x.clipId)) throw fail('INVALID_INPUT', `${label} clipId required`);
    if (seen.has(x.clipId)) throw fail('DUPLICATE_CLIP_ID', `duplicate clipId: ${x.clipId}`);
    seen.add(x.clipId);
    return { clipId: x.clipId, place: normPlace(x, `${label}[${x.clipId}]`) };
  });
}
function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== UNDO_SCHEMA_VERSION) throw fail('INVALID_INPUT', 'unsupported align state');
  if (!isStr(raw.batchId)) throw fail('INVALID_INPUT', 'batchId required');
  if (!isNum(raw.createdAt) || raw.createdAt < 0 || !isNum(raw.expiresAt)) throw fail('INVALID_INPUT', 'invalid snapshot timestamps');
  if (!isNum(raw.ttlMs) || raw.ttlMs <= 0) throw fail('OUT_OF_RANGE', 'ttlMs must be > 0');
  if (!Array.isArray(raw.clips) || raw.clips.length < 1 || raw.clips.length > MAX_CLIPS) throw fail('OUT_OF_RANGE', `clips must have 1..${MAX_CLIPS} items`);
  const ids = new Set();
  const clips = raw.clips.map((c) => {
    if (!c || typeof c !== 'object' || !isStr(c.clipId) || ids.has(c.clipId)) throw fail('INVALID_INPUT', 'invalid clip entry');
    ids.add(c.clipId);
    if (!STATUS_SET.has(c.status)) throw fail('INVALID_INPUT', `invalid status: ${c.status}`);
    return fz({ clipId: c.clipId, before: normPlace(c.before, 'before'), after: normPlace(c.after, 'after'), status: c.status });
  });
  return fz({ version: UNDO_SCHEMA_VERSION, batchId: raw.batchId, createdAt: raw.createdAt, expiresAt: raw.expiresAt, ttlMs: raw.ttlMs, clips: fz(clips) });
}
export function createAlignSnapshot({ batchId = 'align-batch', before, after, now = Date.now(), ttlMs = DEFAULT_TTL_MS } = {}) {
  if (!isStr(batchId)) throw fail('INVALID_INPUT', 'batchId required');
  if (!isNum(now) || now < 0) throw fail('OUT_OF_RANGE', 'now must be >= 0');
  if (!isNum(ttlMs) || ttlMs <= 0) throw fail('OUT_OF_RANGE', 'ttlMs must be > 0');
  const b = normList(before, 'before');
  const a = normList(after, 'after');
  const afterMap = new Map(a.map((x) => [x.clipId, x.place]));
  if (b.length !== a.length || b.some((x) => !afterMap.has(x.clipId))) throw fail('OUT_OF_RANGE', 'before and after clipIds must match');
  return normalizeState({
    version: UNDO_SCHEMA_VERSION, batchId, createdAt: now, expiresAt: now + ttlMs, ttlMs,
    clips: b.map((x) => ({ clipId: x.clipId, before: x.place, after: afterMap.get(x.clipId), status: STATUS.PENDING })),
  });
}
export function getOverlapWarnings(state) {
  const s = normalizeState(state);
  const out = [];
  for (let i = 0; i < s.clips.length; i += 1) {
    const a = s.clips[i];
    if (a.status !== STATUS.APPLIED || a.after.duration <= 0) continue;
    for (let j = i + 1; j < s.clips.length; j += 1) {
      const b = s.clips[j];
      if (b.status !== STATUS.APPLIED || b.after.duration <= 0 || a.after.trackId !== b.after.trackId) continue;
      const start = Math.max(a.after.start, b.after.start);
      const end = Math.min(a.after.start + a.after.duration, b.after.start + b.after.duration);
      if (end > start) out.push(fz({ trackId: a.after.trackId, clipIds: fz([a.clipId, b.clipId]), overlapStart: start, overlapEnd: end, overlapMs: end - start }));
    }
  }
  return fz(out);
}
function assertAlive(state, now) {
  const s = normalizeState(state);
  if (!isNum(now)) throw fail('OUT_OF_RANGE', 'now must be a finite number');
  if (now >= s.expiresAt) throw fail('SNAPSHOT_EXPIRED', `snapshot expired at ${s.expiresAt}`);
  return s;
}
function resolveIds(clips, ids, label) {
  if (ids == null) return null;
  if (!Array.isArray(ids)) throw fail('OUT_OF_RANGE', `${label} must be an array or null`);
  const known = new Set(clips.map((c) => c.clipId));
  const set = new Set();
  for (const id of ids) { if (!known.has(id)) throw fail('CLIP_OUT_OF_RANGE', `unknown clipId: ${id}`); set.add(id); }
  return set;
}
const placeOf = (clip, status) => (status === STATUS.APPLIED ? clip.after : clip.before);
const samePlace = (a, b) => a.trackId === b.trackId && a.start === b.start && a.duration === b.duration;
const clonePlace = (p) => fz({ trackId: p.trackId, start: p.start, duration: p.duration });
function transition(state, { now = Date.now(), type, clipIds, exclude }) {
  const s = assertAlive(state, now);
  if (Array.isArray(clipIds) && clipIds.length === 0) throw fail('OUT_OF_RANGE', 'clipIds must be a non-empty array');
  const targets = resolveIds(s.clips, clipIds, 'clipIds');
  if (exclude != null && !Array.isArray(exclude)) throw fail('OUT_OF_RANGE', 'exclude must be an array');
  const excluded = exclude == null ? new Set() : resolveIds(s.clips, exclude, 'exclude');
  const changes = [];
  let statusChanged = false;
  const nextClips = s.clips.map((clip) => {
    let nextStatus = clip.status;
    const inScope = targets == null || targets.has(clip.clipId);
    if (type === COMMAND.APPLY) {
      if (excluded.has(clip.clipId)) nextStatus = STATUS.EXCLUDED;
      else if (inScope) nextStatus = STATUS.APPLIED;
    } else if (type === COMMAND.UNDO) {
      if (inScope && clip.status === STATUS.APPLIED) nextStatus = STATUS.UNDONE;
    } else if (inScope && clip.status === STATUS.UNDONE) nextStatus = STATUS.APPLIED;
    const from = placeOf(clip, clip.status);
    const to = placeOf(clip, nextStatus);
    if (!samePlace(from, to)) changes.push(fz({ clipId: clip.clipId, from: clonePlace(from), to: clonePlace(to) }));
    if (nextStatus !== clip.status) statusChanged = true;
    return fz({ ...clip, status: nextStatus });
  });
  if (!statusChanged && changes.length === 0) throw fail(EMPTY_CODE[type], `nothing to ${type}`);
  const next = normalizeState({ ...s, clips: nextClips });
  const ordered = (set) => fz(s.clips.map((c) => c.clipId).filter((id) => set.has(id)));
  const scope = targets == null ? null : ordered(targets);
  const command = type === COMMAND.APPLY ? fz({ type, batchId: s.batchId, clipIds: scope, exclude: ordered(excluded) }) : fz({ type, batchId: s.batchId, clipIds: scope });
  return fz({ state: next, changes: fz(changes), warnings: getOverlapWarnings(next), command });
}
export const applyAlign = (state, options = {}) => transition(state, { ...options, type: COMMAND.APPLY });
export const undoAlign = (state, options = {}) => transition(state, { ...options, type: COMMAND.UNDO });
export const reapplyAlign = (state, options = {}) => transition(state, { ...options, type: COMMAND.REAPPLY });
export function runAlignCommand(state, command, { now = Date.now() } = {}) {
  if (!command || typeof command !== 'object') throw fail('INVALID_INPUT', 'command must be an object');
  const s = normalizeState(state);
  if (!Object.values(COMMAND).includes(command.type)) throw fail('UNKNOWN_COMMAND', `unknown command: ${command.type}`);
  if (command.batchId !== s.batchId) throw fail('INVALID_INPUT', 'batchId mismatch');
  const opts = { clipIds: command.clipIds, now };
  if (command.type === COMMAND.APPLY) opts.exclude = command.exclude;
  return transition(s, { ...opts, type: command.type });
}
export function getAlignUiState(state, now = Date.now()) {
  const s = normalizeState(state);
  if (!isNum(now)) throw fail('OUT_OF_RANGE', 'now must be a finite number');
  const count = (st) => s.clips.filter((c) => c.status === st).length;
  const applied = count(STATUS.APPLIED);
  const expired = now >= s.expiresAt;
  const warnings = getOverlapWarnings(s);
  const canApply = !expired && applied < s.clips.length;
  const canUndo = !expired && applied > 0;
  const canReapply = !expired && count(STATUS.UNDONE) > 0;
  const reason = (ok, code) => (expired ? 'SNAPSHOT_EXPIRED' : ok ? null : code);
  return fz({
    batchId: s.batchId, expired, total: s.clips.length,
    pending: count(STATUS.PENDING), applied, excluded: count(STATUS.EXCLUDED), undone: count(STATUS.UNDONE),
    canApply, canUndo, canReapply,
    applyReason: reason(canApply, 'NOTHING_TO_APPLY'),
    undoReason: reason(canUndo, 'NOTHING_TO_UNDO'),
    reapplyReason: reason(canReapply, 'NOTHING_TO_REAPPLY'),
    warningCount: warnings.length, warnings,
    clips: fz(s.clips.map((c) => fz({
      clipId: c.clipId, status: c.status,
      canApply: !expired && c.status !== STATUS.APPLIED,
      canUndo: !expired && c.status === STATUS.APPLIED,
      canReapply: !expired && c.status === STATUS.UNDONE,
    }))),
  });
}
export function serializeAlignState(state) { return JSON.stringify(normalizeState(state)); }
export function parseAlignState(json) {
  if (typeof json !== 'string') throw fail('INVALID_INPUT', 'json string required');
  try { return normalizeState(JSON.parse(json)); } catch (e) { throw e.code ? e : fail('INVALID_INPUT', 'invalid JSON'); }
}
