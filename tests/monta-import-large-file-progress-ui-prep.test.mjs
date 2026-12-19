import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createState, applyOperation, applyOperations, runRecipe, statusOf, progressOf, summary,
  serialize, deserialize, validateState, validatePolicy, OP_TYPES,
} from '../src/modules/monta-import-large-file-progress-ui-prep.mjs';

const base = () => createState({
  files: [{ id: 'a', bytesTotal: 100 }, { id: 'b', bytesTotal: 300 }],
});
const run = (state, ...ops) => applyOperations(state, ops);
const throwsMsg = (fn, re) => assert.throws(fn, re);
test('transitions: pending -> processing -> done, strict order', () => {
  let s = base();
  assert.equal(statusOf(s), 'idle');
  s = run(s, { type: 'start', id: 'a' });
  assert.equal(s.files[0].state, 'processing');
  assert.equal(statusOf(s), 'running');
  s = run(s, { type: 'advance', id: 'a', bytes: 40 });
  assert.equal(s.files[0].bytesDone, 40);
  s = run(s, { type: 'advance', id: 'a', bytes: 999 });
  assert.equal(s.files[0].bytesDone, 100);
  s = run(s, { type: 'complete', id: 'a' });
  assert.equal(s.files[0].state, 'done');
  throwsMsg(() => applyOperation(s, { type: 'start', id: 'a' }), /cannot start/);
  throwsMsg(() => applyOperation(s, { type: 'advance', id: 'a', bytes: 1 }), /cannot advance/);
  throwsMsg(() => applyOperation(s, { type: 'start', id: 'zzz' }), /unknown file id/);
});
test('progress across files uses bytes and file counts', () => {
  let s = base();
  assert.deepEqual(progressOf(s), {
    status: 'idle', totalFiles: 2, doneFiles: 0, failedFiles: 0, canceledFiles: 0,
    pendingFiles: 2, processingFiles: 0, bytesTotal: 400, bytesDone: 0, ratio: 0, percent: 0,
  });
  s = run(s,
    { type: 'start', id: 'a' }, { type: 'advance', id: 'a', bytes: 100 }, { type: 'complete', id: 'a' },
    { type: 'start', id: 'b' }, { type: 'advance', id: 'b', bytes: 150 });
  const p = progressOf(s);
  assert.equal(p.bytesDone, 250);
  assert.equal(p.ratio, 0.625);
  assert.equal(p.percent, 62.5);
  assert.equal(p.doneFiles, 1);
  assert.equal(p.processingFiles, 1);
  s = run(s, { type: 'complete', id: 'b' });
  assert.equal(statusOf(s), 'completed');
  assert.equal(progressOf(s).percent, 100);
});
test('cancel: keep-completed removes partial, keeps done', () => {
  let s = run(base(), { type: 'start', id: 'a' }, { type: 'advance', id: 'a', bytes: 10 });
  s = run(s, { type: 'cancel' });
  assert.equal(s.files[0].state, 'canceled');
  assert.equal(s.files[0].kept, false);
  assert.equal(s.files[1].state, 'canceled');
  assert.equal(statusOf(s), 'canceled');
  assert.deepEqual(summary(s), { status: 'canceled', kept: ['b'], removed: ['a'] });
  throwsMsg(() => applyOperation(s, { type: 'cancel' }), /nothing to cancel/);
});
test('cancel: keep-all keeps partial, remove-all drops completed too', () => {
  let done = run(base(),
    { type: 'start', id: 'a' }, { type: 'complete', id: 'a' },
    { type: 'start', id: 'b' }, { type: 'advance', id: 'b', bytes: 30 });
  let keepAll = run(done, { type: 'setPolicy', policy: { onCancel: 'keep-all' } }, { type: 'cancel' });
  assert.deepEqual(summary(keepAll), { status: 'canceled', kept: ['a', 'b'], removed: [] });
  let removeAll = run(done, { type: 'setPolicy', policy: { onCancel: 'remove-all' } }, { type: 'cancel' });
  assert.deepEqual(summary(removeAll), { status: 'canceled', kept: [], removed: ['a', 'b'] });
  assert.equal(progressOf(removeAll).doneFiles, 1);
});
test('partial failure: continue keeps going, halt stops and resumes', () => {
  let s = base();
  s = run(s, { type: 'start', id: 'a' }, { type: 'fail', id: 'a', error: 'disk full' });
  assert.equal(s.files[0].state, 'failed');
  assert.equal(s.files[0].kept, false);
  assert.equal(s.files[0].error, 'disk full');
  assert.equal(statusOf(s), 'running');
  s = run(s, { type: 'start', id: 'b' }, { type: 'complete', id: 'b' });
  assert.equal(statusOf(s), 'partial-failed');
  assert.deepEqual(summary(s), { status: 'partial-failed', kept: ['b'], removed: ['a'] });
  assert.equal(progressOf(s).failedFiles, 1);

  let h = run(base(), { type: 'setPolicy', policy: { onFileFailure: 'halt' } },
    { type: 'start', id: 'a' }, { type: 'fail', id: 'a' });
  assert.equal(statusOf(h), 'halted');
  throwsMsg(() => applyOperation(h, { type: 'start', id: 'b' }), /halted/);
  throwsMsg(() => applyOperation(h, { type: 'enqueue', files: [{ id: 'c' }] }), /halted/);
  h = run(h, { type: 'resume' }, { type: 'start', id: 'b' }, { type: 'complete', id: 'b' });
  assert.equal(statusOf(h), 'partial-failed');
  throwsMsg(() => applyOperation(h, { type: 'resume' }), /not halted/);
});
test('all failed without done reports failed', () => {
  let s = run(base(), { type: 'start', id: 'a' }, { type: 'fail', id: 'a' },
    { type: 'start', id: 'b' }, { type: 'fail', id: 'b' });
  assert.equal(statusOf(s), 'failed');
  assert.equal(progressOf(s).percent, 0);
});
test('enqueue appends pending files and rejects duplicates', () => {
  let s = applyOperation(base(), { type: 'enqueue', files: [{ id: 'c', bytesTotal: 50 }] });
  assert.equal(s.files.length, 3);
  assert.equal(s.files[2].state, 'pending');
  throwsMsg(() => applyOperation(s, { type: 'enqueue', files: [{ id: 'a', bytesTotal: 1 }] }), /duplicate/);
  throwsMsg(() => applyOperation(s, { type: 'enqueue', files: [] }), /non-empty/);
  throwsMsg(() => applyOperation(s, { type: 'enqueue', files: [{ id: 'd', bytesTotal: -1 }] }), /bytesTotal/);
});
test('serialize/deserialize round-trip and recipe replay', () => {
  const ops = [
    { type: 'start', id: 'a' }, { type: 'advance', id: 'a', bytes: 50 },
    { type: 'complete', id: 'a' }, { type: 'start', id: 'b' },
    { type: 'advance', id: 'b', bytes: 100 },
  ];
  assert.ok(OP_TYPES.includes(ops[0].type));
  const s = runRecipe(base(), ops);
  const restored = deserialize(serialize(s));
  assert.deepEqual(restored, s);
  assert.deepEqual(progressOf(restored), progressOf(s));
  const recipe = JSON.parse(JSON.stringify(ops));
  assert.deepEqual(runRecipe(base(), recipe), s);
  throwsMsg(() => runRecipe(base(), 'not-an-array'), /array/);
  throwsMsg(() => applyOperations(base(), [{ type: 'teleport', id: 'a' }]), /invalid operation/);
});
test('invalid inputs and states are rejected', () => {
  throwsMsg(() => createState({ files: [{ id: '', bytesTotal: 1 }] }), /non-empty string id/);
  throwsMsg(() => createState({ files: [{ id: 'a', bytesTotal: NaN }] }), /bytesTotal/);
  throwsMsg(() => createState({ files: [{ id: 'a' }, { id: 'a' }] }), /duplicate/);
  throwsMsg(() => createState({ policy: { onCancel: 'nope' } }), /onCancel/);
  throwsMsg(() => createState({ policy: { bogus: 1 } }), /unknown policy key/);
  throwsMsg(() => validatePolicy(null), /policy must be an object/);
  throwsMsg(() => deserialize('{bad json'), /invalid JSON/);
  throwsMsg(() => deserialize(123), /must be a string/);
  throwsMsg(() => deserialize('{"version":2,"files":[],"halted":false,"policy":{}}'), /unsupported version/);
  const s = base();
  throwsMsg(() => validateState({ ...s, files: [{ ...s.files[0], state: 'weird' }] }), /invalid state/);
  throwsMsg(() => validateState({ ...s, files: [{ ...s.files[0], bytesDone: 200 }] }), /bytesDone/);
  throwsMsg(() => validateState({ ...s, files: [{ ...s.files[0], state: 'done' }] }), /fully transferred/);
  throwsMsg(() => applyOperation(s, { type: 'advance', id: 'a', bytes: -5 }), /cannot advance/);
  throwsMsg(() => applyOperation(s, { type: 'advance', id: 'a', bytes: 1 }), /cannot advance/);
  throwsMsg(() => applyOperation(s, { type: 'setPolicy', policy: { onFileFailure: 'x' } }), /onFileFailure/);
});
