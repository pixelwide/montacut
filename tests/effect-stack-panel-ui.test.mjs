import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_COALESCE_WINDOW_MS,
  EMPTY_STACK_MESSAGE,
  EffectStackError,
  addEffect,
  adjustParamValue,
  applyPanelAction,
  applyUndoCommit,
  applyUndoEvent,
  commitUndoUnit,
  computePanelView,
  createEffectItem,
  createParam,
  createParamUndoEvent,
  createStackState,
  createUndoState,
  duplicateEffect,
  getCoalesceKey,
  getParamView,
  isEffectChanged,
  isParamChanged,
  moveEffect,
  moveEffectBy,
  moveEffectById,
  normalizeParamValue,
  removeEffect,
  resetEffectParams,
  resetParamValue,
  resolveUndoCommit,
  selectEffect,
  setCollapsed,
  setEffectEnabled,
  setParamValue,
  shouldCommitUndo,
  toggleCollapsed,
  toggleEffectEnabled,
} from '../src/modules/effect-stack-panel-ui.mjs';

function assertCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof EffectStackError, `expected EffectStackError, got ${error}`);
    assert.equal(error.code, code);
    return true;
  });
}

function baseStack() {
  return createStackState({
    items: [
      {
        id: 'fx-1',
        kind: 'blur',
        label: 'Blur',
        params: [
          { id: 'amount', label: 'Amount', min: 0, max: 100, step: 1, defaultValue: 50 },
        ],
      },
      {
        id: 'fx-2',
        kind: 'brightness',
        label: 'Brightness',
        enabled: false,
        params: [
          { id: 'level', label: 'Level', min: -100, max: 100, step: 5, defaultValue: 0, value: 20 },
        ],
      },
    ],
    selectedId: 'fx-1',
  });
}

/* -------------------------------------------------------------------------- */
/* Stack state model                                                          */
/* -------------------------------------------------------------------------- */

test('createParam normalizes default and value and keeps precision', () => {
  const param = createParam({ id: 'opacity', min: 0, max: 1, step: 0.05, defaultValue: 1, value: 0.33 });
  assert.equal(param.default, 1);
  assert.equal(param.value, 0.35);
  assert.equal(param.precision, 2);
  assert.equal(param.unit, '');
});

test('createParam rejects invalid definitions', () => {
  assertCode(() => createParam({ id: '', min: 0, max: 1 }), 'INVALID_PARAM');
  assertCode(() => createParam({ id: 'x', min: 10, max: 5 }), 'INVALID_PARAM');
  assertCode(() => createParam({ id: 'x', min: 0, max: 1, step: 0 }), 'INVALID_PARAM');
  assertCode(() => createParam({ id: 'x', min: 0, max: Number.NaN }), 'INVALID_PARAM');
});

test('createEffectItem rejects duplicate parameter ids', () => {
  assertCode(
    () => createEffectItem({
      id: 'fx',
      kind: 'blur',
      params: [
        { id: 'amount', min: 0, max: 100, defaultValue: 10 },
        { id: 'amount', min: 0, max: 100, defaultValue: 20 },
      ],
    }),
    'DUPLICATE_PARAM_ID',
  );
});

test('createStackState rejects duplicate effect ids and unknown selection', () => {
  assertCode(
    () => createStackState({
      items: [
        { id: 'fx', kind: 'blur' },
        { id: 'fx', kind: 'brightness' },
      ],
    }),
    'DUPLICATE_ID',
  );
  assertCode(
    () => createStackState({ items: [{ id: 'fx', kind: 'blur' }], selectedId: 'missing' }),
    'NOT_FOUND',
  );
});

