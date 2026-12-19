import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MASK_KINDS,
  HANDLE_NAMES,
  DEFAULT_INACTIVE_DIM_FACTOR,
  DEFAULT_GAP_MS,
  MaskValidationError,
  DuplicateMaskIdError,
  MaskNotFoundError,
  clamp01,
  normalizePoint,
  normalizeRect,
  normalizeMask,
  createMask,
  validateMask,
  createEditorState,
  hasMaskId,
  createUniqueMaskId,
  addMask,
  removeMask,
  updateMask,
  selectMask,
  addMaskPoint,
  moveMaskPoint,
  removeMaskPoint,
  addPoint,
  movePoint,
  deletePoint,
  getRectEdges,
  getFrameOverflow,
  isRectOutOfFrame,
  isOutOfFrameAllowed,
  computeHandleDrag,
  getBoundaryHandles,
  hitTestHandle,
  dragMaskHandle,
  computeFeatherBoundary,
  getPointHandles,
  getMaskDisplay,
  getEmptyGuidance,
  getDisplayState,
  getEditKind,
  getCoalescingKey,
  shouldCoalesce,
  getCommitDecision,
  resolveCommitTrigger,
  createUndoState,
  applyUndoEdit,
  commitUndo,
  getUndoUnitCount,
  getUndoUnits,
  applyMaskCommand,
  runMaskRecipe,
} from '../src/modules/mask-edit-ui.mjs';

