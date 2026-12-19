import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_MIN_DRAG_DISTANCE_PX,
  MARQUEE_BLOCK_REASONS,
  MARQUEE_EXCLUSION_REASONS,
  MARQUEE_SELECTION_ACTIONS,
  MARQUEE_SELECT_API,
  MARQUEE_SELECT_MODES,
  TIMELINE_MARQUEE_SELECT_VERSION,
  applyMarqueeSelection,
  beginMarquee,
  cancelMarquee,
  computeMarqueeSelection,
  createMarqueeState,
  deserializeMarqueeState,
  evaluateClipHits,
  executeMarqueeCommand,
  finishMarquee,
  getDragDistance,
  moveMarquee,
  normalizeClipBounds,
  normalizeMarqueeModifiers,
  normalizeMarqueeRect,
  normalizeMarqueeState,
  rectsIntersect,
  resolveClickTargetAtPoint,
  runMarqueeRecipe,
  serializeMarqueeState,
  setMarqueeMode,
  setMarqueeSelection,
  setMinDragDistance,
} from '../src/modules/timeline-marquee-select.mjs';

const CLIPS = [
  { id: 'a', trackId: 'v1', bounds: { left: 0, top: 0, right: 100, bottom: 50 } },
  { id: 'b', trackId: 'v1', bounds: { left: 110, top: 0, right: 210, bottom: 50 } },
  { id: 'c', trackId: 'v2', bounds: { left: 50, top: 60, right: 150, bottom: 110 } },
  { id: 'd', trackId: 'v2', bounds: { left: 300, top: 60, right: 400, bottom: 110 } },
];

const TRACKS = [
  { id: 'v1', locked: false },
  { id: 'v2', locked: true },
];

test('constants and API descriptor are stable', () => {
  assert.equal(TIMELINE_MARQUEE_SELECT_VERSION, 1);
  assert.equal(DEFAULT_MIN_DRAG_DISTANCE_PX, 4);
  assert.deepEqual(MARQUEE_SELECT_MODES, { INTERSECT: 'intersect', CONTAIN: 'contain' });
  assert.deepEqual(MARQUEE_SELECTION_ACTIONS, {
    REPLACE: 'replace',
    ADD: 'add',
    SUBTRACT: 'subtract',
  });
  assert.equal(MARQUEE_EXCLUSION_REASONS.LOCKED_TRACK, 'locked-track');
  assert.equal(MARQUEE_EXCLUSION_REASONS.DISABLED_CLIP, 'disabled-clip');
  assert.equal(MARQUEE_EXCLUSION_REASONS.INVALID_BOUNDS, 'invalid-bounds');
  assert.equal(MARQUEE_SELECT_API.version, 1);
  assert.ok(MARQUEE_SELECT_API.commands.includes('evaluate'));
  assert.ok(MARQUEE_SELECT_API.commands.includes('finish'));
  assert.deepEqual(MARQUEE_SELECT_API.modes, ['intersect', 'contain']);
  assert.deepEqual(MARQUEE_SELECT_API.actions, ['replace', 'add', 'subtract']);
});

test('normalizeMarqueeRect normalizes forward and reverse drags', () => {
  const forward = normalizeMarqueeRect({ startX: 10, startY: 20, currentX: 60, currentY: 80 });
  assert.deepEqual(forward, { left: 10, top: 20, right: 60, bottom: 80, width: 50, height: 60 });

  const reverse = normalizeMarqueeRect({ startX: 60, startY: 80, currentX: 10, currentY: 20 });
  assert.deepEqual(reverse, forward);

  const mixed = normalizeMarqueeRect({ startX: 60, startY: 20, currentX: 10, currentY: 80 });
  assert.deepEqual(mixed, { left: 10, top: 20, right: 60, bottom: 80, width: 50, height: 60 });

  const nested = normalizeMarqueeRect({ start: { x: -20, y: 5 }, current: { x: -5, y: 30 } });
  assert.deepEqual(nested, { left: -20, top: 5, right: -5, bottom: 30, width: 15, height: 25 });

  assert.throws(() => normalizeMarqueeRect(null), TypeError);
  assert.throws(() => normalizeMarqueeRect({ startX: 0, startY: 0 }), TypeError);
  assert.throws(
    () => normalizeMarqueeRect({ startX: 0, startY: 0, currentX: NaN, currentY: 1 }),
    RangeError
  );
});