test('addEffect appends and selects without mutating the previous state', () => {
  const state = baseStack();
  const next = addEffect(state, {
    id: 'fx-3',
    kind: 'contrast',
    params: [{ id: 'amount', min: 0, max: 100, step: 1, defaultValue: 0 }],
  });
  assert.deepEqual(next.items.map((item) => item.id), ['fx-1', 'fx-2', 'fx-3']);
  assert.equal(next.selectedId, 'fx-3');
  assert.deepEqual(state.items.map((item) => item.id), ['fx-1', 'fx-2']);
  assert.equal(state.selectedId, 'fx-1');
});

test('addEffect supports insertion index and rejects duplicate ids', () => {
  const state = baseStack();
  const next = addEffect(state, { id: 'fx-0', kind: 'sharpen' }, { index: 0 });
  assert.deepEqual(next.items.map((item) => item.id), ['fx-0', 'fx-1', 'fx-2']);
  assertCode(() => addEffect(state, { id: 'fx-1', kind: 'blur' }), 'DUPLICATE_ID');
  assertCode(() => addEffect(state, { id: 'fx-9', kind: 'blur' }, { index: 5 }), 'INVALID_INDEX');
});

test('removeEffect selects the next neighbour, then previous, and clears on empty', () => {
  const state = baseStack();
  const removedFirst = removeEffect(state, 'fx-1');
  assert.deepEqual(removedFirst.items.map((item) => item.id), ['fx-2']);
  assert.equal(removedFirst.selectedId, 'fx-2');

  const removedLast = removeEffect(removedFirst, 'fx-2');
  assert.deepEqual(removedLast.items, []);
  assert.equal(removedLast.selectedId, null);

  const state2 = baseStack();
  const selectedSecond = selectEffect(state2, 'fx-2');
  const afterRemoveSecond = removeEffect(selectedSecond, 'fx-2');
  assert.equal(afterRemoveSecond.selectedId, 'fx-1');

  const nonSelectedRemoved = removeEffect(state2, 'fx-2');
  assert.equal(nonSelectedRemoved.selectedId, 'fx-1');

  assertCode(() => removeEffect(state, 'missing'), 'NOT_FOUND');
});

test('duplicateEffect clones params, generates unique ids, and selects the copy', () => {
  const state = baseStack();
  const first = duplicateEffect(state, 'fx-1');
  assert.deepEqual(first.items.map((item) => item.id), ['fx-1', 'fx-1-copy', 'fx-2']);
  assert.equal(first.selectedId, 'fx-1-copy');

  const second = duplicateEffect(first, 'fx-1');
  assert.deepEqual(second.items.map((item) => item.id), ['fx-1', 'fx-1-copy-2', 'fx-1-copy', 'fx-2']);

  const changedCopy = setParamValue(second, 'fx-1-copy', 'amount', 10);
  assert.equal(changedCopy.items[0].params[0].value, 50);
  assert.equal(changedCopy.items[1].params[0].value, 50);
  assert.equal(changedCopy.items[2].params[0].value, 10);
  assert.equal(state.items[0].params[0].value, 50);
});

test('duplicateEffect honors explicit newId, rejects collisions, and can skip selection', () => {
  const state = baseStack();
  const custom = duplicateEffect(state, 'fx-1', { newId: 'fx-custom', select: false });
  assert.equal(custom.items[1].id, 'fx-custom');
  assert.equal(custom.selectedId, 'fx-1');
  assertCode(() => duplicateEffect(state, 'fx-1', { newId: 'fx-2' }), 'DUPLICATE_ID');
  assertCode(() => duplicateEffect(state, 'missing'), 'NOT_FOUND');
});

test('moveEffect reorders immutably and validates indexes', () => {
  const state = baseStack();
  const moved = moveEffect(state, 0, 1);
  assert.deepEqual(moved.items.map((item) => item.id), ['fx-2', 'fx-1']);
  assert.deepEqual(state.items.map((item) => item.id), ['fx-1', 'fx-2']);
  assert.equal(moveEffect(state, 0, 0), state);
  assertCode(() => moveEffect(state, -1, 0), 'INVALID_INDEX');
  assertCode(() => moveEffect(state, 0, 2), 'INVALID_INDEX');
  assertCode(() => moveEffect(createStackState(), 0, 0), 'INVALID_INDEX');
});

