import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_MAX_CPS,
  DEFAULT_MIN_DURATION_MS,
  ISSUE_CODES,
  createCue,
  createState,
  insertCue,
  updateCueText,
  setCueSpeaker,
  setCueStyleRef,
  selectCue,
  setEditingCue,
  clampCueTiming,
  setCueTiming,
  adjustCueStart,
  adjustCueEnd,
  splitCue,
  mergeCueWithNext,
  deleteCue,
  shiftAllTimes,
  scaleAllTimes,
  setPlayhead,
  setFilter,
  countCpsCharacters,
  validateTimeline,
  getActiveCue,
  getActiveCues,
  getVisibleCues,
  getViewState,
  createUndoSnapshot,
  restoreSnapshot,
  undo,
  applyOperation,
  applyOperations,
} from '../src/modules/subtitle-edit-ui.mjs';

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function baseState() {
  return createState({
    cues: [
      { id: 'a', startMs: 0, endMs: 1000, text: 'Hello there', speaker: 'A', styleRef: 's1' },
      { id: 'b', startMs: 1000, endMs: 2000, text: 'General Kenobi', speaker: 'B' },
      { id: 'c', startMs: 2000, endMs: 3000, text: 'Third cue', speaker: 'A' },
    ],
  });
}

test('createCue: defaults, rounding, and input validation', () => {
  const cue = createCue({ startMs: 10.4, endMs: 20.6 });
  assert.deepEqual(cue, {
    id: null,
    startMs: 10,
    endMs: 21,
    text: '',
    speaker: null,
    styleRef: null,
    selected: false,
    editing: false,
  });

  assert.throws(() => createCue({ startMs: Number.NaN }), RangeError);
  assert.throws(() => createCue({ startMs: Infinity }), RangeError);
  assert.throws(() => createCue({ text: 5 }), TypeError);
  assert.throws(() => createCue({ id: '' }), TypeError);
  assert.throws(() => createCue({ speaker: 3 }), TypeError);
  assert.throws(() => createCue({ styleRef: 3 }), TypeError);
});

test('createState: sorts cues, allocates ids, normalizes selection/editing', () => {
  const state = createState({
    cues: [
      { startMs: 2000, endMs: 2500, text: 'late', selected: true, editing: true },
      { startMs: 0, endMs: 500, text: 'early', selected: true, editing: true },
    ],
    playheadMs: -50,
    filter: { speaker: 'A', warningsOnly: 1 },
  });
  assert.deepEqual(state.cues.map((cue) => cue.text), ['early', 'late']);
  assert.equal(state.cues[0].id, 'cue-1');
  assert.equal(state.cues[1].id, 'cue-2');
  assert.equal(state.cues[0].selected, true);
  assert.equal(state.cues[1].selected, false);
  assert.equal(state.cues[0].editing, true);
  assert.equal(state.cues[1].editing, false);
  assert.equal(state.playheadMs, 0);
  assert.deepEqual(state.filter, { speaker: 'A', warningsOnly: true });
  assert.equal(state.previous, null);

  assert.throws(
    () => createState({ cues: [{ id: 'x' }, { id: 'x' }] }),
    /Duplicate cue id/,
  );
});

test('insertCue: auto id, explicit id, duplicate check, selection exclusivity, immutability', () => {
  const initial = deepFreeze(baseState());
  const added = insertCue(initial, {
    startMs: 3000,
    endMs: 4000,
    text: 'new',
    selected: true,
  });
  assert.equal(added.cues.length, 4);
  const inserted = added.cues.find((cue) => cue.text === 'new');
  assert.equal(inserted.id, 'cue-1');
  assert.equal(inserted.selected, true);
  assert.equal(added.cues.filter((cue) => cue.selected).length, 1);
  assert.equal(added.previous.cues.length, 3);
  assert.equal(initial.cues.length, 3);

  const explicit = insertCue(added, { id: 'cue-10', startMs: 5000, endMs: 5500, text: 'x' });
  assert.equal(explicit.nextId, 11);
  assert.throws(() => insertCue(added, { id: 'a' }), /Duplicate cue id/);
});

