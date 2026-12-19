import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RUBBERBAND_MODES,
  applyRubberband,
  clickEmpty,
  compareClips,
  createSelectionState,
  diffSelection,
  getSelectedClips,
  getSelectedIds,
  indexClips,
  isSelected,
  normalizeModifiers,
  normalizeSelectionState,
  pruneSelection,
  selectClip,
  selectRange,
  setSelection,
  sortClips,
  sortIdsByTimeline,
  toggleClip,
} from '../src/modules/clip-selection.mjs';

const CLIPS = [
  { id: 'a', track: 0, start: 0, end: 10 },
  { id: 'b', track: 0, start: 10, end: 20 },
  { id: 'c', track: 0, start: 20, end: 30 },
  { id: 'd', track: 1, start: 0, end: 10 },
  { id: 'e', track: 1, start: 10, end: 20 },
  { id: 'f', track: 2, start: 5, end: 15 },
];

function sel(...ids) {
  return createSelectionState({ selectedIds: ids, anchorId: ids[0] ?? null });
}

test('createSelectionState defaults to empty frozen state', () => {
  const state = createSelectionState();
  assert.deepEqual(state, { selectedIds: [], anchorId: null });
  assert.equal(Object.isFrozen(state), true);
  assert.equal(Object.isFrozen(state.selectedIds), true);
});

test('createSelectionState deduplicates ids and rejects invalid anchor', () => {
  const state = createSelectionState({
    selectedIds: ['a', 'a', '', null, 3, 3],
    anchorId: '',
  });
  assert.deepEqual(state, { selectedIds: ['a', 3], anchorId: null });
});

test('single click replaces selection and reports changes', () => {
  const prev = sel('a');
  const result = selectClip(prev, CLIPS, 'b');
  assert.deepEqual(result.state, { selectedIds: ['b'], anchorId: 'b' });
  assert.deepEqual(result.changes, { added: ['b'], removed: ['a'] });
  assert.equal(result.changed, true);
  assert.equal(result.selectionChanged, true);
});

test('single click on same selected clip is unchanged', () => {
  const prev = sel('b');
  const result = selectClip(prev, CLIPS, 'b');
  assert.deepEqual(result.state, prev);
  assert.deepEqual(result.changes, { added: [], removed: [] });
  assert.equal(result.changed, false);
  assert.equal(result.selectionChanged, false);
});

test('single click on multi-selection collapses to one clip', () => {
  const prev = sel('a', 'b', 'c');
  const result = selectClip(prev, CLIPS, 'c');
  assert.deepEqual(result.state.selectedIds, ['c']);
  assert.deepEqual(result.changes, { added: [], removed: ['a', 'b'] });
});

test('toggle click adds and removes clips and moves anchor', () => {
  const start = sel('a');
  const added = selectClip(start, CLIPS, 'c', 'toggle');
  assert.deepEqual(added.state, { selectedIds: ['a', 'c'], anchorId: 'c' });
  assert.deepEqual(added.changes, { added: ['c'], removed: [] });

  const removed = selectClip(added.state, CLIPS, 'a', 'toggle');
  assert.deepEqual(removed.state, { selectedIds: ['c'], anchorId: 'a' });
  assert.deepEqual(removed.changes, { added: [], removed: ['a'] });
});

test('keyboard modifier object maps ctrl/meta to toggle', () => {
  const prev = sel('a');
  const ctrl = selectClip(prev, CLIPS, 'b', { ctrlKey: true });
  assert.deepEqual(ctrl.state.selectedIds, ['a', 'b']);
  const meta = selectClip(prev, CLIPS, 'b', { metaKey: true });
  assert.deepEqual(meta.state.selectedIds, ['a', 'b']);
});

test('toggle click on unselected clip keeps deterministic order', () => {
  const prev = createSelectionState({ selectedIds: ['f'], anchorId: 'f' });
  const result = selectClip(prev, CLIPS, 'a', 'toggle');
  assert.deepEqual(result.state.selectedIds, ['a', 'f']);
  assert.deepEqual(result.changes, { added: ['a'], removed: [] });
});