test('moveEffectById and moveEffectBy move items and clamp at the edges', () => {
  const state = baseStack();
  assert.deepEqual(moveEffectById(state, 'fx-2', 0).items.map((item) => item.id), ['fx-2', 'fx-1']);
  assert.deepEqual(moveEffectBy(state, 'fx-1', 1).items.map((item) => item.id), ['fx-2', 'fx-1']);
  assert.deepEqual(moveEffectBy(state, 'fx-1', 5).items.map((item) => item.id), ['fx-2', 'fx-1']);
  assert.equal(moveEffectBy(state, 'fx-1', -5), state);
  assert.equal(moveEffectBy(state, 'fx-2', 5), state);
  assertCode(() => moveEffectBy(state, 'fx-1', 1.5), 'INVALID_INDEX');
});

test('enable, select, and collapse operations are immutable and no-op safe', () => {
  const state = baseStack();
  const enabled = setEffectEnabled(state, 'fx-2', true);
  assert.equal(enabled.items[1].enabled, true);
  assert.equal(state.items[1].enabled, false);
  assert.equal(setEffectEnabled(state, 'fx-2', false), state);
  assert.equal(toggleEffectEnabled(state, 'fx-1').items[0].enabled, false);

  const cleared = selectEffect(state, null);
  assert.equal(cleared.selectedId, null);
  assert.equal(selectEffect(cleared, null), cleared);
  assert.equal(selectEffect(state, 'fx-1'), state);
  assertCode(() => selectEffect(state, 'missing'), 'NOT_FOUND');

  const collapsed = setCollapsed(state, true);
  assert.equal(collapsed.collapsed, true);
  const expanded = toggleCollapsed(collapsed);
  assert.equal(expanded.collapsed, false);
  assert.deepEqual(expanded.items, state.items);
  assert.equal(setCollapsed(state, false), state);
});

test('applyPanelAction dispatches recipe actions and rejects unknown types', () => {
  const state = baseStack();
  const moved = applyPanelAction(state, { type: 'move-effect', id: 'fx-2', toIndex: 0 });
  assert.deepEqual(moved.items.map((item) => item.id), ['fx-2', 'fx-1']);

  const toggled = applyPanelAction(moved, { type: 'toggle-enabled', id: 'fx-1' });
  assert.equal(toggled.items[1].enabled, false);

  const adjusted = applyPanelAction(toggled, {
    type: 'set-param', effectId: 'fx-1', paramId: 'amount', value: 72,
  });
  assert.equal(adjusted.items[1].params[0].value, 72);

  const reset = applyPanelAction(adjusted, {
    type: 'reset-effect-params', effectId: 'fx-1',
  });
  assert.equal(reset.items[1].params[0].value, 50);

  const duplicated = applyPanelAction(reset, { type: 'duplicate-effect', id: 'fx-1' });
  assert.equal(duplicated.items.length, 3);
  assert.equal(duplicated.selectedId, 'fx-1-copy');

  const collapsed = applyPanelAction(duplicated, { type: 'toggle-collapsed' });
  assert.equal(collapsed.collapsed, true);

  assertCode(() => applyPanelAction(state, { type: 'nope' }), 'UNKNOWN_ACTION');
  assertCode(() => applyPanelAction(state, null), 'INVALID_ACTION');
});

/* -------------------------------------------------------------------------- */
/* Parameter adjustment                                                       */
/* -------------------------------------------------------------------------- */

test('normalizeParamValue clamps to range and snaps to step relative to min', () => {
  const param = createParam({ id: 'amount', min: 10, max: 20, step: 5, defaultValue: 10 });
  assert.equal(normalizeParamValue(param, 3), 10);
  assert.equal(normalizeParamValue(param, 99), 20);
  assert.equal(normalizeParamValue(param, 12), 10);
  assert.equal(normalizeParamValue(param, 13), 15);
  assert.equal(normalizeParamValue(param, '18'), 20);
});

