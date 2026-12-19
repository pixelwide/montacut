// Pure DOM-free batch progress state for sound-align of 1..100 clips.
// Immutable transitions; commands are serializable for UI, AI API, and recipes.

export const PROGRESS_SCHEMA_VERSION = 1;
export const MAX_BATCH_CLIPS = 100;

export const STATUS = Object.freeze({
  PENDING: 'pending',
  ANALYZING: 'analyzing',
  PLACING: 'placing',
  DONE: 'done',
  HELD: 'held',
  FAILED: 'failed',
});
export const STATUS_VALUES = Object.freeze(Object.values(STATUS));

const ALL_STATUS = new Set(STATUS_VALUES);
const NON_TERMINAL = new Set([STATUS.PENDING, STATUS.ANALYZING, STATUS.PLACING]);
const ALLOWED = Object.freeze({
  [STATUS.PENDING]: [STATUS.ANALYZING],
  [STATUS.ANALYZING]: [STATUS.PLACING, STATUS.HELD, STATUS.FAILED, STATUS.PENDING],
  [STATUS.PLACING]: [STATUS.DONE, STATUS.FAILED, STATUS.PENDING],
  [STATUS.FAILED]: [STATUS.PENDING, STATUS.ANALYZING],
  [STATUS.HELD]: [STATUS.ANALYZING, STATUS.PENDING],
  [STATUS.DONE]: [],
});

const fz = Object.freeze;
const fail = (code, message) => {
  const err = new Error(message);
  err.code = code;
  return err;
};
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== PROGRESS_SCHEMA_VERSION) {
    throw fail('INVALID_INPUT', 'unsupported progress state');
  }
  if (!isStr(raw.batchId)) throw fail('INVALID_INPUT', 'batchId required');
  if (typeof raw.cancelled !== 'boolean') throw fail('INVALID_INPUT', 'cancelled must be boolean');
  if (!Array.isArray(raw.clips) || raw.clips.length < 1 || raw.clips.length > MAX_BATCH_CLIPS) {
    throw fail('OUT_OF_RANGE', `clips must have 1..${MAX_BATCH_CLIPS} items`);
  }
  const seen = new Set();
  const clips = raw.clips.map((c) => {
    if (!c || typeof c !== 'object') throw fail('INVALID_INPUT', 'invalid clip entry');
    if (!isStr(c.id)) throw fail('INVALID_INPUT', 'clip id required');
    if (seen.has(c.id)) throw fail('DUPLICATE_CLIP_ID', `duplicate clip id: ${c.id}`);
    seen.add(c.id);
    if (!ALL_STATUS.has(c.status)) throw fail('INVALID_STATUS', `invalid status: ${c.status}`);
    const error = c.error == null ? null : c.error;
    if (error !== null && typeof error !== 'string') throw fail('INVALID_INPUT', 'error must be string or null');
    return fz({ id: c.id, status: c.status, error });
  });
  return fz({ version: PROGRESS_SCHEMA_VERSION, batchId: raw.batchId, cancelled: raw.cancelled, clips: fz(clips) });
}

export function createProgress(clips, { batchId = 'sound-align-batch' } = {}) {
  if (!isStr(batchId)) throw fail('INVALID_INPUT', 'batchId required');
  if (!Array.isArray(clips)) throw fail('INVALID_INPUT', 'clips must be an array');
  if (clips.length < 1 || clips.length > MAX_BATCH_CLIPS) {
    throw fail('OUT_OF_RANGE', `clips must have 1..${MAX_BATCH_CLIPS} items`);
  }
  const entries = clips.map((c, i) => {
    const id = typeof c === 'string' ? c : c && typeof c === 'object' ? c.id : null;
    if (!isStr(id)) throw fail('INVALID_INPUT', `clip[${i}] id required`);
    return { id, status: STATUS.PENDING, error: null };
  });
  return normalizeState({ version: PROGRESS_SCHEMA_VERSION, batchId, cancelled: false, clips: entries });
}

function findClip(state, clipId) {
  const idx = state.clips.findIndex((c) => c.id === clipId);
  if (idx === -1) throw fail('CLIP_NOT_FOUND', `unknown clip id: ${clipId}`);
  return idx;
}

