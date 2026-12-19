import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HISTORY_VERSION,
  DEFAULT_LIMIT,
  DEFAULT_KIND,
  SUGGESTED_KINDS,
  PLAN_ACTIONS,
  ROW_STATUS,
  PLAN_ERRORS,
  createHistoryState,
  pushCommand,
  undo,
  redo,
  setLimit,
  canUndo,
  canRedo,
  getCurrentEntry,
  getEntry,
  getGroupEntries,
  planTo,
  planUndo,
  planRedo,
  applyPlan,
  moveTo,
  undoMany,
  redoMany,
  buildPanelView,
  serializeHistory,
  deserializeHistory,
  validateHistoryState,
} from '../src/modules/history-panel.mjs';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function cmd(label, extra = {}) {
  return { label, at: 1000, ...extra };
}

function pushAll(state, commands, options) {
  let current = state;
  const results = [];
  for (const command of commands) {
    const result = pushCommand(current, command, options);
    current = result.state;
    results.push(result);
  }
  return { state: current, results };
}

function threeCommands(options) {
  return pushAll(createHistoryState(options), [
    cmd('클립 자르기', { kind: 'trim' }),
    cmd('클립 이동', { kind: 'move' }),
    cmd('클립 삭제', { kind: 'delete' }),
  ]);
}

// ---------------------------------------------------------------------------
// createHistoryState
// ---------------------------------------------------------------------------

test('createHistoryState: 기본값으로 빈 상태를 만든다', () => {
  const state = createHistoryState();
  assert.equal(state.version, HISTORY_VERSION);
  assert.deepEqual(state.entries, []);
  assert.equal(state.pointer, 0);
  assert.equal(state.limit, DEFAULT_LIMIT);
  assert.equal(state.evictGroups, false);
  assert.equal(state.nextSeq, 1);
  assert.equal(Object.isFrozen(state), true);
  assert.equal(Object.isFrozen(state.entries), true);
});

test('createHistoryState: limit/evictGroups 옵션을 반영한다', () => {
  const state = createHistoryState({ limit: 5, evictGroups: true });
  assert.equal(state.limit, 5);
  assert.equal(state.evictGroups, true);
});

test('createHistoryState: 잘못된 옵션은 TypeError를 던진다', () => {
  for (const limit of [0, -1, 1.5, '5', null, NaN]) {
    assert.throws(() => createHistoryState({ limit }), TypeError);
  }
  assert.throws(() => createHistoryState({ evictGroups: 'yes' }), TypeError);
  assert.throws(() => createHistoryState(null), TypeError);
  assert.throws(() => createHistoryState([]), TypeError);
});

// ---------------------------------------------------------------------------
// pushCommand
// ---------------------------------------------------------------------------

test('pushCommand: 명령을 추가하고 필드를 정규화한다', () => {
  const state = createHistoryState();
  const result = pushCommand(state, { label: '  클립 자르기  ', at: 1234 });
  assert.equal(result.changed, true);
  assert.equal(result.fromPointer, 0);
  assert.equal(result.pointer, 1);
  assert.equal(result.entry.id, 'h1');
  assert.equal(result.entry.seq, 1);
  assert.equal(result.entry.label, '클립 자르기');
  assert.equal(result.entry.kind, DEFAULT_KIND);
  assert.equal(result.entry.at, 1234);
  assert.equal(result.entry.groupId, null);
  assert.equal(result.entry.groupLabel, null);
  assert.equal(result.entry.meta, null);
  assert.equal(Object.isFrozen(result.entry), true);
  assert.equal(Object.isFrozen(result.state), true);
  assert.equal(result.state.pointer, 1);
  assert.equal(result.state.nextSeq, 2);
  assert.equal(result.state.entries.length, 1);
  assert.deepEqual(result.discarded, []);
  assert.deepEqual(result.evicted, []);
});

test('pushCommand: 자동 id와 seq가 단조 증가한다', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('a'),
    cmd('b', { id: 'custom' }),
    cmd('c'),
  ]);
  assert.deepEqual(state.entries.map((e) => e.id), ['h1', 'custom', 'h3']);
  assert.deepEqual(state.entries.map((e) => e.seq), [1, 2, 3]);
  assert.equal(state.nextSeq, 4);
});

test('pushCommand: 사용자 지정 id 중복은 TypeError를 던진다', () => {
  const { state } = pushAll(createHistoryState(), [cmd('a', { id: 'x' })]);
  assert.throws(() => pushCommand(state, cmd('b', { id: 'x' })), TypeError);
});

test('pushCommand: 자동 id가 기존 사용자 지정 id와 충돌하지 않는다', () => {
  const { state } = pushAll(createHistoryState(), [cmd('a', { id: 'h2' })]);
  const result = pushCommand(state, cmd('b'));
  assert.notEqual(result.entry.id, 'h2');
  assert.equal(new Set(result.state.entries.map((e) => e.id)).size, 2);
});

test('pushCommand: 잘못된 명령 입력은 TypeError를 던진다', () => {
  const state = createHistoryState();
  assert.throws(() => pushCommand(state, null), TypeError);
  assert.throws(() => pushCommand(state, 'label'), TypeError);
  assert.throws(() => pushCommand(state, {}), TypeError);
  assert.throws(() => pushCommand(state, { label: '   ', at: 1 }), TypeError);
  assert.throws(() => pushCommand(state, { label: 'a', kind: '  ', at: 1 }), TypeError);
  assert.throws(() => pushCommand(state, { label: 'a', kind: 5, at: 1 }), TypeError);
  assert.throws(() => pushCommand(state, { label: 'a', at: NaN }), TypeError);
  assert.throws(() => pushCommand(state, { label: 'a', at: Infinity }), TypeError);
  assert.throws(() => pushCommand(state, { label: 'a', at: '1000' }), TypeError);
  assert.throws(() => pushCommand(state, { label: 'a', at: 1, id: '' }), TypeError);
  assert.throws(() => pushCommand(state, { label: 'a', at: 1, groupId: '' }), TypeError);
  assert.throws(() => pushCommand(state, { label: 'a', at: 1, groupLabel: '  ' }), TypeError);
  assert.throws(() => pushCommand(state, { label: 'a', at: 1, meta: () => {} }), TypeError);
  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => pushCommand(state, { label: 'a', at: 1, meta: cyclic }), TypeError);
});

test('pushCommand: meta는 JSON 복제되어 원본과 분리된다', () => {
  const meta = { clipIds: ['c1', 'c2'], nested: { depth: 1 } };
  const { state } = pushAll(createHistoryState(), [cmd('a', { meta })]);
  meta.clipIds.push('c3');
  meta.nested.depth = 99;
  assert.deepEqual(state.entries[0].meta, { clipIds: ['c1', 'c2'], nested: { depth: 1 } });
  assert.equal(Object.isFrozen(state.entries[0].meta), true);
  assert.equal(Object.isFrozen(state.entries[0].meta.nested), true);
});

test('pushCommand: at 누락 시 options.now, 없으면 현재 시각을 쓴다', () => {
  const fixed = pushCommand(createHistoryState(), { label: 'a' }, { now: 4242 });
  assert.equal(fixed.entry.at, 4242);
  const before = Date.now();
  const live = pushCommand(createHistoryState(), { label: 'a' });
  assert.equal(Number.isFinite(live.entry.at), true);
  assert.ok(live.entry.at >= before);
});

test('pushCommand: 새 명령은 redo 가지를 절단한다', () => {
  const { state: s3 } = threeCommands();
  const s1 = undo(undo(s3).state).state; // pointer 1
  assert.equal(s1.pointer, 1);
  const result = pushCommand(s1, cmd('새 작업', { kind: 'edit' }));
  assert.deepEqual(result.discarded.map((e) => e.label), ['클립 이동', '클립 삭제']);
  assert.deepEqual(result.state.entries.map((e) => e.label), ['클립 자르기', '새 작업']);
  assert.equal(result.state.pointer, 2);
  assert.equal(result.state.nextSeq, 5);
  assert.equal(result.entry.id, 'h4');
});

