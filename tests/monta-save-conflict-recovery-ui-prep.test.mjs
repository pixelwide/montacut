import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHOICES,
  OPERATIONS,
  createLocalState,
  createSnapshot,
  deserializeState,
  detectConflict,
  planRecovery,
  runOperation,
  serializeState,
} from '../src/modules/monta-save-conflict-recovery-ui-prep.mjs';

const snap = (hash, modifiedAt = 100) => ({ hash, modifiedAt });
const local = (hash) => ({ hash });
const base = snap('h1');
const conflictDetection = { status: 'conflict', reason: 'diverged', diskChanged: true, localChanged: true };

test('createSnapshot / createLocalState validate and freeze input', () => {
  const s = createSnapshot(snap('abc', 0));
  assert.deepEqual(s, { hash: 'abc', modifiedAt: 0 });
  assert.ok(Object.isFrozen(s));
  assert.deepEqual(createLocalState(local('abc')), { hash: 'abc' });
  assert.throws(() => createSnapshot(null), TypeError);
  assert.throws(() => createSnapshot(snap('')), /hash/);
  assert.throws(() => createSnapshot(snap('h', -1)), /modifiedAt/);
  assert.throws(() => createSnapshot(snap('h', NaN)), /modifiedAt/);
  assert.throws(() => createSnapshot(snap('h', '100')), /modifiedAt/);
  assert.throws(() => createLocalState({}), /hash/);
});

test('detectConflict: no disk change is not a conflict', () => {
  const same = detectConflict({ base, disk: base, local: local('h1') });
  assert.equal(same.status, 'none');
  assert.equal(same.reason, 'no-change');
  assert.equal(same.diskChanged, false);
  assert.equal(same.localChanged, false);

  const edited = detectConflict({ base, disk: base, local: local('h2') });
  assert.equal(edited.status, 'none');
  assert.equal(edited.reason, 'disk-unchanged');
  assert.equal(edited.localChanged, true);
});

test('detectConflict: disk-only change and same-content are not conflicts', () => {
  const diskOnly = detectConflict({ base, disk: snap('h2', 200), local: local('h1') });
  assert.equal(diskOnly.status, 'none');
  assert.equal(diskOnly.reason, 'disk-only-change');
  assert.equal(diskOnly.diskChanged, true);
  assert.equal(diskOnly.localChanged, false);

  const sameContent = detectConflict({ base, disk: snap('h2', 200), local: local('h2') });
  assert.equal(sameContent.status, 'none');
  assert.equal(sameContent.reason, 'same-content');

  const touchOnly = detectConflict({ base, disk: snap('h1', 200), local: local('h1') });
  assert.equal(touchOnly.status, 'none');
  assert.equal(touchOnly.reason, 'same-content');
});

test('detectConflict: both changed differently is a conflict', () => {
  const result = detectConflict({ base, disk: snap('h2', 200), local: local('h3') });
  assert.deepEqual(result, {
    status: 'conflict',
    reason: 'diverged',
    diskChanged: true,
    localChanged: true,
  });
  assert.ok(Object.isFrozen(result));
  assert.throws(() => detectConflict({ base, disk: { hash: 'h2' }, local: local('h3') }), /modifiedAt/);
  assert.throws(() => detectConflict({ base, disk: null, local: local('h3') }), /disk/);
});

test('planRecovery maps each choice to a next action', () => {
  assert.deepEqual(planRecovery({ detection: conflictDetection, choice: 'keep-mine' }), {
    action: 'write-file',
    source: 'local',
    target: 'project-file',
    overwrite: true,
    conflict: true,
  });
  assert.deepEqual(planRecovery({ detection: conflictDetection, choice: 'use-disk' }), {
    action: 'load-file',
    source: 'disk',
    replaceBuffer: true,
    conflict: true,
  });
  assert.deepEqual(
    planRecovery({ detection: conflictDetection, choice: 'save-copy', copyPath: '/tmp/copy.monta' }),
    { action: 'write-file', source: 'local', target: 'copy', copyPath: '/tmp/copy.monta', overwrite: false, conflict: true },
  );
  assert.equal(planRecovery({ detection: { status: 'none' }, choice: 'keep-mine' }).conflict, false);
});

test('planRecovery rejects bad choice, missing copyPath and bad detection', () => {
  assert.deepEqual(CHOICES, ['keep-mine', 'use-disk', 'save-copy']);
  assert.throws(() => planRecovery({ detection: conflictDetection, choice: 'merge' }), /choice/);
  assert.throws(() => planRecovery({ detection: conflictDetection, choice: 'save-copy' }), /copyPath/);
  assert.throws(() => planRecovery({ detection: conflictDetection, choice: 'save-copy', copyPath: '   ' }), /copyPath/);
  assert.throws(() => planRecovery({ detection: { status: 'other' }, choice: 'use-disk' }), /status/);
  assert.throws(() => planRecovery({ detection: null, choice: 'use-disk' }), /detection/);
});

test('serializeState / deserializeState round-trip and reject invalid data', () => {
  const state = { base, disk: snap('h2', 200), local: local('h3') };
  const json = serializeState(state);
  assert.deepEqual(deserializeState(json), state);
  assert.throws(() => deserializeState('{bad'), /JSON/);
  assert.throws(() => deserializeState(123), /JSON string/);
  assert.throws(() => deserializeState(JSON.stringify({ version: 2, ...state })), /version/);
  assert.throws(() => deserializeState(JSON.stringify({ version: 1, ...state, disk: { hash: 'h2' } })), /modifiedAt/);
  assert.throws(() => deserializeState('[]'), /object/);
  assert.throws(() => serializeState({ ...state, local: local('') }), /hash/);
});

test('runOperation exposes the same operations for AI API / recipes', () => {
  assert.deepEqual(Object.keys(OPERATIONS), ['detect-conflict', 'plan-recovery', 'serialize-state', 'deserialize-state']);
  const input = { base, disk: snap('h2', 200), local: local('h3') };
  const direct = detectConflict(input);
  assert.deepEqual(runOperation('detect-conflict', input), direct);
  const plan = runOperation('plan-recovery', { detection: direct, choice: 'use-disk' });
  assert.equal(plan.action, 'load-file');
  const json = runOperation('serialize-state', input);
  assert.deepEqual(runOperation('deserialize-state', { json }), {
    base: createSnapshot(base), disk: createSnapshot(snap('h2', 200)), local: createLocalState(local('h3')),
  });
  assert.throws(() => runOperation('unknown', input), /unknown operation/);
  assert.throws(() => runOperation('toString', input), /unknown operation/);
  assert.throws(() => runOperation('deserialize-state', null), /payload/);
});