test('normalizeParamValue handles decimal steps without float artifacts', () => {
  const param = createParam({ id: 'opacity', min: 0, max: 1, step: 0.1, defaultValue: 1 });
  assert.equal(normalizeParamValue(param, 0.26), 0.3);
  assert.equal(normalizeParamValue(param, '0.30000000000000004'), 0.3);
  assert.equal(normalizeParamValue(param, -2), 0);
  assert.equal(normalizeParamValue(param, 4), 1);
});

test('normalizeParamValue falls back on invalid input and supports negative ranges', () => {
  const param = createParam({ id: 'temp', min: -100, max: 100, step: 5, defaultValue: 0, value: 20 });
  assert.equal(normalizeParamValue(param, ''), 20);
  assert.equal(normalizeParamValue(param, 'abc'), 20);
  assert.equal(normalizeParamValue(param, null), 20);
  assert.equal(normalizeParamValue(param, '', { fallback: -30 }), -30);
  assert.equal(normalizeParamValue(param, -12), -10);
});

test('setParamValue clamps, snaps, and returns the same state on no-op', () => {
  const state = baseStack();
  const next = setParamValue(state, 'fx-1', 'amount', '120');
  assert.equal(next.items[0].params[0].value, 100);
  assert.equal(state.items[0].params[0].value, 50);
  assert.equal(setParamValue(next, 'fx-1', 'amount', 100), next);

  const snapped = setParamValue(state, 'fx-2', 'level', 33);
  assert.equal(snapped.items[1].params[0].value, 35);
});

test('setParamValue throws on unknown effect or parameter', () => {
  const state = baseStack();
  assertCode(() => setParamValue(state, 'missing', 'amount', 10), 'NOT_FOUND');
  assertCode(() => setParamValue(state, 'fx-1', 'missing', 10), 'NOT_FOUND');
});

test('adjustParamValue applies step deltas with clamping and rejects invalid delta', () => {
  const state = baseStack();
  const up = adjustParamValue(state, 'fx-1', 'amount', 5);
  assert.equal(up.items[0].params[0].value, 55);
  const clamped = adjustParamValue(up, 'fx-1', 'amount', 1000);
  assert.equal(clamped.items[0].params[0].value, 100);
  const down = adjustParamValue(state, 'fx-1', 'amount', -1000);
  assert.equal(down.items[0].params[0].value, 0);
  assert.equal(adjustParamValue(state, 'fx-1', 'amount', 0), state);
  assertCode(() => adjustParamValue(state, 'fx-1', 'amount', 'abc'), 'INVALID_PARAM');
});

test('resetParamValue and resetEffectParams restore defaults and clear changed flags', () => {
  const state = baseStack();
  const changed = setParamValue(state, 'fx-2', 'level', 60);
  assert.equal(isParamChanged(changed.items[1].params[0]), true);
  assert.equal(isEffectChanged(changed.items[1]), true);

  const resetOne = resetParamValue(changed, 'fx-2', 'level');
  assert.equal(resetOne.items[1].params[0].value, 0);
  assert.equal(isParamChanged(resetOne.items[1].params[0]), false);
  assert.equal(resetParamValue(resetOne, 'fx-2', 'level'), resetOne);

  const withTwoChanges = setParamValue(
    addEffect(state, {
      id: 'fx-3',
      kind: 'color',
      params: [
        { id: 'a', min: 0, max: 10, defaultValue: 5 },
        { id: 'b', min: 0, max: 10, defaultValue: 5 },
      ],
    }),
    'fx-3',
    'a',
    9,
  );
  const changedBoth = setParamValue(withTwoChanges, 'fx-3', 'b', 1);
  const resetAll = resetEffectParams(changedBoth, 'fx-3');
  assert.deepEqual(resetAll.items[2].params.map((param) => param.value), [5, 5]);
  assert.equal(resetEffectParams(resetAll, 'fx-3'), resetAll);
  assertCode(() => resetEffectParams(resetAll, 'missing'), 'NOT_FOUND');
});