test('updateCueText: allows empty text, no-op returns same state, validates types', () => {
  const state = baseState();
  const cleared = updateCueText(state, 'a', '');
  assert.equal(cleared.cues.find((cue) => cue.id === 'a').text, '');
  assert.notEqual(cleared, state);
  assert.equal(updateCueText(cleared, 'a', ''), cleared);
  assert.throws(() => updateCueText(state, 'a', 123), TypeError);
  assert.throws(() => updateCueText(state, 'missing', 'x'), /Unknown cue/);
});

test('setCueSpeaker and setCueStyleRef: update fields and no-op on same value', () => {
  const state = baseState();
  const spoke = setCueSpeaker(state, 'b', 'A');
  assert.equal(spoke.cues.find((cue) => cue.id === 'b').speaker, 'A');
  assert.equal(setCueSpeaker(spoke, 'b', 'A'), spoke);
  assert.equal(setCueSpeaker(spoke, 'b', null).cues.find((cue) => cue.id === 'b').speaker, null);

  const styled = setCueStyleRef(state, 'b', 's2');
  assert.equal(styled.cues.find((cue) => cue.id === 'b').styleRef, 's2');
  assert.equal(setCueStyleRef(styled, 'b', 's2'), styled);
});

test('selectCue and setEditingCue: single selection/editing and clearing', () => {
  const state = baseState();
  const selected = selectCue(state, 'b');
  assert.deepEqual(selected.cues.map((cue) => cue.selected), [false, true, false]);
  assert.equal(selectCue(selected, 'b'), selected);

  const editing = setEditingCue(selected, 'c');
  assert.deepEqual(editing.cues.map((cue) => cue.editing), [false, false, true]);

  const clearedSelection = selectCue(editing, null);
  assert.equal(clearedSelection.cues.some((cue) => cue.selected), false);
  const clearedEditing = setEditingCue(clearedSelection, null);
  assert.equal(clearedEditing.cues.some((cue) => cue.editing), false);
  assert.throws(() => selectCue(state, 'missing'), /Unknown cue/);
});

test('clampCueTiming: clamps to neighbors, allows touching, reports clamped flags', () => {
  const state = baseState();

  const startClamp = clampCueTiming(state, 'b', { startMs: 200 });
  assert.deepEqual(
    { startMs: startClamp.startMs, endMs: startClamp.endMs },
    { startMs: 1000, endMs: 2000 },
  );
  assert.equal(startClamp.clamped.start, true);
  assert.equal(startClamp.clamped.end, false);

  const endClamp = clampCueTiming(state, 'b', { endMs: 5000 });
  assert.deepEqual(
    { startMs: endClamp.startMs, endMs: endClamp.endMs },
    { startMs: 1000, endMs: 2000 },
  );
  assert.equal(endClamp.clamped.end, true);

  // Touching neighbors is allowed and not reported as clamped.
  const touching = clampCueTiming(state, 'b', { startMs: 1000, endMs: 2000 });
  assert.deepEqual(
    { startMs: touching.startMs, endMs: touching.endMs },
    { startMs: 1000, endMs: 2000 },
  );
  assert.deepEqual(touching.clamped, { start: false, end: false });

  // First cue has no previous bound; last cue has no next bound.
  assert.equal(clampCueTiming(state, 'a', { startMs: -500 }).startMs, -500);
  assert.equal(clampCueTiming(state, 'c', { endMs: 9000 }).endMs, 9000);
});

