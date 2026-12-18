import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION,
  normalizePlan,
  createJob,
  recordFailure,
  recordPiece,
  computeRetryRange,
  decideRetry,
  assessPartialResult,
  serializeJob,
  deserializeJob,
  applyOperation,
} from '../src/modules/monta-render-fail-retry-ui-prep.mjs';

const plan = {
  totalDurationMs: 10000,
  segments: [
    { id: 's0', startMs: 0, endMs: 3000 }, { id: 's1', startMs: 3000, endMs: 6000 },
    { id: 's2', startMs: 6000, endMs: 10000 },
  ],
};

test('normalizePlan validates contiguity, bounds and unique ids', () => {
  assert.deepEqual(normalizePlan(plan).segments.map((s) => s.id), ['s0', 's1', 's2']);
  assert.throws(() => normalizePlan({ ...plan, totalDurationMs: 0 }), /totalDurationMs/);
  assert.throws(() => normalizePlan({ ...plan, segments: [{ id: 'a', startMs: 0, endMs: 3000 }, { id: 'b', startMs: 4000, endMs: 10000 }] }), /contiguous/);
  assert.throws(() => normalizePlan({ ...plan, segments: [{ id: 'a', startMs: 0, endMs: 10000 }, { id: 'a', startMs: 10000, endMs: 10000 }] }), /unique|invalid span/);
  assert.throws(() => normalizePlan({ ...plan, segments: [{ id: 'a', startMs: 0, endMs: 9000 }] }), /end at totalDurationMs/);
});

test('computeRetryRange expands with overlap and clamps to media bounds', () => {
  const middle = computeRetryRange(plan, { segmentId: 's1', atMs: 4000 }, { overlapMs: 250 });
  assert.deepEqual(middle, {
    startMs: 2750, endMs: 6250, segmentIds: ['s0', 's1', 's2'],
    failureSegmentId: 's1', overlapsPrevious: true, overlapsNext: true,
  });
  const exact = computeRetryRange(plan, { segmentId: 's1', atMs: 4000 }, { overlapMs: 0 });
  assert.deepEqual(exact.segmentIds, ['s1']);
  assert.equal(exact.overlapsPrevious, false);
  const first = computeRetryRange(plan, { segmentId: 's0', atMs: 0 }, { overlapMs: 500 });
  assert.equal(first.startMs, 0);
  assert.equal(first.overlapsPrevious, false);
  assert.equal(first.overlapsNext, true);
  const last = computeRetryRange(plan, { segmentId: 's2', atMs: 9999 }, { overlapMs: 500 });
  assert.equal(last.endMs, 10000);
  assert.equal(last.overlapsNext, false);
  // Overlap landing exactly on a neighbor boundary includes that neighbor.
  const boundary = computeRetryRange(plan, { segmentId: 's1', atMs: 4000 }, { overlapMs: 1000 });
  assert.deepEqual(boundary.segmentIds, ['s0', 's1', 's2']);
  assert.throws(() => computeRetryRange(plan, { segmentId: 's1', atMs: 4000 }, { overlapMs: -1 }), /overlapMs/);
  assert.throws(() => computeRetryRange(plan, { segmentId: 's1', atMs: 6000 }, {}), /outside segment/);
  assert.throws(() => computeRetryRange(plan, { segmentId: 's9', atMs: 1 }, {}), /unknown/);
});

test('decideRetry enforces caps, fatal reasons and no-failure state', () => {
  let job = createJob(plan);
  assert.equal(decideRetry(job).action, 'done');
  job = recordFailure(job, { segmentId: 's1', atMs: 3500, reason: 'encoder_crash' });
  const retry = decideRetry(job, { overlapMs: 100 });
  assert.equal(retry.action, 'retry');
  assert.equal(retry.retryIndex, 1);
  assert.deepEqual([retry.range.startMs, retry.range.endMs], [2900, 6100]);
  assert.equal(decideRetry(job, { maxRetries: 0 }).reason, 'segment_retry_limit');
  assert.equal(decideRetry(job, { fatalReasons: ['encoder_crash'] }).reason, 'fatal_reason');
  assert.equal(decideRetry(job, { maxTotalRetries: 0 }).reason, 'total_retry_limit');
  let capped = createJob(plan);
  for (let i = 0; i < 3; i += 1) capped = recordFailure(capped, { segmentId: 's1', atMs: 3600 + i, reason: 'timeout' });
  assert.equal(decideRetry(capped, { maxRetries: 3 }).action, 'retry');
  capped = recordFailure(capped, { segmentId: 's1', atMs: 3700, reason: 'timeout' });
  assert.equal(decideRetry(capped, { maxRetries: 3 }).reason, 'segment_retry_limit');
  assert.throws(() => decideRetry(job, { maxRetries: 1.5 }), /maxRetries/);
});

