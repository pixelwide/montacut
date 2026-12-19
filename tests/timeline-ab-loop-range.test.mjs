import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TIMELINE_AB_LOOP_SCHEMA_VERSION,
  TIMELINE_AB_LOOP_RECIPE_VERSION,
  TIMELINE_AB_LOOP_ICONS,
  DEFAULT_AB_LOOP_MIN_RANGE_MS,
  createTimelineAbLoopState,
  normalizeTimelineAbLoopState,
  getAbLoopRange,
  setAbLoopRange,
  setLoopPointA,
  setLoopPointB,
  clearLoopPointA,
  clearLoopPointB,
  clearAbLoopRange,
  setAbLoopEnabled,
  toggleAbLoopEnabled,
  setAbLoopPlayhead,
  applyAbLoopPlayhead,
  setAbLoopSnapEnabled,
  snapTimeToClipEdges,
  captureAbLoopFromSelection,
  getAbLoopUiModel,
  serializeAbLoopState,
  parseAbLoopState,
  executeAbLoopCommand,
  runAbLoopRecipe,
} from '../src/modules/timeline-ab-loop-range.mjs';

const base = (overrides = {}) => createTimelineAbLoopState({
  projectDurationMs: 10000,
  minRangeMs: 100,
  ...overrides,
});

test('create state validates project duration and defaults', () => {
  const s = base();
  assert.equal(s.version, TIMELINE_AB_LOOP_SCHEMA_VERSION);
  assert.equal(s.projectDurationMs, 10000);
  assert.equal(s.minRangeMs, DEFAULT_AB_LOOP_MIN_RANGE_MS);
  assert.equal(s.pointOrderPolicy, 'sort');
  assert.equal(s.pointA, null);
  assert.equal(s.pointB, null);
  assert.equal(s.enabled, false);
  assert.equal(s.snapToClipEdges, false);
  assert.equal(s.playheadMs, 0);
  assert.equal(s.loopCount, 0);
  assert.ok(Object.isFrozen(s));
  assert.throws(() => createTimelineAbLoopState({ projectDurationMs: 0 }), RangeError);
  assert.throws(() => createTimelineAbLoopState({ projectDurationMs: -5 }), RangeError);
  assert.throws(() => createTimelineAbLoopState({ projectDurationMs: NaN }), RangeError);
  assert.throws(() => createTimelineAbLoopState({ projectDurationMs: 1000, minRangeMs: 0 }), RangeError);
  assert.throws(() => createTimelineAbLoopState({ projectDurationMs: 1000, pointOrderPolicy: 'clamp' }), RangeError);
  assert.throws(
    () => createTimelineAbLoopState({ projectDurationMs: 1000, pointA: 100, enabled: true }),
    RangeError,
  );
});

test('set and clear A/B points and range', () => {
  let s = base();
  s = setLoopPointA(s, 1000);
  assert.equal(s.pointA, 1000);
  assert.equal(s.pointB, null);
  s = setLoopPointB(s, 3000);
  assert.equal(s.pointA, 1000);
  assert.equal(s.pointB, 3000);
  assert.deepEqual({ ...getAbLoopRange(s) }, {
    ready: true,
    hasA: true,
    hasB: true,
    startMs: 1000,
    endMs: 3000,
    durationMs: 2000,
  });
  const clearedA = clearLoopPointA(s);
  assert.equal(clearedA.pointA, null);
  assert.equal(clearedA.pointB, 3000);
  assert.equal(clearedA.enabled, false);
  const clearedB = clearLoopPointB(s);
  assert.equal(clearedB.pointA, 1000);
  assert.equal(clearedB.pointB, null);
  const cleared = clearAbLoopRange(s);
  assert.equal(cleared.pointA, null);
  assert.equal(cleared.pointB, null);
  assert.equal(cleared.enabled, false);
});