const approx = (actual, expected, eps = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} to be close to ${expected}`);
};

const approxRect = (rect, expected, eps = 1e-9) => {
  for (const key of ['x', 'y', 'width', 'height']) {
    approx(rect[key], expected[key], eps);
  }
};

const rectMask = (overrides = {}) => ({
  id: 'm1',
  kind: 'rect',
  rect: { x: 0.2, y: 0.2, width: 0.4, height: 0.4 },
  ...overrides,
});

const freehandMask = (points, overrides = {}) => ({
  id: 'f1',
  kind: 'freehand',
  points,
  ...overrides,
});

// ---------------------------------------------------------------------------
// Normalization & validation
// ---------------------------------------------------------------------------

test('constants expose expected kinds and handles', () => {
  assert.deepEqual([...MASK_KINDS], ['rect', 'ellipse', 'freehand']);
  assert.equal(HANDLE_NAMES.length, 8);
  assert.ok(HANDLE_NAMES.includes('nw'));
  assert.ok(HANDLE_NAMES.includes('e'));
});

test('normalizePoint clamps to frame by default and can preserve overflow', () => {
  assert.deepEqual(normalizePoint({ x: 1.4, y: -0.2 }), { x: 1, y: 0 });
  assert.deepEqual(normalizePoint({ x: 1.4, y: -0.2 }, { clampToFrame: false }), { x: 1.4, y: -0.2 });
  assert.throws(() => normalizePoint({ x: NaN, y: 0.5 }), MaskValidationError);
  assert.throws(() => normalizePoint(null), MaskValidationError);
});

test('normalizeRect sorts reversed drag coordinates into positive size', () => {
  approxRect(normalizeRect({ x: 0.7, y: 0.8, width: -0.3, height: -0.4 }), {
    x: 0.4,
    y: 0.4,
    width: 0.3,
    height: 0.4,
  });
  assert.throws(() => normalizeRect({ x: 0, y: 0, width: Infinity, height: 1 }), MaskValidationError);
});

test('createMask applies defaults and normalizes freehand points', () => {
  const rect = createMask(rectMask());
  assert.equal(rect.active, true);
  assert.equal(rect.inverted, false);
  assert.equal(rect.feather, 0);
  assert.equal(rect.opacity, 1);

  const freehand = createMask(freehandMask([{ x: 1.5, y: 0.5 }, { x: -0.2, y: 0.1 }]));
  assert.deepEqual(freehand.points, [{ x: 1, y: 0.5 }, { x: 0, y: 0.1 }]);
  assert.equal('rect' in freehand, false);
});

test('createMask rejects invalid kind, id, feather, opacity and missing rect', () => {
  assert.throws(() => createMask(rectMask({ id: '   ' })), MaskValidationError);
  assert.throws(() => createMask(rectMask({ kind: 'triangle' })), MaskValidationError);
  assert.throws(() => createMask(rectMask({ feather: 1.5 })), MaskValidationError);
  assert.throws(() => createMask(rectMask({ opacity: -0.1 })), MaskValidationError);
  assert.throws(() => createMask({ id: 'm', kind: 'rect' }), MaskValidationError);
  assert.throws(() => createMask(rectMask({ rect: { x: 0, y: 0, width: 0, height: 0.2 } })), MaskValidationError);
  assert.throws(() => createMask(freehandMask([{ x: 0.1, y: 'bad' }])), MaskValidationError);
});

test('validateMask reports frame overflow only when not allowed', () => {
  const mask = createMask(rectMask({ rect: { x: 0.8, y: 0.8, width: 0.4, height: 0.4 } }));
  const strict = validateMask(mask);
  assert.equal(strict.valid, false);
  assert.match(strict.errors.join(' '), /outside frame/);
  assert.deepEqual(validateMask(mask, { allowOutOfFrame: true }), { valid: true, errors: [] });

  const freehand = createMask(freehandMask([{ x: 0.5, y: 0.5 }]));
  assert.deepEqual(validateMask(freehand), { valid: true, errors: [] });
  assert.equal(validateMask(freehandMask([{ x: 1.2, y: 0.5 }])).valid, false);
  assert.equal(validateMask(null).valid, false);
});

// ---------------------------------------------------------------------------
// Editor state & mask collection
// ---------------------------------------------------------------------------

test('createEditorState rejects duplicate ids and unknown selection', () => {
  assert.throws(
    () => createEditorState({ masks: [rectMask({ id: 'a' }), rectMask({ id: 'a' })] }),
    DuplicateMaskIdError,
  );
  assert.throws(
    () => createEditorState({ masks: [rectMask()], selectedMaskId: 'missing' }),
    MaskValidationError,
  );
});

test('addMask prevents duplicate ids and auto-selects first mask', () => {
  let editor = createEditorState();
  editor = addMask(editor, rectMask({ id: 'm1' }));
  assert.equal(editor.selectedMaskId, 'm1');
  assert.equal(hasMaskId(editor, 'm1'), true);
  assert.throws(() => addMask(editor, rectMask({ id: 'm1' })), DuplicateMaskIdError);

  const second = addMask(editor, rectMask({ id: 'm2' }));
  assert.equal(second.selectedMaskId, 'm1');
});

test('createUniqueMaskId avoids collisions', () => {
  let editor = createEditorState({ masks: [rectMask({ id: 'mask' }), rectMask({ id: 'mask-2' })] });
  assert.equal(createUniqueMaskId(editor, 'mask'), 'mask-3');
  assert.equal(createUniqueMaskId(editor, 'clip'), 'clip');
  assert.equal(createUniqueMaskId(editor, '  '), 'mask-3');
});

test('removeMask clears or falls back selection', () => {
  let editor = createEditorState({
    masks: [rectMask({ id: 'm1' }), rectMask({ id: 'm2' })],
    selectedMaskId: 'm1',
  });
  editor = removeMask(editor, 'm1');
  assert.equal(editor.selectedMaskId, 'm2');
  editor = removeMask(editor, 'm2');
  assert.equal(editor.selectedMaskId, null);
  assert.throws(() => removeMask(editor, 'nope'), MaskNotFoundError);
});

test('updateMask merges patch, keeps id, and rejects id change', () => {
  let editor = createEditorState({ masks: [rectMask()] });
  editor = updateMask(editor, 'm1', { active: false, feather: 0.1, opacity: 0.5 });
  assert.equal(editor.masks[0].active, false);
  assert.equal(editor.masks[0].feather, 0.1);
  assert.equal(editor.masks[0].opacity, 0.5);
  assert.throws(() => updateMask(editor, 'm1', { id: 'other' }), MaskValidationError);
  assert.throws(() => updateMask(editor, 'missing', { opacity: 0.2 }), MaskNotFoundError);
});

test('selectMask validates existence and supports null', () => {
  const editor = createEditorState({ masks: [rectMask()] });
  assert.equal(selectMask(editor, null).selectedMaskId, null);
  assert.equal(selectMask(editor, 'm1').selectedMaskId, 'm1');
  assert.throws(() => selectMask(editor, 'missing'), MaskNotFoundError);
});

// ---------------------------------------------------------------------------
// Freehand point operations
// ---------------------------------------------------------------------------

test('mask-level point add/move/remove operations', () => {
  const base = createMask(freehandMask([{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }]));
  const added = addMaskPoint(base, { x: 0.5, y: 0.5 });
  assert.equal(added.points.length, 3);
  assert.deepEqual(added.points[2], { x: 0.5, y: 0.5 });

  const inserted = addMaskPoint(base, { x: 0.2, y: 0.2 }, 1);
  assert.deepEqual(inserted.points[1], { x: 0.2, y: 0.2 });

  const moved = moveMaskPoint(added, 1, { x: 0.9, y: 0.9 });
  assert.deepEqual(moved.points[1], { x: 0.9, y: 0.9 });
  assert.deepEqual(added.points[1], { x: 0.5, y: 0.1 }, 'immutable');

  const { mask: removed, removed: point } = removeMaskPoint(moved, 0);
  assert.deepEqual(point, { x: 0.1, y: 0.1 });
  assert.equal(removed.points.length, 2);
});

test('point operations validate kind and index', () => {
  assert.throws(() => addMaskPoint(rectMask(), { x: 0.1, y: 0.1 }), MaskValidationError);
  const free = createMask(freehandMask([{ x: 0.1, y: 0.1 }]));
  assert.throws(() => addMaskPoint(free, { x: 0.2, y: 0.2 }, 5), RangeError);
  assert.throws(() => moveMaskPoint(free, 3, { x: 0.2, y: 0.2 }), RangeError);
  assert.throws(() => removeMaskPoint(free, -1), RangeError);
});

test('editor point helpers return state + undo edit descriptors and clamp coords', () => {
  let editor = createEditorState({ masks: [freehandMask([])] });
  const added = addPoint(editor, 'f1', { x: 1.3, y: -0.4 });
  assert.deepEqual(added.edit, {
    type: 'add-point',
    maskId: 'f1',
    pointIndex: 0,
    point: { x: 1, y: 0 },
  });
  assert.equal(getEditKind(added.edit), 'point');

  const moved = movePoint(added.state, 'f1', 0, { x: 0.3, y: 0.4 });
  assert.deepEqual(moved.edit, {
    type: 'move-point',
    maskId: 'f1',
    pointIndex: 0,
    point: { x: 0.3, y: 0.4 },
  });

  const deleted = deletePoint(moved.state, 'f1', 0);
  assert.equal(deleted.edit.type, 'delete-point');
  assert.deepEqual(deleted.edit.removed, { x: 0.3, y: 0.4 });
  assert.equal(deleted.state.masks[0].points.length, 0);
});

// ---------------------------------------------------------------------------
// Handle drag geometry
// ---------------------------------------------------------------------------

test('se corner drag keeps nw anchor and resizes', () => {
  const result = computeHandleDrag({
    rect: { x: 0.2, y: 0.2, width: 0.3, height: 0.3 },
    handle: 'se',
    pointer: { x: 0.8, y: 0.7 },
  });
  approxRect(result.rect, { x: 0.2, y: 0.2, width: 0.6, height: 0.5 });
  assert.equal(result.outOfFrame, false);
  assert.equal(result.sizeClamped, false);
});

test('nw corner drag keeps se anchor', () => {
  const result = computeHandleDrag({
    rect: { x: 0.3, y: 0.3, width: 0.4, height: 0.4 },
    handle: 'nw',
    pointer: { x: 0.1, y: 0.2 },
  });
  approxRect(result.rect, { x: 0.1, y: 0.2, width: 0.6, height: 0.5 });
});

test('edge handle drags only the moving side', () => {
  const rect = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };
  const east = computeHandleDrag({ rect, handle: 'e', pointer: { x: 0.8, y: 0.9 } });
  approxRect(east.rect, { x: 0.2, y: 0.2, width: 0.6, height: 0.4 });

  const north = computeHandleDrag({ rect, handle: 'n', pointer: { x: 0.9, y: 0.1 } });
  approxRect(north.rect, { x: 0.2, y: 0.1, width: 0.4, height: 0.5 });

  const west = computeHandleDrag({ rect, handle: 'w', pointer: { x: 0.1, y: 0.5 } });
  approxRect(west.rect, { x: 0.1, y: 0.2, width: 0.5, height: 0.4 });
});

test('aspect lock preserves ratio for corner and edge drags', () => {
  const rect = { x: 0.2, y: 0.2, width: 0.4, height: 0.2 }; // ratio 2
  const corner = computeHandleDrag({
    rect,
    handle: 'se',
    pointer: { x: 0.8, y: 0.35 },
    aspectLocked: true,
  });
  approx(corner.rect.width / corner.rect.height, 2, 1e-9);
  assert.equal(corner.rect.x, 0.2);
  assert.equal(corner.rect.y, 0.2);

  const edge = computeHandleDrag({
    rect,
    handle: 'e',
    pointer: { x: 0.6, y: 0.5 },
    aspectLocked: true,
  });
  approx(edge.rect.width / edge.rect.height, 2, 1e-9);
  approx(edge.rect.width, 0.4);
});

test('fromCenter scales symmetrically around the center', () => {
  const rect = { x: 0.3, y: 0.3, width: 0.4, height: 0.4 };
  const corner = computeHandleDrag({
    rect,
    handle: 'se',
    pointer: { x: 0.9, y: 0.9 },
    fromCenter: true,
  });
  approxRect(corner.rect, { x: 0.1, y: 0.1, width: 0.8, height: 0.8 });

  const edge = computeHandleDrag({
    rect,
    handle: 'e',
    pointer: { x: 0.9, y: 0.5 },
    fromCenter: true,
  });
  approxRect(edge.rect, { x: 0.1, y: 0.3, width: 0.8, height: 0.4 });
});

test('minimum size clamp applies to both axes and keeps aspect when locked', () => {
  const rect = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };
  const tiny = computeHandleDrag({
    rect,
    handle: 'se',
    pointer: { x: 0.2, y: 0.2 },
    minSize: 0.05,
  });
  approxRect(tiny.rect, { x: 0.2, y: 0.2, width: 0.05, height: 0.05 });
  assert.equal(tiny.sizeClamped, true);

  const locked = computeHandleDrag({
    rect: { x: 0.2, y: 0.2, width: 0.4, height: 0.2 },
    handle: 'se',
    pointer: { x: 0.21, y: 0.21 },
    aspectLocked: true,
    minSize: 0.05,
  });
  approx(locked.rect.width / locked.rect.height, 2, 1e-9);
  assert.ok(locked.rect.width >= 0.05 - 1e-9);
  assert.ok(locked.rect.height >= 0.05 - 1e-9);
  assert.equal(locked.sizeClamped, true);
});

test('frame boundary: clamp by default, allow overflow when enabled', () => {
  const rect = { x: 0.6, y: 0.6, width: 0.3, height: 0.3 };
  const clamped = computeHandleDrag({
    rect,
    handle: 'se',
    pointer: { x: 1.4, y: 1.2 },
  });
  approxRect(clamped.rect, { x: 0.6, y: 0.6, width: 0.4, height: 0.4 });
  assert.equal(clamped.outOfFrame, false);
  assert.equal(clamped.clampedToFrame, true);

  const allowed = computeHandleDrag({
    rect,
    handle: 'se',
    pointer: { x: 1.4, y: 1.2 },
    allowOutOfFrame: true,
  });
  approxRect(allowed.rect, { x: 0.6, y: 0.6, width: 0.8, height: 0.6 });
  assert.equal(allowed.outOfFrame, true);
  assert.equal(allowed.clampedToFrame, false);
  approx(allowed.overflow.right, 0.4);
  approx(allowed.overflow.bottom, 0.2);

  assert.equal(isOutOfFrameAllowed({ allowOutOfFrame: true }), true);
  assert.equal(isOutOfFrameAllowed(), false);
});

test('fromCenter drag clamps inside frame when overflow is not allowed', () => {
  const result = computeHandleDrag({
    rect: { x: 0.05, y: 0.05, width: 0.1, height: 0.1 },
    handle: 'se',
    pointer: { x: 1, y: 1 },
    fromCenter: true,
  });
  approxRect(result.rect, { x: 0, y: 0, width: 0.2, height: 0.2 });
  assert.equal(result.outOfFrame, false);
  assert.equal(result.clampedToFrame, true);
});

test('overflow helpers report per-side overflow', () => {
  const overflow = getFrameOverflow({ x: -0.1, y: 0.2, width: 1.2, height: 0.5 });
  assert.equal(overflow.any, true);
  approx(overflow.left, 0.1);
  approx(overflow.right, 0.1);
  assert.equal(isRectOutOfFrame({ x: 0.1, y: 0.1, width: 0.5, height: 0.5 }), false);
  assert.equal(getRectEdges({ x: 0.1, y: 0.2, width: 0.3, height: 0.4 }).right, 0.4);
});

test('getBoundaryHandles returns 8 ordered handles and hitTestHandle finds nearest', () => {
  const rect = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };
  const handles = getBoundaryHandles(rect);
  assert.deepEqual(handles.map((h) => h.name), [...HANDLE_NAMES]);
  const east = handles.find((h) => h.name === 'e');
  assert.equal(east.name, 'e');
  assert.equal(east.kind, 'edge');
  approx(east.x, 0.6);
  approx(east.y, 0.4);
  assert.equal(hitTestHandle(rect, { x: 0.205, y: 0.205 }, 0.02), 'nw');
  assert.equal(hitTestHandle(rect, { x: 0.45, y: 0.45 }, 0.02), null);
  assert.throws(() => hitTestHandle(rect, { x: NaN, y: 0 }), MaskValidationError);
});

test('dragMaskHandle updates mask state and emits boundary edit', () => {
  const editor = createEditorState({ masks: [rectMask()] });
  const result = dragMaskHandle(editor, 'm1', {
    handle: 'se',
    pointer: { x: 0.8, y: 0.8 },
  });
  approxRect(result.state.masks[0].rect, { x: 0.2, y: 0.2, width: 0.6, height: 0.6 });
  assert.equal(result.edit.type, 'drag-handle');
  assert.equal(result.edit.maskId, 'm1');
  assert.equal(result.edit.handle, 'se');
  assert.equal(getEditKind(result.edit), 'boundary');

  const freeEditor = createEditorState({ masks: [freehandMask([])] });
  assert.throws(
    () => dragMaskHandle(freeEditor, 'f1', { handle: 'se', pointer: { x: 0.5, y: 0.5 } }),
    MaskValidationError,
  );
});

test('computeHandleDrag validates inputs', () => {
  const rect = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };
  assert.throws(() => computeHandleDrag({ rect, handle: 'nope', pointer: { x: 0, y: 0 } }), MaskValidationError);
  assert.throws(() => computeHandleDrag({ rect, handle: 'se', pointer: { x: NaN, y: 0 } }), MaskValidationError);
  assert.throws(
    () => computeHandleDrag({ rect, handle: 'se', pointer: { x: 0.5, y: 0.5 }, minSize: 2 }),
    MaskValidationError,
  );
});

// ---------------------------------------------------------------------------
// Display state
// ---------------------------------------------------------------------------

test('selected mask gets emphasis, outline and handles; inactive gets dimmed', () => {
  const selected = getMaskDisplay(rectMask(), { selected: true });
  assert.equal(selected.emphasis, 'selected');
  assert.equal(selected.dimmed, false);
  assert.equal(selected.effectiveOpacity, 1);
  assert.equal(selected.outline.visible, true);
  assert.equal(selected.handles.length, 8);
  assert.ok(selected.handles.every((h) => h.radiusPx === 6));

  const inactive = getMaskDisplay(rectMask({ active: false, opacity: 0.8 }), { selected: false });
  assert.equal(inactive.emphasis, 'dimmed');
  assert.equal(inactive.dimmed, true);
  approx(inactive.effectiveOpacity, 0.8 * DEFAULT_INACTIVE_DIM_FACTOR);
  assert.equal(inactive.outline.visible, false);
  assert.equal(inactive.handles.length, 0);
});

test('feather boundary computes display width in pixels from frame min dimension', () => {
  const mask = createMask(rectMask({ feather: 0.1 }));
  const boundary = computeFeatherBoundary(mask, { frame: { width: 1920, height: 1080 } });
  assert.equal(boundary.visible, true);
  assert.equal(boundary.normalizedWidth, 0.1);
  approx(boundary.pixelWidth, 108);
  assert.equal(boundary.capped, false);

  const none = computeFeatherBoundary(createMask(rectMask({ feather: 0 })));
  assert.equal(none.visible, false);
  assert.equal(none.pixelWidth, 0);
});

test('point handles list marks removable only above min points', () => {
  const mask = createMask(freehandMask([
    { x: 0.1, y: 0.1 },
    { x: 0.5, y: 0.1 },
    { x: 0.5, y: 0.5 },
  ]));
  const three = getPointHandles(mask);
  assert.equal(three.length, 3);
  assert.ok(three.every((h) => h.removable === false));
  assert.deepEqual(three[0], { index: 0, x: 0.1, y: 0.1, kind: 'point', radiusPx: 6, removable: false });

  const four = getPointHandles(addMaskPoint(mask, { x: 0.1, y: 0.5 }), { radiusPx: 8 });
  assert.ok(four.every((h) => h.removable === true));
  assert.ok(four.every((h) => h.radiusPx === 8));
  assert.deepEqual(getPointHandles(rectMask()), []);
});

test('empty guidance covers no masks, no selection, empty and incomplete freehand', () => {
  assert.equal(getEmptyGuidance(createEditorState()).code, 'no-masks');

  const noSelection = createEditorState({ masks: [rectMask()], selectedMaskId: null });
  assert.equal(getEmptyGuidance(noSelection).code, 'no-selection');

  const emptyFree = createEditorState({ masks: [freehandMask([])], selectedMaskId: 'f1' });
  const emptyGuidance = getEmptyGuidance(emptyFree);
  assert.equal(emptyGuidance.code, 'empty-freehand');
  assert.equal(emptyGuidance.showAddPointHint, true);
  assert.equal(emptyGuidance.pointCount, 0);

  const onePoint = createEditorState({
    masks: [freehandMask([{ x: 0.2, y: 0.2 }])],
    selectedMaskId: 'f1',
  });
  const incomplete = getEmptyGuidance(onePoint);
  assert.equal(incomplete.code, 'incomplete-freehand');
  assert.equal(incomplete.pointCount, 1);

  const complete = createEditorState({
    masks: [freehandMask([
      { x: 0.1, y: 0.1 },
      { x: 0.5, y: 0.1 },
      { x: 0.3, y: 0.5 },
    ])],
    selectedMaskId: 'f1',
  });
  assert.equal(getEmptyGuidance(complete), null);
  assert.equal(
    getEmptyGuidance(createEditorState({ masks: [rectMask()], selectedMaskId: 'm1' })),
    null,
  );
});

test('getDisplayState aggregates mask displays and selected state', () => {
  const editor = createEditorState({
    masks: [rectMask({ id: 'm1', active: false }), freehandMask([{ x: 0.1, y: 0.1 }], { id: 'f1' })],
    selectedMaskId: 'f1',
    frame: { width: 1000, height: 500 },
  });
  const display = getDisplayState(editor);
  assert.equal(display.selectedId, 'f1');
  assert.equal(display.masks.length, 2);
  assert.equal(display.masks[0].emphasis, 'dimmed');
  assert.equal(display.selected.id, 'f1');
  assert.equal(display.selected.handles.length, 1);
  assert.equal(display.emptyGuidance.code, 'incomplete-freehand');
  assert.equal(display.isEmpty, true);
  assert.deepEqual(display.frame, { width: 1000, height: 500 });

  const override = getDisplayState(editor, { frame: { width: 800, height: 600 } });
  assert.deepEqual(override.frame, { width: 800, height: 600 });
});

// ---------------------------------------------------------------------------
// Undo coalescing
// ---------------------------------------------------------------------------

const boundaryEdit = (overrides = {}) => ({
  type: 'drag-handle',
  maskId: 'm1',
  handle: 'se',
  rect: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 },
  ...overrides,
});

const pointMoveEdit = (overrides = {}) => ({
  type: 'move-point',
  maskId: 'f1',
  pointIndex: 1,
  point: { x: 0.5, y: 0.5 },
  ...overrides,
});

test('coalescing keys distinguish boundary drags, point edits and discrete edits', () => {
  assert.equal(getCoalescingKey(boundaryEdit()), 'boundary:m1:se');
  assert.equal(getCoalescingKey(pointMoveEdit()), 'point:f1:1');
  assert.equal(getCoalescingKey({ type: 'add-point', maskId: 'f1', pointIndex: 0 }), null);
  assert.equal(getCoalescingKey({ type: 'delete-point', maskId: 'f1', pointIndex: 0 }), null);
  assert.equal(getCoalescingKey({ type: 'set-mask-property', maskId: 'm1', property: 'opacity' }), null);
  assert.equal(getEditKind(boundaryEdit()), 'boundary');
  assert.equal(getEditKind(pointMoveEdit()), 'point');
  assert.equal(getEditKind({ type: 'add-point' }), 'point');
  assert.equal(getEditKind({ type: 'set-mask-property' }), 'mask');
});

test('shouldCoalesce merges same key within gap and rejects other cases', () => {
  const first = boundaryEdit();
  const second = boundaryEdit({ rect: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } });
  assert.equal(shouldCoalesce(first, second, { now: 100, lastAt: 50, gapMs: DEFAULT_GAP_MS }), true);
  assert.equal(shouldCoalesce(first, second, { now: 100, lastAt: 50, explicitCommit: true }), false);
  assert.equal(shouldCoalesce(first, boundaryEdit({ handle: 'nw' }), { now: 100, lastAt: 50 }), false);
  assert.equal(shouldCoalesce(first, pointMoveEdit(), { now: 100, lastAt: 50 }), false);
  assert.equal(shouldCoalesce(first, second, { now: 500, lastAt: 50, gapMs: 250 }), false);
  assert.equal(shouldCoalesce(null, second, { now: 100, lastAt: 50 }), false);
  assert.equal(shouldCoalesce(first, { type: 'add-point' }, { now: 100, lastAt: 50 }), false);
});

test('getCommitDecision reports explicit, discrete, key-change, timeout and coalesce reasons', () => {
  const first = boundaryEdit();
  const same = boundaryEdit();

  assert.deepEqual(getCommitDecision(null, first), {
    action: 'push',
    coalesce: false,
    commitPrevious: false,
    reason: 'new-unit',
    key: 'boundary:m1:se',
  });

  const coalesce = getCommitDecision(first, same, { now: 100, lastAt: 80 });
  assert.equal(coalesce.action, 'coalesce');
  assert.equal(coalesce.commitPrevious, false);
  assert.equal(coalesce.reason, 'same-key');

  assert.equal(getCommitDecision(first, same, { now: 100, lastAt: 80, explicitCommit: true }).reason, 'explicit-commit');
  assert.equal(getCommitDecision(first, { type: 'add-point' }).reason, 'discrete-edit');
  assert.equal(getCommitDecision(first, boundaryEdit({ handle: 'nw' })).reason, 'key-changed');
  assert.equal(getCommitDecision(first, same, { now: 400, lastAt: 80, gapMs: 250 }).reason, 'gap-timeout');
});

test('continuous boundary drag coalesces into one undo unit', () => {
  let undo = createUndoState();
  undo = applyUndoEdit(undo, boundaryEdit(), { now: 0 });
  undo = applyUndoEdit(undo, boundaryEdit({ rect: { x: 0.2, y: 0.2, width: 0.55, height: 0.55 } }), { now: 50 });
  undo = applyUndoEdit(undo, boundaryEdit({ rect: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } }), { now: 100 });

  assert.equal(undo.undoStack.length, 0);
  assert.equal(undo.active.editCount, 3);
  assert.equal(getUndoUnitCount(undo), 1);
  approx(undo.active.edit.rect.width, 0.6);
  assert.equal(undo.active.startedAt, 0);
  assert.equal(undo.active.updatedAt, 100);
});

test('changing handle or edit kind commits previous unit and starts another', () => {
  let undo = createUndoState();
  undo = applyUndoEdit(undo, boundaryEdit(), { now: 0 });
  undo = applyUndoEdit(undo, boundaryEdit({ handle: 'nw' }), { now: 30 });

  assert.equal(undo.undoStack.length, 1);
  assert.equal(undo.undoStack[0].key, 'boundary:m1:se');
  assert.equal(undo.undoStack[0].commitReason, 'key-changed');
  assert.equal(undo.active.key, 'boundary:m1:nw');
  assert.equal(getUndoUnitCount(undo), 2);

  undo = applyUndoEdit(undo, pointMoveEdit(), { now: 40 });
  assert.equal(undo.undoStack.length, 2);
  assert.equal(undo.undoStack[1].key, 'boundary:m1:nw');
  assert.equal(undo.active.key, 'point:f1:1');
});

test('point move drags coalesce separately from boundary drags', () => {
  let undo = createUndoState();
  undo = applyUndoEdit(undo, pointMoveEdit(), { now: 0 });
  undo = applyUndoEdit(undo, pointMoveEdit({ point: { x: 0.6, y: 0.6 } }), { now: 40 });
  assert.equal(getUndoUnitCount(undo), 1);
  assert.equal(undo.active.editCount, 2);

  undo = applyUndoEdit(undo, pointMoveEdit({ pointIndex: 2 }), { now: 60 });
  assert.equal(getUndoUnitCount(undo), 2);
  assert.equal(undo.undoStack[0].commitReason, 'key-changed');
});

test('discrete point add/delete commits active drag and pushes immediately', () => {
  let undo = createUndoState();
  undo = applyUndoEdit(undo, boundaryEdit(), { now: 0 });
  undo = applyUndoEdit(undo, { type: 'add-point', maskId: 'f1', pointIndex: 0 }, { now: 20 });

  assert.equal(undo.active, null);
  assert.equal(undo.undoStack.length, 2);
  assert.equal(undo.undoStack[0].commitReason, 'discrete-edit');
  assert.equal(undo.undoStack[1].commitReason, 'discrete');
  assert.equal(getUndoUnitCount(undo), 2);
});

test('explicit commit and gap timeout split continuous drags', () => {
  let undo = createUndoState();
  undo = applyUndoEdit(undo, boundaryEdit(), { now: 0 });
  undo = applyUndoEdit(undo, boundaryEdit(), { now: 20, explicitCommit: true });
  assert.equal(undo.undoStack.length, 1);
  assert.equal(undo.undoStack[0].commitReason, 'explicit-commit');
  assert.equal(undo.active.editCount, 1);

  undo = applyUndoEdit(undo, boundaryEdit(), { now: 500, gapMs: 250 });
  assert.equal(undo.undoStack.length, 2);
  assert.equal(undo.undoStack[1].commitReason, 'gap-timeout');
  assert.equal(undo.active.editCount, 1);
});

test('commitUndo finalizes the active drag unit idempotently', () => {
  let undo = createUndoState();
  undo = applyUndoEdit(undo, boundaryEdit(), { now: 0 });
  const committed = commitUndo(undo, { reason: 'pointer-up', now: 120 });
  assert.equal(committed.active, null);
  assert.equal(committed.undoStack.length, 1);
  assert.equal(committed.undoStack[0].commitReason, 'pointer-up');
  assert.equal(committed.undoStack[0].committedAt, 120);
  assert.equal(getUndoUnitCount(committed), 1);
  assert.deepEqual(getUndoUnits(committed), committed.undoStack);

  const again = commitUndo(committed, { reason: 'ignored' });
  assert.equal(again, committed);
});

test('resolveCommitTrigger maps commit events and ignores move events', () => {
  assert.deepEqual(resolveCommitTrigger('pointerup'), { commit: true, reason: 'pointer-up' });
  assert.deepEqual(resolveCommitTrigger('pointercancel'), { commit: true, reason: 'pointer-cancel' });
  assert.deepEqual(resolveCommitTrigger('blur'), { commit: true, reason: 'blur' });
  assert.deepEqual(resolveCommitTrigger('tool-change'), { commit: true, reason: 'tool-change' });
  assert.deepEqual(resolveCommitTrigger('selection-change'), { commit: true, reason: 'selection-change' });
  assert.deepEqual(resolveCommitTrigger('pointermove'), { commit: false, reason: null });
  assert.deepEqual(resolveCommitTrigger('anything', { explicit: true }), { commit: true, reason: 'explicit' });
});

// ---------------------------------------------------------------------------
// Command / recipe adapter
// ---------------------------------------------------------------------------

test('applyMaskCommand supports mask CRUD, properties and drag commands', () => {
  let editor = createEditorState();
  const addResult = applyMaskCommand(editor, { type: 'add-mask', mask: rectMask({ id: 'm1' }) });
  editor = addResult.state;
  assert.equal(addResult.edit.type, 'add-mask');
  assert.equal(editor.masks.length, 1);

  const prop = applyMaskCommand(editor, {
    type: 'set-mask-property',
    maskId: 'm1',
    property: 'feather',
    value: 0.2,
  });
  editor = prop.state;
  assert.equal(editor.masks[0].feather, 0.2);
  assert.equal(prop.edit.property, 'feather');

  const drag = applyMaskCommand(editor, {
    type: 'drag-handle',
    maskId: 'm1',
    handle: 'se',
    pointer: { x: 0.8, y: 0.8 },
    allowOutOfFrame: true,
  });
  editor = drag.state;
  approxRect(editor.masks[0].rect, { x: 0.2, y: 0.2, width: 0.6, height: 0.6 });
  assert.equal(drag.drag.allowOutOfFrame, true);

  const selected = applyMaskCommand(editor, { type: 'select-mask', maskId: null });
  assert.equal(selected.state.selectedMaskId, null);

  const removed = applyMaskCommand(selected.state, { type: 'remove-mask', maskId: 'm1' });
  assert.equal(removed.state.masks.length, 0);
  assert.throws(() => applyMaskCommand(editor, { type: 'unknown' }), MaskValidationError);
  assert.throws(
    () => applyMaskCommand(editor, { type: 'set-mask-property', maskId: 'm1', property: 'id', value: 'x' }),
    MaskValidationError,
  );
});

test('runMaskRecipe drives a full freehand and boundary edit and feeds undo', () => {
  let editor = createEditorState({ masks: [rectMask({ id: 'clip' })] });
  const recipe = [
    { type: 'drag-handle', maskId: 'clip', handle: 'se', pointer: { x: 0.5, y: 0.5 } },
    { type: 'drag-handle', maskId: 'clip', handle: 'se', pointer: { x: 0.6, y: 0.6 } },
    { type: 'add-mask', mask: freehandMask([], { id: 'free' }) },
    { type: 'select-mask', maskId: 'free' },
    { type: 'add-point', maskId: 'free', point: { x: 0.1, y: 0.1 } },
    { type: 'add-point', maskId: 'free', point: { x: 0.5, y: 0.1 } },
    { type: 'add-point', maskId: 'free', point: { x: 0.3, y: 0.4 } },
    { type: 'move-point', maskId: 'free', pointIndex: 2, point: { x: 0.35, y: 0.45 } },
    { type: 'move-point', maskId: 'free', pointIndex: 2, point: { x: 0.4, y: 0.5 } },
  ];
  const { state, edits } = runMaskRecipe(editor, recipe);
  assert.equal(state.masks.length, 2);
  assert.equal(state.selectedMaskId, 'free');
  assert.equal(state.masks[1].points.length, 3);
  assert.deepEqual(state.masks[1].points[2], { x: 0.4, y: 0.5 });

  let undo = createUndoState();
  edits.forEach((edit, index) => {
    undo = applyUndoEdit(undo, edit, { now: index * 10 });
  });
  // 2 boundary drags -> 1 unit, add-mask, select-mask, 3 add-point, 2 point moves -> 1 unit
  assert.equal(getUndoUnitCount(undo), 7);
  const units = getUndoUnits(undo);
  assert.equal(units[0].key, 'boundary:clip:se');
  assert.equal(units[0].editCount, 2);
  assert.equal(units[6].key, 'point:free:2');
  assert.equal(units[6].editCount, 2);
});