test('shift range selects inclusive anchor..target forward and backward', () => {
  const prev = createSelectionState({ selectedIds: ['b'], anchorId: 'b' });
  const forward = selectClip(prev, CLIPS, 'd', 'shift');
  assert.deepEqual(forward.state, {
    selectedIds: ['b', 'c', 'd'],
    anchorId: 'b',
  });
  assert.deepEqual(forward.changes, { added: ['c', 'd'], removed: [] });

  const backward = selectClip(prev, CLIPS, 'a', 'shift');
  assert.deepEqual(backward.state, {
    selectedIds: ['a', 'b'],
    anchorId: 'b',
  });
  assert.deepEqual(backward.changes, { added: ['a'], removed: [] });
});

test('shift range without anchor selects just the target', () => {
  const prev = createSelectionState();
  const result = selectClip(prev, CLIPS, 'c', 'shift');
  assert.deepEqual(result.state, { selectedIds: ['c'], anchorId: 'c' });
});

test('shift range across tracks follows timeline order (track then start)', () => {
  const prev = createSelectionState({ selectedIds: ['b'], anchorId: 'b' });
  const result = selectRange(prev, CLIPS, 'e');
  assert.deepEqual(result.state.selectedIds, ['b', 'c', 'd', 'e']);
});

test('shift+ctrl range adds range to existing selection', () => {
  const prev = createSelectionState({ selectedIds: ['a'], anchorId: 'a' });
  const result = selectClip(prev, CLIPS, 'c', { shiftKey: true, ctrlKey: true });
  assert.deepEqual(result.state, {
    selectedIds: ['a', 'b', 'c'],
    anchorId: 'a',
  });
});

test('range selection with stale anchor falls back to target', () => {
  const prev = createSelectionState({ selectedIds: ['a'], anchorId: 'gone' });
  const result = selectRange(prev, CLIPS, 'b');
  assert.deepEqual(result.state, { selectedIds: ['b'], anchorId: 'b' });
});

test('clickEmpty clears selection and anchor', () => {
  const prev = sel('a', 'b');
  const result = clickEmpty(prev, CLIPS);
  assert.deepEqual(result.state, { selectedIds: [], anchorId: null });
  assert.deepEqual(result.changes, { added: [], removed: ['a', 'b'] });
  assert.equal(result.changed, true);
});

test('clickEmpty with toggle modifier keeps selection', () => {
  const prev = sel('a', 'b');
  const result = clickEmpty(prev, CLIPS, { ctrlKey: true });
  assert.deepEqual(result.state, prev);
  assert.deepEqual(result.changes, { added: [], removed: [] });
  assert.equal(result.changed, false);
});

test('unknown clip id behaves like empty click', () => {
  const prev = sel('a', 'b');
  const cleared = selectClip(prev, CLIPS, 'missing');
  assert.deepEqual(cleared.state, { selectedIds: [], anchorId: null });
  const kept = selectClip(prev, CLIPS, 'missing', 'toggle');
  assert.deepEqual(kept.state, prev);
});

test('toggleClip convenience wrapper toggles selection', () => {
  const result = toggleClip(createSelectionState(), CLIPS, 'd');
  assert.deepEqual(result.state, { selectedIds: ['d'], anchorId: 'd' });
});

test('deleted clip ids and anchor are pruned', () => {
  const prev = createSelectionState({
    selectedIds: ['a', 'b', 'gone'],
    anchorId: 'gone',
  });
  const result = pruneSelection(prev, CLIPS);
  assert.deepEqual(result.state, { selectedIds: ['a', 'b'], anchorId: null });
  assert.deepEqual(result.changes, { added: [], removed: ['gone'] });
  assert.equal(result.selectionChanged, true);
});

test('pruneSelection is a no-op when everything exists', () => {
  const prev = createSelectionState({ selectedIds: ['a', 'b'], anchorId: 'a' });
  const result = pruneSelection(prev, CLIPS);
  assert.deepEqual(result.state, prev);
  assert.equal(result.changed, false);
});