test('setCueTiming: overlap prevention and inversion collapse', () => {
  const state = baseState();

  const movedStart = adjustCueStart(state, 'b', 400);
  const b1 = movedStart.cues.find((cue) => cue.id === 'b');
  assert.equal(b1.startMs, 1000);
  assert.equal(b1.endMs, 2000);

  const movedEnd = adjustCueEnd(state, 'b', 3500);
  const b2 = movedEnd.cues.find((cue) => cue.id === 'b');
  assert.equal(b2.startMs, 1000);
  assert.equal(b2.endMs, 2000);

  // Start past own end collapses to zero length at end (or neighbor end if later).
  const startPastEnd = adjustCueStart(state, 'a', 2500);
  const a = startPastEnd.cues.find((cue) => cue.id === 'a');
  assert.equal(a.startMs, 1000);
  assert.equal(a.endMs, 1000);

  // End before own start collapses to zero length at start.
  const endBeforeStart = adjustCueEnd(state, 'b', 200);
  const b3 = endBeforeStart.cues.find((cue) => cue.id === 'b');
  assert.equal(b3.startMs, 1000);
  assert.equal(b3.endMs, 1000);

  // Both provided and inverted collapse at the clamped requested start.
  const bothInverted = setCueTiming(state, 'b', { startMs: 1500, endMs: 1200 });
  const b4 = bothInverted.cues.find((cue) => cue.id === 'b');
  assert.equal(b4.startMs, 1500);
  assert.equal(b4.endMs, 1500);

  // No-op returns the same state.
  assert.equal(setCueTiming(state, 'b', { startMs: 1000, endMs: 2000 }), state);
});

test('splitCue: middle split, last cue split, custom text, boundaries, zero-length', () => {
  const state = baseState();

  const middle = splitCue(state, 'b', 1500, { secondText: 'Part two' });
  assert.equal(middle.cues.length, 4);
  const first = middle.cues.find((cue) => cue.id === 'b');
  const second = middle.cues.find((cue) => cue.startMs === 1500);
  assert.deepEqual(
    { startMs: first.startMs, endMs: first.endMs, text: first.text },
    { startMs: 1000, endMs: 1500, text: 'General Kenobi' },
  );
  assert.deepEqual(
    {
      startMs: second.startMs,
      endMs: second.endMs,
      text: second.text,
      speaker: second.speaker,
    },
    { startMs: 1500, endMs: 2000, text: 'Part two', speaker: 'B' },
  );
  assert.equal(second.id, 'cue-1');

  // Splitting the last cue works and the new piece remains last.
  const lastSplit = splitCue(state, 'c', 2500, { firstText: 'Left', secondText: 'Right' });
  assert.equal(lastSplit.cues.length, 4);
  assert.equal(lastSplit.cues.at(-1).endMs, 3000);
  assert.equal(lastSplit.cues.at(-1).text, 'Right');
  assert.equal(lastSplit.cues.at(-1).startMs, 2500);

  // Boundary and out-of-range split times are no-ops.
  assert.equal(splitCue(state, 'b', 1000), state);
  assert.equal(splitCue(state, 'b', 2000), state);
  assert.equal(splitCue(state, 'b', 900), state);
  assert.equal(splitCue(state, 'b', 2500), state);

  // Zero-length cue cannot be split.
  const zero = createState({ cues: [{ id: 'z', startMs: 100, endMs: 100 }] });
  assert.equal(splitCue(zero, 'z', 100), zero);

  // Options must be strings.
  assert.throws(() => splitCue(state, 'b', 1500, { secondText: 1 }), TypeError);
});

