import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHOICES, KINDS, PLATFORMS, MAC_ONLY, OPERATIONS, createBaseline, detectConflict,
  listChoices, planDecision, serializeState, deserializeState, runOperation, runInstruction,
} from '../src/modules/monta-project-save-conflict-ui-prep.mjs';

const baseline = { hash: 'h1', modifiedAt: 100 };
const modified = { hash: 'h2', modifiedAt: 200 };
const stateOf = (s) => ({ baseline: createBaseline(s.baseline), disk: s.disk, dirty: s.dirty ?? false });

test('constants and platform boundary are exposed', () => {
  assert.deepEqual(CHOICES, ['overwrite', 'save-copy', 'reload']);
  assert.deepEqual(KINDS, ['same', 'external-modified', 'external-deleted']);
  assert.deepEqual(Object.keys(PLATFORMS), ['darwin', 'linux', 'win32']);
  assert.ok(MAC_ONLY.length > 0 && Object.isFrozen(CHOICES) && Object.isFrozen(PLATFORMS.darwin));
});

test('createBaseline validates and freezes', () => {
  const b = createBaseline(baseline);
  assert.deepEqual(b, baseline);
  assert.ok(Object.isFrozen(b));
  assert.throws(() => createBaseline(null), /baseline/);
  assert.throws(() => createBaseline({ hash: '  ', modifiedAt: 1 }), /hash/);
  for (const bad of [-1, NaN, '1']) assert.throws(() => createBaseline({ hash: 'h', modifiedAt: bad }), /modifiedAt/);
});

test('detectConflict classifies same / external-modified / external-deleted', () => {
  const same = detectConflict({ baseline, disk: baseline });
  assert.equal(same.kind, 'same');
  assert.equal(same.conflict, false);
  assert.equal(same.dirty || same.timestampChanged, false);
  assert.ok(Object.isFrozen(same));
  const touched = detectConflict({ baseline, disk: { hash: 'h1', modifiedAt: 999 }, dirty: true });
  assert.equal(touched.kind, 'same');
  assert.equal(touched.timestampChanged, true);
  assert.equal(touched.dirty, true);
  const mod = detectConflict({ baseline, disk: modified, dirty: true });
  assert.deepEqual(mod, {
    kind: 'external-modified', conflict: true, dirty: true, timestampChanged: false,
    baselineHash: 'h1', diskHash: 'h2',
  });
  const del = detectConflict({ baseline, disk: null, dirty: true });
  assert.equal(del.kind, 'external-deleted');
  assert.ok(del.conflict && del.diskHash === null);
  assert.throws(() => detectConflict(null), /input/);
  assert.throws(() => detectConflict({ baseline, disk: undefined }), /disk/);
  assert.throws(() => detectConflict({ baseline, disk: { hash: 'h2' } }), /modifiedAt/);
  assert.throws(() => detectConflict({ baseline, disk: modified, dirty: 'yes' }), /dirty/);
});

test('listChoices excludes reload when the file was externally deleted', () => {
  assert.deepEqual(listChoices('same'), ['overwrite', 'save-copy', 'reload']);
  assert.deepEqual(listChoices('external-modified'), ['overwrite', 'save-copy', 'reload']);
  assert.deepEqual(listChoices('external-deleted'), ['overwrite', 'save-copy']);
  for (const bad of ['unknown', undefined]) assert.throws(() => listChoices(bad), /kind/);
});

test('planDecision recommends by kind and dirty state', () => {
  assert.equal(planDecision({ baseline, disk: baseline }).recommended, 'reload');
  assert.equal(planDecision({ baseline, disk: baseline, dirty: true }).recommended, 'overwrite');
  assert.equal(planDecision({ baseline, disk: modified }).recommended, 'reload');
  assert.equal(planDecision({ baseline, disk: modified, dirty: true, projectPath: '/p.monta' }).recommended, 'save-copy');
  assert.equal(planDecision({ baseline, disk: null }).recommended, 'overwrite');
  assert.equal(planDecision({ baseline, disk: null, dirty: true }).recommended, 'overwrite');
  for (const input of [
    { baseline, disk: baseline }, { baseline, disk: modified, dirty: true, projectPath: '/p.monta' },
    { baseline, disk: null },
  ]) {
    const d = planDecision(input);
    assert.equal(d.choice, d.recommended);
    assert.ok(d.availableChoices.includes(d.recommended));
  }
});

