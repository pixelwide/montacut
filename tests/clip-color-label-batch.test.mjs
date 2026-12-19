import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CLIP_COLOR_LABEL_BATCH_VERSION,
  CLIP_COLOR_LABEL_PALETTE,
  CLIP_COLOR_LABEL_KEYS,
  CLIP_COLOR_LABEL_NAMES,
  CLIP_COLOR_LABEL_COLORS,
  CLIP_COLOR_LABEL_UI_HINTS,
  CLIP_COLOR_LABEL_FAILURE_REASONS,
  CLIP_COLOR_LABEL_FAILURE_MESSAGES,
  CLIP_COLOR_LABEL_BLOCK_REASONS,
  CLIP_COLOR_LABEL_FILTER_MODES,
  ClipColorLabelBatchError,
  isValidClipColorLabelKey,
  getClipColorLabelPaletteEntry,
  createClipColorLabelState,
  getClipColorLabel,
  getClipColorLabelMeta,
  assignClipColorLabel,
  clearClipColorLabel,
  applyClipColorLabelBatch,
  clearClipColorLabelBatch,
  createClipColorLabelSnapshot,
  restoreClipColorLabelSnapshot,
  undoClipColorLabel,
  filterClipIdsByColorLabel,
  countClipsByColorLabel,
  runClipColorLabelRecipe,
  serializeClipColorLabelState,
  deserializeClipColorLabelState,
} from '../src/modules/clip-color-label-batch.mjs';

const clips = [
  { id: 'c1', trackId: 't1' },
  { id: 'c2', trackId: 't1' },
  { id: 'c3', trackId: 't2' },
  { id: 'c4', trackId: 't2', locked: true },
  { id: 'c5', trackId: 't3', active: false },
];

const baseOptions = {
  clips,
  tracks: [
    { id: 't1', locked: false },
    { id: 't2', locked: false },
    { id: 't3', locked: false },
  ],
};

test('palette exposes fixed keys, Korean names, colors and icon-first UI hints', () => {
  assert.equal(CLIP_COLOR_LABEL_BATCH_VERSION, 1);
  assert.deepEqual(CLIP_COLOR_LABEL_KEYS, [
    'red',
    'orange',
    'yellow',
    'green',
    'blue',
    'purple',
    'gray',
  ]);
  assert.equal(CLIP_COLOR_LABEL_PALETTE.length, 7);
  assert.ok(Object.isFrozen(CLIP_COLOR_LABEL_PALETTE));
  assert.ok(CLIP_COLOR_LABEL_PALETTE.every((entry) => Object.isFrozen(entry)));
  assert.equal(new Set(CLIP_COLOR_LABEL_KEYS).size, 7);
  assert.equal(CLIP_COLOR_LABEL_NAMES.red, '빨강');
  assert.equal(CLIP_COLOR_LABEL_COLORS.blue, '#3b82f6');
  assert.equal(getClipColorLabelPaletteEntry('green').name, '초록');
  assert.equal(getClipColorLabelPaletteEntry('nope'), null);
  assert.equal(isValidClipColorLabelKey('red'), true);
  assert.equal(isValidClipColorLabelKey('pink'), false);
  assert.equal(isValidClipColorLabelKey(null), false);
  assert.equal(CLIP_COLOR_LABEL_UI_HINTS.presentation, 'color-dot');
  assert.equal(CLIP_COLOR_LABEL_UI_HINTS.menu, 'context');
  assert.equal(CLIP_COLOR_LABEL_UI_HINTS.clearIcon, 'label-off');
  assert.equal(CLIP_COLOR_LABEL_FILTER_MODES.includes('unlabeled'), true);
  assert.equal(CLIP_COLOR_LABEL_FAILURE_REASONS.LOCKED_TRACK, 'LOCKED_TRACK');
  assert.equal(CLIP_COLOR_LABEL_FAILURE_MESSAGES.LOCKED_TRACK, '잠긴 트랙');
  assert.equal(CLIP_COLOR_LABEL_BLOCK_REASONS.INVALID_LABEL, 'INVALID_LABEL');
});