test('mergeCueWithNext: joins text, skips empty text, keeps first id and flags', () => {
  const state = createState({
    cues: [
      { id: 'a', startMs: 0, endMs: 1000, text: 'one', speaker: 'A', selected: true },
      { id: 'b', startMs: 1000, endMs: 2000, text: 'two', speaker: 'A', editing: true },
      { id: 'c', startMs: 2000, endMs: 3000, text: '' },
    ],
  });

  const merged = mergeCueWithNext(state, 'a');
  assert.equal(merged.cues.length, 2);
  const cue = merged.cues.find((item) => item.id === 'a');
  assert.deepEqual(
    {
      startMs: cue.startMs,
      endMs: cue.endMs,
      text: cue.text,
      speaker: cue.speaker,
      selected: cue.selected,
      editing: cue.editing,
    },
    {
      startMs: 0,
      endMs: 2000,
      text: 'one\ntwo',
      speaker: 'A',
      selected: true,
      editing: false,
    },
  );

  // Custom separator.
  const sep = mergeCueWithNext(state, 'a', { separator: ' / ' });
  assert.equal(sep.cues.find((item) => item.id === 'a').text, 'one / two');

  // Empty second text does not add a trailing separator.
  const state2 = createState({
    cues: [
      { id: 'a', startMs: 0, endMs: 1000, text: 'one' },
      { id: 'b', startMs: 1000, endMs: 2000, text: '' },
    ],
  });
  assert.equal(mergeCueWithNext(state2, 'a').cues[0].text, 'one');

  // Empty first text yields second text only.
  const state3 = createState({
    cues: [
      { id: 'a', startMs: 0, endMs: 1000, text: '' },
      { id: 'b', startMs: 1000, endMs: 2000, text: 'two' },
    ],
  });
  assert.equal(mergeCueWithNext(state3, 'a').cues[0].text, 'two');
});

test('mergeCueWithNext: explicit speaker conflict strategies and last-cue no-op', () => {
  const state = createState({
    cues: [
      { id: 'a', startMs: 0, endMs: 1000, text: 'x', speaker: 'A', styleRef: null },
      { id: 'b', startMs: 1000, endMs: 2000, text: 'y', speaker: 'B', styleRef: 's2' },
    ],
  });

  // Default keeps the first speaker.
  assert.equal(mergeCueWithNext(state, 'a').cues[0].speaker, 'A');
  assert.equal(mergeCueWithNext(state, 'a', { speakerStrategy: 'first' }).cues[0].speaker, 'A');
  assert.equal(mergeCueWithNext(state, 'a', { speakerStrategy: 'second' }).cues[0].speaker, 'B');
  assert.equal(mergeCueWithNext(state, 'a', { speakerStrategy: 'null' }).cues[0].speaker, null);
  assert.throws(
    () => mergeCueWithNext(state, 'a', { speakerStrategy: 'other' }),
    RangeError,
  );

  // styleRef falls back to the second cue when the first is null.
  assert.equal(mergeCueWithNext(state, 'a').cues[0].styleRef, 's2');

  // Last cue has no next cue -> no-op.
  assert.equal(mergeCueWithNext(state, 'b'), state);
});

test('deleteCue: removes cue and preserves others', () => {
  const state = baseState();
  const deleted = deleteCue(state, 'b');
  assert.deepEqual(deleted.cues.map((cue) => cue.id), ['a', 'c']);
  assert.equal(deleted.previous.cues.length, 3);
  assert.throws(() => deleteCue(state, 'missing'), /Unknown cue/);
});

test('shiftAllTimes: shifts cues/playhead, clamps to zero, optional non-clamp', () => {
  const state = createState({
    cues: [{ id: 'a', startMs: 1000, endMs: 2000, text: 'x' }],
    playheadMs: 1500,
  });

  const forward = shiftAllTimes(state, 500);
  assert.equal(forward.cues[0].startMs, 1500);
  assert.equal(forward.cues[0].endMs, 2500);
  assert.equal(forward.playheadMs, 2000);

  // Clamped so earliest start does not go negative.
  const back = shiftAllTimes(state, -5000);
  assert.equal(back.cues[0].startMs, 0);
  assert.equal(back.cues[0].endMs, 1000);
  assert.equal(back.playheadMs, 500);

  // Without clamping, negative times are allowed and flagged by validation.
  const negative = shiftAllTimes(state, -5000, { clampToZero: false });
  assert.equal(negative.cues[0].startMs, -4000);
  assert.equal(negative.cues[0].endMs, -3000);
  assert.equal(validateTimeline(negative).errors[0].code, ISSUE_CODES.NEGATIVE_TIME);

  assert.equal(shiftAllTimes(state, 0), state);
  assert.throws(() => shiftAllTimes(state, Number.NaN), RangeError);
});