test('setSelection filters unknown ids, dedupes and sorts', () => {
  const prev = sel('a');
  const result = setSelection(prev, CLIPS, ['e', 'a', 'e', 'ghost', 'b']);
  assert.deepEqual(result.state, {
    selectedIds: ['a', 'b', 'e'],
    anchorId: 'a',
  });
  assert.deepEqual(result.changes, { added: ['b', 'e'], removed: [] });
});

test('setSelection anchor option: null clears, valid id sets, invalid clears', () => {
  const prev = sel('a');
  const cleared = setSelection(prev, CLIPS, ['a', 'b'], { anchorId: null });
  assert.equal(cleared.state.anchorId, null);

  const set = setSelection(prev, CLIPS, ['a', 'b'], { anchorId: 'b' });
  assert.equal(set.state.anchorId, 'b');

  const invalid = setSelection(prev, CLIPS, ['a'], { anchorId: 'ghost' });
  assert.equal(invalid.state.anchorId, null);
});

test('setSelection with non-array ids clears selection', () => {
  const prev = sel('a', 'b');
  const result = setSelection(prev, CLIPS, null);
  assert.deepEqual(result.state, { selectedIds: [], anchorId: null });
});

test('rubberband selects clips overlapping time and track range', () => {
  const prev = createSelectionState();
  const result = applyRubberband(prev, CLIPS, {
    start: 0,
    end: 15,
    trackStart: 0,
    trackEnd: 1,
  });
  assert.deepEqual(result.state.selectedIds, ['a', 'b', 'd', 'e']);
  assert.equal(result.state.anchorId, 'a');
});

test('rubberband overlap is inclusive at boundaries', () => {
  const prev = createSelectionState();
  const result = applyRubberband(prev, CLIPS, {
    start: 10,
    end: 20,
    trackStart: 0,
    trackEnd: 0,
  });
  assert.deepEqual(result.state.selectedIds, ['a', 'b', 'c']);
});

test('rubberband with reversed time and track bounds is normalized', () => {
  const prev = createSelectionState();
  const result = applyRubberband(prev, CLIPS, {
    start: 20,
    end: 10,
    trackStart: 1,
    trackEnd: 0,
  });
  assert.deepEqual(result.state.selectedIds, ['a', 'b', 'c', 'd', 'e']);
});

test('rubberband with NaN or missing bounds leaves state unchanged', () => {
  const prev = sel('a');
  const nanTime = applyRubberband(prev, CLIPS, {
    start: Number.NaN,
    end: 10,
    trackStart: 0,
    trackEnd: 1,
  });
  assert.deepEqual(nanTime.state, prev);
  assert.equal(nanTime.changed, false);

  const nanTrack = applyRubberband(prev, CLIPS, {
    start: 0,
    end: 10,
    trackStart: 0,
    trackEnd: Number.NaN,
  });
  assert.deepEqual(nanTrack.state, prev);

  const missing = applyRubberband(prev, CLIPS, null);
  assert.deepEqual(missing.state, prev);
});

test('rubberband add mode unions with existing selection', () => {
  const prev = sel('f');
  const result = applyRubberband(
    prev,
    CLIPS,
    { start: 0, end: 5, trackStart: 0, trackEnd: 0 },
    { additive: true },
  );
  assert.deepEqual(result.state.selectedIds, ['a', 'f']);
  assert.deepEqual(result.changes, { added: ['a'], removed: [] });
  assert.equal(result.state.anchorId, 'f');
});

test('rubberband add mode accepts shift/ctrl keyboard modifiers', () => {
  const prev = sel('f');
  const result = applyRubberband(
    prev,
    CLIPS,
    { start: 0, end: 5, trackStart: 0, trackEnd: 0 },
    { shiftKey: true },
  );
  assert.deepEqual(result.state.selectedIds, ['a', 'f']);
});

test('rubberband subtract mode removes hits and keeps rest', () => {
  const prev = sel('a', 'b', 'c');
  const result = applyRubberband(
    prev,
    CLIPS,
    { start: 11, end: 19, trackStart: 0, trackEnd: 0 },
    { subtractive: true },
  );
  assert.deepEqual(result.state.selectedIds, ['a', 'c']);
  assert.deepEqual(result.changes, { added: [], removed: ['b'] });
  assert.equal(result.state.anchorId, 'a');
});