test('state creation validates assignments and getters return label/meta', () => {
  const empty = createClipColorLabelState();
  assert.deepEqual(empty, { version: 1, assignments: {} });
  assert.equal(getClipColorLabel(empty, 'c1'), null);
  assert.equal(getClipColorLabelMeta(empty, 'c1'), null);

  const state = createClipColorLabelState({ assignments: { c1: 'red', c2: 'blue' } });
  assert.equal(getClipColorLabel(state, 'c1'), 'red');
  assert.deepEqual(getClipColorLabelMeta(state, 'c2'), {
    key: 'blue',
    name: '파랑',
    color: '#3b82f6',
    order: 4,
  });
  assert.equal(getClipColorLabel(state, 'missing'), null);
  assert.equal(getClipColorLabel(state, ''), null);

  assert.throws(
    () => createClipColorLabelState({ assignments: { c1: 'pink' } }),
    (error) => error instanceof ClipColorLabelBatchError && error.code === 'INVALID_STATE',
  );
  assert.throws(
    () => createClipColorLabelState({ assignments: [] }),
    (error) => error instanceof ClipColorLabelBatchError && error.code === 'INVALID_STATE',
  );
  assert.throws(
    () => createClipColorLabelState({ version: 2, assignments: {} }),
    (error) => error instanceof ClipColorLabelBatchError && error.code === 'INVALID_STATE',
  );
});

test('single clip assign/clear returns snapshot and does not mutate input state', () => {
  const state = createClipColorLabelState({ assignments: { c1: 'blue' } });
  const assign = assignClipColorLabel(state, 'c1', 'red');
  assert.equal(assign.ok, true);
  assert.equal(assign.status, 'applied');
  assert.equal(assign.labelKey, 'red');
  assert.deepEqual(assign.changes, [{ clipId: 'c1', before: 'blue', after: 'red' }]);
  assert.deepEqual(assign.snapshot, { version: 1, entries: [{ clipId: 'c1', before: 'blue' }] });
  assert.deepEqual(assign.state, { version: 1, assignments: { c1: 'red' } });
  assert.deepEqual(state, { version: 1, assignments: { c1: 'blue' } });

  const clear = clearClipColorLabel(assign.state, 'c1');
  assert.equal(clear.status, 'applied');
  assert.deepEqual(clear.changes, [{ clipId: 'c1', before: 'red', after: null }]);
  assert.deepEqual(clear.state, { version: 1, assignments: {} });

  const noop = clearClipColorLabel(clear.state, 'c1');
  assert.equal(noop.status, 'noop');
  assert.equal(noop.ok, true);
  assert.deepEqual(noop.snapshot.entries, []);
});