test('getDragDistance measures pointer travel', () => {
  assert.equal(getDragDistance({ startX: 0, startY: 0, currentX: 3, currentY: 4 }), 5);
  assert.equal(
    getDragDistance({ left: 10, top: 10, right: 13, bottom: 14, width: 3, height: 4 }),
    5
  );
  assert.equal(getDragDistance({ startX: 5, startY: 5, currentX: 5, currentY: 5 }), 0);
});

test('normalizeClipBounds accepts common clip geometry shapes', () => {
  assert.deepEqual(normalizeClipBounds({ left: 1, top: 2, right: 11, bottom: 22 }), {
    left: 1,
    top: 2,
    right: 11,
    bottom: 22,
    width: 10,
    height: 20,
  });
  assert.deepEqual(normalizeClipBounds({ x: 5, y: 6, width: 20, height: 10 }), {
    left: 5,
    top: 6,
    right: 25,
    bottom: 16,
    width: 20,
    height: 10,
  });
  assert.deepEqual(
    normalizeClipBounds({ bounds: { left: 10, top: 0, right: 0, bottom: 5 } }),
    { left: 0, top: 0, right: 10, bottom: 5, width: 10, height: 5 }
  );
  assert.deepEqual(normalizeClipBounds({ rect: { x: 0, y: 0, width: 8, height: 4 } }), {
    left: 0,
    top: 0,
    right: 8,
    bottom: 4,
    width: 8,
    height: 4,
  });
  assert.equal(normalizeClipBounds(null), null);
  assert.equal(normalizeClipBounds({}), null);
  assert.equal(normalizeClipBounds({ left: NaN, top: 0, right: 1, bottom: 1 }), null);
});

test('rectsIntersect supports partial intersect and full contain modes', () => {
  const clip = { left: 0, top: 0, right: 100, bottom: 50 };
  const partial = { left: 50, top: 25, right: 150, bottom: 75 };
  const full = { left: -10, top: -10, right: 200, bottom: 100 };
  const inner = { left: 10, top: 10, right: 20, bottom: 20 };

  assert.equal(rectsIntersect(clip, partial, 'intersect'), true);
  assert.equal(rectsIntersect(clip, partial, 'contain'), false);
  assert.equal(rectsIntersect(clip, full, 'intersect'), true);
  assert.equal(rectsIntersect(clip, full, 'contain'), true);
  assert.equal(rectsIntersect(clip, inner, 'intersect'), true);
  assert.equal(rectsIntersect(clip, inner, 'contain'), false);
  // Inclusive edges: touching boundary counts.
  assert.equal(rectsIntersect(clip, { left: 100, top: 0, right: 200, bottom: 50 }), true);
  assert.equal(rectsIntersect(clip, { left: 0, top: 50, right: 100, bottom: 100 }), true);
  assert.equal(rectsIntersect(clip, { left: 101, top: 0, right: 200, bottom: 50 }), false);
  // Contain with exact same rect counts (inclusive).
  assert.equal(rectsIntersect(clip, clip, 'contain'), true);
  assert.throws(() => rectsIntersect(clip, partial, 'bogus'), RangeError);
});

test('normalizeMarqueeModifiers maps Shift to add and Alt to subtract', () => {
  assert.deepEqual(normalizeMarqueeModifiers(undefined), {
    shiftKey: false,
    altKey: false,
    action: 'replace',
  });
  assert.equal(normalizeMarqueeModifiers({ shiftKey: true }).action, 'add');
  assert.equal(normalizeMarqueeModifiers({ altKey: true }).action, 'subtract');
  assert.equal(normalizeMarqueeModifiers({ shiftKey: true, altKey: true }).action, 'subtract');
  assert.equal(normalizeMarqueeModifiers('shift').action, 'add');
  assert.equal(normalizeMarqueeModifiers('alt').action, 'subtract');
  assert.equal(normalizeMarqueeModifiers('replace').action, 'replace');
  assert.equal(normalizeMarqueeModifiers({ additive: true }).action, 'add');
  assert.equal(normalizeMarqueeModifiers({ subtractive: true }).action, 'subtract');
  assert.throws(() => normalizeMarqueeModifiers('ctrl'), RangeError);
});

test('evaluateClipHits selects partial intersections in intersect mode', () => {
  const rect = normalizeMarqueeRect({ startX: 50, startY: 25, currentX: 160, currentY: 75 });
  const { hits, excluded, mode } = evaluateClipHits(CLIPS, rect);
  assert.equal(mode, 'intersect');
  assert.deepEqual(hits, ['a', 'b', 'c']);
  assert.deepEqual(excluded, []);
});