test('scaleAllTimes: scales around anchor and rejects invalid factors', () => {
  const state = createState({
    cues: [{ id: 'a', startMs: 1000, endMs: 2000, text: 'x' }],
    playheadMs: 1500,
  });

  const doubled = scaleAllTimes(state, 2);
  assert.equal(doubled.cues[0].startMs, 2000);
  assert.equal(doubled.cues[0].endMs, 4000);
  assert.equal(doubled.playheadMs, 3000);

  const anchored = scaleAllTimes(state, 0.5, { anchorMs: 1000 });
  assert.equal(anchored.cues[0].startMs, 1000);
  assert.equal(anchored.cues[0].endMs, 1500);
  assert.equal(anchored.playheadMs, 1250);

  assert.equal(scaleAllTimes(state, 1), state);
  assert.throws(() => scaleAllTimes(state, 0), RangeError);
  assert.throws(() => scaleAllTimes(state, -1), RangeError);
  assert.throws(() => scaleAllTimes(state, Infinity), RangeError);
});

test('validateTimeline: clean state is ok with no issues', () => {
  const state = baseState();
  const result = validateTimeline(state);
  assert.deepEqual(result, { ok: true, errors: [], warnings: [], issues: [] });
});

test('validateTimeline: errors for inverted range, overlap, negative time', () => {
  const state = createState({
    cues: [
      { id: 'a', startMs: 1000, endMs: 500, text: 'inverted' },
      { id: 'b', startMs: 2000, endMs: 3000, text: 'one' },
      { id: 'c', startMs: 2500, endMs: 3500, text: 'overlap' },
      { id: 'd', startMs: -10, endMs: 100, text: 'negative' },
    ],
  });
  const result = validateTimeline(state);
  assert.equal(result.ok, false);
  const codes = result.errors.map((issue) => `${issue.cueId}:${issue.code}`);
  assert.ok(codes.includes('a:INVERTED_RANGE'));
  assert.ok(codes.includes('c:OVERLAP'));
  assert.ok(codes.includes('d:NEGATIVE_TIME'));
  const overlap = result.errors.find((issue) => issue.code === ISSUE_CODES.OVERLAP);
  assert.equal(overlap.details.otherCueId, 'b');
  assert.equal(overlap.details.overlapMs, 500);
  assert.ok(result.warnings.some((issue) => issue.code === ISSUE_CODES.MIN_DURATION));
});

test('validateTimeline: warnings for zero length, min duration, empty text, CPS', () => {
  const state = createState({
    cues: [
      { id: 'zero', startMs: 0, endMs: 0, text: 'zero' },
      { id: 'short', startMs: 1000, endMs: 1200, text: 'hi' },
      { id: 'empty', startMs: 2000, endMs: 3000, text: '   ' },
      { id: 'fast', startMs: 4000, endMs: 4500, text: 'abcdefghij' },
    ],
  });
  const result = validateTimeline(state);
  assert.equal(result.ok, true);
  assert.equal(result.errors.length, 0);

  const byCue = (id) => result.warnings.filter((issue) => issue.cueId === id).map((i) => i.code);
  assert.deepEqual(byCue('zero'), [ISSUE_CODES.ZERO_LENGTH]);
  assert.deepEqual(byCue('short'), [ISSUE_CODES.MIN_DURATION]);
  assert.deepEqual(byCue('empty'), [ISSUE_CODES.EMPTY_TEXT]);
  // 10 chars / 0.5s = 20 CPS > default 17.
  assert.deepEqual(byCue('fast'), [ISSUE_CODES.CPS_EXCEEDED]);
  const cpsIssue = result.warnings.find((issue) => issue.code === ISSUE_CODES.CPS_EXCEEDED);
  assert.equal(cpsIssue.details.cps, 20);
  assert.equal(cpsIssue.details.maxCps, DEFAULT_MAX_CPS);

  // Custom thresholds.
  const custom = validateTimeline(state, { minDurationMs: 100, maxCps: 25 });
  assert.equal(custom.warnings.some((issue) => issue.cueId === 'short'), false);
  assert.equal(custom.warnings.some((issue) => issue.code === ISSUE_CODES.CPS_EXCEEDED), false);
  assert.throws(() => validateTimeline(state, { maxCps: 0 }), RangeError);
  assert.throws(() => validateTimeline(state, { minDurationMs: -1 }), RangeError);
});