test('single assign with locked track rejects and returns reason without changing state', () => {
  const state = createClipColorLabelState();
  const result = assignClipColorLabel(state, 'c3', 'green', {
    clips,
    tracks: [
      { id: 't1', locked: false },
      { id: 't2', locked: true },
      { id: 't3', locked: false },
    ],
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.failed, [{ clipId: 'c3', reason: 'LOCKED_TRACK' }]);
  assert.equal(result.results[0].reason, 'LOCKED_TRACK');
  assert.deepEqual(result.state, { version: 1, assignments: {} });
});

test('batch assign applies to multiple selected clips and reports summary', () => {
  const state = createClipColorLabelState({ assignments: { c2: 'blue' } });
  const result = applyClipColorLabelBatch(state, {
    clipIds: ['c1', 'c2', 'c3'],
    labelKey: 'red',
    ...baseOptions,
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'applied');
  assert.deepEqual(result.changes, [
    { clipId: 'c1', before: null, after: 'red' },
    { clipId: 'c2', before: 'blue', after: 'red' },
    { clipId: 'c3', before: null, after: 'red' },
  ]);
  assert.deepEqual(result.unchanged, []);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.summary, { requested: 3, changed: 3, unchanged: 0, failed: 0 });
  assert.deepEqual(result.state, {
    version: 1,
    assignments: { c1: 'red', c2: 'red', c3: 'red' },
  });
  assert.deepEqual(result.snapshot, {
    version: 1,
    entries: [
      { clipId: 'c1', before: null },
      { clipId: 'c2', before: 'blue' },
      { clipId: 'c3', before: null },
    ],
  });
  assert.deepEqual(state, { version: 1, assignments: { c2: 'blue' } });
});

test('batch assign separates per-clip failures and applies the rest (partial)', () => {
  const state = createClipColorLabelState();
  const result = applyClipColorLabelBatch(state, {
    clipIds: ['c1', 'c2', 'c3', 'c4', 'c5', 'ghost'],
    labelKey: 'yellow',
    clips,
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.changes, [
    { clipId: 'c1', before: null, after: 'yellow' },
    { clipId: 'c2', before: null, after: 'yellow' },
    { clipId: 'c3', before: null, after: 'yellow' },
  ]);
  assert.deepEqual(result.failed, [
    { clipId: 'c4', reason: 'LOCKED_CLIP' },
    { clipId: 'c5', reason: 'INACTIVE_CLIP' },
    { clipId: 'ghost', reason: 'CLIP_NOT_FOUND' },
  ]);
  assert.deepEqual(result.summary, { requested: 6, changed: 3, unchanged: 0, failed: 3 });
  assert.equal(result.results.length, 6);
  assert.deepEqual(
    result.results.map((entry) => [entry.clipId, entry.status, entry.reason ?? null]),
    [
      ['c1', 'applied', null],
      ['c2', 'applied', null],
      ['c3', 'applied', null],
      ['c4', 'failed', 'LOCKED_CLIP'],
      ['c5', 'failed', 'INACTIVE_CLIP'],
      ['ghost', 'failed', 'CLIP_NOT_FOUND'],
    ],
  );
  assert.deepEqual(result.state.assignments, { c1: 'yellow', c2: 'yellow', c3: 'yellow' });
});

test('failure reason priority is missing > inactive > locked track > locked clip', () => {
  const state = createClipColorLabelState();
  const result = applyClipColorLabelBatch(state, {
    clipIds: ['missing', 'inactiveLocked', 'trackLocked', 'clipLocked'],
    labelKey: 'red',
    clips: [
      { id: 'inactiveLocked', trackId: 't1', active: false, locked: true },
      { id: 'trackLocked', trackId: 't1', locked: true },
      { id: 'clipLocked', trackId: 't2', locked: true },
    ],
    lockedTrackIds: ['t1'],
  });
  assert.equal(result.status, 'failed');
  assert.equal(result.ok, false);
  assert.deepEqual(result.failed, [
    { clipId: 'missing', reason: 'CLIP_NOT_FOUND' },
    { clipId: 'inactiveLocked', reason: 'INACTIVE_CLIP' },
    { clipId: 'trackLocked', reason: 'LOCKED_TRACK' },
    { clipId: 'clipLocked', reason: 'LOCKED_CLIP' },
  ]);
  assert.deepEqual(result.state, { version: 1, assignments: {} });
});

test('locked track from tracks array and lockedTrackIds are combined', () => {
  const state = createClipColorLabelState();
  const result = applyClipColorLabelBatch(state, {
    selectedClipIds: ['c1', 'c2', 'c3'],
    labelKey: 'green',
    clips,
    tracks: [
      { id: 't1', locked: true },
      { id: 't2', locked: false },
    ],
    lockedTrackIds: ['t2'],
  });
  assert.equal(result.status, 'failed');
  assert.equal(result.ok, false);
  assert.deepEqual(result.changes, []);
  assert.deepEqual(result.failed, [
    { clipId: 'c1', reason: 'LOCKED_TRACK' },
    { clipId: 'c2', reason: 'LOCKED_TRACK' },
    { clipId: 'c3', reason: 'LOCKED_TRACK' },
  ]);
});

test('clear batch clears labeled clips and reports locked tracks', () => {
  const state = createClipColorLabelState({
    assignments: { c1: 'red', c2: 'blue', c3: 'green' },
  });
  const result = clearClipColorLabelBatch(state, {
    clipIds: ['c1', 'c2', 'c3', 'c4'],
    clips,
    tracks: [{ id: 't1', locked: false }, { id: 't2', locked: true }],
  });
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.changes, [
    { clipId: 'c1', before: 'red', after: null },
    { clipId: 'c2', before: 'blue', after: null },
  ]);
  assert.deepEqual(result.unchanged, []);
  assert.deepEqual(result.failed, [
    { clipId: 'c3', reason: 'LOCKED_TRACK' },
    { clipId: 'c4', reason: 'LOCKED_TRACK' },
  ]);
  assert.deepEqual(result.state.assignments, { c3: 'green' });
  assert.deepEqual(result.snapshot.entries, [
    { clipId: 'c1', before: 'red' },
    { clipId: 'c2', before: 'blue' },
  ]);
});

test('batch duplicates are applied once and reported separately', () => {
  const state = createClipColorLabelState();
  const result = applyClipColorLabelBatch(state, {
    clipIds: ['c1', 'c1', 'c2', 'c1', 'c2'],
    labelKey: 'purple',
    ...baseOptions,
  });
  assert.equal(result.status, 'applied');
  assert.deepEqual(result.duplicates, ['c1', 'c2']);
  assert.deepEqual(result.changes, [
    { clipId: 'c1', before: null, after: 'purple' },
    { clipId: 'c2', before: null, after: 'purple' },
  ]);
  assert.deepEqual(result.summary, { requested: 2, changed: 2, unchanged: 0, failed: 0 });
});

test('state-only batch works without clips context and marks unchanged clips', () => {
  const state = createClipColorLabelState({ assignments: { c1: 'red' } });
  const result = applyClipColorLabelBatch(state, {
    clipIds: ['c1', 'c2'],
    labelKey: 'red',
  });
  assert.equal(result.status, 'applied');
  assert.deepEqual(result.unchanged, ['c1']);
  assert.deepEqual(result.changes, [{ clipId: 'c2', before: null, after: 'red' }]);
  assert.deepEqual(result.summary, { requested: 2, changed: 1, unchanged: 1, failed: 0 });
});

test('structural input errors are blocked and preserve prior state', () => {
  const state = createClipColorLabelState({ assignments: { c1: 'red' } });
  const cases = [
    [{ clipIds: 'c1', labelKey: 'blue' }, 'INVALID_SELECTION'],
    [{ clipIds: ['c1', ''], labelKey: 'blue' }, 'INVALID_SELECTION'],
    [{ clipIds: ['c1'], labelKey: 'pink' }, 'INVALID_LABEL'],
    [{ clipIds: ['c1'], labelKey: null }, 'INVALID_LABEL'],
    [{ clipIds: ['c1'], labelKey: 'blue', clips: 'bad' }, 'INVALID_CLIPS'],
    [{ clipIds: ['c1'], labelKey: 'blue', clips: [{ id: 'c1' }, { id: 'c1' }] }, 'INVALID_CLIPS'],
    [{ clipIds: ['c1'], labelKey: 'blue', tracks: 'bad' }, 'INVALID_TRACKS'],
    [{ clipIds: ['c1'], labelKey: 'blue', lockedTrackIds: 't1' }, 'INVALID_TRACKS'],
  ];
  for (const [request, code] of cases) {
    const result = applyClipColorLabelBatch(state, request);
    assert.equal(result.ok, false);
    assert.equal(result.status, 'blocked');
    assert.equal(result.blocked.code, code);
    assert.deepEqual(result.state, state);
  }

  const invalidState = applyClipColorLabelBatch({ version: 9, assignments: {} }, {
    clipIds: ['c1'],
    labelKey: 'red',
  });
  assert.equal(invalidState.status, 'blocked');
  assert.equal(invalidState.blocked.code, 'INVALID_STATE');

  const emptySelection = applyClipColorLabelBatch(state, { clipIds: [], labelKey: 'blue' });
  assert.equal(emptySelection.status, 'noop');
  assert.equal(emptySelection.ok, true);
  assert.deepEqual(emptySelection.state, state);
});

test('createClipColorLabelSnapshot captures previous labels for requested clips', () => {
  const state = createClipColorLabelState({ assignments: { c1: 'red', c2: 'blue' } });
  const explicit = createClipColorLabelSnapshot(state, ['c1', 'c3', 'c1']);
  assert.deepEqual(explicit, {
    version: 1,
    entries: [
      { clipId: 'c1', before: 'red' },
      { clipId: 'c3', before: null },
    ],
  });
  const all = createClipColorLabelSnapshot(state);
  assert.deepEqual(all.entries, [
    { clipId: 'c1', before: 'red' },
    { clipId: 'c2', before: 'blue' },
  ]);
  assert.throws(
    () => createClipColorLabelSnapshot(state, 'c1'),
    (error) => error instanceof ClipColorLabelBatchError && error.code === 'INVALID_SELECTION',
  );
});

test('restoreClipColorLabelSnapshot restores and deletes labels and is idempotent', () => {
  const current = createClipColorLabelState({ assignments: { c1: 'green', c2: 'blue', c3: 'yellow' } });
  const snapshot = {
    version: 1,
    entries: [
      { clipId: 'c1', before: 'red' },
      { clipId: 'c2', before: null },
      { clipId: 'c3', before: 'yellow' },
    ],
  };
  const result = restoreClipColorLabelSnapshot(current, snapshot);
  assert.equal(result.ok, true);
  assert.equal(result.status, 'restored');
  assert.deepEqual(result.restored, [
    { clipId: 'c1', from: 'green', to: 'red' },
    { clipId: 'c2', from: 'blue', to: null },
  ]);
  assert.deepEqual(result.unchanged, ['c3']);
  assert.deepEqual(result.state.assignments, { c1: 'red', c3: 'yellow' });
  assert.deepEqual(current.assignments, { c1: 'green', c2: 'blue', c3: 'yellow' });

  const again = restoreClipColorLabelSnapshot(result.state, snapshot);
  assert.equal(again.status, 'noop');
  assert.equal(again.ok, true);
  assert.deepEqual(again.restored, []);

  const undo = undoClipColorLabel(result.state, snapshot);
  assert.equal(undo.status, 'noop');
});

test('batch snapshot round-trips through JSON and restores previous labels', () => {
  const before = createClipColorLabelState({ assignments: { c1: 'red', c2: 'blue' } });
  const applied = applyClipColorLabelBatch(before, {
    clipIds: ['c1', 'c2', 'c3'],
    labelKey: 'green',
    ...baseOptions,
  });
  const serializedSnapshot = JSON.stringify(applied.snapshot);
  const restored = restoreClipColorLabelSnapshot(
    applied.state,
    JSON.parse(serializedSnapshot),
  );
  assert.equal(restored.status, 'restored');
  assert.deepEqual(restored.state, before);
});

test('invalid snapshots are blocked with INVALID_SNAPSHOT', () => {
  const state = createClipColorLabelState({ assignments: { c1: 'red' } });
  const cases = [
    null,
    { version: 2, entries: [] },
    { version: 1, entries: 'bad' },
    { version: 1, entries: [{ clipId: '', before: null }] },
    { version: 1, entries: [{ clipId: 'c1', before: 'pink' }] },
    { version: 1, entries: [{ clipId: 'c1', before: null }, { clipId: 'c1', before: 'red' }] },
  ];
  for (const snapshot of cases) {
    const result = restoreClipColorLabelSnapshot(state, snapshot);
    assert.equal(result.ok, false);
    assert.equal(result.status, 'blocked');
    assert.equal(result.blocked.code, 'INVALID_SNAPSHOT');
    assert.deepEqual(result.state, state);
  }
});

test('filterClipIdsByColorLabel supports include/exclude/unlabeled/labeled/all', () => {
  const state = createClipColorLabelState({
    assignments: { c1: 'red', c2: 'blue', c3: 'red', c4: 'green' },
  });
  const ids = ['c1', 'c2', 'c3', 'c4', 'c5', 'c2'];

  assert.deepEqual(
    filterClipIdsByColorLabel(state, ids, { labelKeys: ['red'] }),
    ['c1', 'c3'],
  );
  assert.deepEqual(
    filterClipIdsByColorLabel(state, ids, { mode: 'include', labelKeys: ['red', 'blue'] }),
    ['c1', 'c2', 'c3'],
  );
  assert.deepEqual(
    filterClipIdsByColorLabel(state, ids, { mode: 'exclude', labelKeys: ['red'] }),
    ['c2', 'c4', 'c5'],
  );
  assert.deepEqual(
    filterClipIdsByColorLabel(state, ids, { mode: 'unlabeled' }),
    ['c5'],
  );
  assert.deepEqual(
    filterClipIdsByColorLabel(state, ids, { mode: 'labeled' }),
    ['c1', 'c2', 'c3', 'c4'],
  );
  assert.deepEqual(filterClipIdsByColorLabel(state, ids), ['c1', 'c2', 'c3', 'c4', 'c5']);
  assert.deepEqual(
    filterClipIdsByColorLabel(state, ids, { mode: 'include', labelKey: 'blue' }),
    ['c2'],
  );
  assert.deepEqual(
    filterClipIdsByColorLabel(state, ids, { mode: 'include', labelKeys: [] }),
    [],
  );
  assert.deepEqual(
    filterClipIdsByColorLabel(state, ids, { mode: 'exclude', labelKeys: [] }),
    ['c1', 'c2', 'c3', 'c4', 'c5'],
  );
});

test('filter validates criteria and selection with INVALID_FILTER/INVALID_SELECTION', () => {
  const state = createClipColorLabelState({ assignments: { c1: 'red' } });
  assert.throws(
    () => filterClipIdsByColorLabel(state, ['c1'], { mode: 'nope' }),
    (error) => error instanceof ClipColorLabelBatchError && error.code === 'INVALID_FILTER',
  );
  assert.throws(
    () => filterClipIdsByColorLabel(state, ['c1'], { labelKeys: ['pink'] }),
    (error) => error instanceof ClipColorLabelBatchError && error.code === 'INVALID_FILTER',
  );
  assert.throws(
    () => filterClipIdsByColorLabel(state, ['c1'], { labelKeys: 5 }),
    (error) => error instanceof ClipColorLabelBatchError && error.code === 'INVALID_FILTER',
  );
  assert.throws(
    () => filterClipIdsByColorLabel(state, 'c1', { mode: 'unlabeled' }),
    (error) => error instanceof ClipColorLabelBatchError && error.code === 'INVALID_SELECTION',
  );
});

test('countClipsByColorLabel aggregates all palette keys and unlabeled clips', () => {
  const state = createClipColorLabelState({
    assignments: { c1: 'red', c2: 'red', c3: 'blue', c4: 'gray' },
  });
  const counts = countClipsByColorLabel(state, ['c1', 'c2', 'c3', 'c4', 'c5', 'c1']);
  assert.equal(counts.total, 5);
  assert.equal(counts.labeled, 4);
  assert.equal(counts.unlabeled, 1);
  assert.deepEqual(counts.byLabel, {
    red: 2,
    orange: 0,
    yellow: 0,
    green: 0,
    blue: 1,
    purple: 0,
    gray: 1,
  });
  assert.equal(counts.rows.length, 7);
  assert.deepEqual(counts.rows[0], {
    key: 'red',
    name: '빨강',
    color: '#ef4444',
    order: 0,
    count: 2,
  });
  assert.equal(counts.rows.find((row) => row.key === 'blue').count, 1);
  assert.equal(counts.rows.find((row) => row.key === 'green').count, 0);

  const empty = countClipsByColorLabel(state, []);
  assert.equal(empty.total, 0);
  assert.equal(empty.unlabeled, 0);
});

test('state serialization is stable, sorted, and round-trips', () => {
  const state = createClipColorLabelState({ assignments: { c2: 'blue', c1: 'red' } });
  const json = serializeClipColorLabelState(state);
  assert.equal(json, '{"version":1,"assignments":{"c1":"red","c2":"blue"}}');
  assert.deepEqual(deserializeClipColorLabelState(json), state);
  assert.deepEqual(deserializeClipColorLabelState(JSON.parse(json)), state);
  assert.deepEqual(
    deserializeClipColorLabelState('{"version":1,"assignments":{}}'),
    { version: 1, assignments: {} },
  );
});

test('deserialize rejects bad JSON, version, assignments, and label keys', () => {
  const badInputs = [
    '{',
    'null',
    '[]',
    '{"version":2,"assignments":{}}',
    '{"assignments":{}}',
    '{"version":1,"assignments":[]}',
    '{"version":1,"assignments":{"c1":"pink"}}',
  ];
  for (const input of badInputs) {
    assert.throws(
      () => deserializeClipColorLabelState(input),
      (error) => error instanceof ClipColorLabelBatchError && error.code === 'INVALID_STATE',
    );
  }
});

test('recipe runs assign/clear/undo with same batch judgment and keeps undo stack', () => {
  const state = createClipColorLabelState();
  const recipe = runClipColorLabelRecipe(
    state,
    [
      { type: 'assign', clipIds: ['c1', 'c2'], labelKey: 'red' },
      { type: 'assign', clipIds: ['c2', 'c3'], labelKey: 'blue' },
      { type: 'undo' },
      { type: 'clear', clipIds: ['c1'] },
    ],
    baseOptions,
  );
  assert.equal(recipe.ok, true);
  assert.equal(recipe.status, 'completed');
  assert.equal(recipe.undoDepth, 2);
  assert.deepEqual(
    recipe.steps.map((step) => [step.type, step.status, step.ok]),
    [
      ['assign', 'applied', true],
      ['assign', 'applied', true],
      ['undo', 'restored', true],
      ['clear', 'applied', true],
    ],
  );
  // after undo of second assign, c2/c3 return to previous labels, then c1 cleared
  assert.deepEqual(recipe.state, { version: 1, assignments: { c2: 'red' } });
  assert.deepEqual(recipe.steps[2].restored, [
    { clipId: 'c2', from: 'blue', to: 'red' },
    { clipId: 'c3', from: 'blue', to: null },
  ]);
});

test('recipe reports locked track failure as partial while applying others', () => {
  const state = createClipColorLabelState();
  const recipe = runClipColorLabelRecipe(
    state,
    [{ type: 'assign', clipIds: ['c1', 'c3'], labelKey: 'green' }],
    { clips, lockedTrackIds: ['t2'] },
  );
  assert.equal(recipe.ok, true);
  assert.equal(recipe.status, 'completed');
  assert.equal(recipe.steps[0].status, 'partial');
  assert.deepEqual(recipe.steps[0].failed, [{ clipId: 'c3', reason: 'LOCKED_TRACK' }]);
  assert.deepEqual(recipe.state.assignments, { c1: 'green' });
});

test('recipe supports filter/count queries and restore steps', () => {
  const state = createClipColorLabelState({ assignments: { c1: 'red', c2: 'blue' } });
  const snapshot = createClipColorLabelSnapshot(state, ['c1']);
  const recipe = runClipColorLabelRecipe(state, [
    { type: 'filter', clipIds: ['c1', 'c2', 'c3'], criteria: { labelKeys: ['red'] } },
    { type: 'count', clipIds: ['c1', 'c2', 'c3'] },
    { type: 'clear', clipIds: ['c1'] },
    { type: 'restore', snapshot },
  ]);
  assert.equal(recipe.ok, true);
  assert.equal(recipe.status, 'completed');
  assert.deepEqual(recipe.steps[0].clipIds, ['c1']);
  assert.equal(recipe.steps[1].counts.total, 3);
  assert.equal(recipe.steps[1].counts.unlabeled, 1);
  assert.equal(recipe.steps[3].status, 'restored');
  assert.deepEqual(recipe.state, state);
});

test('recipe handles unknown command, nothing-to-undo, invalid recipe and invalid steps', () => {
  const state = createClipColorLabelState({ assignments: { c1: 'red' } });
  const emptyUndo = runClipColorLabelRecipe(state, [{ type: 'undo' }]);
  assert.equal(emptyUndo.ok, false);
  assert.equal(emptyUndo.status, 'partial');
  assert.equal(emptyUndo.steps[0].blocked.code, 'NOTHING_TO_UNDO');

  const unknown = runClipColorLabelRecipe(state, [{ type: 'explode' }]);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.steps[0].blocked.code, 'UNKNOWN_COMMAND');
  assert.deepEqual(unknown.state, state);

  const nonArray = runClipColorLabelRecipe(state, 'bad');
  assert.equal(nonArray.ok, false);
  assert.equal(nonArray.status, 'blocked');
  assert.equal(nonArray.blocked.code, 'INVALID_RECIPE');

  const badStep = runClipColorLabelRecipe(state, [null]);
  assert.equal(badStep.ok, false);
  assert.equal(badStep.steps[0].blocked.code, 'INVALID_RECIPE');

  const blockedFilter = runClipColorLabelRecipe(state, [
    { type: 'filter', clipIds: ['c1'], criteria: { mode: 'nope' } },
  ]);
  assert.equal(blockedFilter.ok, false);
  assert.equal(blockedFilter.steps[0].blocked.code, 'INVALID_FILTER');
});