test('evaluateClipHits contain mode requires full containment', () => {
  const partialRect = normalizeMarqueeRect({ startX: 0, startY: 0, currentX: 150, currentY: 50 });
  assert.deepEqual(evaluateClipHits(CLIPS, partialRect, { mode: 'intersect' }).hits, ['a', 'b']);
  assert.deepEqual(evaluateClipHits(CLIPS, partialRect, { mode: 'contain' }).hits, ['a']);

  const allRect = normalizeMarqueeRect({ startX: -10, startY: -10, currentX: 420, currentY: 130 });
  assert.deepEqual(evaluateClipHits(CLIPS, allRect, { mode: 'contain' }).hits, [
    'a',
    'b',
    'c',
    'd',
  ]);
});

test('evaluateClipHits excludes locked tracks and disabled clips', () => {
  const allRect = normalizeMarqueeRect({ startX: -10, startY: -10, currentX: 420, currentY: 130 });
  const withFlags = [
    ...CLIPS,
    {
      id: 'off',
      trackId: 'v1',
      bounds: { left: 10, top: 10, right: 40, bottom: 40 },
      enabled: false,
    },
    {
      id: 'off2',
      trackId: 'v1',
      bounds: { left: 10, top: 10, right: 40, bottom: 40 },
      disabled: true,
    },
  ];

  const result = evaluateClipHits(withFlags, allRect, { tracks: TRACKS });
  assert.deepEqual(result.hits, ['a', 'b']);
  assert.deepEqual(result.excluded, [
    { id: 'c', reason: 'locked-track' },
    { id: 'd', reason: 'locked-track' },
    { id: 'off', reason: 'disabled-clip' },
    { id: 'off2', reason: 'disabled-clip' },
  ]);

  // Locked track can also be expressed as a map or clip-level flag.
  const mapResult = evaluateClipHits(CLIPS, allRect, {
    tracks: { v1: false, v2: { locked: true } },
  });
  assert.deepEqual(mapResult.hits, ['a', 'b']);

  const clipFlag = evaluateClipHits(
    [{ ...CLIPS[0], trackLocked: true }, CLIPS[1]],
    allRect
  );
  assert.deepEqual(clipFlag.hits, ['b']);
  assert.deepEqual(clipFlag.excluded, [{ id: 'a', reason: 'locked-track' }]);

  // Overrides include locked/disabled candidates.
  const included = evaluateClipHits(withFlags, allRect, {
    tracks: TRACKS,
    includeLocked: true,
    includeDisabled: true,
  });
  assert.deepEqual(included.hits, ['a', 'b', 'c', 'd', 'off', 'off2']);
  assert.deepEqual(included.excluded, []);
});

test('evaluateClipHits only reports exclusions for clips matching geometry', () => {
  const rect = normalizeMarqueeRect({ startX: 0, startY: 0, currentX: 120, currentY: 70 });
  const result = evaluateClipHits(CLIPS, rect, { tracks: TRACKS });
  assert.deepEqual(result.hits, ['a', 'b']);
  assert.deepEqual(result.excluded, [{ id: 'c', reason: 'locked-track' }]);
  // d is on the locked track but outside the marquee, so it is not listed.
  assert.equal(result.excluded.some((e) => e.id === 'd'), false);
});

test('evaluateClipHits reports invalid bounds and dedupes duplicate ids', () => {
  const rect = normalizeMarqueeRect({ startX: 0, startY: 0, currentX: 50, currentY: 50 });
  const clips = [
    CLIPS[0],
    { ...CLIPS[0] },
    { id: 'bad', bounds: { left: 0, top: 0, right: Infinity, bottom: 10 } },
    { bounds: CLIPS[0].bounds },
  ];
  const result = evaluateClipHits(clips, rect);
  assert.deepEqual(result.hits, ['a']);
  assert.deepEqual(result.excluded, [{ id: 'bad', reason: 'invalid-bounds' }]);
  assert.throws(() => evaluateClipHits('nope', rect), TypeError);
});