test('pushCommand: pointer 0에서 새 명령은 전체 redo 가지를 절단한다', () => {
  const { state } = threeCommands();
  const s0 = undo(undo(undo(state).state).state).state;
  assert.equal(s0.pointer, 0);
  const result = pushCommand(s0, cmd('처음부터 다시'));
  assert.equal(result.discarded.length, 3);
  assert.deepEqual(result.state.entries.map((e) => e.label), ['처음부터 다시']);
  assert.equal(result.state.pointer, 1);
});

test('pushCommand: redo 가지가 없으면 discarded가 비어 있다', () => {
  const { state } = threeCommands();
  const result = pushCommand(state, cmd('이어서'));
  assert.deepEqual(result.discarded, []);
  assert.equal(result.state.entries.length, 4);
});

test('pushCommand: 상한 초과 시 기본 정책은 오래된 항목 1개씩 정리한다', () => {
  const { state } = pushAll(createHistoryState({ limit: 3 }), [
    cmd('a'),
    cmd('b'),
    cmd('c'),
    cmd('d'),
  ]);
  assert.deepEqual(state.entries.map((e) => e.label), ['b', 'c', 'd']);
  assert.equal(state.pointer, 3);
  assert.equal(state.entries.length, 3);

  const lastPush = pushCommand(
    pushAll(createHistoryState({ limit: 3 }), [cmd('a'), cmd('b'), cmd('c')]).state,
    cmd('d'),
  );
  assert.deepEqual(lastPush.evicted.map((e) => e.label), ['a']);
  assert.equal(lastPush.pointer, 3);
});

test('pushCommand: evictGroups=true면 연속된 묶음 단위로 정리한다', () => {
  const state = pushAll(createHistoryState({ limit: 3, evictGroups: true }), [
    cmd('g1-a', { groupId: 'g1', groupLabel: '묶음1' }),
    cmd('g1-b', { groupId: 'g1', groupLabel: '묶음1' }),
    cmd('c'),
  ]).state;
  const result = pushCommand(state, cmd('d'));
  assert.deepEqual(result.evicted.map((e) => e.label), ['g1-a', 'g1-b']);
  assert.deepEqual(result.state.entries.map((e) => e.label), ['c', 'd']);
  assert.equal(result.state.pointer, 2);
  assert.equal(result.state.entries.length <= 3, true);
});

test('pushCommand: evictGroups=false면 묶음 일부만 정리될 수 있다', () => {
  const state = pushAll(createHistoryState({ limit: 3, evictGroups: false }), [
    cmd('g1-a', { groupId: 'g1' }),
    cmd('g1-b', { groupId: 'g1' }),
    cmd('c'),
  ]).state;
  const result = pushCommand(state, cmd('d'));
  assert.deepEqual(result.evicted.map((e) => e.label), ['g1-a']);
  assert.deepEqual(result.state.entries.map((e) => e.label), ['g1-b', 'c', 'd']);
  assert.equal(result.state.pointer, 3);
});

test('pushCommand: 입력 상태를 변경하지 않는다', () => {
  const { state } = threeCommands();
  const snapshot = JSON.parse(JSON.stringify(state));
  pushCommand(state, cmd('x'));
  undo(state);
  redo(state);
  assert.deepEqual(JSON.parse(JSON.stringify(state)), snapshot);
  assert.equal(state.pointer, 3);
  assert.equal(state.entries.length, 3);
});

// ---------------------------------------------------------------------------
// undo / redo / setLimit
// ---------------------------------------------------------------------------

test('undo: 포인터를 뒤로 이동하고 항목을 반환한다', () => {
  const { state } = threeCommands();
  const result = undo(state);
  assert.equal(result.changed, true);
  assert.equal(result.fromPointer, 3);
  assert.equal(result.pointer, 2);
  assert.equal(result.index, 2);
  assert.equal(result.entry.label, '클립 삭제');
  assert.equal(result.state.pointer, 2);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.state), true);
});

test('undo: pointer 0에서는 changed=false로 같은 상태를 반환한다', () => {
  const state = createHistoryState();
  const result = undo(state);
  assert.equal(result.changed, false);
  assert.equal(result.entry, null);
  assert.equal(result.state, state);
  assert.equal(result.pointer, 0);
});

test('redo: 포인터를 앞으로 이동하고 항목을 반환한다', () => {
  const { state } = threeCommands();
  const s2 = undo(state).state;
  const result = redo(s2);
  assert.equal(result.changed, true);
  assert.equal(result.fromPointer, 2);
  assert.equal(result.pointer, 3);
  assert.equal(result.entry.label, '클립 삭제');
  assert.equal(result.state.pointer, 3);
});

test('redo: 끝에서는 changed=false로 같은 상태를 반환한다', () => {
  const { state } = threeCommands();
  const result = redo(state);
  assert.equal(result.changed, false);
  assert.equal(result.entry, null);
  assert.equal(result.state, state);
  assert.equal(result.pointer, 3);
});

test('undo/redo: 반복 이동이 일관성을 유지한다', () => {
  const { state } = threeCommands();
  let current = state;
  current = undo(current).state;
  current = undo(current).state;
  current = undo(current).state;
  assert.equal(current.pointer, 0);
  assert.equal(canUndo(current), false);
  assert.equal(canRedo(current), true);
  current = redo(current).state;
  current = redo(current).state;
  current = redo(current).state;
  assert.equal(current.pointer, 3);
  assert.equal(canRedo(current), false);
  assert.equal(canUndo(current), true);
  assert.equal(getCurrentEntry(current).label, '클립 삭제');
});

test('getCurrentEntry / getEntry / getGroupEntries / canUndo / canRedo', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('a', { groupId: 'g1', groupLabel: '묶음' }),
    cmd('b', { groupId: 'g1', groupLabel: '묶음' }),
    cmd('c'),
  ]);
  assert.equal(getCurrentEntry(state).label, 'c');
  assert.equal(getCurrentEntry(createHistoryState()), null);
  assert.equal(getEntry(state, 'h1').label, 'a');
  assert.equal(getEntry(state, 'missing'), null);
  assert.deepEqual(getGroupEntries(state, 'g1').map((e) => e.label), ['a', 'b']);
  assert.deepEqual(getGroupEntries(state, 'nope'), []);
  assert.equal(canUndo(state), true);
  assert.equal(canRedo(state), false);
});

test('setLimit: 줄이면 즉시 오래된 항목을 정리한다', () => {
  const { state } = threeCommands();
  const result = setLimit(state, 2);
  assert.equal(result.changed, true);
  assert.deepEqual(result.evicted.map((e) => e.label), ['클립 자르기']);
  assert.deepEqual(result.state.entries.map((e) => e.label), ['클립 이동', '클립 삭제']);
  assert.equal(result.state.limit, 2);
  assert.equal(result.state.pointer, 2);
});

test('setLimit: 늘리면 항목은 유지되고 limit만 바뀐다', () => {
  const { state } = threeCommands();
  const result = setLimit(state, 10);
  assert.equal(result.changed, true);
  assert.deepEqual(result.evicted, []);
  assert.equal(result.state.entries.length, 3);
  assert.equal(result.state.limit, 10);
  assert.equal(result.state.pointer, 3);
});

test('setLimit: 같은 값이면 changed=false', () => {
  const state = createHistoryState({ limit: 7 });
  const result = setLimit(state, 7);
  assert.equal(result.changed, false);
  assert.equal(result.state, state);
  assert.deepEqual(result.evicted, []);
});