test('getParamView synchronizes slider and input values and reports changed state', () => {
  const state = baseStack();
  const unchanged = getParamView(state.items[0].params[0]);
  assert.equal(unchanged.sliderValue, 50);
  assert.equal(unchanged.inputValue, '50');
  assert.equal(Number(unchanged.inputValue), unchanged.sliderValue);
  assert.equal(unchanged.isDefault, true);
  assert.equal(unchanged.isChanged, false);
  assert.equal(unchanged.canReset, false);
  assert.equal(unchanged.percent, 50);

  const changedState = setParamValue(state, 'fx-2', 'level', 25);
  const changed = getParamView(changedState.items[1].params[0]);
  assert.equal(changed.sliderValue, 25);
  assert.equal(changed.inputValue, '25');
  assert.equal(Number(changed.inputValue), changed.sliderValue);
  assert.equal(changed.isChanged, true);
  assert.equal(changed.canReset, true);
  assert.equal(changed.percent, 62.5);

  const decimal = getParamView(createParam({ id: 'o', min: 0, max: 1, step: 0.05, defaultValue: 0.5, value: 0.25 }));
  assert.equal(decimal.inputValue, '0.25');
  assert.equal(decimal.sliderValue, 0.25);
  assert.equal(decimal.percent, 25);
});

/* -------------------------------------------------------------------------- */
/* Panel view state                                                           */
/* -------------------------------------------------------------------------- */

test('computePanelView shows empty guidance for an expanded empty stack', () => {
  const view = computePanelView(createStackState());
  assert.equal(view.isEmpty, true);
  assert.equal(view.showEmptyState, true);
  assert.equal(view.emptyState.visible, true);
  assert.equal(view.emptyState.message, EMPTY_STACK_MESSAGE);
  assert.equal(view.items.length, 0);
  assert.equal(view.hasSelection, false);
  assert.equal(view.selectedItem, null);
});

test('computePanelView hides empty guidance when collapsed and supports custom copy', () => {
  const collapsed = computePanelView(createStackState({ collapsed: true }), {
    emptyTitle: '비어 있음',
    emptyMessage: '이펙트를 추가하세요.',
  });
  assert.equal(collapsed.collapsed, true);
  assert.equal(collapsed.expanded, false);
  assert.equal(collapsed.bodyVisible, false);
  assert.equal(collapsed.isEmpty, true);
  assert.equal(collapsed.showEmptyState, false);
  assert.equal(collapsed.emptyState.visible, false);
  assert.equal(collapsed.emptyState.title, '비어 있음');
  assert.equal(collapsed.emptyState.message, '이펙트를 추가하세요.');
});

test('computePanelView dims disabled items, highlights selection, and exposes move affordances', () => {
  const state = baseStack();
  const view = computePanelView(state);
  assert.equal(view.itemCount, 2);
  assert.equal(view.hasSelection, true);
  assert.equal(view.selectedItem.id, 'fx-1');

  const [first, second] = view.items;
  assert.equal(first.selected, true);
  assert.equal(first.highlighted, true);
  assert.equal(first.dimmed, false);
  assert.equal(first.canMoveUp, false);
  assert.equal(first.canMoveDown, true);

  assert.equal(second.selected, false);
  assert.equal(second.highlighted, false);
  assert.equal(second.dimmed, true);
  assert.equal(second.enabled, false);
  assert.equal(second.params[0].dimmed, true);
  assert.equal(second.canMoveUp, true);
  assert.equal(second.canMoveDown, false);
});