test('resolveClickTargetAtPoint hits inclusively and skips excluded clips', () => {
  assert.equal(resolveClickTargetAtPoint(CLIPS, { x: 10, y: 10 }), 'a');
  assert.equal(resolveClickTargetAtPoint(CLIPS, { x: 100, y: 50 }), 'a');
  assert.equal(resolveClickTargetAtPoint(CLIPS, { x: 100, y: 80 }, { tracks: TRACKS }), null);
  assert.equal(
    resolveClickTargetAtPoint(CLIPS, { x: 100, y: 80 }, { tracks: TRACKS, includeLocked: true }),
    'c'
  );
  assert.equal(resolveClickTargetAtPoint(CLIPS, { x: 250, y: 10 }), null);
  assert.equal(
    resolveClickTargetAtPoint(
      [{ ...CLIPS[0], enabled: false }, CLIPS[1]],
      { x: 10, y: 10 }
    ),
    null
  );
});

test('applyMarqueeSelection computes replace, add, and subtract sets', () => {
  const ordered = ['a', 'b', 'c', 'd'];

  const replace = applyMarqueeSelection(['d', 'b'], ['c', 'a'], undefined, ordered);
  assert.deepEqual(replace.selectedIds, ['a', 'c']);
  assert.deepEqual(replace.added, ['a', 'c']);
  assert.deepEqual(replace.removed, ['b', 'd']);
  assert.equal(replace.selectionChanged, true);
  assert.equal(replace.action, 'replace');

  const add = applyMarqueeSelection(['d', 'b'], ['c', 'a'], 'shift', ordered);
  assert.deepEqual(add.selectedIds, ['a', 'b', 'c', 'd']);
  assert.deepEqual(add.added, ['a', 'c']);
  assert.deepEqual(add.removed, []);
  assert.equal(add.action, 'add');

  const subtract = applyMarqueeSelection(['a', 'b'], ['b', 'x'], 'alt', ordered);
  assert.deepEqual(subtract.selectedIds, ['a']);
  assert.deepEqual(subtract.added, []);
  assert.deepEqual(subtract.removed, ['b']);
  assert.equal(subtract.action, 'subtract');

  const unchanged = applyMarqueeSelection(['a'], ['a'], undefined, ordered);
  assert.deepEqual(unchanged.selectedIds, ['a']);
  assert.equal(unchanged.selectionChanged, false);
});

test('computeMarqueeSelection applies replace/add/subtract modifiers', () => {
  const drag = { startX: 50, startY: 25, currentX: 160, currentY: 75 };
  const base = { clips: CLIPS, drag, existingIds: ['d'] };

  const replace = computeMarqueeSelection(base);
  assert.equal(replace.kind, 'marquee');
  assert.equal(replace.fallback, false);
  assert.equal(replace.action, 'replace');
  assert.deepEqual(replace.hitIds, ['a', 'b', 'c']);
  assert.deepEqual(replace.selectedIds, ['a', 'b', 'c']);
  assert.deepEqual(replace.added, ['a', 'b', 'c']);
  assert.deepEqual(replace.removed, ['d']);

  const add = computeMarqueeSelection({ ...base, modifiers: { shiftKey: true } });
  assert.equal(add.action, 'add');
  assert.deepEqual(add.selectedIds, ['a', 'b', 'c', 'd']);
  assert.deepEqual(add.removed, []);

  const subtract = computeMarqueeSelection({
    ...base,
    existingIds: ['a', 'b', 'c', 'd'],
    modifiers: { altKey: true },
  });
  assert.equal(subtract.action, 'subtract');
  assert.deepEqual(subtract.selectedIds, ['d']);
  assert.deepEqual(subtract.removed, ['a', 'b', 'c']);
});

test('computeMarqueeSelection supports contain mode and reverse drags', () => {
  const forward = computeMarqueeSelection({
    clips: CLIPS,
    drag: { startX: 0, startY: 0, currentX: 150, currentY: 50 },
    mode: 'contain',
  });
  assert.deepEqual(forward.selectedIds, ['a']);

  const reverse = computeMarqueeSelection({
    clips: CLIPS,
    drag: { startX: 160, startY: 75, currentX: 50, currentY: 25 },
  });
  assert.deepEqual(reverse.selectedIds, ['a', 'b', 'c']);
  assert.deepEqual(reverse.rect, {
    left: 50,
    top: 25,
    right: 160,
    bottom: 75,
    width: 110,
    height: 50,
  });
});