test('setLimit: 잘못된 값은 TypeError를 던진다', () => {
  const state = createHistoryState();
  for (const limit of [0, -3, 2.5, '3', null]) {
    assert.throws(() => setLimit(state, limit), TypeError);
  }
});

test('setLimit: evictGroups=true면 묶음 단위로 정리한다', () => {
  const state = pushAll(createHistoryState({ limit: 10, evictGroups: true }), [
    cmd('g1-a', { groupId: 'g1' }),
    cmd('g1-b', { groupId: 'g1' }),
    cmd('c'),
  ]).state;
  const result = setLimit(state, 2);
  assert.deepEqual(result.evicted.map((e) => e.label), ['g1-a', 'g1-b']);
  assert.deepEqual(result.state.entries.map((e) => e.label), ['c']);
  assert.equal(result.state.pointer, 1);
});

// ---------------------------------------------------------------------------
// planTo / planUndo / planRedo / applyPlan / moveTo
// ---------------------------------------------------------------------------

test('planTo: 이전 항목 클릭 시 역방향 다단계 undo 계획을 만든다', () => {
  const { state } = threeCommands();
  const plan = planTo(state, 'h1');
  assert.equal(plan.ok, true);
  assert.equal(plan.error, null);
  assert.equal(plan.direction, PLAN_ACTIONS.UNDO);
  assert.equal(plan.fromPointer, 3);
  assert.equal(plan.toPointer, 1);
  assert.equal(plan.targetPointer, 1);
  assert.equal(plan.targetEntryId, 'h1');
  assert.equal(plan.count, 2);
  assert.equal(plan.changed, true);
  assert.deepEqual(plan.steps.map((s) => s.action), ['undo', 'undo']);
  assert.deepEqual(plan.steps.map((s) => s.entryId), ['h3', 'h2']);
  assert.deepEqual(plan.steps.map((s) => [s.fromPointer, s.toPointer]), [[3, 2], [2, 1]]);
  assert.deepEqual(plan.steps.map((s) => s.index), [2, 1]);
  assert.equal(Object.isFrozen(plan), true);
  assert.equal(Object.isFrozen(plan.steps), true);
  assert.equal(Object.isFrozen(plan.steps[0]), true);
});

test('planTo: 이후 항목 클릭 시 정방향 다단계 redo 계획을 만든다', () => {
  const { state } = threeCommands();
  const s1 = undo(undo(state).state).state;
  const plan = planTo(s1, { id: 'h3' });
  assert.equal(plan.ok, true);
  assert.equal(plan.direction, PLAN_ACTIONS.REDO);
  assert.equal(plan.fromPointer, 1);
  assert.equal(plan.toPointer, 3);
  assert.deepEqual(plan.steps.map((s) => s.action), ['redo', 'redo']);
  assert.deepEqual(plan.steps.map((s) => s.entryId), ['h2', 'h3']);
  assert.deepEqual(plan.steps.map((s) => [s.fromPointer, s.toPointer]), [[1, 2], [2, 3]]);
  assert.deepEqual(plan.steps.map((s) => s.index), [1, 2]);
});

test('planTo: 현재 위치와 같은 지점이면 빈 계획이다', () => {
  const { state } = threeCommands();
  const plan = planTo(state, 'h3');
  assert.equal(plan.ok, true);
  assert.equal(plan.direction, 'none');
  assert.equal(plan.changed, false);
  assert.equal(plan.count, 0);
  assert.deepEqual(plan.steps, []);
  assert.equal(plan.toPointer, 3);
});

test('planTo: { pointer: 0 }으로 전체 undo 계획을 만든다', () => {
  const { state } = threeCommands();
  const plan = planTo(state, { pointer: 0 });
  assert.equal(plan.ok, true);
  assert.equal(plan.toPointer, 0);
  assert.deepEqual(plan.steps.map((s) => s.entryId), ['h3', 'h2', 'h1']);
  assert.equal(plan.count, 3);
});

test('planTo: { pointer } 경계와 { index } / before 옵션을 지원한다', () => {
  const { state } = threeCommands();
  assert.equal(planTo(state, { pointer: 2 }).toPointer, 2);
  assert.equal(planTo(state, { index: 1 }).toPointer, 2);
  assert.equal(planTo(state, { index: 1 }, { position: 'before' }).toPointer, 1);
  assert.equal(planTo(state, { index: 1 }, { before: true }).toPointer, 1);
  assert.equal(planTo(state, { id: 'h2' }, { before: true }).toPointer, 1);
  assert.equal(planTo(state, 'h2', { position: 'before' }).toPointer, 1);
  assert.equal(planTo(state, 'h2', { position: 'after' }).toPointer, 2);
});

test('planTo: 그룹 클릭은 묶음 전체를 적용/해제하는 경계로 계획한다', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('g1-a', { groupId: 'g1', groupLabel: '묶음' }),
    cmd('g1-b', { groupId: 'g1', groupLabel: '묶음' }),
    cmd('c'),
  ]);
  const fromStart = planTo(createHistoryState(), { groupId: 'g1' });
  assert.equal(fromStart.ok, false);
  assert.equal(fromStart.error, PLAN_ERRORS.GROUP_NOT_FOUND);

  const s0 = undo(undo(undo(state).state).state).state;
  const forward = planTo(s0, { groupId: 'g1' });
  assert.equal(forward.ok, true);
  assert.equal(forward.toPointer, 2);
  assert.equal(forward.groupId, 'g1');
  assert.deepEqual(forward.steps.map((s) => s.entryId), ['h1', 'h2']);

  const backward = planTo(state, { groupId: 'g1' });
  assert.equal(backward.toPointer, 2);
  assert.deepEqual(backward.steps.map((s) => s.entryId), ['h3']);

  const before = planTo(state, { groupId: 'g1' }, { position: 'before' });
  assert.equal(before.toPointer, 0);
  assert.equal(before.count, 3);
});

test('planTo: 없는 대상/잘못된 대상은 ok=false 계획을 반환한다', () => {
  const { state } = threeCommands();

  const unknown = planTo(state, 'missing');
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error, PLAN_ERRORS.UNKNOWN_ENTRY);
  assert.deepEqual(unknown.steps, []);
  assert.equal(unknown.changed, false);
  assert.equal(unknown.targetPointer, null);
  assert.equal(unknown.fromPointer, 3);
  assert.equal(unknown.toPointer, 3);

  const unknownObj = planTo(state, { id: 'missing' });
  assert.equal(unknownObj.error, PLAN_ERRORS.UNKNOWN_ENTRY);
  assert.equal(unknownObj.targetEntryId, 'missing');

  const badIndex = planTo(state, { index: 9 });
  assert.equal(badIndex.error, PLAN_ERRORS.INDEX_OUT_OF_RANGE);
  const badPointer = planTo(state, { pointer: 9 });
  assert.equal(badPointer.error, PLAN_ERRORS.INDEX_OUT_OF_RANGE);
  const negPointer = planTo(state, { pointer: -1 });
  assert.equal(negPointer.error, PLAN_ERRORS.INDEX_OUT_OF_RANGE);
  const noGroup = planTo(state, { groupId: 'g-none' });
  assert.equal(noGroup.error, PLAN_ERRORS.GROUP_NOT_FOUND);

  for (const target of [null, undefined, true, {}, [], { groupId: null }]) {
    const plan = planTo(state, target);
    assert.equal(plan.ok, false);
    assert.equal(plan.error, PLAN_ERRORS.INVALID_TARGET);
  }
  assert.equal(planTo(state, 'h1', { position: 'middle' }).error, PLAN_ERRORS.INVALID_TARGET);
  assert.equal(planTo(state, 'h1', { before: 'yes' }).error, PLAN_ERRORS.INVALID_TARGET);
});