export function setStatus(state, clipId, status, error = null) {
  const s = normalizeState(state);
  if (!isStr(clipId)) throw fail('INVALID_INPUT', 'clipId required');
  if (!ALL_STATUS.has(status)) throw fail('INVALID_STATUS', `invalid status: ${status}`);
  if (error !== null && typeof error !== 'string') throw fail('INVALID_INPUT', 'error must be string or null');
  const idx = findClip(s, clipId);
  const cur = s.clips[idx].status;
  if (!ALLOWED[cur].includes(status)) {
    throw fail('INVALID_TRANSITION', `cannot move ${clipId} from ${cur} to ${status}`);
  }
  const clips = s.clips.map((c, i) => (i === idx
    ? fz({ id: c.id, status, error: status === STATUS.FAILED ? error : null })
    : c));
  const cancelled = status === STATUS.ANALYZING || status === STATUS.PLACING ? false : s.cancelled;
  return fz({ ...s, cancelled, clips: fz(clips) });
}

export function cancelBatch(state) {
  const s = normalizeState(state);
  const active = s.clips.filter((c) => NON_TERMINAL.has(c.status));
  if (s.cancelled || active.length === 0) {
    throw fail('NOTHING_TO_CANCEL', s.cancelled ? 'batch already cancelled' : 'no active clips to cancel');
  }
  const clips = s.clips.map((c) => (c.status === STATUS.ANALYZING || c.status === STATUS.PLACING
    ? fz({ ...c, status: STATUS.PENDING, error: null })
    : c));
  const next = fz({ ...s, cancelled: true, clips: fz(clips) });
  const command = fz({ type: 'cancel-batch', batchId: s.batchId, clipIds: fz(active.map((c) => c.id)) });
  return fz({ state: next, command });
}

export function retryFailed(state) {
  const s = normalizeState(state);
  const failedIds = s.clips.filter((c) => c.status === STATUS.FAILED).map((c) => c.id);
  if (failedIds.length === 0) throw fail('NOTHING_TO_RETRY', 'no failed clips');
  const failedSet = new Set(failedIds);
  const clips = s.clips.map((c) => (failedSet.has(c.id)
    ? fz({ id: c.id, status: STATUS.PENDING, error: null })
    : c));
  const next = fz({ ...s, cancelled: false, clips: fz(clips) });
  const command = fz({ type: 'retry-failed', batchId: s.batchId, clipIds: fz(failedIds) });
  return fz({ state: next, command });
}

export function getProgressSummary(state) {
  const s = normalizeState(state);
  const counts = { pending: 0, analyzing: 0, placing: 0, done: 0, held: 0, failed: 0 };
  for (const c of s.clips) counts[c.status] += 1;
  const total = s.clips.length;
  const finished = counts.done + counts.held + counts.failed;
  const remaining = total - finished;
  const progress = finished / total;
  const activeCount = counts.pending + counts.analyzing + counts.placing;
  const canCancel = !s.cancelled && activeCount > 0;
  const cancelReason = canCancel ? null : s.cancelled ? 'ALREADY_CANCELLED' : 'ALL_FINISHED';
  const canRetry = counts.failed > 0;
  return fz({
    version: PROGRESS_SCHEMA_VERSION,
    batchId: s.batchId,
    total,
    done: counts.done,
    failed: counts.failed,
    held: counts.held,
    pending: counts.pending,
    analyzing: counts.analyzing,
    placing: counts.placing,
    finished,
    remaining,
    progress,
    percent: Math.round(progress * 100),
    cancelled: s.cancelled,
    canCancel,
    cancelReason,
    canRetry,
    retryReason: canRetry ? null : 'NO_FAILED_CLIPS',
  });
}

export function serializeProgress(state) {
  return JSON.stringify(normalizeState(state));
}

export function parseProgress(json) {
  if (typeof json !== 'string') throw fail('INVALID_INPUT', 'json string required');
  let raw;
  try {
    raw = JSON.parse(json);
  } catch {
    throw fail('INVALID_INPUT', 'invalid JSON');
  }
  return normalizeState(raw);
}
