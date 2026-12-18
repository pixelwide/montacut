import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROGRESS_SCHEMA_VERSION, MAX_BATCH_CLIPS, STATUS, STATUS_VALUES,
  createProgress, setStatus, cancelBatch, retryFailed,
  getProgressSummary, serializeProgress, parseProgress,
} from '../src/modules/monta-sound-align-batch-progress-ui-prep.mjs';

const errCode = (code) => (e) => e && e.code === code;
const mk = (n = 3) => createProgress(Array.from({ length: n }, (_, i) => `c${i + 1}`));
const run = (s, id, ...sts) => sts.reduce((acc, st) => setStatus(acc, id, st), s);
const t = (fn, code) => assert.throws(fn, errCode(code));
const statuses = (s) => s.clips.map((c) => c.status);
test('constants expose schema, limit, and six statuses', () => {
  assert.equal(PROGRESS_SCHEMA_VERSION, 1);
  assert.equal(MAX_BATCH_CLIPS, 100);
  assert.deepEqual([...STATUS_VALUES], ['pending', 'analyzing', 'placing', 'done', 'held', 'failed']);
});
test('createProgress starts all clips pending and accepts {id} objects', () => {
  const s = createProgress([{ id: 'a' }, 'b'], { batchId: 'b1' });
  assert.deepEqual(s.clips.map((c) => [c.id, c.status, c.error]), [['a', 'pending', null], ['b', 'pending', null]]);
  assert.equal(s.batchId, 'b1');
  assert.equal(s.cancelled, false);
  assert.ok(Object.isFrozen(s) && Object.isFrozen(s.clips));
  const sum = getProgressSummary(s);
  assert.deepEqual([sum.total, sum.pending, sum.done, sum.failed, sum.held, sum.finished, sum.remaining], [2, 2, 0, 0, 0, 0, 2]);
  assert.deepEqual([sum.progress, sum.percent, sum.canCancel, sum.cancelReason, sum.canRetry, sum.retryReason], [0, 0, true, null, false, 'NO_FAILED_CLIPS']);
});
test('createProgress rejects duplicates, bad ids, and out-of-range batches', () => {
  t(() => createProgress(['a', 'a']), 'DUPLICATE_CLIP_ID');
  t(() => createProgress([{ id: 'a' }, { id: 'a' }]), 'DUPLICATE_CLIP_ID');
  t(() => createProgress(['a', '']), 'INVALID_INPUT'); t(() => createProgress(['a', { id: 7 }]), 'INVALID_INPUT');
  t(() => createProgress('nope'), 'INVALID_INPUT'); t(() => createProgress(['a'], { batchId: '  ' }), 'INVALID_INPUT');
  t(() => createProgress([]), 'OUT_OF_RANGE');
  t(() => createProgress(Array.from({ length: 101 }, (_, i) => `c${i}`)), 'OUT_OF_RANGE');
});
test('happy path pending -> analyzing -> placing -> done tracks progress', () => {
  const s0 = mk(2);
  const s1 = setStatus(s0, 'c1', STATUS.ANALYZING);
  assert.equal(s0.clips[0].status, 'pending', 'input not mutated');
  const s3 = run(s1, 'c1', STATUS.PLACING, STATUS.DONE);
  const sum = getProgressSummary(s3);
  assert.deepEqual([sum.done, sum.pending, sum.finished, sum.remaining, sum.progress, sum.percent], [1, 1, 1, 1, 0.5, 50]);
  assert.equal(sum.canCancel, true);
  const all = setStatus(s3, 'c2', STATUS.ANALYZING);
  assert.deepEqual([getProgressSummary(all).analyzing, getProgressSummary(all).done], [1, 1]);
});
test('held and failed count as finished and enable retry', () => {
  let s = run(mk(3), 'c1', STATUS.ANALYZING, STATUS.PLACING, STATUS.DONE);
  s = run(s, 'c2', STATUS.ANALYZING, STATUS.HELD);
  s = run(s, 'c3', STATUS.ANALYZING);
  s = setStatus(s, 'c3', STATUS.FAILED, 'no match');
  const sum = getProgressSummary(s);
  assert.deepEqual([sum.done, sum.held, sum.failed, sum.finished, sum.remaining, sum.progress, sum.percent], [1, 1, 1, 3, 0, 1, 100]);
  assert.deepEqual([sum.canCancel, sum.cancelReason, sum.canRetry, sum.retryReason], [false, 'ALL_FINISHED', true, null]);
  assert.equal(s.clips[2].error, 'no match');
  assert.equal(setStatus(s, 'c2', STATUS.ANALYZING).clips[1].status, 'analyzing');
});
test('invalid transitions, statuses, and clip ids are rejected without mutation', () => {
  const s = mk(2);
  const done = run(s, 'c1', STATUS.ANALYZING, STATUS.PLACING, STATUS.DONE);
  t(() => setStatus(s, 'c1', STATUS.PLACING), 'INVALID_TRANSITION');
  t(() => setStatus(s, 'c1', STATUS.DONE), 'INVALID_TRANSITION');
  t(() => setStatus(done, 'c1', STATUS.ANALYZING), 'INVALID_TRANSITION');
  t(() => setStatus(done, 'c1', STATUS.DONE), 'INVALID_TRANSITION');
  t(() => setStatus(s, 'c1', 'bogus'), 'INVALID_STATUS'); t(() => setStatus(s, 'zzz', STATUS.ANALYZING), 'CLIP_NOT_FOUND');
  t(() => setStatus(s, '', STATUS.ANALYZING), 'INVALID_INPUT');
  assert.equal(s.clips[0].status, 'pending'); assert.equal(done.clips[0].status, 'done');
});