test('planUndo: 요청 개수만큼 계획하고 부족하면 클램프한다', () => {
  const { state } = threeCommands();
  const plan = planUndo(state, 2);
  assert.equal(plan.ok, true);
  assert.equal(plan.toPointer, 1);
  assert.equal(plan.count, 2);
  assert.equal(plan.clamped, false);
  assert.equal(plan.requested, 2);

  const clamped = planUndo(state, 10);
  assert.equal(clamped.toPointer, 0);
  assert.equal(clamped.count, 3);
  assert.equal(clamped.clamped, true);
  assert.equal(clamped.requested, 10);

  const zero = planUndo(state, 0);
  assert.equal(zero.ok, true);
  assert.equal(zero.direction, 'none');
  assert.equal(zero.changed, false);
  assert.equal(zero.clamped, false);
});

test('planUndo: 잘못된 개수는 INVALID_COUNT', () => {
  const { state } = threeCommands();
  for (const count of [-1, 1.5, '2', NaN]) {
    const plan = planUndo(state, count);
    assert.equal(plan.ok, false);
    assert.equal(plan.error, PLAN_ERRORS.INVALID_COUNT);
  }
});

test('planRedo: 요청 개수만큼 계획하고 부족하면 클램프한다', () => {
  const { state } = threeCommands();
  const s1 = undo(undo(state).state).state;
  const plan = planRedo(s1, 2);
  assert.equal(plan.ok, true);
  assert.equal(plan.toPointer, 3);
  assert.equal(plan.count, 2);
  assert.equal(plan.clamped, false);
  assert.deepEqual(plan.steps.map((s) => s.action), ['redo', 'redo']);

  const clamped = planRedo(s1, 5);
  assert.equal(clamped.toPointer, 3);
  assert.equal(clamped.count, 2);
  assert.equal(clamped.clamped, true);
  assert.equal(clamped.requested, 5);

  const zero = planRedo(state, 0);
  assert.equal(zero.ok, true);
  assert.equal(zero.direction, 'none');
  assert.equal(zero.changed, false);
});

test('planRedo: 잘못된 개수는 INVALID_COUNT', () => {
  const { state } = threeCommands();
  const s1 = undo(state).state;
  assert.equal(planRedo(s1, -1).error, PLAN_ERRORS.INVALID_COUNT);
  assert.equal(planRedo(s1, 0.5).error, PLAN_ERRORS.INVALID_COUNT);
});

test('applyPlan: 계획대로 포인터를 이동한다', () => {
  const { state } = threeCommands();
  const plan = planTo(state, 'h1');
  const applied = applyPlan(state, plan);
  assert.equal(applied.changed, true);
  assert.equal(applied.error, null);
  assert.equal(applied.state.pointer, 1);
  assert.equal(Object.isFrozen(applied), true);

  const redoPlan = planTo(applied.state, 'h3');
  const redone = applyPlan(applied.state, redoPlan);
  assert.equal(redone.changed, true);
  assert.equal(redone.state.pointer, 3);
});

test('applyPlan: 빈 계획은 changed=false, error=null', () => {
  const { state } = threeCommands();
  const plan = planTo(state, 'h3');
  const applied = applyPlan(state, plan);
  assert.equal(applied.changed, false);
  assert.equal(applied.error, null);
  assert.equal(applied.state, state);
});

test('applyPlan: 상태가 바뀐 뒤의 계획은 STALE_PLAN', () => {
  const { state } = threeCommands();
  const plan = planTo(state, 'h1');
  const changedState = undo(state).state; // pointer 2, plan.fromPointer 3
  const applied = applyPlan(changedState, plan);
  assert.equal(applied.changed, false);
  assert.equal(applied.error, 'STALE_PLAN');
  assert.equal(applied.state, changedState);
});

test('applyPlan: 같은 계획을 두 번 적용하면 두 번째는 STALE_PLAN', () => {
  const { state } = threeCommands();
  const plan = planTo(state, 'h1');
  const once = applyPlan(state, plan);
  const twice = applyPlan(once.state, plan);
  assert.equal(twice.changed, false);
  assert.equal(twice.error, 'STALE_PLAN');
  assert.equal(twice.state.pointer, 1);
});

test('applyPlan: 잘못되거나 변조된 계획은 INVALID_PLAN/STALE_PLAN', () => {
  const { state } = threeCommands();
  assert.equal(applyPlan(state, null).error, 'INVALID_PLAN');
  assert.equal(applyPlan(state, { ok: false }).error, 'INVALID_PLAN');

  const plan = planTo(state, 'h1');
  const tamperedId = {
    ...plan,
    steps: plan.steps.map((step, i) =>
      i === 0 ? { ...step, entryId: 'wrong' } : step,
    ),
  };
  assert.equal(applyPlan(state, tamperedId).error, 'STALE_PLAN');

  const tamperedChain = {
    ...plan,
    steps: plan.steps.map((step, i) =>
      i === 0 ? { ...step, toPointer: 0 } : step,
    ),
  };
  assert.equal(applyPlan(state, tamperedChain).error, 'INVALID_PLAN');

  const badAction = {
    ...plan,
    steps: plan.steps.map((step, i) =>
      i === 0 ? { ...step, action: 'jump' } : step,
    ),
  };
  assert.equal(applyPlan(state, badAction).error, 'INVALID_PLAN');

  const badTo = { ...plan, toPointer: 99 };
  assert.equal(applyPlan(state, badTo).error, 'INVALID_PLAN');
});

test('moveTo: 대상으로 바로 이동하고 실패 시 상태를 유지한다', () => {
  const { state } = threeCommands();
  const moved = moveTo(state, { id: 'h1' });
  assert.equal(moved.changed, true);
  assert.equal(moved.error, null);
  assert.equal(moved.state.pointer, 1);
  assert.equal(moved.plan.ok, true);

  const failed = moveTo(state, 'missing');
  assert.equal(failed.changed, false);
  assert.equal(failed.error, PLAN_ERRORS.UNKNOWN_ENTRY);
  assert.equal(failed.state, state);
  assert.equal(failed.plan.ok, false);
});

test('undoMany / redoMany: 여러 단계를 계획하고 적용한다', () => {
  const { state } = threeCommands();
  const undone = undoMany(state, 2);
  assert.equal(undone.changed, true);
  assert.equal(undone.error, null);
  assert.equal(undone.state.pointer, 1);
  assert.deepEqual(undone.steps.map((s) => s.entryId), ['h3', 'h2']);

  const redone = redoMany(undone.state, 2);
  assert.equal(redone.changed, true);
  assert.equal(redone.state.pointer, 3);
  assert.deepEqual(redone.steps.map((s) => s.entryId), ['h2', 'h3']);

  const clamped = undoMany(state, 99);
  assert.equal(clamped.state.pointer, 0);
  assert.equal(clamped.plan.clamped, true);

  const invalid = undoMany(state, -1);
  assert.equal(invalid.changed, false);
  assert.equal(invalid.error, PLAN_ERRORS.INVALID_COUNT);
});

// ---------------------------------------------------------------------------
// buildPanelView
// ---------------------------------------------------------------------------

test('buildPanelView: 빈 상태는 행이 없고 undo/redo 불가', () => {
  const view = buildPanelView(createHistoryState());
  assert.deepEqual(view.rows, []);
  assert.equal(view.pointer, 0);
  assert.equal(view.total, 0);
  assert.equal(view.currentIndex, -1);
  assert.equal(view.currentEntryId, null);
  assert.equal(view.canUndo, false);
  assert.equal(view.canRedo, false);
  assert.equal(view.undoCount, 0);
  assert.equal(view.redoCount, 0);
  assert.equal(Object.isFrozen(view), true);
  assert.equal(Object.isFrozen(view.rows), true);
});