test('computeMarqueeSelection falls back to click below min drag distance', () => {
  // distance 2 < 4: falls back to click at start point (10,10) -> clip a.
  const fallback = computeMarqueeSelection({
    clips: CLIPS,
    drag: { startX: 10, startY: 10, currentX: 12, currentY: 10 },
    existingIds: ['d'],
  });
  assert.equal(fallback.kind, 'click');
  assert.equal(fallback.fallback, true);
  assert.equal(fallback.clickTargetId, 'a');
  assert.deepEqual(fallback.hitIds, ['a']);
  assert.deepEqual(fallback.selectedIds, ['a']);

  // Fallback with Shift adds the clicked clip instead of replacing.
  const shiftFallback = computeMarqueeSelection({
    clips: CLIPS,
    drag: { startX: 10, startY: 10, currentX: 12, currentY: 10 },
    existingIds: ['d'],
    modifiers: { shiftKey: true },
  });
  assert.deepEqual(shiftFallback.selectedIds, ['a', 'd']);

  // Fallback with Alt removes the clicked clip.
  const altFallback = computeMarqueeSelection({
    clips: CLIPS,
    drag: { startX: 10, startY: 10, currentX: 12, currentY: 10 },
    existingIds: ['a', 'd'],
    modifiers: { altKey: true },
  });
  assert.deepEqual(altFallback.selectedIds, ['d']);

  // Fallback on empty area clears selection in replace mode.
  const emptyClick = computeMarqueeSelection({
    clips: CLIPS,
    drag: { startX: 250, startY: 10, currentX: 250, currentY: 11 },
    existingIds: ['a', 'b'],
  });
  assert.equal(emptyClick.kind, 'click');
  assert.equal(emptyClick.clickTargetId, null);
  assert.deepEqual(emptyClick.selectedIds, []);

  // Explicit clickTargetId overrides point hit-testing.
  const explicit = computeMarqueeSelection({
    clips: CLIPS,
    drag: { startX: 10, startY: 10, currentX: 11, currentY: 10 },
    clickTargetId: 'b',
  });
  assert.deepEqual(explicit.selectedIds, ['b']);

  // Distance exactly at the threshold is a marquee, not a click.
  const atThreshold = computeMarqueeSelection({
    clips: CLIPS,
    drag: { startX: 10, startY: 10, currentX: 14, currentY: 10 },
  });
  assert.equal(atThreshold.fallback, false);
  assert.equal(atThreshold.kind, 'marquee');
  assert.deepEqual(atThreshold.selectedIds, ['a']);

  // Custom threshold is honored.
  const custom = computeMarqueeSelection({
    clips: CLIPS,
    drag: { startX: 10, startY: 10, currentX: 15, currentY: 10 },
    minDragDistancePx: 6,
  });
  assert.equal(custom.fallback, true);
});

test('computeMarqueeSelection applies locked-track and disabled exclusions', () => {
  const drag = { startX: -10, startY: -10, currentX: 420, currentY: 130 };
  const result = computeMarqueeSelection({
    clips: [
      ...CLIPS,
      { id: 'off', trackId: 'v1', bounds: CLIPS[0].bounds, enabled: false },
    ],
    drag,
    tracks: TRACKS,
  });
  assert.deepEqual(result.hitIds, ['a', 'b']);
  assert.deepEqual(result.excluded, [
    { id: 'c', reason: 'locked-track' },
    { id: 'd', reason: 'locked-track' },
    { id: 'off', reason: 'disabled-clip' },
  ]);
});

test('state lifecycle: begin, move, finish, cancel', () => {
  const initial = createMarqueeState();
  assert.deepEqual(initial, {
    version: 1,
    selectedIds: [],
    drag: null,
    mode: 'intersect',
    minDragDistancePx: 4,
  });

  const started = beginMarquee(initial, { x: 50, y: 25 });
  assert.deepEqual(started.drag, { startX: 50, startY: 25, currentX: 50, currentY: 25 });
  assert.equal(initial.drag, null, 'input state is not mutated');

  const moved = moveMarquee(started, { x: 160, y: 75 });
  assert.deepEqual(moved.drag, { startX: 50, startY: 25, currentX: 160, currentY: 75 });

  const finished = finishMarquee(moved, CLIPS, { existingIds: ['d'] });
  assert.equal(finished.result.kind, 'marquee');
  assert.deepEqual(finished.result.selectedIds, ['a', 'b', 'c']);
  assert.equal(finished.state.drag, null);
  assert.deepEqual(finished.state.selectedIds, ['a', 'b', 'c']);
  assert.deepEqual(moved.state, undefined);
  assert.deepEqual(moved.selectedIds, [], 'input state selection unchanged');

  const cancelled = cancelMarquee(moved);
  assert.equal(cancelled.drag, null);
  assert.deepEqual(cancelled.selectedIds, moved.selectedIds);

  const noDrag = finishMarquee(initial, CLIPS);
  assert.equal(noDrag.result, null);
  assert.deepEqual(noDrag.state, initial);

  const movedWithoutDrag = moveMarquee(initial, { x: 1, y: 2 });
  assert.deepEqual(movedWithoutDrag, initial);

  const cancelledNoDrag = cancelMarquee(initial);
  assert.deepEqual(cancelledNoDrag, initial);
});