test('reverse input auto-sorts under default sort policy', () => {
  let s = base();
  s = setLoopPointB(s, 3000);
  s = setLoopPointA(s, 4000);
  assert.equal(s.pointA, 3000);
  assert.equal(s.pointB, 4000);

  let t = base();
  t = setLoopPointA(t, 3000);
  t = setLoopPointB(t, 1000);
  assert.equal(t.pointA, 1000);
  assert.equal(t.pointB, 3000);

  const r = setAbLoopRange(base(), 5000, 2000);
  assert.equal(r.pointA, 2000);
  assert.equal(r.pointB, 5000);
});

test('reverse input rejects under reject policy without mutating state', () => {
  let s = base({ pointOrderPolicy: 'reject' });
  s = setLoopPointA(s, 3000);
  assert.throws(() => setLoopPointB(s, 1000), RangeError);
  assert.throws(() => setAbLoopRange(s, 5000, 2000), RangeError);
  const withBoth = setLoopPointB(s, 4000);
  assert.throws(() => setLoopPointA(withBoth, 5000), RangeError);
  assert.equal(withBoth.pointA, 3000);
  assert.equal(withBoth.pointB, 4000);
  assert.throws(
    () => createTimelineAbLoopState({
      projectDurationMs: 10000,
      pointOrderPolicy: 'reject',
      pointA: 5000,
      pointB: 2000,
    }),
    RangeError,
  );
});

test('minimum range length is enforced', () => {
  let s = base({ minRangeMs: 200 });
  s = setLoopPointA(s, 1000);
  assert.throws(() => setLoopPointB(s, 1000), RangeError);
  assert.throws(() => setLoopPointB(s, 1150), RangeError);
  const exact = setLoopPointB(s, 1200);
  assert.equal(exact.pointB, 1200);
  assert.throws(() => setLoopPointA(exact, 1100), RangeError);
  assert.throws(() => setAbLoopRange(exact, 1000, 1100), RangeError);
  const swappedOk = setAbLoopRange(base({ minRangeMs: 200 }), 1000, 800);
  assert.equal(swappedOk.pointA, 800);
  assert.equal(swappedOk.pointB, 1000);
});

test('NaN, negative, non-number and over-duration inputs are rejected', () => {
  const s = base();
  const badValues = [NaN, Infinity, -Infinity, -1, 10001, '100', null, undefined];
  for (const bad of badValues) {
    assert.throws(() => setLoopPointA(s, bad), RangeError);
    assert.throws(() => setLoopPointB(s, bad), RangeError);
    assert.throws(() => setAbLoopPlayhead(s, bad), RangeError);
    assert.throws(() => applyAbLoopPlayhead(s, bad), RangeError);
    assert.throws(() => captureAbLoopFromSelection(s, { startMs: bad, endMs: 2000 }), RangeError);
  }
  assert.throws(() => setAbLoopRange(s, 1000, 10001), RangeError);
  assert.throws(() => setAbLoopEnabled(s, 'yes'), TypeError);
  assert.throws(() => setAbLoopSnapEnabled(s, 1), TypeError);
});

test('enabling loop requires a complete range and pulls outside playhead to A', () => {
  const noRange = base();
  assert.throws(() => setAbLoopEnabled(noRange, true), RangeError);
  assert.throws(() => toggleAbLoopEnabled(noRange), RangeError);

  const range = setAbLoopRange(base(), 2000, 4000);
  const before = setAbLoopEnabled(setAbLoopPlayhead(range, 500), true);
  assert.equal(before.enabled, true);
  assert.equal(before.playheadMs, 2000);

  const after = setAbLoopEnabled(setAbLoopPlayhead(range, 4500), true);
  assert.equal(after.enabled, true);
  assert.equal(after.playheadMs, 2000);

  const inside = setAbLoopEnabled(setAbLoopPlayhead(range, 3000), true);
  assert.equal(inside.enabled, true);
  assert.equal(inside.playheadMs, 3000);

  const off = setAbLoopEnabled(inside, false);
  assert.equal(off.enabled, false);
  assert.equal(off.playheadMs, 3000);

  const toggled = toggleAbLoopEnabled(inside);
  assert.equal(toggled.enabled, false);
  assert.equal(toggleAbLoopEnabled(toggled).enabled, true);
});