test('recordFailure drops untrusted pieces for the failed segment', () => {
  let job = createJob(plan);
  job = recordPiece(job, { segmentId: 's0', startMs: 0, endMs: 3000 });
  job = recordPiece(job, { segmentId: 's1', startMs: 3000, endMs: 6000 });
  job = recordFailure(job, { segmentId: 's1', atMs: 4200, reason: 'crash' });
  assert.deepEqual(job.pieces.map((p) => p.segmentId), ['s0']);
});

test('assessPartialResult keeps completed pieces outside retry and reports gaps', () => {
  const retryRange = { startMs: 3000, endMs: 6000 };
  const pieces = [
    { segmentId: 's0', startMs: 0, endMs: 3000 }, { segmentId: 's1', startMs: 3000, endMs: 6000 },
    { segmentId: 's2', startMs: 6000, endMs: 10000 },
  ];
  const assessed = assessPartialResult(plan, pieces, retryRange);
  assert.deepEqual(assessed.keep.map((p) => p.segmentId), ['s0', 's2']);
  assert.deepEqual(assessed.discard.map((p) => [p.segmentId, p.reason]), [['s1', 'retry_overlap']]);
  assert.equal(assessed.gaps.length, 0);
  assert.equal(assessed.readyToStitch, true);
  assert.deepEqual(assessed.stitch.map((s) => s.kind), ['keep', 'retry', 'keep']);
  // Missing s2 leaves a gap and is not ready to stitch.
  const gap = assessPartialResult(plan, pieces.slice(0, 2), retryRange);
  assert.deepEqual(gap.gaps, [{ startMs: 6000, endMs: 10000 }]);
  assert.equal(gap.readyToStitch, false);
  // Incomplete, invalid and duplicate pieces are discarded with reasons.
  const mixed = assessPartialResult(plan, [
    { segmentId: 's0', startMs: 0, endMs: 3000 },
    { segmentId: 's0', startMs: 0, endMs: 3000 },
    { segmentId: 's1', startMs: 3000, endMs: 4000 },
    { segmentId: 's2', startMs: 6000, endMs: 12000 },
  ], retryRange);
  assert.deepEqual(mixed.discard.map((p) => p.reason), ['duplicate', 'incomplete', 'invalid_span']);
  assert.throws(() => assessPartialResult(plan, 'nope'), /pieces/);
});

test('serialization round-trips and rejects malformed payloads', () => {
  let job = createJob(plan);
  job = recordPiece(job, { segmentId: 's0', startMs: 0, endMs: 3000 });
  job = recordFailure(job, { segmentId: 's1', atMs: 3200, reason: 'disk_full' });
  const text = serializeJob(job);
  assert.deepEqual(deserializeJob(text), job);
  assert.equal(JSON.parse(text).schemaVersion, SCHEMA_VERSION);
  assert.throws(() => deserializeJob('{bad json'), /invalid job JSON/);
  assert.throws(() => deserializeJob(JSON.stringify({ ...job, schemaVersion: 99 })), /schemaVersion/);
  assert.throws(() => deserializeJob(JSON.stringify({ ...job, failures: [{ segmentId: 's1', atMs: 99999, reason: 'x' }] })), /atMs/);
  assert.throws(() => deserializeJob(JSON.stringify({ ...job, pieces: [{ segmentId: 's1', startMs: 0, endMs: 10 }] })), /invalid span/);
  assert.throws(() => deserializeJob(null), /string/);
});

test('applyOperation drives the same rules from JSON recipes', () => {
  let job = createJob(plan);
  ({ job } = applyOperation(job, { type: 'record_piece', piece: { segmentId: 's0', startMs: 0, endMs: 3000 } }));
  ({ job } = applyOperation(job, { type: 'record_failure', segmentId: 's1', atMs: 3100, reason: 'crash' }));
  const decision = applyOperation(job, { type: 'decide_retry', policy: { overlapMs: 100 } }).result;
  assert.equal(decision.action, 'retry');
  assert.deepEqual([decision.range.startMs, decision.range.endMs], [2900, 6100]);
  const partial = applyOperation(job, { type: 'assess_partial', overlapMs: 100 }).result;
  assert.deepEqual(partial.keep.map((p) => p.segmentId), []);
  assert.deepEqual(partial.gaps, [{ startMs: 0, endMs: 2900 }, { startMs: 6100, endMs: 10000 }]);
  const exact = applyOperation(job, { type: 'assess_partial', overlapMs: 0 }).result;
  assert.deepEqual(exact.keep.map((p) => p.segmentId), ['s0']);
  assert.deepEqual(exact.gaps, [{ startMs: 6000, endMs: 10000 }]);
  assert.throws(() => applyOperation(job, { type: 'bogus' }), /unknown operation/);
  assert.throws(() => applyOperation(job, {}), /operation.type/);
});