test('rubberband subtract accepts altKey and mode string', () => {
  const prev = sel('a', 'b');
  const alt = applyRubberband(
    prev,
    CLIPS,
    { start: 0, end: 9, trackStart: 0, trackEnd: 0 },
    { altKey: true },
  );
  assert.deepEqual(alt.state.selectedIds, ['b']);

  const mode = applyRubberband(
    prev,
    CLIPS,
    { start: 0, end: 9, trackStart: 0, trackEnd: 0 },
    { mode: RUBBERBAND_MODES.SUBTRACT },
  );
  assert.deepEqual(mode.state.selectedIds, ['b']);
});

test('rubberband with no hits clears selection in replace mode', () => {
  const prev = sel('a');
  const result = applyRubberband(prev, CLIPS, {
    start: 100,
    end: 200,
    trackStart: 0,
    trackEnd: 2,
  });
  assert.deepEqual(result.state, { selectedIds: [], anchorId: null });
  assert.deepEqual(result.changes, { added: [], removed: ['a'] });
});

test('rubberband supports string track ids', () => {
  const clips = [
    { id: 'x', track: 'video', start: 0, end: 5 },
    { id: 'y', track: 'audio', start: 0, end: 5 },
  ];
  const result = applyRubberband(createSelectionState(), clips, {
    start: 0,
    end: 5,
    trackStart: 'audio',
    trackEnd: 'audio',
  });
  assert.deepEqual(result.state.selectedIds, ['y']);
});

test('invalid clips (NaN, missing fields, reversed interval) are handled', () => {
  const clips = [
    { id: 'ok', track: 0, start: 5, end: 10 },
    { id: 'reversed', track: 0, start: 20, end: 10 },
    { id: 'nan', track: 0, start: Number.NaN, end: 5 },
    { id: 'bad-track', track: {}, start: 0, end: 5 },
    { id: '', track: 0, start: 0, end: 5 },
    null,
  ];
  const sorted = sortClips(clips);
  assert.deepEqual(sorted.map((c) => c.id), ['ok', 'reversed']);
  assert.deepEqual(
    sorted.map((c) => [c.start, c.end]),
    [
      [5, 10],
      [20, 10],
    ],
  );

  const result = applyRubberband(createSelectionState(), clips, {
    start: 15,
    end: 15,
    trackStart: 0,
    trackEnd: 0,
  });
  assert.deepEqual(result.state.selectedIds, ['reversed']);
});

test('duplicate clip ids keep first definition', () => {
  const clips = [
    { id: 'dup', track: 1, start: 50, end: 60 },
    { id: 'dup', track: 0, start: 0, end: 5 },
  ];
  const index = indexClips(clips);
  assert.equal(index.list.length, 1);
  assert.equal(index.list[0].track, 1);
  assert.deepEqual(sortClips(clips).map((c) => c.track), [1]);
});

test('deterministic sorting: numeric tracks, then start, end, id', () => {
  const clips = [
    { id: 'z', track: 1, start: 0, end: 5 },
    { id: 'b', track: 0, start: 10, end: 20 },
    { id: 'a', track: 0, start: 10, end: 20 },
    { id: 'early', track: 0, start: 0, end: 5 },
    { id: 'short', track: 0, start: 10, end: 15 },
  ];
  assert.deepEqual(
    sortClips(clips).map((c) => c.id),
    ['early', 'short', 'a', 'b', 'z'],
  );
  assert.ok(compareClips(clips[1], clips[2]) > 0);
});

test('mixed numeric and string tracks sort deterministically', () => {
  const clips = [
    { id: 'str-b', track: 'b', start: 0, end: 1 },
    { id: 'num-2', track: 2, start: 0, end: 1 },
    { id: 'str-a', track: 'a', start: 0, end: 1 },
    { id: 'num-1', track: 1, start: 0, end: 1 },
  ];
  assert.deepEqual(
    sortClips(clips).map((c) => c.id),
    ['num-1', 'num-2', 'str-a', 'str-b'],
  );
});