test('state helpers normalize ids and update configuration', () => {
  const created = createMarqueeState({
    selectedIds: ['b', 'b', '', null, 'a', 3],
    mode: 'contain',
    minDragDistancePx: 8,
  });
  assert.deepEqual(created.selectedIds, ['b', 'a', 3]);
  assert.equal(created.mode, 'contain');
  assert.equal(created.minDragDistancePx, 8);

  const selected = setMarqueeSelection(created, ['c', 'c', 'x']);
  assert.deepEqual(selected.selectedIds, ['c', 'x']);
  assert.equal(created.selectedIds.length, 3);

  const contain = setMarqueeMode(created, 'intersect');
  assert.equal(contain.mode, 'intersect');
  assert.equal(created.mode, 'contain');

  const threshold = setMinDragDistance(created, 12);
  assert.equal(threshold.minDragDistancePx, 12);
  assert.throws(() => setMarqueeMode(created, 'weird'), RangeError);
  assert.throws(() => setMinDragDistance(created, -1), RangeError);
  assert.throws(() => normalizeMarqueeState(null), TypeError);
  assert.throws(() => normalizeMarqueeState({ ...created, version: 2 }), RangeError);
});

test('state serialization round-trips and rejects corrupted input', () => {
  const state = beginMarquee(
    createMarqueeState({ selectedIds: ['b', 'a'], mode: 'contain', minDragDistancePx: 6 }),
    { x: 10, y: 20 }
  );
  const moved = moveMarquee(state, { x: 60, y: 80 });

  const json = serializeMarqueeState(moved);
  assert.equal(typeof json, 'string');
  const restored = deserializeMarqueeState(json);
  assert.deepEqual(restored, moved);

  const fromObject = deserializeMarqueeState(JSON.parse(json));
  assert.deepEqual(fromObject, moved);

  // Corrupted / stale / invalid input is rejected without throwing.
  assert.equal(deserializeMarqueeState(null), null);
  assert.equal(deserializeMarqueeState('{bad json'), null);
  assert.equal(deserializeMarqueeState('null'), null);
  assert.equal(deserializeMarqueeState('[]'), null);
  assert.equal(deserializeMarqueeState(42), null);
  assert.equal(deserializeMarqueeState({ ...moved, version: 99 }), null);
  assert.equal(deserializeMarqueeState({ ...moved, mode: 'bogus' }), null);
  assert.equal(deserializeMarqueeState({ ...moved, minDragDistancePx: -1 }), null);
  assert.equal(deserializeMarqueeState({ ...moved, drag: { startX: 'x' } }), null);
  assert.equal(deserializeMarqueeState({ ...moved, selectedIds: 'a' }), null);
  assert.equal(deserializeMarqueeState({ selectedIds: [] }), null);

  assert.throws(() => serializeMarqueeState(null), TypeError);
  assert.throws(() => serializeMarqueeState({ ...moved, mode: 'bogus' }), RangeError);
});

test('executeMarqueeCommand drives the full drag flow', () => {
  let state = createMarqueeState({ selectedIds: ['d'] });
  const begun = executeMarqueeCommand(state, { type: 'begin', x: 50, y: 25 });
  assert.equal(begun.ok, true);
  assert.equal(begun.status, 'ok');
  assert.equal(begun.blocked, false);
  assert.equal(begun.state.drag.startX, 50);

  const moved = executeMarqueeCommand(begun.state, { type: 'move', x: 160, y: 75 });
  assert.equal(moved.ok, true);
  assert.deepEqual(moved.state.drag, {
    startX: 50,
    startY: 25,
    currentX: 160,
    currentY: 75,
  });

  const finished = executeMarqueeCommand(moved.state, { type: 'finish', clips: CLIPS });
  assert.equal(finished.ok, true);
  assert.equal(finished.result.kind, 'marquee');
  assert.deepEqual(finished.result.selectedIds, ['a', 'b', 'c']);
  assert.deepEqual(finished.state.selectedIds, ['a', 'b', 'c']);
  assert.equal(finished.state.drag, null);

  const cancelled = executeMarqueeCommand(
    executeMarqueeCommand(finished.state, { type: 'begin', x: 0, y: 0 }).state,
    { type: 'cancel' }
  );
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.state.drag, null);
});