test('cancelBatch returns a serializable cancel command and resets in-flight clips', () => {
  let s = run(mk(4), 'c1', STATUS.ANALYZING, STATUS.PLACING, STATUS.DONE);
  s = run(s, 'c2', STATUS.ANALYZING);
  s = run(s, 'c3', STATUS.ANALYZING);
  s = setStatus(s, 'c3', STATUS.FAILED, 'boom');
  const { state, command } = cancelBatch(s);
  assert.deepEqual(command, { type: 'cancel-batch', batchId: 'sound-align-batch', clipIds: ['c2', 'c4'] });
  assert.deepEqual(JSON.parse(JSON.stringify(command)), command);
  assert.equal(state.cancelled, true);
  assert.deepEqual(statuses(state), ['done', 'pending', 'failed', 'pending']);
  assert.equal(state.clips[2].error, 'boom', 'failed error preserved');
  assert.equal(s.cancelled, false, 'input not mutated');
  const sum = getProgressSummary(state);
  assert.deepEqual([sum.canCancel, sum.cancelReason, sum.cancelled], [false, 'ALREADY_CANCELLED', true]);
  assert.throws(() => cancelBatch(state), errCode('NOTHING_TO_CANCEL'));
  assert.throws(() => cancelBatch(run(mk(1), 'c1', STATUS.ANALYZING, STATUS.PLACING, STATUS.DONE)), errCode('NOTHING_TO_CANCEL'));
});

test('resuming work clears the cancelled flag', () => {
  const { state } = cancelBatch(mk(2));
  const resumed = setStatus(state, 'c1', STATUS.ANALYZING);
  assert.equal(resumed.cancelled, false);
  assert.equal(getProgressSummary(resumed).canCancel, true);
});

test('retryFailed targets only failed clips and clears their errors', () => {
  let s = run(mk(4), 'c1', STATUS.ANALYZING, STATUS.PLACING, STATUS.DONE);
  s = setStatus(run(s, 'c2', STATUS.ANALYZING), 'c2', STATUS.FAILED, 'e2');
  s = setStatus(run(s, 'c3', STATUS.ANALYZING), 'c3', STATUS.FAILED, 'e3');
  s = run(s, 'c4', STATUS.ANALYZING, STATUS.HELD);
  const { state, command } = retryFailed(s);
  assert.deepEqual(command, { type: 'retry-failed', batchId: 'sound-align-batch', clipIds: ['c2', 'c3'] });
  assert.deepEqual(JSON.parse(JSON.stringify(command)), command);
  assert.deepEqual(state.clips.map((c) => [c.id, c.status, c.error]), [
    ['c1', 'done', null], ['c2', 'pending', null], ['c3', 'pending', null], ['c4', 'held', null],
  ]);
  assert.equal(state.cancelled, false);
  assert.equal(s.clips[1].status, 'failed', 'input not mutated');
  assert.throws(() => retryFailed(mk(2)), errCode('NOTHING_TO_RETRY'));
});

test('serialize/parse round-trips state and summary is JSON-serializable', () => {
  let s = run(mk(3), 'c1', STATUS.ANALYZING);
  s = setStatus(s, 'c1', STATUS.FAILED, 'err');
  const json = serializeProgress(s); assert.equal(typeof json, 'string');
  const back = parseProgress(json);
  assert.deepEqual(back, s);
  assert.deepEqual(getProgressSummary(back), getProgressSummary(s));
  assert.deepEqual(JSON.parse(JSON.stringify(getProgressSummary(s))), getProgressSummary(s));
  t(() => parseProgress('{oops'), 'INVALID_INPUT'); t(() => parseProgress(42), 'INVALID_INPUT');
  t(() => parseProgress(JSON.stringify({ ...s, version: 9 })), 'INVALID_INPUT');
  t(() => parseProgress(JSON.stringify({ ...s, clips: [s.clips[0], s.clips[0]] })), 'DUPLICATE_CLIP_ID');
  t(() => parseProgress(JSON.stringify({ ...s, clips: [{ id: 'x', status: 'nope', error: null }] })), 'INVALID_STATUS');
  t(() => parseProgress(JSON.stringify({ ...s, cancelled: 'no' })), 'INVALID_INPUT');
});

test('100-clip batch works end to end', () => {
  const ids = Array.from({ length: 100 }, (_, i) => `clip-${i + 1}`);
  let s = createProgress(ids);
  for (let i = 0; i < 60; i += 1) s = run(s, ids[i], STATUS.ANALYZING, STATUS.PLACING, STATUS.DONE);
  for (let i = 60; i < 80; i += 1) s = run(s, ids[i], STATUS.ANALYZING, STATUS.HELD);
  for (let i = 80; i < 90; i += 1) s = setStatus(run(s, ids[i], STATUS.ANALYZING), ids[i], STATUS.FAILED, 'fail');
  s = setStatus(s, ids[90], STATUS.ANALYZING);
  const sum = getProgressSummary(s);
  assert.deepEqual([sum.total, sum.done, sum.held, sum.failed, sum.pending, sum.analyzing], [100, 60, 20, 10, 9, 1]);
  assert.deepEqual([sum.finished, sum.progress, sum.percent], [90, 0.9, 90]);
  assert.deepEqual(retryFailed(s).command.clipIds, ids.slice(80, 90));
  assert.equal(cancelBatch(s).command.clipIds.length, 10);
});
