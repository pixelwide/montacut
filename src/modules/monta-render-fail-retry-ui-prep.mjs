// DOM-free decision core for retrying failed MP4 render ranges while preserving partial output.
// Pure and platform-independent: paths, encoders and shortcuts stay behind the boundary in INTEGRATION.md.
export const SCHEMA_VERSION = 1;
export const DEFAULT_POLICY = Object.freeze({
  maxRetries: 3,
  maxTotalRetries: 12,
  overlapMs: 250,
  fatalReasons: Object.freeze([]),
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const fail = (msg) => { throw new TypeError(msg); };
const overlaps = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0) > 0;

export function normalizePlan(plan) {
  if (!plan || typeof plan !== 'object') fail('plan must be an object');
  if (!isNum(plan.totalDurationMs) || plan.totalDurationMs <= 0) fail('plan.totalDurationMs must be > 0');
  if (!Array.isArray(plan.segments) || plan.segments.length === 0) fail('plan.segments must be non-empty');
  let cursor = 0;
  const segments = plan.segments.map((s, i) => {
    if (!s || typeof s.id !== 'string' || !s.id) fail(`segments[${i}].id required`);
    if (!isNum(s.startMs) || !isNum(s.endMs) || s.endMs <= s.startMs) fail(`segments[${i}] has invalid span`);
    if (s.startMs !== cursor) fail(`segments[${i}] must start at ${cursor} (contiguous)`);
    cursor = s.endMs;
    return { id: s.id, startMs: s.startMs, endMs: s.endMs };
  });
  if (cursor !== plan.totalDurationMs) fail(`segments must end at totalDurationMs ${plan.totalDurationMs}`);
  if (new Set(segments.map((s) => s.id)).size !== segments.length) fail('segment ids must be unique');
  return { totalDurationMs: plan.totalDurationMs, segments };
}

function normalizeJob(job) {
  if (!job || typeof job !== 'object' || Array.isArray(job)) fail('job must be an object');
  if (job.schemaVersion !== undefined && job.schemaVersion !== SCHEMA_VERSION) fail(`unsupported schemaVersion: ${job.schemaVersion}`);
  const plan = normalizePlan(job.plan);
  const segById = new Map(plan.segments.map((s) => [s.id, s]));
  const failures = job.failures ?? [];
  const pieces = job.pieces ?? [];
  if (!Array.isArray(failures)) fail('job.failures must be an array');
  if (!Array.isArray(pieces)) fail('job.pieces must be an array');
  const normFailures = failures.map((f, i) => {
    const seg = f && segById.get(f.segmentId);
    if (!seg) fail(`failures[${i}] invalid segmentId`);
    if (!isNum(f.atMs) || f.atMs < seg.startMs || f.atMs >= seg.endMs) fail(`failures[${i}].atMs out of segment`);
    if (typeof f.reason !== 'string' || !f.reason) fail(`failures[${i}].reason required`);
    return { segmentId: f.segmentId, atMs: f.atMs, reason: f.reason };
  });
  const normPieces = pieces.map((p, i) => {
    const seg = p && segById.get(p.segmentId);
    if (!seg) fail(`pieces[${i}] invalid segmentId`);
    if (!isNum(p.startMs) || !isNum(p.endMs) || p.endMs <= p.startMs || p.startMs < seg.startMs || p.endMs > seg.endMs) fail(`pieces[${i}] invalid span`);
    return { segmentId: p.segmentId, startMs: p.startMs, endMs: p.endMs };
  });
  return { schemaVersion: SCHEMA_VERSION, plan, failures: normFailures, pieces: normPieces };
}

export function createJob(plan) {
  return normalizeJob({ schemaVersion: SCHEMA_VERSION, plan, failures: [], pieces: [] });
}

export function recordFailure(job, { segmentId, atMs, reason = 'unknown' } = {}) {
  const state = normalizeJob(job);
  const seg = state.plan.segments.find((s) => s.id === segmentId);
  if (!seg) fail(`unknown segmentId: ${segmentId}`);
  if (!isNum(atMs) || atMs < seg.startMs || atMs >= seg.endMs) fail(`failure atMs out of segment ${segmentId}`);
  if (typeof reason !== 'string' || !reason) fail('failure reason required');
  return {
    ...state,
    failures: [...state.failures, { segmentId, atMs, reason }],
    pieces: state.pieces.filter((p) => p.segmentId !== segmentId),
  };
}

export function recordPiece(job, piece) {
  const state = normalizeJob(job);
  return normalizeJob({ ...state, pieces: [...state.pieces, piece] });
}

export function computeRetryRange(plan, failure, { overlapMs = DEFAULT_POLICY.overlapMs } = {}) {
  const p = normalizePlan(plan);
  if (!failure || typeof failure !== 'object') fail('failure required');
  if (!isNum(overlapMs) || overlapMs < 0) fail('overlapMs must be >= 0');
  const seg = p.segments.find((s) => s.id === failure.segmentId);
  if (!seg) fail(`unknown failure segmentId: ${failure.segmentId}`);
  if (!isNum(failure.atMs) || failure.atMs < seg.startMs || failure.atMs >= seg.endMs) fail('failure.atMs outside segment');
  const startMs = Math.max(0, seg.startMs - overlapMs);
  const endMs = Math.min(p.totalDurationMs, seg.endMs + overlapMs);
  const segmentIds = p.segments.filter((s) => overlaps(s.startMs, s.endMs, startMs, endMs)).map((s) => s.id);
  return { startMs, endMs, segmentIds, failureSegmentId: seg.id, overlapsPrevious: startMs < seg.startMs, overlapsNext: endMs > seg.endMs };
}

export function decideRetry(job, policy = {}) {
  const state = normalizeJob(job);
  const cfg = { ...DEFAULT_POLICY, ...policy };
  if (!Number.isInteger(cfg.maxRetries) || cfg.maxRetries < 0) fail('maxRetries must be a non-negative integer');
  if (!Number.isInteger(cfg.maxTotalRetries) || cfg.maxTotalRetries < 0) fail('maxTotalRetries must be a non-negative integer');
  if (!Array.isArray(cfg.fatalReasons)) fail('fatalReasons must be an array');
  if (state.failures.length === 0) return { action: 'done', reason: 'no_failures' };
  const last = state.failures[state.failures.length - 1];
  const failuresForSegment = state.failures.filter((f) => f.segmentId === last.segmentId).length;
  const base = { segmentId: last.segmentId, retryIndex: failuresForSegment, failuresForSegment, totalFailures: state.failures.length };
  if (cfg.fatalReasons.includes(last.reason)) return { ...base, action: 'give_up', reason: 'fatal_reason' };
  if (failuresForSegment > cfg.maxRetries) return { ...base, action: 'give_up', reason: 'segment_retry_limit' };
  if (state.failures.length > cfg.maxTotalRetries) return { ...base, action: 'give_up', reason: 'total_retry_limit' };
  const range = computeRetryRange(state.plan, last, { overlapMs: cfg.overlapMs });
  if (range.endMs <= range.startMs) return { ...base, action: 'give_up', reason: 'empty_range' };
  return { ...base, action: 'retry', reason: 'retryable_failure', range };
}

export function assessPartialResult(plan, pieces, retryRange = null) {
  const p = normalizePlan(plan);
  if (!Array.isArray(pieces)) fail('pieces must be an array');
  if (retryRange != null && (!isNum(retryRange.startMs) || !isNum(retryRange.endMs) || retryRange.endMs <= retryRange.startMs)) fail('retryRange has invalid span');
  const keep = [];
  const discard = [];
  const seen = new Set();
  for (const [index, piece] of pieces.entries()) {
    const seg = piece && p.segments.find((s) => s.id === piece.segmentId);
    const valid = !!seg && isNum(piece.startMs) && isNum(piece.endMs) && piece.endMs > piece.startMs && piece.startMs >= seg.startMs && piece.endMs <= seg.endMs;
    if (!valid) { discard.push({ ...(piece || {}), index, reason: 'invalid_span' }); continue; }
    const complete = piece.startMs === seg.startMs && piece.endMs === seg.endMs;
    const hitRetry = retryRange != null && overlaps(piece.startMs, piece.endMs, retryRange.startMs, retryRange.endMs);
    if (!complete) discard.push({ ...piece, index, reason: 'incomplete' });
    else if (hitRetry) discard.push({ ...piece, index, reason: 'retry_overlap' });
    else if (seen.has(piece.segmentId)) discard.push({ ...piece, index, reason: 'duplicate' });
    else { seen.add(piece.segmentId); keep.push({ ...piece, index }); }
  }
  keep.sort((a, b) => a.startMs - b.startMs);
  const stitch = keep.map((k) => ({ startMs: k.startMs, endMs: k.endMs, kind: 'keep', segmentId: k.segmentId }));
  if (retryRange) stitch.push({ startMs: retryRange.startMs, endMs: retryRange.endMs, kind: 'retry' });
  stitch.sort((a, b) => a.startMs - b.startMs);
  const gaps = [];
  let cursor = 0;
  for (const sp of stitch) {
    if (sp.startMs > cursor) gaps.push({ startMs: cursor, endMs: sp.startMs });
    if (sp.endMs > cursor) cursor = sp.endMs;
  }
  if (cursor < p.totalDurationMs) gaps.push({ startMs: cursor, endMs: p.totalDurationMs });
  return { keep, discard, stitch, gaps, readyToStitch: gaps.length === 0 };
}

export function serializeJob(job) {
  return JSON.stringify(normalizeJob(job));
}

export function deserializeJob(text) {
  if (typeof text !== 'string') fail('serialized job must be a string');
  let raw;
  try { raw = JSON.parse(text); } catch { fail('invalid job JSON'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('job must be an object');
  if (raw.schemaVersion !== SCHEMA_VERSION) fail(`unsupported schemaVersion: ${raw.schemaVersion}`);
  return normalizeJob(raw);
}

// Recipe / AI API entry point: JSON operations map 1:1 onto the pure functions above.
export function applyOperation(job, op) {
  if (!op || typeof op !== 'object' || typeof op.type !== 'string') fail('operation.type required');
  switch (op.type) {
    case 'record_failure':
      return { job: recordFailure(job, op), result: null };
    case 'record_piece':
      return { job: recordPiece(job, op.piece), result: null };
    case 'decide_retry':
      return { job: normalizeJob(job), result: decideRetry(job, op.policy) };
    case 'assess_partial': {
      const state = normalizeJob(job);
      const last = state.failures[state.failures.length - 1];
      const retryRange = op.retryRange ?? (last ? computeRetryRange(state.plan, last, { overlapMs: op.overlapMs ?? DEFAULT_POLICY.overlapMs }) : null);
      return { job: state, result: assessPartialResult(state.plan, state.pieces, retryRange) };
    }
    default:
      fail(`unknown operation type: ${op.type}`);
  }
}