test('executeMarqueeCommand supports evaluate, select, config, serialize, deserialize', () => {
  const initial = createMarqueeState({ selectedIds: ['d'] });

  const evaluated = executeMarqueeCommand(initial, {
    type: 'evaluate',
    clips: CLIPS,
    drag: { startX: 50, startY: 25, currentX: 160, currentY: 75 },
    modifiers: { shiftKey: true },
  });
  assert.equal(evaluated.ok, true);
  assert.deepEqual(evaluated.result.selectedIds, ['a', 'b', 'c', 'd']);
  assert.deepEqual(evaluated.state.selectedIds, ['d'], 'evaluate does not mutate selection');

  const selected = executeMarqueeCommand(initial, { type: 'select', selectedIds: ['b', 'a'] });
  assert.deepEqual(selected.state.selectedIds, ['b', 'a']);

  const mode = executeMarqueeCommand(initial, { type: 'setMode', mode: 'contain' });
  assert.equal(mode.state.mode, 'contain');

  const threshold = executeMarqueeCommand(initial, { type: 'setMinDragDistance', px: 10 });
  assert.equal(threshold.state.minDragDistancePx, 10);

  const serialized = executeMarqueeCommand(selected.state, { type: 'serialize' });
  assert.equal(serialized.ok, true);
  assert.equal(typeof serialized.result, 'string');

  const deserialized = executeMarqueeCommand(initial, {
    type: 'deserialize',
    json: serialized.result,
  });
  assert.equal(deserialized.ok, true);
  assert.deepEqual(deserialized.state, selected.state);

  const badDeserialize = executeMarqueeCommand(initial, {
    type: 'deserialize',
    json: '{bad',
  });
  assert.equal(badDeserialize.ok, false);
  assert.equal(badDeserialize.reason, MARQUEE_BLOCK_REASONS.INVALID_INPUT);
  assert.equal(badDeserialize.state, initial);
});