test('buildPanelView: 적용/현재/취소 상태를 계산한다', () => {
  const { state } = threeCommands();
  const s2 = undo(state).state; // A,B 적용 / C 취소
  const view = buildPanelView(s2);
  assert.equal(view.pointer, 2);
  assert.equal(view.total, 3);
  assert.equal(view.currentIndex, 1);
  assert.equal(view.currentEntryId, 'h2');
  assert.equal(view.canUndo, true);
  assert.equal(view.canRedo, true);
  assert.equal(view.undoCount, 2);
  assert.equal(view.redoCount, 1);

  const [a, b, c] = view.rows;
  assert.equal(a.status, ROW_STATUS.APPLIED);
  assert.equal(a.isCurrent, false);
  assert.equal(a.highlight, false);
  assert.equal(a.dimmed, false);
  assert.equal(a.isUndone, false);

  assert.equal(b.status, ROW_STATUS.APPLIED);
  assert.equal(b.isCurrent, true);
  assert.equal(b.highlight, true);
  assert.equal(b.dimmed, false);
  assert.equal(b.isUndone, false);

  assert.equal(c.status, ROW_STATUS.UNDONE);
  assert.equal(c.isCurrent, false);
  assert.equal(c.highlight, false);
  assert.equal(c.dimmed, true);
  assert.equal(c.isUndone, true);
});

test('buildPanelView: pointer 0이면 모든 항목이 취소 상태로 흐려진다', () => {
  const { state } = threeCommands();
  const s0 = undo(undo(undo(state).state).state).state;
  const view = buildPanelView(s0);
  assert.equal(view.pointer, 0);
  assert.equal(view.currentIndex, -1);
  assert.equal(view.currentEntryId, null);
  assert.equal(view.canUndo, false);
  assert.equal(view.canRedo, true);
  assert.equal(view.undoCount, 0);
  assert.equal(view.redoCount, 3);
  for (const row of view.rows) {
    assert.equal(row.status, ROW_STATUS.UNDONE);
    assert.equal(row.dimmed, true);
    assert.equal(row.highlight, false);
    assert.equal(row.isCurrent, false);
  }
});

test('buildPanelView: 끝 지점이면 마지막 항목만 현재로 강조된다', () => {
  const { state } = threeCommands();
  const view = buildPanelView(state);
  assert.equal(view.currentIndex, 2);
  assert.equal(view.currentEntryId, 'h3');
  assert.equal(view.canRedo, false);
  assert.equal(view.rows[0].highlight, false);
  assert.equal(view.rows[1].highlight, false);
  assert.equal(view.rows[2].highlight, true);
  assert.equal(view.rows[2].isCurrent, true);
  assert.equal(view.rows[2].dimmed, false);
});

test('buildPanelView: 행 필드가 라벨/종류/시각/포인터 경계를 담는다', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('자르기', { kind: 'trim', at: 111 }),
    cmd('이동', { kind: 'move', at: 222 }),
  ]);
  const view = buildPanelView(state);
  const row = view.rows[0];
  assert.equal(row.type, 'entry');
  assert.equal(row.key, 'entry:h1');
  assert.equal(row.entryId, 'h1');
  assert.equal(row.label, '자르기');
  assert.equal(row.kind, 'trim');
  assert.equal(row.at, 111);
  assert.equal(row.seq, 1);
  assert.equal(row.index, 0);
  assert.equal(row.firstIndex, 0);
  assert.equal(row.lastIndex, 0);
  assert.equal(row.memberCount, 1);
  assert.deepEqual(row.memberIds, ['h1']);
  assert.equal(row.pointerBefore, 0);
  assert.equal(row.pointerAfter, 1);
  assert.equal(view.rows[1].pointerAfter, 2);
  assert.equal(Object.isFrozen(row), true);
  assert.equal(Object.isFrozen(row.memberIds), true);
});

test('buildPanelView: 묶음은 기본적으로 하나의 그룹 행으로 접힌다', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('g1-a', { groupId: 'g1', groupLabel: '자르기 묶음' }),
    cmd('g1-b', { groupId: 'g1', groupLabel: '자르기 묶음' }),
    cmd('g1-c', { groupId: 'g1', groupLabel: '자르기 묶음' }),
  ]);
  const view = buildPanelView(state);
  assert.equal(view.rows.length, 1);
  const group = view.rows[0];
  assert.equal(group.type, 'group');
  assert.equal(group.key, 'group:g1:0');
  assert.equal(group.groupId, 'g1');
  assert.equal(group.groupLabel, '자르기 묶음');
  assert.equal(group.label, '자르기 묶음');
  assert.equal(group.kind, 'group');
  assert.equal(group.memberCount, 3);
  assert.deepEqual(group.memberIds, ['h1', 'h2', 'h3']);
  assert.deepEqual(group.memberLabels, ['g1-a', 'g1-b', 'g1-c']);
  assert.equal(group.pointerBefore, 0);
  assert.equal(group.pointerAfter, 3);
  assert.equal(group.firstIndex, 0);
  assert.equal(group.lastIndex, 2);
  assert.equal(group.index, 2);
  assert.equal(group.status, ROW_STATUS.APPLIED);
  assert.equal(group.isCurrent, true);
  assert.equal(group.highlight, true);
  assert.equal(group.dimmed, false);
  assert.equal(group.isUndone, false);
  assert.equal(group.mixed, false);
  assert.equal(group.appliedCount, 3);
  assert.equal(group.undoneCount, 0);
  assert.equal(group.startedAt, 1000);
  assert.equal(group.endedAt, 1000);
  assert.equal(Object.isFrozen(group), true);
  assert.equal(Object.isFrozen(group.memberIds), true);
});

test('buildPanelView: 그룹 라벨이 없으면 첫 라벨과 개수로 만든다', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('자르기', { groupId: 'g1' }),
    cmd('이동', { groupId: 'g1' }),
    cmd('삭제', { groupId: 'g1' }),
  ]);
  const view = buildPanelView(state);
  assert.equal(view.rows[0].groupLabel, null);
  assert.equal(view.rows[0].label, '자르기 외 2개');
});

test('buildPanelView: 그룹이 모두 취소되면 흐려지고 강조되지 않는다', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('g1-a', { groupId: 'g1' }),
    cmd('g1-b', { groupId: 'g1' }),
    cmd('c'),
  ]);
  const s0 = undo(undo(undo(state).state).state).state;
  const view = buildPanelView(s0);
  const group = view.rows[0];
  assert.equal(group.type, 'group');
  assert.equal(group.status, ROW_STATUS.UNDONE);
  assert.equal(group.dimmed, true);
  assert.equal(group.isUndone, true);
  assert.equal(group.highlight, false);
  assert.equal(group.isCurrent, false);
  assert.equal(group.appliedCount, 0);
  assert.equal(group.undoneCount, 2);
  assert.equal(group.mixed, false);
  assert.equal(view.rows[1].status, ROW_STATUS.UNDONE);
});

test('buildPanelView: 포인터가 그룹 중간이면 partial/mixed로 표시한다', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('g1-a', { groupId: 'g1' }),
    cmd('g1-b', { groupId: 'g1' }),
    cmd('g1-c', { groupId: 'g1' }),
  ]);
  const s1 = undo(undo(state).state).state; // pointer 1
  const view = buildPanelView(s1);
  const group = view.rows[0];
  assert.equal(group.status, ROW_STATUS.PARTIAL);
  assert.equal(group.mixed, true);
  assert.equal(group.appliedCount, 1);
  assert.equal(group.undoneCount, 2);
  assert.equal(group.dimmed, false);
  assert.equal(group.isUndone, false);
  assert.equal(group.highlight, true);
  assert.equal(group.isCurrent, true);

  const s2 = undo(state).state; // pointer 2
  const view2 = buildPanelView(s2);
  assert.equal(view2.rows[0].status, ROW_STATUS.PARTIAL);
  assert.equal(view2.rows[0].appliedCount, 2);
  assert.equal(view2.rows[0].undoneCount, 1);
  assert.equal(view2.rows[0].highlight, true);
});