test('end-to-end Sunday review flow: batch label, partial lock failure, filter, count, undo', () => {
  const initial = createClipColorLabelState({ assignments: { c1: 'gray' } });
  const assigned = applyClipColorLabelBatch(initial, {
    clipIds: ['c1', 'c2', 'c3'],
    labelKey: 'red',
    clips,
    tracks: [
      { id: 't1', locked: false },
      { id: 't2', locked: true },
      { id: 't3', locked: false },
    ],
  });
  assert.equal(assigned.status, 'partial');
  assert.deepEqual(assigned.failed, [{ clipId: 'c3', reason: 'LOCKED_TRACK' }]);
  assert.deepEqual(assigned.state.assignments, { c1: 'red', c2: 'red' });

  const allIds = ['c1', 'c2', 'c3', 'c4', 'c5'];
  assert.deepEqual(
    filterClipIdsByColorLabel(assigned.state, allIds, { labelKeys: ['red'] }),
    ['c1', 'c2'],
  );
  assert.deepEqual(
    filterClipIdsByColorLabel(assigned.state, allIds, { mode: 'unlabeled' }),
    ['c3', 'c4', 'c5'],
  );
  const counts = countClipsByColorLabel(assigned.state, allIds);
  assert.equal(counts.total, 5);
  assert.equal(counts.labeled, 2);
  assert.equal(counts.unlabeled, 3);
  assert.equal(counts.byLabel.red, 2);

  const undone = restoreClipColorLabelSnapshot(assigned.state, assigned.snapshot);
  assert.equal(undone.status, 'restored');
  assert.deepEqual(undone.state, initial);
});