test('executeMarqueeCommand blocks invalid state, command, and flow errors', () => {
  const state = createMarqueeState();

  const badState = executeMarqueeCommand(null, { type: 'cancel' });
  assert.equal(badState.ok, false);
  assert.equal(badState.blocked, true);
  assert.equal(badState.reason, MARQUEE_BLOCK_REASONS.INVALID_STATE);
  assert.equal(badState.state, null);

  const badCommand = executeMarqueeCommand(state, 'nope');
  assert.equal(badCommand.ok, false);
  assert.equal(badCommand.reason, MARQUEE_BLOCK_REASONS.INVALID_COMMAND);
  assert.equal(badCommand.state, state);

  const unknown = executeMarqueeCommand(state, { type: 'teleport' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, MARQUEE_BLOCK_REASONS.UNKNOWN_COMMAND);
  assert.equal(unknown.state, state);

  const noDrag = executeMarqueeCommand(state, { type: 'finish', clips: CLIPS });
  assert.equal(noDrag.ok, false);
  assert.equal(noDrag.reason, MARQUEE_BLOCK_REASONS.NO_ACTIVE_DRAG);
  assert.equal(noDrag.state, state);

  const missingPoint = executeMarqueeCommand(state, { type: 'begin' });
  assert.equal(missingPoint.ok, false);
  assert.equal(missingPoint.reason, MARQUEE_BLOCK_REASONS.INVALID_INPUT);

  const invalidMode = executeMarqueeCommand(state, { type: 'setMode', mode: 'nope' });
  assert.equal(invalidMode.ok, false);
  assert.equal(invalidMode.reason, MARQUEE_BLOCK_REASONS.INVALID_INPUT);

  const badFinish = executeMarqueeCommand(
    executeMarqueeCommand(state, { type: 'begin', x: 0, y: 0 }).state,
    { type: 'finish', clips: 'nope' }
  );
  assert.equal(badFinish.ok, false);
  assert.equal(badFinish.reason, MARQUEE_BLOCK_REASONS.INVALID_INPUT);
});

test('runMarqueeRecipe runs arrays, {steps}, and JSON recipes', () => {
  const steps = [
    { type: 'begin', x: 50, y: 25 },
    { type: 'move', x: 160, y: 75 },
    { type: 'finish', clips: CLIPS, modifiers: { shiftKey: true } },
  ];
  const initial = createMarqueeState({ selectedIds: ['d'] });

  const arrayRun = runMarqueeRecipe(initial, steps);
  assert.equal(arrayRun.ok, true);
  assert.equal(arrayRun.status, 'ok');
  assert.equal(arrayRun.failedStepIndex, -1);
  assert.equal(arrayRun.results.length, 3);
  assert.deepEqual(arrayRun.state.selectedIds, ['a', 'b', 'c', 'd']);
  assert.equal(arrayRun.state.drag, null);

  const wrappedRun = runMarqueeRecipe(initial, { steps });
  assert.equal(wrappedRun.ok, true);
  assert.deepEqual(wrappedRun.state, arrayRun.state);

  const jsonRun = runMarqueeRecipe(initial, JSON.stringify(steps));
  assert.equal(jsonRun.ok, true);
  assert.deepEqual(jsonRun.state, arrayRun.state);

  const evaluateRun = runMarqueeRecipe(createMarqueeState(), [
    {
      type: 'evaluate',
      clips: CLIPS,
      drag: { startX: 50, startY: 25, currentX: 160, currentY: 75 },
      existingIds: ['d'],
      modifiers: 'shift',
      tracks: TRACKS,
    },
  ]);
  assert.equal(evaluateRun.ok, true);
  // v2 is locked, so only a and b are hits; d is retained by shift-add.
  assert.deepEqual(evaluateRun.results[0].result.selectedIds, ['a', 'b', 'd']);
});

test('runMarqueeRecipe stops at the first blocked step', () => {
  const initial = createMarqueeState();
  const run = runMarqueeRecipe(initial, [
    { type: 'begin', x: 50, y: 25 },
    { type: 'move', x: 160, y: 75 },
    { type: 'finish', clips: CLIPS },
    { type: 'unknown' },
    { type: 'select', selectedIds: ['d'] },
  ]);
  assert.equal(run.ok, false);
  assert.equal(run.status, 'blocked');
  assert.equal(run.failedStepIndex, 3);
  assert.equal(run.results.length, 4);
  assert.equal(run.reason, MARQUEE_BLOCK_REASONS.UNKNOWN_COMMAND);
  assert.deepEqual(run.state.selectedIds, ['a', 'b', 'c']);
  assert.equal(run.state.drag, null);

  const blockedAtStart = runMarqueeRecipe(initial, [{ type: 'finish', clips: CLIPS }]);
  assert.equal(blockedAtStart.ok, false);
  assert.equal(blockedAtStart.failedStepIndex, 0);
  assert.equal(blockedAtStart.results.length, 1);
  assert.equal(blockedAtStart.state, initial);

  const invalidRecipe = runMarqueeRecipe(initial, null);
  assert.equal(invalidRecipe.ok, false);
  assert.equal(invalidRecipe.reason, MARQUEE_BLOCK_REASONS.INVALID_RECIPE);
  assert.equal(invalidRecipe.failedStepIndex, -1);
  assert.deepEqual(invalidRecipe.results, []);

  const badJson = runMarqueeRecipe(initial, '{bad');
  assert.equal(badJson.ok, false);
  assert.equal(badJson.reason, MARQUEE_BLOCK_REASONS.INVALID_RECIPE);
});

test('end-to-end AI recipe: add then subtract then serialize/restore', () => {
  const initial = createMarqueeState({ selectedIds: ['a'], minDragDistancePx: 4 });
  const recipe = {
    version: 1,
    steps: [
      { type: 'begin', x: 50, y: 25 },
      { type: 'move', x: 160, y: 75 },
      { type: 'finish', clips: CLIPS, modifiers: { shiftKey: true } },
      { type: 'begin', x: 120, y: 10 },
      { type: 'move', x: 200, y: 40 },
      { type: 'finish', clips: CLIPS, modifiers: { altKey: true } },
      { type: 'serialize' },
    ],
  };
  const run = runMarqueeRecipe(initial, recipe);
  assert.equal(run.ok, true);
  // Start ['a']; add [a,b,c] -> [a,b,c]; subtract [b] -> [a,c].
  assert.deepEqual(run.state.selectedIds, ['a', 'c']);
  const serialized = run.results[run.results.length - 1].result;
  assert.equal(typeof serialized, 'string');

  const restored = deserializeMarqueeState(serialized);
  assert.deepEqual(restored, run.state);
  assert.equal(restored.version, TIMELINE_MARQUEE_SELECT_VERSION);
});