test('planDecision maps each valid choice to an action', () => {
  const over = planDecision({ baseline, disk: modified, dirty: true, choice: 'overwrite' });
  assert.equal(over.action, 'write-file');
  assert.ok(over.target === 'project-file' && over.overwrite === true);
  const reload = planDecision({ baseline, disk: modified, dirty: true, choice: 'reload' });
  assert.equal(reload.action, 'load-file');
  assert.ok(reload.replaceBuffer && reload.discardLocal);
  const copy = planDecision({ baseline, disk: modified, dirty: true, choice: 'save-copy', copyPath: '/tmp/p copy.monta' });
  assert.equal(copy.action, 'write-file');
  assert.equal(copy.target, 'copy');
  assert.equal(copy.overwrite, false);
  assert.equal(copy.copyPath, '/tmp/p copy.monta');
  assert.equal(copy.platform, 'darwin');
  const derived = planDecision({ baseline, disk: modified, dirty: true, choice: 'save-copy', projectPath: '/work/demo.monta' });
  assert.equal(derived.copyPath, '/work/demo copy.monta');
  const win = planDecision({ baseline, disk: modified, dirty: true, choice: 'save-copy', projectPath: 'C:\\work\\demo.monta', platform: 'win32' });
  assert.equal(win.copyPath, 'C:\\work\\demo copy.monta');
  const bare = planDecision({ baseline, disk: modified, dirty: true, choice: 'save-copy', projectPath: '/work/demo' });
  assert.equal(bare.copyPath, '/work/demo copy');
});

test('planDecision rejects invalid choices, paths and platforms', () => {
  assert.throws(() => planDecision({ baseline, disk: modified, choice: 'merge' }), /choice/);
  assert.throws(() => planDecision({ baseline, disk: null, choice: 'reload' }), /not valid/);
  assert.throws(() => planDecision({ baseline, disk: modified, choice: 'save-copy' }), /copyPath or projectPath/);
  assert.throws(() => planDecision({ baseline, disk: modified, choice: 'save-copy', copyPath: '  ' }), /copyPath/);
  assert.throws(() => planDecision({ baseline, disk: modified, choice: 'save-copy', copyPath: 'x', platform: 'amiga' }), /platform/);
  assert.throws(() => planDecision(null), /input/);
});

test('serializeState / deserializeState round-trip and reject invalid data', () => {
  const state = { baseline, disk: modified, dirty: true };
  assert.deepEqual(deserializeState(serializeState(state)), state);
  const deleted = { baseline, disk: null, dirty: false };
  assert.deepEqual(deserializeState(serializeState(deleted)), deleted);
  assert.throws(() => deserializeState('{bad'), /JSON/);
  assert.throws(() => deserializeState(42), /string/);
  assert.throws(() => deserializeState('[]'), /payload/);
  assert.throws(() => deserializeState(JSON.stringify({ version: 2, ...state })), /payload/);
  assert.throws(() => deserializeState(JSON.stringify({ version: 1, baseline, disk: { hash: 'h' }, dirty: false })), /modifiedAt/);
  assert.throws(() => serializeState({ baseline, disk: modified, dirty: 1 }), /dirty/);
  assert.throws(() => serializeState(null), /state/);
});

test('runOperation / runInstruction drive the same operations', () => {
  assert.deepEqual(Object.keys(OPERATIONS), [
    'detect-conflict', 'list-choices', 'plan-decision', 'serialize-state', 'deserialize-state',
  ]);
  const input = { baseline, disk: modified, dirty: true };
  assert.deepEqual(runOperation('detect-conflict', input), detectConflict(input));
  assert.deepEqual(runOperation('list-choices', { kind: 'external-deleted' }), ['overwrite', 'save-copy']);
  assert.equal(runOperation('plan-decision', { ...input, choice: 'reload' }).action, 'load-file');
  const json = runOperation('serialize-state', input);
  assert.deepEqual(runOperation('deserialize-state', { json }), stateOf(input));
  const viaRecipe = runInstruction(JSON.stringify({ op: 'plan-decision', payload: { ...input, choice: 'overwrite' } }));
  assert.equal(viaRecipe.action, 'write-file');
  assert.throws(() => runOperation('unknown', input), /unknown operation/);
  assert.throws(() => runOperation('toString', input), /unknown operation/);
  assert.throws(() => runOperation('detect-conflict', null), /payload/);
  assert.throws(() => runInstruction('{bad'), /JSON/);
  assert.throws(() => runInstruction('[]'), /instruction/);
  assert.throws(() => runInstruction(123), /string/);
});