test('validateTimeline: deterministic ordering and input immutability', () => {
  const state = deepFreeze(createState({
    cues: [
      { id: 'z', startMs: 3000, endMs: 3000, text: '' },
      { id: 'm', startMs: 1000, endMs: 1500, text: 'ok' },
      { id: 'a', startMs: 1200, endMs: 1800, text: 'overlap' },
      { id: 'b', startMs: 500, endMs: 300, text: 'bad' },
    ],
  }));

  const first = validateTimeline(state);
  const second = validateTimeline(state);
  assert.deepEqual(first, second);

  const order = first.issues.map((issue) => `${issue.cueId}:${issue.code}`);
  assert.deepEqual(order, [
    'b:INVERTED_RANGE',
    'a:OVERLAP',
    'z:ZERO_LENGTH',
    'z:EMPTY_TEXT',
  ]);

  // Default threshold: m is 500ms and 'ok' (2 chars) -> no issue.
  assert.equal(DEFAULT_MIN_DURATION_MS, 500);
});

test('countCpsCharacters: ignores whitespace and counts unicode code points', () => {
  assert.equal(countCpsCharacters('a b\nc'), 3);
  assert.equal(countCpsCharacters('안녕 하세요'), 5);
  assert.equal(countCpsCharacters('😀😀'), 2);
  assert.equal(countCpsCharacters('   '), 0);
});

test('active cue lookup: start inclusive, end exclusive, zero-length never active', () => {
  const state = createState({
    cues: [
      { id: 'a', startMs: 0, endMs: 1000, text: 'a' },
      { id: 'b', startMs: 1000, endMs: 2000, text: 'b' },
      { id: 'zero', startMs: 2000, endMs: 2000, text: 'z' },
      { id: 'overlap', startMs: 1500, endMs: 2500, text: 'o' },
    ],
  });

  assert.equal(getActiveCue(setPlayhead(state, 5000)), null);
  assert.equal(getActiveCue(setPlayhead(state, 0)).id, 'a');
  assert.equal(getActiveCue(setPlayhead(state, 999)).id, 'a');
  assert.equal(getActiveCue(setPlayhead(state, 1000)).id, 'b');
  // At 1500 both b and overlap are active, sorted deterministically.
  const both = getActiveCues(setPlayhead(state, 1500));
  assert.deepEqual(both.map((cue) => cue.id), ['b', 'overlap']);
  assert.equal(getActiveCue(setPlayhead(state, 1500)).id, 'b');
  // Zero-length cue is never active, even exactly at its timestamp.
  assert.equal(getActiveCues(setPlayhead(state, 2000)).some((cue) => cue.id === 'zero'), false);
  assert.throws(() => setPlayhead(state, Number.NaN), RangeError);
});

test('visible cues: sorted, speaker filter, warningsOnly filter', () => {
  const state = createState({
    cues: [
      { id: 'c', startMs: 2000, endMs: 2400, text: 'fast fast fast', speaker: 'A' },
      { id: 'a', startMs: 0, endMs: 1000, text: 'ok', speaker: 'A' },
      { id: 'b', startMs: 1000, endMs: 1500, text: '', speaker: 'B' },
    ],
  });

  assert.deepEqual(getVisibleCues(state).map((cue) => cue.id), ['a', 'b', 'c']);

  const speakerA = setFilter(state, { speaker: 'A' });
  assert.deepEqual(getVisibleCues(speakerA).map((cue) => cue.id), ['a', 'c']);

  const onlyWarnings = setFilter(state, { warningsOnly: true });
  // b (empty text + min duration) and c (CPS exceeded) have issues; a is clean.
  assert.deepEqual(getVisibleCues(onlyWarnings).map((cue) => cue.id), ['b', 'c']);

  const both = setFilter(speakerA, { warningsOnly: true });
  assert.deepEqual(getVisibleCues(both).map((cue) => cue.id), ['c']);

  // Clearing filter restores all cues.
  const cleared = setFilter(both, { speaker: null, warningsOnly: false });
  assert.deepEqual(cleared.filter, { speaker: null, warningsOnly: false });
  assert.deepEqual(getVisibleCues(cleared).map((cue) => cue.id), ['a', 'b', 'c']);
});