test('playhead transition loops to A only when past B', () => {
  let s = setAbLoopRange(base(), 2000, 4000);
  s = setAbLoopEnabled(s, true);
  assert.equal(s.playheadMs, 2000);

  const inside = applyAbLoopPlayhead(s, 3500);
  assert.equal(inside.playheadMs, 3500);
  assert.equal(inside.loopCount, 0);

  const atB = applyAbLoopPlayhead(s, 4000);
  assert.equal(atB.playheadMs, 4000);
  assert.equal(atB.loopCount, 0);

  const wrapped = applyAbLoopPlayhead(s, 4001);
  assert.equal(wrapped.playheadMs, 2000);
  assert.equal(wrapped.loopCount, 1);

  const wrappedAgain = applyAbLoopPlayhead(wrapped, 4500);
  assert.equal(wrappedAgain.playheadMs, 2000);
  assert.equal(wrappedAgain.loopCount, 2);

  const disabled = applyAbLoopPlayhead(setAbLoopEnabled(s, false), 4500);
  assert.equal(disabled.playheadMs, 4500);
  assert.equal(disabled.loopCount, 0);

  const belowA = applyAbLoopPlayhead(s, 500);
  assert.equal(belowA.playheadMs, 500);
});

test('changing range while enabled keeps playhead inside new range', () => {
  let s = setAbLoopRange(base(), 2000, 4000);
  s = setAbLoopEnabled(s, true);
  s = applyAbLoopPlayhead(s, 4200);
  assert.equal(s.loopCount, 1);
  const moved = setAbLoopRange(s, 6000, 8000);
  assert.equal(moved.enabled, true);
  assert.equal(moved.playheadMs, 6000);
  assert.equal(moved.loopCount, 0);
});

test('selection capture sorts or rejects and supports clip edge snapping', () => {
  const s = base();
  const sorted = captureAbLoopFromSelection(s, { startMs: 4000, endMs: 1000 });
  assert.equal(sorted.pointA, 1000);
  assert.equal(sorted.pointB, 4000);

  const rejecting = base({ pointOrderPolicy: 'reject' });
  assert.throws(
    () => captureAbLoopFromSelection(rejecting, { startMs: 4000, endMs: 1000 }),
    RangeError,
  );

  const snapOff = captureAbLoopFromSelection(
    s,
    { startMs: 1050, endMs: 2950 },
    { clipEdges: [1000, 3000] },
  );
  assert.equal(snapOff.pointA, 1050);
  assert.equal(snapOff.pointB, 2950);

  const snapOn = captureAbLoopFromSelection(
    setAbLoopSnapEnabled(s, true),
    { startMs: 1050, endMs: 2950 },
    { clipEdges: [1000, 3000] },
  );
  assert.equal(snapOn.pointA, 1000);
  assert.equal(snapOn.pointB, 3000);

  const snapFar = captureAbLoopFromSelection(
    setAbLoopSnapEnabled(s, true),
    { startMs: 1500, endMs: 2500 },
    { clipEdges: [1000, 3000], snapToleranceMs: 100 },
  );
  assert.equal(snapFar.pointA, 1500);
  assert.equal(snapFar.pointB, 2500);

  assert.equal(snapTimeToClipEdges(990, [1000, 2000], 20), 1000);
  assert.equal(snapTimeToClipEdges(900, [1000, 2000], 20), 900);
  assert.equal(snapTimeToClipEdges(1000, [], 20), 1000);
  assert.throws(() => snapTimeToClipEdges(NaN, [1000], 20), RangeError);
  assert.throws(() => snapTimeToClipEdges(1000, [-1], 20), RangeError);
  assert.throws(
    () => captureAbLoopFromSelection(
      setAbLoopSnapEnabled(s, true),
      { startMs: 1000, endMs: 2000 },
      { clipEdges: [1000, 20000] },
    ),
    RangeError,
  );
  assert.throws(() => captureAbLoopFromSelection(s, null), TypeError);
});