test('computePanelView reports changed items and no selection state', () => {
  const state = selectEffect(baseStack(), null);
  const unchanged = computePanelView(state);
  assert.equal(unchanged.hasSelection, false);
  assert.equal(unchanged.selectedItem, null);
  assert.equal(unchanged.items[0].changed, false);
  assert.equal(unchanged.items[1].changed, true); // baseStack fx-2 starts at 20 vs default 0

  const changed = computePanelView(setParamValue(baseStack(), 'fx-1', 'amount', 70));
  assert.equal(changed.items[0].changed, true);
  assert.equal(changed.items[1].changed, true); // baseStack fx-2 starts at 20 vs default 0
});

test('computePanelView reflects collapse toggling', () => {
  const state = baseStack();
  assert.equal(computePanelView(state).expanded, true);
  const collapsedView = computePanelView(toggleCollapsed(state));
  assert.equal(collapsedView.collapsed, true);
  assert.equal(collapsedView.expanded, false);
  assert.equal(collapsedView.bodyVisible, false);
  assert.equal(collapsedView.items.length, 2);
});

/* -------------------------------------------------------------------------- */
/* Undo coalescing                                                            */
/* -------------------------------------------------------------------------- */

test('getCoalesceKey builds keys for continuous actions and null for discrete ones', () => {
  assert.equal(getCoalesceKey({ type: 'param', effectId: 'fx-1', paramId: 'amount' }), 'param:fx-1:amount');
  assert.equal(getCoalesceKey({ type: 'param-adjust', effectId: 'fx-1', paramId: 'amount' }), 'param:fx-1:amount');
  assert.equal(getCoalesceKey({ type: 'effect-enabled', effectId: 'fx-1' }), 'enabled:fx-1');
  assert.equal(getCoalesceKey({ type: 'effect-order', effectId: 'fx-1' }), 'order:fx-1');
  assert.equal(getCoalesceKey({ type: 'add' }), null);
  assertCode(() => getCoalesceKey({ type: 'param', effectId: 'fx-1' }), 'INVALID_ACTION');
});

test('applyUndoEvent starts and merges continuous adjustments for the same key', () => {
  const initial = createUndoState();
  const first = applyUndoEvent(initial, {
    coalesceKey: 'param:fx-1:amount',
    timestamp: 1000,
    before: 50,
    after: 55,
  });
  assert.equal(first.action, 'start');
  assert.equal(first.active.count, 1);
  assert.equal(first.state.history.length, 0);
  assert.equal(initial.active, null);

  const second = applyUndoEvent(first.state, {
    coalesceKey: 'param:fx-1:amount',
    timestamp: 1100,
    before: 55,
    after: 60,
  });
  assert.equal(second.action, 'merge');
  assert.equal(second.active.count, 2);
  assert.equal(second.active.startedAt, 1000);
  assert.equal(second.active.lastAt, 1100);
  assert.equal(second.active.before, 50);
  assert.equal(second.active.after, 60);
  assert.equal(second.state.history.length, 0);
  assert.equal(first.state.active.count, 1);
});

test('applyUndoEvent merges at the window boundary and splits after it', () => {
  const windowMs = 500;
  const started = applyUndoEvent(createUndoState(), {
    coalesceKey: 'param:fx-1:amount',
    timestamp: 1000,
    after: 51,
  });
  const atBoundary = applyUndoEvent(started.state, {
    coalesceKey: 'param:fx-1:amount',
    timestamp: 1500,
    after: 52,
  }, { windowMs });
  assert.equal(atBoundary.action, 'merge');
  assert.equal(atBoundary.active.count, 2);

  const afterWindow = applyUndoEvent(atBoundary.state, {
    coalesceKey: 'param:fx-1:amount',
    timestamp: 2001,
    after: 53,
  }, { windowMs });
  assert.equal(afterWindow.action, 'commit-and-start');
  assert.equal(afterWindow.committedEntry.count, 2);
  assert.equal(afterWindow.committedEntry.commitReason, 'timeout');
  assert.equal(afterWindow.state.history.length, 1);
  assert.equal(afterWindow.active.count, 1);
  assert.equal(afterWindow.active.after, 53);
});