test('getViewState: active cue, visible list, validation, previous snapshot', () => {
  const initial = deepFreeze(baseState());
  const state = deepFreeze(setPlayhead(selectCue(initial, 'b'), 1200));
  const view = getViewState(state);

  assert.equal(view.playheadMs, 1200);
  assert.equal(view.activeCue.id, 'b');
  assert.deepEqual(view.activeCues.map((cue) => cue.id), ['b']);
  assert.deepEqual(view.visibleCues.map((cue) => cue.id), ['a', 'b', 'c']);
  assert.equal(view.totalCueCount, 3);
  assert.equal(view.visibleCueCount, 3);
  assert.equal(view.validation.ok, true);
  assert.equal(view.canUndo, true);
  assert.ok(view.previousSnapshot);
  assert.equal(view.previousSnapshot.cues.find((cue) => cue.id === 'b').selected, true);
  assert.equal(view.previousSnapshot.playheadMs, 0);

  const freshView = getViewState(initial);
  assert.equal(freshView.canUndo, false);
  assert.equal(freshView.previousSnapshot, null);
});

test('undo and snapshots: restores previous state and supports multiple undo steps', () => {
  const state0 = baseState();
  const state1 = updateCueText(state0, 'a', 'changed');
  const state2 = deleteCue(state1, 'b');

  assert.equal(undo(state2).cues.map((cue) => cue.id).join(','), 'a,b,c');
  assert.equal(undo(state2).cues.find((cue) => cue.id === 'a').text, 'changed');

  const back1 = undo(state2);
  const back0 = undo(back1);
  assert.equal(back0.cues.find((cue) => cue.id === 'a').text, 'Hello there');
  assert.equal(back0.cues.length, 3);
  assert.equal(undo(state0), state0);

  const snapshot = createUndoSnapshot(state2);
  const restored = restoreSnapshot(snapshot);
  assert.deepEqual(restored.cues, state2.cues);
  assert.notEqual(restored.cues, state2.cues);
  assert.equal(restoreSnapshot(null), null);
});

test('applyOperation and applyOperations: DOM-free recipe execution', () => {
  let state = createState();
  state = applyOperations(state, [
    { type: 'insert', cue: { startMs: 0, endMs: 1000, text: 'one', speaker: 'A' } },
    { type: 'insert', cue: { startMs: 1000, endMs: 2000, text: 'two', speaker: 'B' } },
    { type: 'updateText', cueId: 'cue-1', text: 'ONE' },
    { type: 'setSpeaker', cueId: 'cue-2', speaker: 'A' },
    { type: 'setStyleRef', cueId: 'cue-2', styleRef: 's9' },
    { type: 'setTiming', cueId: 'cue-1', startMs: 100, endMs: 900 },
    { type: 'split', cueId: 'cue-2', atMs: 1500, secondText: 'tail' },
    { type: 'select', cueId: 'cue-1' },
    { type: 'setEditing', cueId: 'cue-1' },
    { type: 'setPlayhead', playheadMs: 1200 },
    { type: 'setFilter', speaker: 'A', warningsOnly: false },
  ]);

  assert.equal(state.cues.length, 3);
  assert.equal(state.cues.find((cue) => cue.id === 'cue-1').text, 'ONE');
  assert.equal(state.cues.find((cue) => cue.id === 'cue-1').selected, true);
  assert.equal(state.cues.find((cue) => cue.id === 'cue-1').editing, true);
  assert.equal(state.cues.find((cue) => cue.id === 'cue-2').styleRef, 's9');
  assert.equal(state.cues.find((cue) => cue.id === 'cue-3').text, 'tail');
  assert.equal(state.playheadMs, 1200);
  assert.equal(state.filter.speaker, 'A');

  const merged = applyOperation(state, {
    type: 'mergeWithNext',
    cueId: 'cue-2',
    speakerStrategy: 'first',
  });
  assert.equal(merged.cues.length, 2);

  const shifted = applyOperation(merged, { type: 'shiftAll', deltaMs: 500 });
  assert.equal(shifted.cues[0].startMs, 600);

  const scaled = applyOperation(shifted, { type: 'scaleAll', factor: 0.5 });
  assert.equal(scaled.cues[0].startMs, 300);

  const undone = applyOperation(scaled, { type: 'undo' });
  assert.equal(undone.cues[0].startMs, 600);

  assert.throws(() => applyOperation(state, { type: 'nope' }), RangeError);
  assert.throws(() => applyOperation(state, null), TypeError);
  assert.throws(() => applyOperations(state, 'nope'), TypeError);
});