test('snap flag is stateful and toggleable', () => {
  let s = base();
  assert.equal(s.snapToClipEdges, false);
  s = setAbLoopSnapEnabled(s, true);
  assert.equal(s.snapToClipEdges, true);
  assert.deepEqual({ ...setAbLoopSnapEnabled(s, true) }, { ...s });
  assert.equal(setAbLoopSnapEnabled(s, false).snapToClipEdges, false);
});

test('icon-centric UI model reflects loop state, markers and range ratios', () => {
  let s = base();
  const empty = getAbLoopUiModel(s);
  assert.equal(empty.status, 'incomplete');
  assert.equal(empty.toggle.icon, TIMELINE_AB_LOOP_ICONS.REPEAT_OFF);
  assert.equal(empty.toggle.active, false);
  assert.equal(empty.toggle.disabled, true);
  assert.equal(empty.markers.a.set, false);
  assert.equal(empty.actions.clear.disabled, true);
  assert.equal(empty.range.startRatio, null);
  assert.ok(Object.isFrozen(empty));
  assert.ok(Object.isFrozen(empty.toggle));

  s = setAbLoopRange(s, 2500, 5000);
  const ready = getAbLoopUiModel(s);
  assert.equal(ready.status, 'ready');
  assert.equal(ready.toggle.disabled, false);
  assert.equal(ready.markers.a.icon, TIMELINE_AB_LOOP_ICONS.POINT_A);
  assert.equal(ready.markers.b.icon, TIMELINE_AB_LOOP_ICONS.POINT_B);
  assert.equal(ready.markers.a.timeMs, 2500);
  assert.equal(ready.markers.b.timeMs, 5000);
  assert.equal(ready.range.startRatio, 0.25);
  assert.equal(ready.range.endRatio, 0.5);
  assert.equal(ready.range.durationMs, 2500);
  assert.equal(ready.snap.icon, TIMELINE_AB_LOOP_ICONS.SNAP);
  assert.equal(ready.actions.importSelection.icon, TIMELINE_AB_LOOP_ICONS.IMPORT_SELECTION);

  s = setAbLoopEnabled(s, true);
  const looping = getAbLoopUiModel(s);
  assert.equal(looping.status, 'looping');
  assert.equal(looping.toggle.icon, TIMELINE_AB_LOOP_ICONS.REPEAT_ON);
  assert.equal(looping.toggle.active, true);
});

test('serialization round-trips through string and object', () => {
  let s = base({ snapToClipEdges: true });
  s = setAbLoopRange(s, 2000, 5000);
  s = setAbLoopEnabled(s, true);
  s = applyAbLoopPlayhead(s, 6000);
  const json = serializeAbLoopState(s);
  const parsed = parseAbLoopState(json);
  assert.deepEqual({ ...parsed }, { ...s });
  assert.ok(Object.isFrozen(parsed));
  const fromObject = parseAbLoopState(JSON.parse(json));
  assert.deepEqual({ ...fromObject }, { ...s });

  assert.throws(() => parseAbLoopState('{bad json'), SyntaxError);
  assert.throws(() => parseAbLoopState('[]'), TypeError);
  assert.throws(() => parseAbLoopState({ ...JSON.parse(json), version: 2 }), RangeError);
  assert.throws(
    () => parseAbLoopState({
      ...JSON.parse(json),
      pointOrderPolicy: 'reject',
      pointA: 5000,
      pointB: 2000,
      enabled: false,
    }),
    RangeError,
  );
  assert.equal(
    normalizeTimelineAbLoopState({
      ...JSON.parse(json),
      pointOrderPolicy: 'sort',
      pointA: 5000,
      pointB: 2000,
      enabled: false,
    }).pointA,
    2000,
  );
});