test('applyUndoEvent commits the previous unit when the coalesce key changes', () => {
  const started = applyUndoEvent(createUndoState(), {
    coalesceKey: 'param:fx-1:amount',
    timestamp: 1000,
    before: 50,
    after: 60,
  });
  const switched = applyUndoEvent(started.state, {
    coalesceKey: 'param:fx-1:opacity',
    timestamp: 1050,
    before: 1,
    after: 0.8,
  });
  assert.equal(switched.action, 'commit-and-start');
  assert.equal(switched.committedEntry.coalesceKey, 'param:fx-1:amount');
  assert.equal(switched.committedEntry.commitReason, 'superseded');
  assert.equal(switched.state.history.length, 1);
  assert.equal(switched.active.coalesceKey, 'param:fx-1:opacity');
});

test('applyUndoEvent does not merge out-of-order timestamps', () => {
  const started = applyUndoEvent(createUndoState(), {
    coalesceKey: 'param:fx-1:amount',
    timestamp: 1000,
    after: 55,
  });
  const earlier = applyUndoEvent(started.state, {
    coalesceKey: 'param:fx-1:amount',
    timestamp: 900,
    after: 56,
  });
  assert.equal(earlier.action, 'commit-and-start');
  assert.equal(earlier.committedEntry.commitReason, 'superseded');
});

test('applyUndoEvent pushes discrete events immediately and commits active work', () => {
  const started = applyUndoEvent(createUndoState(), {
    coalesceKey: 'param:fx-1:amount',
    timestamp: 1000,
    before: 50,
    after: 60,
  });
  const discrete = applyUndoEvent(started.state, {
    coalesceKey: null,
    coalesceable: false,
    timestamp: 1010,
    label: 'remove fx-1',
    before: ['fx-1'],
    after: [],
  });
  assert.equal(discrete.action, 'commit-and-push');
  assert.equal(discrete.committedEntry.commitReason, 'action-change');
  assert.equal(discrete.state.history.length, 2);
  assert.equal(discrete.state.history[1].commitReason, 'discrete');
  assert.equal(discrete.active, null);

  const standalone = applyUndoEvent(createUndoState(), {
    coalesceKey: null,
    timestamp: 2000,
    label: 'add fx-3',
  });
  assert.equal(standalone.action, 'push');
  assert.equal(standalone.state.history.length, 1);
  assert.equal(standalone.entry.label, 'add fx-3');
});

test('applyUndoEvent validates events', () => {
  assertCode(() => applyUndoEvent(createUndoState(), { coalesceKey: 'param:a:b' }), 'INVALID_EVENT');
  assertCode(
    () => applyUndoEvent(createUndoState(), { coalesceKey: null, coalesceable: true, timestamp: 1 }),
    'INVALID_EVENT',
  );
  assertCode(() => applyUndoEvent(createUndoState(), null), 'INVALID_EVENT');
});

test('commitUndoUnit finalizes the active unit with reason and timestamp', () => {
  const started = applyUndoEvent(createUndoState(), {
    coalesceKey: 'param:fx-1:amount',
    timestamp: 1000,
    before: 50,
    after: 70,
  });
  const merged = applyUndoEvent(started.state, {
    coalesceKey: 'param:fx-1:amount',
    timestamp: 1200,
    after: 75,
  });
  const committed = commitUndoUnit(merged.state, { timestamp: 1300, reason: 'pointerup' });
  assert.equal(committed.entry.count, 2);
  assert.equal(committed.entry.before, 50);
  assert.equal(committed.entry.after, 75);
  assert.equal(committed.entry.commitReason, 'pointerup');
  assert.equal(committed.entry.endedAt, 1300);
  assert.equal(committed.state.active, null);
  assert.equal(committed.state.history.length, 1);
  assert.equal(merged.state.active.count, 2);

  const noActive = commitUndoUnit(createUndoState());
  assert.equal(noActive.entry, null);
});