test('immutability: operations never mutate deep-frozen input state', () => {
  const state = deepFreeze(baseState());
  const operations = [
    () => insertCue(state, { startMs: 5000, endMs: 6000, text: 'x' }),
    () => updateCueText(state, 'a', 'z'),
    () => setCueSpeaker(state, 'a', 'C'),
    () => setCueStyleRef(state, 'a', 's2'),
    () => selectCue(state, 'b'),
    () => setEditingCue(state, 'b'),
    () => setCueTiming(state, 'b', { startMs: 900, endMs: 3500 }),
    () => splitCue(state, 'b', 1500),
    () => mergeCueWithNext(state, 'a'),
    () => deleteCue(state, 'a'),
    () => shiftAllTimes(state, 1000),
    () => scaleAllTimes(state, 2),
    () => setPlayhead(state, 500),
    () => setFilter(state, { speaker: 'A', warningsOnly: true }),
    () => validateTimeline(state),
    () => getViewState(state),
    () => getVisibleCues(state),
    () => getActiveCues(setPlayhead(state, 500)),
  ];
  for (const run of operations) {
    assert.doesNotThrow(run);
  }
  assert.equal(state.cues.length, 3);
  assert.equal(state.cues[0].text, 'Hello there');
});

test('boundary cases end-to-end: empty text, zero-length cue, last-cue split and merge', () => {
  let state = createState();
  state = insertCue(state, { id: 'last', startMs: 0, endMs: 1000, text: 'only' });

  // Empty text is allowed by editing and flagged only as a warning.
  const emptied = updateCueText(state, 'last', '');
  const emptyValidation = validateTimeline(emptied);
  assert.equal(emptyValidation.ok, true);
  assert.deepEqual(emptyValidation.warnings.map((i) => i.code), [ISSUE_CODES.EMPTY_TEXT]);

  // Zero-length timing is allowed and reported as warning, not error.
  const zero = setCueTiming(state, 'last', { startMs: 500, endMs: 500 });
  const zeroValidation = validateTimeline(zero);
  assert.equal(zeroValidation.ok, true);
  assert.deepEqual(
    zeroValidation.warnings.map((i) => i.code),
    [ISSUE_CODES.ZERO_LENGTH],
  );

  // Last cue split creates a new last cue and keeps the timeline contiguous.
  const split = splitCue(state, 'last', 600, { secondText: 'tail' });
  assert.equal(split.cues.length, 2);
  assert.deepEqual(
    split.cues.map((cue) => [cue.id, cue.startMs, cue.endMs, cue.text]),
    [
      ['last', 0, 600, 'only'],
      ['cue-1', 600, 1000, 'tail'],
    ],
  );

  // Merging the split pieces back works; merging the last cue is a no-op.
  const merged = mergeCueWithNext(split, 'last');
  assert.equal(merged.cues.length, 1);
  assert.equal(merged.cues[0].text, 'only\ntail');
  assert.equal(mergeCueWithNext(merged, 'last'), merged);
});