test('buildPanelView: expandedGroupIds에 든 그룹은 펼쳐서 보여준다', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('g1-a', { groupId: 'g1', groupLabel: '묶음' }),
    cmd('g1-b', { groupId: 'g1', groupLabel: '묶음' }),
    cmd('c'),
  ]);
  const s2 = undo(state).state; // pointer 2: h1·h2 적용 / h3 취소
  const view = buildPanelView(s2, { expandedGroupIds: ['g1'] });
  assert.equal(view.rows.length, 3);
  assert.deepEqual(view.rows.map((r) => r.type), ['entry', 'entry', 'entry']);
  assert.deepEqual(view.rows.map((r) => r.key), ['entry:h1', 'entry:h2', 'entry:h3']);
  assert.equal(view.rows[0].groupId, 'g1');
  assert.equal(view.rows[0].groupLabel, '묶음');
  assert.equal(view.rows[0].dimmed, false);
  assert.equal(view.rows[1].dimmed, false);
  assert.equal(view.rows[1].highlight, true);
  assert.equal(view.rows[2].dimmed, true);

  const withSet = buildPanelView(s2, { expandedGroupIds: new Set(['g1']) });
  assert.equal(withSet.rows.length, 3);
});

test('buildPanelView: collapseGroups=false면 모든 묶음을 펼친다', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('g1-a', { groupId: 'g1', groupLabel: '묶음' }),
    cmd('g1-b', { groupId: 'g1', groupLabel: '묶음' }),
  ]);
  const view = buildPanelView(state, { collapseGroups: false });
  assert.equal(view.rows.length, 2);
  assert.deepEqual(view.rows.map((r) => r.entryId), ['h1', 'h2']);
  assert.equal(view.rows[0].groupLabel, '묶음');
});

test('buildPanelView: 비연속 같은 groupId는 별도 묶음 행으로 나뉜다', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('g1-a', { groupId: 'g1' }),
    cmd('plain'),
    cmd('g1-c', { groupId: 'g1' }),
  ]);
  const view = buildPanelView(state);
  assert.deepEqual(view.rows.map((r) => r.type), ['group', 'entry', 'group']);
  assert.equal(view.rows[0].memberCount, 1);
  assert.equal(view.rows[2].memberCount, 1);
  assert.notEqual(view.rows[0].key, view.rows[2].key);
  assert.equal(view.rows[0].key, 'group:g1:0');
  assert.equal(view.rows[2].key, 'group:g1:2');
});

test('buildPanelView: 단일 항목 묶음도 그룹 행으로 접힌다', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('혼자 묶음', { groupId: 'g1', groupLabel: '단일 묶음' }),
  ]);
  const view = buildPanelView(state);
  assert.equal(view.rows.length, 1);
  assert.equal(view.rows[0].type, 'group');
  assert.equal(view.rows[0].memberCount, 1);
  assert.equal(view.rows[0].label, '단일 묶음');
});

test('buildPanelView: 그룹과 일반 항목이 섞여도 순서와 키가 안정적이다', () => {
  const { state } = pushAll(createHistoryState(), [
    cmd('a'),
    cmd('g1-a', { groupId: 'g1' }),
    cmd('g1-b', { groupId: 'g1' }),
    cmd('b'),
  ]);
  const view = buildPanelView(state);
  assert.deepEqual(view.rows.map((r) => r.key), ['entry:h1', 'group:g1:1', 'entry:h4']);
  assert.deepEqual(view.rows.map((r) => r.type), ['entry', 'group', 'entry']);
  assert.equal(view.rows[1].pointerBefore, 1);
  assert.equal(view.rows[1].pointerAfter, 3);
  assert.equal(view.rows[1].highlight, false);
  assert.equal(view.rows[2].highlight, true);
});

test('buildPanelView: 잘못된 옵션은 TypeError를 던진다', () => {
  const state = createHistoryState();
  assert.throws(() => buildPanelView(state, null), TypeError);
  assert.throws(() => buildPanelView(state, { collapseGroups: 'yes' }), TypeError);
  assert.throws(() => buildPanelView(state, { expandedGroupIds: 'g1' }), TypeError);
});

// ---------------------------------------------------------------------------
// serializeHistory / deserializeHistory
// ---------------------------------------------------------------------------

test('serializeHistory: 직렬화 후 복원하면 상태가 동일하다', () => {
  const { state } = pushAll(
    createHistoryState({ limit: 10, evictGroups: true }),
    [
      cmd('a', { kind: 'trim', at: 10, groupId: 'g1', groupLabel: '묶음', meta: { ids: [1, 2] } }),
      cmd('b', { kind: 'move', at: 20, groupId: 'g1', groupLabel: '묶음' }),
      cmd('c', { kind: 'delete', at: 30 }),
    ],
  );
  const s2 = undo(state).state; // pointer 2
  const json = serializeHistory(s2);
  assert.equal(typeof json, 'string');
  const restored = deserializeHistory(json);
  assert.equal(restored.ok, true);
  assert.deepEqual(restored.errors, []);
  assert.deepEqual(restored.warnings, []);
  assert.deepEqual(restored.evicted, []);
  assert.equal(serializeHistory(restored.state), json);
  assert.equal(restored.state.pointer, 2);
  assert.equal(restored.state.limit, 10);
  assert.equal(restored.state.evictGroups, true);
  assert.equal(restored.state.nextSeq, 4);
  assert.equal(Object.isFrozen(restored.state), true);
  assert.equal(Object.isFrozen(restored.state.entries), true);
  assert.equal(Object.isFrozen(restored.state.entries[0]), true);
  assert.equal(Object.isFrozen(restored.state.entries[0].meta), true);
});

test('serializeHistory: 같은 상태는 항상 같은 문자열이 된다', () => {
  const { state } = threeCommands();
  assert.equal(serializeHistory(state), serializeHistory(state));
});

test('serializeHistory: 잘못된 상태는 TypeError를 던진다', () => {
  assert.throws(() => serializeHistory(null), TypeError);
  assert.throws(() => serializeHistory({ ...createHistoryState(), pointer: 5 }), TypeError);
  assert.throws(
    () => serializeHistory({ ...createHistoryState(), version: 99 }),
    TypeError,
  );
});

test('deserializeHistory: 객체 입력도 직접 받는다', () => {
  const { state } = threeCommands();
  const payload = JSON.parse(serializeHistory(state));
  const restored = deserializeHistory(payload);
  assert.equal(restored.ok, true);
  assert.equal(restored.state.pointer, 3);
  assert.equal(restored.state.entries.length, 3);
});

test('deserializeHistory: 잘못된 JSON 문자열은 INVALID_JSON', () => {
  const result = deserializeHistory('{not json');
  assert.equal(result.ok, false);
  assert.equal(result.state, null);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'INVALID_JSON');
});

test('deserializeHistory: 루트가 객체가 아니면 INVALID_ROOT', () => {
  for (const input of ['[]', '42', '"text"', 'null', [], 42, null, true]) {
    const result = deserializeHistory(input);
    assert.equal(result.ok, false);
    assert.equal(result.state, null);
    assert.equal(result.errors[0].code, 'INVALID_ROOT');
  }
});

test('deserializeHistory: 지원하지 않는 버전은 UNSUPPORTED_VERSION', () => {
  const payload = JSON.parse(serializeHistory(threeCommands().state));
  payload.version = 2;
  const result = deserializeHistory(payload);
  assert.equal(result.ok, false);
  assert.equal(result.state, null);
  assert.equal(result.errors.some((e) => e.code === 'UNSUPPORTED_VERSION'), true);
});