test('shouldCommitUndo uses the coalesce window boundary', () => {
  const active = { lastAt: 1000 };
  assert.equal(shouldCommitUndo(active, { now: 1499, windowMs: 500 }), false);
  assert.equal(shouldCommitUndo(active, { now: 1500, windowMs: 500 }), true);
  assert.equal(shouldCommitUndo(active, { now: 1600, windowMs: 500 }), true);
  assert.equal(shouldCommitUndo(null, { now: 9999 }), false);
  assert.equal(shouldCommitUndo(active, { now: Number.NaN }), false);
});

test('resolveUndoCommit identifies commit and continuous slider phases', () => {
  assert.deepEqual(resolveUndoCommit({ phase: 'input', now: 1100, lastAt: 1000 }), {
    shouldCommit: false,
    reason: null,
  });
  assert.deepEqual(resolveUndoCommit({ phase: 'input', now: 1500, lastAt: 1000 }), {
    shouldCommit: true,
    reason: 'timeout',
  });
  for (const phase of ['change', 'pointerup', 'blur', 'enter', 'keyup', 'explicit']) {
    assert.deepEqual(resolveUndoCommit({ phase }), { shouldCommit: true, reason: phase });
  }
  assert.deepEqual(resolveUndoCommit({ phase: 'unknown' }), { shouldCommit: false, reason: null });
});

test('applyUndoCommit commits only when the decision says so', () => {
  const started = applyUndoEvent(createUndoState(), {
    coalesceKey: 'param:fx-1:amount',
    timestamp: 1000,
    after: 60,
  });
  const pending = applyUndoCommit(started.state, resolveUndoCommit({ phase: 'input', now: 1100, lastAt: 1000 }), {
    timestamp: 1100,
  });
  assert.equal(pending.entry, null);
  assert.equal(pending.state, started.state);

  const done = applyUndoCommit(started.state, resolveUndoCommit({ phase: 'pointerup' }), {
    timestamp: 1150,
  });
  assert.equal(done.entry.commitReason, 'pointerup');
  assert.equal(done.state.history.length, 1);
  assert.equal(done.state.active, null);
});

test('createParamUndoEvent builds a coalescable param event', () => {
  const event = createParamUndoEvent({
    effectId: 'fx-1',
    paramId: 'amount',
    timestamp: 1000,
    before: 50,
    after: 60,
  });
  assert.equal(event.coalesceKey, 'param:fx-1:amount');
  assert.equal(event.coalesceable, true);
  assert.equal(event.payload, 60);
  assert.equal(event.label, 'amount');
});

test('slider drag recipe coalesces into one undo history entry on pointerup', () => {
  const windowMs = DEFAULT_COALESCE_WINDOW_MS;
  let undo = createUndoState();
  const steps = [50, 55, 60, 65, 70];
  steps.forEach((value, index) => {
    const timestamp = 1000 + index * 80;
    undo = applyUndoEvent(undo, createParamUndoEvent({
      effectId: 'fx-1',
      paramId: 'amount',
      timestamp,
      before: index === 0 ? 50 : steps[index - 1],
      after: value,
    }), { windowMs }).state;
  });
  assert.equal(undo.active.count, steps.length);
  assert.equal(undo.history.length, 0);

  const decision = resolveUndoCommit({ phase: 'pointerup' });
  const finished = applyUndoCommit(undo, decision, { timestamp: 1400 });
  assert.equal(finished.state.history.length, 1);
  const entry = finished.state.history[0];
  assert.equal(entry.count, steps.length);
  assert.equal(entry.before, 50);
  assert.equal(entry.after, 70);
  assert.equal(entry.commitReason, 'pointerup');
  assert.equal(undo.active.count, steps.length);
});