test('getSelectedClips and getSelectedIds return timeline order', () => {
  const state = createSelectionState({ selectedIds: ['f', 'c', 'a'] });
  assert.deepEqual(getSelectedIds(state, CLIPS), ['a', 'c', 'f']);
  assert.deepEqual(
    getSelectedClips(state, CLIPS).map((c) => c.id),
    ['a', 'c', 'f'],
  );
});

test('sortIdsByTimeline drops unknown and duplicate ids', () => {
  assert.deepEqual(
    sortIdsByTimeline(['e', 'a', 'e', 'nope', 'b'], CLIPS),
    ['a', 'b', 'e'],
  );
  assert.deepEqual(sortIdsByTimeline(null, CLIPS), []);
});

test('isSelected checks membership without mutating', () => {
  const state = sel('a', 'b');
  assert.equal(isSelected(state, 'a'), true);
  assert.equal(isSelected(state, 'c'), false);
  assert.equal(isSelected(null, 'a'), false);
});

test('diffSelection reports added and removed deterministically', () => {
  assert.deepEqual(diffSelection(['a', 'b', 'c'], ['b', 'c', 'd', 'e']), {
    added: ['d', 'e'],
    removed: ['a'],
  });
  assert.deepEqual(diffSelection(null, undefined), { added: [], removed: [] });
});

test('normalizeSelectionState cleans stale ids and reorders', () => {
  const state = createSelectionState({
    selectedIds: ['e', 'gone', 'a'],
    anchorId: 'e',
  });
  assert.deepEqual(normalizeSelectionState(state, CLIPS), {
    selectedIds: ['a', 'e'],
    anchorId: 'e',
  });
});

test('normalizeModifiers handles strings, keyboard flags and invalid input', () => {
  assert.deepEqual(normalizeModifiers(undefined), {
    toggle: false,
    range: false,
    additive: false,
    subtractive: false,
  });
  assert.equal(normalizeModifiers('shift').range, true);
  assert.equal(normalizeModifiers('cmd').toggle, true);
  assert.equal(normalizeModifiers('add').additive, true);
  assert.equal(normalizeModifiers({ altKey: true }).subtractive, true);
  assert.equal(normalizeModifiers(42).toggle, false);
});

test('input state and clips are not mutated', () => {
  const clips = CLIPS.map((c) => ({ ...c }));
  const snapshot = JSON.stringify(clips);
  const state = sel('a', 'b');
  const stateSnapshot = JSON.stringify(state);
  selectClip(state, clips, 'c', 'shift');
  applyRubberband(state, clips, {
    start: 0,
    end: 30,
    trackStart: 0,
    trackEnd: 2,
  });
  pruneSelection(state, clips);
  assert.equal(JSON.stringify(clips), snapshot);
  assert.equal(JSON.stringify(state), stateSnapshot);
});

test('empty clip list and non-array clips are safe', () => {
  const prev = sel('a');
  const result = selectClip(prev, [], 'a');
  assert.deepEqual(result.state, { selectedIds: [], anchorId: null });
  assert.deepEqual(result.changes, { added: [], removed: ['a'] });
  assert.deepEqual(sortClips(null), []);
  assert.deepEqual(indexClips(undefined).list, []);
});

test('point clips (start === end) overlap only when inside range', () => {
  const clips = [{ id: 'pt', track: 0, start: 10, end: 10 }];
  const inside = applyRubberband(createSelectionState(), clips, {
    start: 0,
    end: 10,
    trackStart: 0,
    trackEnd: 0,
  });
  assert.deepEqual(inside.state.selectedIds, ['pt']);
  const outside = applyRubberband(createSelectionState(), clips, {
    start: 11,
    end: 20,
    trackStart: 0,
    trackEnd: 0,
  });
  assert.deepEqual(outside.state.selectedIds, []);
});

test('additive single select union and subtractive single select removal', () => {
  const prev = sel('a');
  const added = selectClip(prev, CLIPS, 'c', { additive: true });
  assert.deepEqual(added.state, { selectedIds: ['a', 'c'], anchorId: 'c' });
  const removed = selectClip(added.state, CLIPS, 'a', { subtractive: true });
  assert.deepEqual(removed.state, { selectedIds: ['c'], anchorId: 'c' });
});