test('deserializeHistory: entries가 배열이 아니면 INVALID_ENTRIES', () => {
  const result = deserializeHistory({
    version: 1,
    limit: 10,
    evictGroups: false,
    pointer: 0,
    nextSeq: 1,
    entries: 'nope',
  });
  assert.equal(result.ok, false);
  assert.equal(result.errors.some((e) => e.code === 'INVALID_ENTRIES'), true);
});

test('deserializeHistory: 항목 필드 오류를 수집한다', () => {
  const base = {
    version: 1,
    limit: 10,
    evictGroups: false,
    pointer: 0,
    nextSeq: 10,
  };
  const result = deserializeHistory({
    ...base,
    entries: [
      'not-object',
      { id: 'x', seq: 1, label: 'ok', kind: 'edit', at: 1, groupId: null, groupLabel: null, meta: null },
      { id: 'x', seq: 1, label: '   ', kind: '  ', at: NaN, groupId: '', groupLabel: ' ', meta: () => {} },
    ],
  });
  assert.equal(result.ok, false);
  assert.equal(result.state, null);
  const codes = result.errors.map((e) => e.code);
  for (const code of [
    'INVALID_ENTRY',
    'DUPLICATE_ID',
    'DUPLICATE_SEQ',
    'INVALID_LABEL',
    'INVALID_KIND',
    'INVALID_AT',
    'INVALID_GROUP_ID',
    'INVALID_GROUP_LABEL',
    'INVALID_META',
  ]) {
    assert.ok(codes.includes(code), `expected error code ${code} in ${codes.join(',')}`);
  }
});

test('deserializeHistory: 잘못된 pointer/limit/evictGroups/nextSeq 오류', () => {
  const { state } = threeCommands();
  const payload = JSON.parse(serializeHistory(state));

  const badPointer = deserializeHistory({ ...payload, pointer: 99 });
  assert.equal(badPointer.ok, false);
  assert.equal(badPointer.errors.some((e) => e.code === 'INVALID_POINTER'), true);

  const negPointer = deserializeHistory({ ...payload, pointer: -1 });
  assert.equal(negPointer.ok, false);
  assert.equal(negPointer.errors.some((e) => e.code === 'INVALID_POINTER'), true);

  const floatPointer = deserializeHistory({ ...payload, pointer: 1.5 });
  assert.equal(floatPointer.ok, false);
  assert.equal(floatPointer.errors.some((e) => e.code === 'INVALID_POINTER'), true);

  const badLimit = deserializeHistory({ ...payload, limit: 0 });
  assert.equal(badLimit.ok, false);
  assert.equal(badLimit.errors.some((e) => e.code === 'INVALID_LIMIT'), true);

  const badEvict = deserializeHistory({ ...payload, evictGroups: 'yes' });
  assert.equal(badEvict.ok, false);
  assert.equal(badEvict.errors.some((e) => e.code === 'INVALID_EVICT_GROUPS'), true);

  const badNext = deserializeHistory({ ...payload, nextSeq: 'x' });
  assert.equal(badNext.ok, false);
  assert.equal(badNext.errors.some((e) => e.code === 'INVALID_NEXT_SEQ'), true);
});

test('deserializeHistory: 누락 필드는 경고와 함께 보정한다', () => {
  const result = deserializeHistory({
    entries: [
      { label: '첫 작업' },
      { label: '둘째 작업', seq: 2, id: 'keep' },
    ],
  });
  assert.equal(result.ok, true);
  assert.equal(result.state.entries.length, 2);
  assert.equal(result.state.entries[0].seq, 0);
  assert.equal(result.state.entries[0].id, 'h0');
  assert.equal(result.state.entries[0].kind, DEFAULT_KIND);
  assert.equal(result.state.entries[0].at, 0);
  assert.equal(result.state.entries[0].groupId, null);
  assert.equal(result.state.entries[0].groupLabel, null);
  assert.equal(result.state.entries[0].meta, null);
  assert.equal(result.state.entries[1].id, 'keep');
  assert.equal(result.state.limit, DEFAULT_LIMIT);
  assert.equal(result.state.evictGroups, false);
  assert.equal(result.state.pointer, 2);
  assert.equal(result.state.nextSeq, 3);
  const codes = result.warnings.map((w) => w.code);
  for (const code of [
    'VERSION_DEFAULTED',
    'LIMIT_DEFAULTED',
    'EVICT_GROUPS_DEFAULTED',
    'SEQ_ASSIGNED',
    'ID_ASSIGNED',
    'KIND_DEFAULTED',
    'AT_DEFAULTED',
    'POINTER_DEFAULTED',
    'NEXT_SEQ_DEFAULTED',
  ]) {
    assert.ok(codes.includes(code), `expected warning ${code} in ${codes.join(',')}`);
  }
});

test('deserializeHistory: nextSeq가 최대 seq 이하면 보정한다', () => {
  const { state } = threeCommands();
  const payload = JSON.parse(serializeHistory(state));
  payload.nextSeq = 1;
  const result = deserializeHistory(payload);
  assert.equal(result.ok, true);
  assert.equal(result.state.nextSeq, 4);
  assert.equal(result.warnings.some((w) => w.code === 'NEXT_SEQ_REPAIRED'), true);
});

test('deserializeHistory: 상한 초과 시 오래된 항목을 정리하고 경고한다', () => {
  const { state } = pushAll(createHistoryState({ limit: 10 }), [
    cmd('a'),
    cmd('b'),
    cmd('c'),
    cmd('d'),
  ]);
  const payload = JSON.parse(serializeHistory(state));
  payload.limit = 2;
  const result = deserializeHistory(payload);
  assert.equal(result.ok, true);
  assert.deepEqual(result.state.entries.map((e) => e.label), ['c', 'd']);
  assert.equal(result.state.pointer, 2);
  assert.deepEqual(result.evicted.map((e) => e.label), ['a', 'b']);
  const warning = result.warnings.find((w) => w.code === 'LIMIT_TRUNCATED');
  assert.ok(warning);
  assert.deepEqual(warning.evictedIds, ['h1', 'h2']);
});

test('deserializeHistory: 상한 초과 + pointer 중간이면 pointer도 함께 조정한다', () => {
  const { state } = pushAll(createHistoryState({ limit: 10 }), [
    cmd('a'),
    cmd('b'),
    cmd('c'),
    cmd('d'),
  ]);
  const payload = JSON.parse(serializeHistory(state));
  payload.limit = 3;
  payload.pointer = 2; // a,b 적용 / c,d 취소
  const result = deserializeHistory(payload);
  assert.equal(result.ok, true);
  assert.deepEqual(result.state.entries.map((e) => e.label), ['b', 'c', 'd']);
  assert.equal(result.state.pointer, 1);
  assert.deepEqual(result.evicted.map((e) => e.label), ['a']);
});

test('deserializeHistory: evictGroups=true 복원 시 묶음 단위로 정리한다', () => {
  const { state } = pushAll(createHistoryState({ limit: 10, evictGroups: true }), [
    cmd('g1-a', { groupId: 'g1' }),
    cmd('g1-b', { groupId: 'g1' }),
    cmd('c'),
    cmd('d'),
  ]);
  const payload = JSON.parse(serializeHistory(state));
  payload.limit = 3;
  const result = deserializeHistory(payload);
  assert.equal(result.ok, true);
  assert.deepEqual(result.state.entries.map((e) => e.label), ['c', 'd']);
  assert.equal(result.state.pointer, 2);
  assert.deepEqual(result.evicted.map((e) => e.label), ['g1-a', 'g1-b']);
});