test('AI commands mirror pure state transitions', () => {
  let s = base();
  s = executeAbLoopCommand(s, { type: 'setPointA', timeMs: 1000 });
  s = executeAbLoopCommand(s, { type: 'setPointB', timeMs: 3000 });
  s = executeAbLoopCommand(s, { type: 'setEnabled', enabled: true });
  assert.equal(s.enabled, true);
  s = executeAbLoopCommand(s, { type: 'applyPlayhead', playheadMs: 3500 });
  assert.equal(s.playheadMs, 1000);
  assert.equal(s.loopCount, 1);
  s = executeAbLoopCommand(s, { type: 'setSnap', enabled: true });
  assert.equal(s.snapToClipEdges, true);
  s = executeAbLoopCommand(s, {
    type: 'captureSelection',
    selection: { startMs: 2050, endMs: 4950 },
    clipEdges: [2000, 5000],
  });
  assert.equal(s.pointA, 2000);
  assert.equal(s.pointB, 5000);
  assert.equal(s.playheadMs, 2000);
  s = executeAbLoopCommand(s, { type: 'toggleLoop' });
  assert.equal(s.enabled, false);
  s = executeAbLoopCommand(s, { type: 'enableLoop' });
  assert.equal(s.enabled, true);
  s = executeAbLoopCommand(s, { type: 'disableLoop' });
  assert.equal(s.enabled, false);
  s = executeAbLoopCommand(s, { type: 'clearPointA' });
  assert.equal(s.pointA, null);
  s = executeAbLoopCommand(s, { type: 'setRange', aMs: 1000, bMs: 2000 });
  s = executeAbLoopCommand(s, { type: 'clearPointB' });
  assert.equal(s.pointB, null);
  s = executeAbLoopCommand(s, { type: 'setRange', aMs: 1000, bMs: 2000 });
  s = executeAbLoopCommand(s, { type: 'clearRange' });
  assert.equal(s.pointA, null);
  assert.equal(s.pointB, null);
  assert.throws(() => executeAbLoopCommand(s, { type: 'nope' }), RangeError);
  assert.throws(() => executeAbLoopCommand(s, null), TypeError);
});

test('recipes run arrays, versioned objects and JSON strings', () => {
  const steps = [
    { type: 'setRange', aMs: 1000, bMs: 4000 },
    { type: 'setEnabled', enabled: true },
    { type: 'applyPlayhead', playheadMs: 4500 },
    { type: 'applyPlayhead', playheadMs: 2000 },
  ];
  const fromArray = runAbLoopRecipe(base(), steps);
  assert.equal(fromArray.playheadMs, 2000);
  assert.equal(fromArray.loopCount, 1);

  const fromObject = runAbLoopRecipe(base(), {
    version: TIMELINE_AB_LOOP_RECIPE_VERSION,
    steps,
  });
  assert.deepEqual({ ...fromObject }, { ...fromArray });

  const fromJson = runAbLoopRecipe(base(), JSON.stringify({ version: 1, steps }));
  assert.deepEqual({ ...fromJson }, { ...fromArray });

  assert.throws(
    () => runAbLoopRecipe(base(), { version: 2, steps }),
    RangeError,
  );
  assert.throws(() => runAbLoopRecipe(base(), { version: 1 }), TypeError);
  assert.throws(() => runAbLoopRecipe(base(), '{bad'), SyntaxError);
  assert.throws(() => runAbLoopRecipe(base(), [null]), TypeError);
});

test('all transitions are pure and leave the input untouched', () => {
  const original = setAbLoopRange(base(), 1000, 3000);
  const snapshot = { ...original };
  const outputs = [
    setLoopPointA(original, 500),
    setLoopPointB(original, 5000),
    clearLoopPointA(original),
    clearLoopPointB(original),
    clearAbLoopRange(original),
    setAbLoopEnabled(original, true),
    toggleAbLoopEnabled(original),
    setAbLoopPlayhead(original, 2500),
    applyAbLoopPlayhead(original, 3500),
    setAbLoopSnapEnabled(original, true),
    captureAbLoopFromSelection(original, { startMs: 2000, endMs: 6000 }),
  ];
  assert.deepEqual({ ...original }, snapshot);
  for (const out of outputs) assert.ok(Object.isFrozen(out));
});