test('deserializeHistory: 복원 후 새 명령이 id/seq 충돌 없이 이어진다', () => {
  const restored = deserializeHistory({
    version: 1,
    limit: 5,
    evictGroups: false,
    entries: [
      { label: 'a', seq: 5, id: 'h5' },
      { label: 'b', seq: 9, id: 'custom' },
    ],
  });
  assert.equal(restored.ok, true);
  assert.equal(restored.state.nextSeq, 10);
  const pushed = pushCommand(restored.state, cmd('c'));
  assert.equal(pushed.entry.seq, 10);
  assert.equal(pushed.entry.id, 'h10');
  assert.equal(pushed.state.pointer, 3);
  assert.equal(new Set(pushed.state.entries.map((e) => e.id)).size, 3);
});

test('deserializeHistory: 오류가 있으면 보정이 있어도 state는 null', () => {
  const result = deserializeHistory({
    version: 1,
    limit: 5,
    evictGroups: false,
    pointer: 99,
    entries: [{ label: 'a' }],
  });
  assert.equal(result.ok, false);
  assert.equal(result.state, null);
  assert.equal(result.errors.some((e) => e.code === 'INVALID_POINTER'), true);
  assert.equal(result.warnings.some((w) => w.code === 'SEQ_ASSIGNED'), true);
});

// ---------------------------------------------------------------------------
// validateHistoryState
// ---------------------------------------------------------------------------

test('validateHistoryState: 정상 상태는 오류/경고가 없다', () => {
  const { state } = threeCommands();
  const result = validateHistoryState(state);
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(Object.isFrozen(result), true);
});

test('validateHistoryState: 복원된 상태도 정상으로 판정한다', () => {
  const { state } = threeCommands();
  const restored = deserializeHistory(serializeHistory(state));
  assert.equal(validateHistoryState(restored.state).ok, true);
});

test('validateHistoryState: 구조 오류를 검출한다', () => {
  const { state } = threeCommands();
  assert.equal(validateHistoryState(null).ok, false);
  assert.equal(validateHistoryState([]).ok, false);
  assert.equal(validateHistoryState({ ...state, version: 2 }).ok, false);
  assert.equal(validateHistoryState({ ...state, limit: 0 }).ok, false);
  assert.equal(validateHistoryState({ ...state, evictGroups: 'x' }).ok, false);
  assert.equal(validateHistoryState({ ...state, entries: 'x' }).ok, false);
  assert.equal(validateHistoryState({ ...state, pointer: 99 }).ok, false);
  assert.equal(validateHistoryState({ ...state, pointer: -1 }).ok, false);
  assert.equal(validateHistoryState({ ...state, nextSeq: 1 }).ok, false);
  assert.equal(validateHistoryState({ ...state, nextSeq: 'x' }).ok, false);
});

test('validateHistoryState: 항목 오류를 검출한다', () => {
  const { state } = threeCommands();
  const entries = state.entries.map((e) => ({ ...e }));
  entries[1].id = entries[0].id;
  entries[1].seq = entries[0].seq;
  entries[1].label = '';
  entries[1].kind = '';
  entries[1].at = NaN;
  entries[1].groupId = '';
  entries[1].groupLabel = '';
  entries[1].meta = () => {};
  const result = validateHistoryState({ ...state, entries });
  assert.equal(result.ok, false);
  const codes = result.errors.map((e) => e.code);
  for (const code of [
    'DUPLICATE_ID',
    'DUPLICATE_SEQ',
    'INVALID_LABEL',
    'INVALID_KIND',
    'INVALID_AT',
    'INVALID_GROUP_ID',
    'INVALID_GROUP_LABEL',
    'INVALID_META',
  ]) {
    assert.ok(codes.includes(code), `expected ${code} in ${codes.join(',')}`);
  }
});

test('validateHistoryState: entries가 limit을 넘으면 경고만 남긴다', () => {
  const { state } = threeCommands();
  const result = validateHistoryState({ ...state, limit: 2 });
  assert.equal(result.ok, true);
  assert.equal(result.warnings.some((w) => w.code === 'LIMIT_EXCEEDED'), true);
});

// ---------------------------------------------------------------------------
// DOM 없는 API 흐름 (AI 호출 경로)
// ---------------------------------------------------------------------------

test('AI/API 흐름: 명령 기록 → 패널 조회 → 클릭 계획 → 적용 → 저장/복원', () => {
  // 1) 명령 스택 구성 (묶음 포함)
  let history = createHistoryState({ limit: 20 });
  history = pushCommand(history, cmd('클립 자르기', { kind: 'trim', at: 1 })).state;
  history = pushCommand(history, cmd('클립 이동 A', { kind: 'move', at: 2, groupId: 'g1', groupLabel: '드래그 이동' })).state;
  history = pushCommand(history, cmd('클립 이동 B', { kind: 'move', at: 3, groupId: 'g1', groupLabel: '드래그 이동' })).state;
  history = pushCommand(history, cmd('효과 추가', { kind: 'effect', at: 4 })).state;

  // 2) 패널 행 목록 확인 (그룹 접힘)
  const view = buildPanelView(history);
  assert.deepEqual(view.rows.map((r) => r.type), ['entry', 'group', 'entry']);
  assert.equal(view.rows[1].memberCount, 2);
  assert.equal(view.rows[2].highlight, true);

  // 3) 그룹 행 클릭 -> 묶음 끝(그룹이 모두 적용된 지점)까지 되돌리는 계획
  const plan = planTo(history, { groupId: 'g1' });
  assert.equal(plan.ok, true);
  assert.equal(plan.direction, 'undo');
  assert.equal(plan.toPointer, 3);
  assert.deepEqual(plan.steps.map((s) => s.entryId), ['h4']);

  // 4) 호출부가 각 step을 실제 편집에 적용한 뒤 포인터만 커밋
  const moved = applyPlan(history, plan);
  assert.equal(moved.changed, true);
  assert.equal(moved.state.pointer, 3);
  const movedView = buildPanelView(moved.state);
  assert.equal(movedView.rows[1].highlight, true);
  assert.equal(movedView.rows[2].dimmed, true);

  // 5) 새 명령 기록 -> redo 가지 절단
  const pushed = pushCommand(moved.state, cmd('새 텍스트', { kind: 'insert', at: 5 }));
  assert.deepEqual(pushed.discarded.map((e) => e.id), ['h4']);
  assert.equal(pushed.state.entries.length, 4);
  assert.equal(pushed.state.pointer, 4);

  // 6) 저장/복원 후 이어서 작업
  const restored = deserializeHistory(serializeHistory(pushed.state));
  assert.equal(restored.ok, true);
  const next = pushCommand(restored.state, cmd('마지막', { at: 6 }));
  assert.equal(next.state.pointer, 5);
  assert.equal(next.entry.seq, 6);
  assert.equal(validateHistoryState(next.state).ok, true);
});

test('AI/API 흐름: 항목 id 클릭으로 다단계 이동 계획을 만들고 호출부가 실행한다', () => {
  const { state } = threeCommands();
  const target = 'h1';
  const plan = planTo(state, { id: target, position: 'after' });
  assert.equal(plan.ok, true);
  // 호출부는 plan.steps를 순서대로 실행한다 (여기서는 실행 로그만 확인)
  const executed = plan.steps.map((step) => `${step.action}:${step.entryId}`);
  assert.deepEqual(executed, ['undo:h3', 'undo:h2']);
  const committed = applyPlan(state, plan);
  assert.equal(committed.state.pointer, plan.toPointer);
  assert.equal(getCurrentEntry(committed.state).id, 'h1');
});

test('상수: 추천 kind 목록과 플랜 액션 값', () => {
  assert.equal(Object.isFrozen(SUGGESTED_KINDS), true);
  assert.ok(SUGGESTED_KINDS.includes('edit'));
  assert.ok(SUGGESTED_KINDS.includes('group'));
  assert.equal(PLAN_ACTIONS.UNDO, 'undo');
  assert.equal(PLAN_ACTIONS.REDO, 'redo');
});
