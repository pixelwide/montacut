import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ASPECT_PRESETS,
  HANDLE_IDS,
  ROTATION_SNAP_DEG,
  applyAction,
  applyAspectPreset,
  applyNumericInput,
  clampTransform,
  computeCropRect,
  computePreviewState,
  createInitialState,
  evaluateAction,
  evaluateSafeArea,
  getFrameCornersPx,
  getFrameGeometry,
  getNumericValues,
  normalizeAngle,
  planHandleDrag,
  planRotationDrag,
  resolveAspect,
  runRecipe,
} from '../src/modules/crop-transform-ui.mjs';

const approx = (actual, expected, eps = 1e-6, msg = '') => {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg} expected ${expected}, got ${actual}`,
  );
};

test('createInitialState defaults and normalization', () => {
  const s = createInitialState();
  assert.deepEqual(s.canvas, { width: 1920, height: 1080 });
  assert.equal(s.transform.cx, 0.5);
  assert.equal(s.transform.cy, 0.5);
  assert.equal(s.transform.width, 1);
  assert.equal(s.transform.height, 1);
  assert.equal(s.transform.rotation, 0);
  assert.deepEqual(s.transform.anchor, { x: 0.5, y: 0.5 });
  assert.equal(s.aspectLocked, false);

  const custom = createInitialState({
    canvas: { width: 1000, height: 500 },
    transform: { cx: 0.4, cy: 0.6, width: 0.5, height: 0.5, rotation: 45 },
  });
  assert.equal(custom.transform.cx, 0.4);
  assert.equal(custom.transform.cy, 0.6);
  assert.equal(custom.transform.rotation, 45);
  assert.throws(() => createInitialState({ canvas: { width: 0, height: 10 } }));
});

test('clampTransform clamps size, center, containment and rotation', () => {
  const base = createInitialState({ canvas: { width: 1000, height: 1000 } });

  const tiny = clampTransform({
    ...base,
    transform: { ...base.transform, width: 0.001, height: 0.001 },
  });
  assert.equal(tiny.transform.width, 0.05);
  assert.equal(tiny.transform.height, 0.05);

  const huge = clampTransform({
    ...base,
    transform: { ...base.transform, width: 3, height: 3 },
  });
  assert.equal(huge.transform.width, 1);
  assert.equal(huge.transform.height, 1);

  // center outside + containment: a 0.5 frame cannot have center below 0.25
  const outside = clampTransform({
    ...base,
    transform: { ...base.transform, cx: -1, cy: 2, width: 0.5, height: 0.5 },
  });
  assert.equal(outside.transform.cx, 0.25);
  assert.equal(outside.transform.cy, 0.75);

  // rotation normalized to [-180, 180)
  const rot = clampTransform({
    ...base,
    transform: { ...base.transform, rotation: 270 },
  });
  assert.equal(rot.transform.rotation, -90);
});

test('clampTransform preserves aspect ratio when locked', () => {
  const s = createInitialState({
    canvas: { width: 1920, height: 1080 },
    aspectLocked: true,
    aspect: 1,
    transform: { width: 1, height: 1 },
  });
  // largest 1:1 inside 1920x1080 is 1080x1080 => 0.5625 x 1 normalized
  approx(s.transform.width, 1080 / 1920);
  approx(s.transform.height, 1);
  const f = getFrameGeometry(s);
  approx(f.width / f.height, 1, 1e-9, 'pixel aspect');
});

test('planHandleDrag corner se (free): opposite corner is the anchor', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { width: 0.5, height: 0.5 }, // frame 250..750
  });
  const plan = planHandleDrag(s, { handle: 'se', pointer: { x: 0.9, y: 0.9 } });
  // width/height 0.65, nw anchor fixed at 0.25,0.25
  approx(plan.state.transform.width, 0.65);
  approx(plan.state.transform.height, 0.65);
  approx(plan.state.transform.cx, 0.575);
  approx(plan.state.transform.cy, 0.575);
  approx(plan.anchor.x, 0.25);
  approx(plan.anchor.y, 0.25);
  assert.deepEqual(plan.state.transform.anchor, { x: 0, y: 0 });
  assert.equal(plan.aspectLocked, false);
  // input state untouched
  assert.equal(s.transform.width, 0.5);
  assert.equal(s.transform.cx, 0.5);
});

test('planHandleDrag edge e changes only width and keeps y center', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { width: 0.5, height: 0.5 },
  });
  const plan = planHandleDrag(s, { handle: 'e', pointer: { x: 0.9, y: 0.1 } });
  approx(plan.state.transform.width, 0.65);
  approx(plan.state.transform.height, 0.5);
  approx(plan.state.transform.cx, 0.575);
  approx(plan.state.transform.cy, 0.5);
  approx(plan.anchor.x, 0.25);
  approx(plan.anchor.y, 0.5);
  assert.deepEqual(plan.state.transform.anchor, { x: 0, y: 0.5 });
});

test('planHandleDrag with aspect lock keeps pixel aspect and anchor', () => {
  const s = createInitialState({
    canvas: { width: 1920, height: 1080 },
    aspectLocked: true,
    aspect: 16 / 9,
    transform: { width: 0.5, height: 0.5 },
  });
  const plan = planHandleDrag(s, { handle: 'se', pointer: { x: 0.9, y: 0.9 } });
  const f = getFrameGeometry(plan.state);
  approx(f.width / f.height, 16 / 9, 1e-9, 'aspect');
  approx(plan.state.transform.width, 0.65);
  approx(plan.state.transform.height, 0.65);
  approx(plan.anchor.x, 0.25);
  approx(plan.anchor.y, 0.25);
  // anchor corner remains fixed in canvas coords
  const corners = getFrameCornersPx(plan.state);
  approx(corners[0].x, 0.25 * 1920);
  approx(corners[0].y, 0.25 * 1080);
});

test('planHandleDrag shift toggles aspect lock from unlocked state', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { width: 0.5, height: 0.5 },
  });
  const plan = planHandleDrag(s, {
    handle: 'se',
    pointer: { x: 0.9, y: 0.6 },
    modifiers: { shiftKey: true },
  });
  assert.equal(plan.aspectLocked, true);
  approx(plan.state.transform.width, 0.65);
  approx(plan.state.transform.height, 0.65);
  assert.equal(plan.state.aspectLocked, true);
});

test('planHandleDrag scale from center keeps center and scales symmetrically', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { width: 0.5, height: 0.5 },
  });
  const plan = planHandleDrag(s, {
    handle: 'se',
    pointer: { x: 0.9, y: 0.9 },
    modifiers: { altKey: true },
  });
  approx(plan.state.transform.cx, 0.5);
  approx(plan.state.transform.cy, 0.5);
  approx(plan.state.transform.width, 0.8);
  approx(plan.state.transform.height, 0.8);
  assert.equal(plan.scaleFromCenter, true);
  assert.deepEqual(plan.state.transform.anchor, { x: 0.5, y: 0.5 });
});

test('planHandleDrag respects min size and containment clamp', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { width: 0.5, height: 0.5 },
  });
  const shrink = planHandleDrag(s, {
    handle: 'se',
    pointer: { x: 0.2, y: 0.2 },
  });
  assert.equal(shrink.state.transform.width, 0.05);
  assert.equal(shrink.state.transform.height, 0.05);

  const grow = planHandleDrag(s, {
    handle: 'se',
    pointer: { x: 2, y: 2 },
  });
  approx(grow.state.transform.width, 1);
  approx(grow.state.transform.height, 1);
  approx(grow.state.transform.cx, 0.5);
  approx(grow.state.transform.cy, 0.5);
});

test('planHandleDrag rotates pointer math correctly on a non-square canvas', () => {
  // 1000x500 canvas, frame 500x250 centered, rotated 90deg.
  const s = createInitialState({
    canvas: { width: 1000, height: 500 },
    transform: { width: 0.5, height: 0.5, rotation: 90 },
  });
  // Visually the "se" corner after 90deg rotation sits at bottom-left of the
  // rotated rect: local (250,125) rotated 90 => (-125,250) => (375,500).
  // Drag it outward in local x (which is canvas -y after rotation).
  // Use pixel space pointer: local x should become 300 => local point (300,125)
  // rotated 90 => (-125, 300) => canvas (375, 550).
  const plan = planHandleDrag(
    s,
    { handle: 'se', pointer: { x: 375, y: 550 } },
    { pointerSpace: 'pixel' },
  );
  const f = getFrameGeometry(plan.state);
  approx(f.width, 550, 1e-6, 'new width px');
  approx(f.height, 250, 1e-6, 'height unchanged px');
  approx(f.width / f.height, 2.2, 1e-6, 'free resize aspect');
  // anchor opposite corner local (-250,-125) rotated 90 => (125,-250) => (625,0)
  approx(plan.anchor.x, 0.625);
  approx(plan.anchor.y, 0);
});

test('planRotationDrag snaps to 15 degree increments', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { width: 0.5, height: 0.5 },
  });
  // pointer straight above center => rotation 0
  const top = planRotationDrag(s, { pointer: { x: 0.5, y: 0.1 } });
  assert.equal(top.rotation, 0);
  assert.equal(top.snapped, false);

  // pointer to the right => rotation 90
  const right = planRotationDrag(s, { pointer: { x: 0.9, y: 0.5 } });
  assert.equal(right.rotation, 90);

  // pointer at canvas angle 10deg => raw rotation 100 => snaps to 105
  const r = 200;
  const angle = (10 * Math.PI) / 180;
  const pointer = {
    x: 500 + r * Math.cos(angle),
    y: 500 + r * Math.sin(angle),
  };
  const snapped = planRotationDrag(
    s,
    { pointer },
    { pointerSpace: 'pixel' },
  );
  approx(snapped.rawRotation, 100, 1e-6);
  assert.equal(snapped.rotation, 105);
  assert.equal(snapped.snapped, true);
  assert.equal(snapped.snapDeg, ROTATION_SNAP_DEG);

  // snap disabled keeps raw value
  const free = planRotationDrag(
    s,
    { pointer },
    { pointerSpace: 'pixel', snapDeg: false },
  );
  approx(free.rotation, 100, 1e-6);
  assert.equal(free.snapped, false);
});

test('planRotationDrag preserves size/center and normalizes angle', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { cx: 0.4, cy: 0.6, width: 0.5, height: 0.25 },
  });
  // pointer directly below center => atan2 = 90 => raw = 180 => -180
  const plan = planRotationDrag(s, { pointer: { x: 0.4, y: 0.9 } });
  assert.equal(plan.rotation, -180);
  assert.equal(plan.state.transform.cx, 0.4);
  assert.equal(plan.state.transform.cy, 0.6);
  assert.equal(plan.state.transform.width, 0.5);
  assert.equal(plan.state.transform.height, 0.25);
  assert.equal(normalizeAngle(180), -180);
  assert.equal(normalizeAngle(359), -1);
});

test('planHandleDrag delegates rotate handle to rotation planning', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { width: 0.5, height: 0.5 },
  });
  const plan = planHandleDrag(s, {
    handle: 'rotate',
    pointer: { x: 0.9, y: 0.5 },
  });
  assert.equal(plan.handle, 'rotate');
  assert.equal(plan.rotation, 90);
  assert.equal(plan.state.transform.rotation, 90);
});

test('resolveAspect and applyAspectPreset fit presets inside canvas', () => {
  assert.equal(resolveAspect('16:9'), ASPECT_PRESETS['16:9']);
  assert.equal(resolveAspect('4:5'), 0.8);
  assert.equal(resolveAspect(2), 2);
  assert.equal(resolveAspect('3:2'), 1.5);
  assert.throws(() => resolveAspect('bogus'));

  const base = createInitialState({ canvas: { width: 1920, height: 1080 } });
  for (const preset of ['16:9', '9:16', '1:1', '4:5']) {
    const next = applyAspectPreset(base, preset);
    const f = getFrameGeometry(next);
    approx(f.width / f.height, ASPECT_PRESETS[preset], 1e-9, preset);
    assert.equal(next.aspectLocked, true);
    assert.equal(next.cropAspect, preset);
    assert.ok(f.width <= 1920 + 1e-6);
    assert.ok(f.height <= 1080 + 1e-6);
    // maximized: at least one dimension reaches the canvas edge
    const touches =
      Math.abs(f.width - 1920) < 1e-6 || Math.abs(f.height - 1080) < 1e-6;
    assert.ok(touches, `${preset} should touch a canvas edge`);
    assert.ok(next.transform.cx - next.transform.width / 2 >= -1e-9);
    assert.ok(next.transform.cy - next.transform.height / 2 >= -1e-9);
  }
});

test('applyAspectPreset keeps center when possible and clamps otherwise', () => {
  const base = createInitialState({
    canvas: { width: 1000, height: 500 },
    transform: { cx: 0.4, cy: 0.4, width: 0.2, height: 0.2 },
  });
  const kept = applyAspectPreset(base, '1:1');
  approx(kept.transform.cx, 0.4);
  approx(kept.transform.cy, 0.5);
  approx(kept.transform.width, 0.5);
  approx(kept.transform.height, 1);

  const off = createInitialState({
    canvas: { width: 1920, height: 1080 },
    transform: { cx: 0.1, cy: 0.1, width: 0.2, height: 0.2 },
  });
  const clamped = applyAspectPreset(off, '4:5');
  approx(clamped.transform.width, 864 / 1920);
  approx(clamped.transform.height, 1);
  approx(clamped.transform.cx, clamped.transform.width / 2);
  approx(clamped.transform.cy, 0.5);

  const fitFrame = applyAspectPreset(base, '16:9', { fitTo: 'frame' });
  approx(fitFrame.transform.height, 0.2);
  approx(fitFrame.transform.width, 0.2 * (16 / 9) * (500 / 1000));
});

test('computeCropRect maps normalized frame to source pixels', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 500 },
    transform: { cx: 0.5, cy: 0.5, width: 0.5, height: 0.5 },
  });
  const crop = computeCropRect(s);
  assert.deepEqual(crop.normalized, { x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
  assert.deepEqual(crop.source, { x: 250, y: 125, width: 500, height: 250 });
  assert.deepEqual(crop.sourceRounded, { x: 250, y: 125, width: 500, height: 250 });
  assert.deepEqual(crop.bounds, { x: 250, y: 125, width: 500, height: 250 });
  approx(crop.aspect, 2);
  assert.equal(crop.polygon.length, 4);
});

test('computeCropRect accounts for rotation in pixel space', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 500 },
    transform: { cx: 0.5, cy: 0.5, width: 0.5, height: 0.5, rotation: 90 },
  });
  const crop = computeCropRect(s);
  // 500x250 frame rotated 90deg => 250x500 footprint centered at (500,250)
  approx(crop.bounds.x, 375);
  approx(crop.bounds.y, 0);
  approx(crop.bounds.width, 250);
  approx(crop.bounds.height, 500);
  approx(crop.polygon[0].x, 625);
  approx(crop.polygon[0].y, 0);
  approx(crop.polygon[2].x, 375);
  approx(crop.polygon[2].y, 500);
  assert.deepEqual(crop.clippedBounds, { x: 375, y: 0, width: 250, height: 500 });
});

test('evaluateSafeArea reports safe, safe-area overflow and canvas overflow', () => {
  const full = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { width: 1, height: 1 },
  });
  const fullRes = evaluateSafeArea(full);
  assert.equal(fullRes.safe, false);
  assert.equal(fullRes.insideCanvas, true);
  assert.ok(fullRes.warnings.some((w) => w.code === 'OUT_OF_SAFE_AREA'));
  approx(fullRes.overflow.left, 0.05);
  approx(fullRes.overflow.right, 0.05);
  assert.deepEqual(fullRes.safeRect, { x: 0.05, y: 0.05, width: 0.9, height: 0.9 });

  const noMargin = evaluateSafeArea(full, { safeMargin: 0 });
  assert.equal(noMargin.safe, true);
  assert.equal(noMargin.warnings.length, 0);

  const small = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { cx: 0.5, cy: 0.5, width: 0.5, height: 0.5 },
  });
  const smallRes = evaluateSafeArea(small);
  assert.equal(smallRes.safe, true);
  assert.equal(smallRes.insideCanvas, true);
  assert.deepEqual(smallRes.warnings, []);

  // 45deg rotation pushes corners outside the canvas
  const rotated = createInitialState({
    canvas: { width: 1000, height: 500 },
    transform: { cx: 0.5, cy: 0.5, width: 1, height: 1, rotation: 45 },
  });
  const rotRes = evaluateSafeArea(rotated);
  assert.equal(rotRes.insideCanvas, false);
  assert.equal(rotRes.safe, false);
  assert.ok(rotRes.warnings.some((w) => w.code === 'OUT_OF_CANVAS'));
  assert.ok(rotRes.warnings.some((w) => w.code === 'OUT_OF_SAFE_AREA'));
  assert.ok(rotRes.canvasOverflow.top > 0);
  assert.ok(rotRes.canvasOverflow.bottom > 0);
});

test('getNumericValues / applyNumericInput sync round-trip', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { cx: 0.4, cy: 0.6, width: 0.5, height: 0.25, rotation: 30 },
  });
  const values = getNumericValues(s);
  assert.equal(values.centerX, 40);
  assert.equal(values.centerY, 60);
  assert.equal(values.width, 50);
  assert.equal(values.height, 25);
  assert.equal(values.rotation, 30);
  assert.equal(values.aspect, 2);

  const updated = applyNumericInput(s, {
    centerX: 25,
    centerY: 75,
    width: 40,
    height: 40,
    rotation: 45,
  });
  approx(updated.transform.cx, 0.25);
  approx(updated.transform.cy, 0.75);
  approx(updated.transform.width, 0.4);
  approx(updated.transform.height, 0.4);
  assert.equal(updated.transform.rotation, 45);
  // original unchanged
  assert.equal(s.transform.cx, 0.4);

  const normalized = applyNumericInput(s, { centerX: 0.5, width: 0.8 }, { unit: 'normalized' });
  approx(normalized.transform.cx, 0.5);
  approx(normalized.transform.width, 0.8);

  // clamps out-of-range input
  const clamped = applyNumericInput(s, { centerX: 500, width: 9999 });
  assert.equal(clamped.transform.width, 1);
  assert.equal(clamped.transform.cx, 0.5);
});

test('computePreviewState exposes handles, guides and numeric sync', () => {
  const s = createInitialState({
    canvas: { width: 1920, height: 1080 },
    transform: { cx: 0.5, cy: 0.5, width: 0.5, height: 0.5, rotation: 0 },
  });
  const pv = computePreviewState(s, { preview: { width: 800, height: 450 } });
  assert.deepEqual(pv.size, { width: 800, height: 450 });
  assert.equal(pv.frame.cx, 400);
  assert.equal(pv.frame.cy, 225);
  assert.equal(pv.frame.width, 400);
  assert.equal(pv.frame.height, 225);

  const byId = Object.fromEntries(pv.handles.map((h) => [h.id, h]));
  assert.equal(pv.handles.length, HANDLE_IDS.length);
  // frame spans x 200..600, y 112.5..337.5
  approx(byId.nw.x, 200);
  approx(byId.nw.y, 112.5);
  approx(byId.se.x, 600);
  approx(byId.se.y, 337.5);
  approx(byId.n.x, 400);
  approx(byId.n.y, 112.5);
  assert.equal(byId.nw.kind, 'corner');
  assert.equal(byId.n.kind, 'edge');
  assert.equal(byId.nw.cursor, 'nwse-resize');
  assert.equal(byId.ne.cursor, 'nesw-resize');
  assert.equal(byId.n.cursor, 'ns-resize');
  assert.equal(byId.e.cursor, 'ew-resize');
  // rotate handle sits above top edge with default offset 0.12*450 = 54
  approx(byId.rotate.x, 400);
  approx(byId.rotate.y, 112.5 - 54);
  assert.equal(byId.rotate.kind, 'rotate');
  assert.equal(byId.rotate.visible, true);

  // thirds lines visible & 4 lines (2 vertical, 2 horizontal)
  assert.equal(pv.guides.visible, true);
  assert.equal(pv.guides.thirds.visible, true);
  assert.equal(pv.guides.thirds.vertical.length, 2);
  assert.equal(pv.guides.thirds.horizontal.length, 2);
  assert.equal(pv.guides.center.visible, false);
  assert.equal(pv.guides.safeArea.visible, true);
  approx(pv.guides.safeArea.rect.x, 40);
  approx(pv.guides.safeArea.rect.y, 22.5);
  approx(pv.guides.safeArea.rect.width, 720);
  approx(pv.guides.safeArea.rect.height, 405);

  assert.equal(pv.numeric.centerX, 50);
  assert.equal(pv.numeric.centerY, 50);
  assert.equal(pv.numeric.width, 50);
  assert.equal(pv.numeric.height, 50);
  assert.equal(pv.numeric.rotation, 0);

  // toggles
  const hidden = computePreviewState(s, {
    preview: { width: 800, height: 450 },
    showGuides: false,
    showRotationHandle: false,
  });
  assert.equal(hidden.guides.visible, false);
  assert.equal(hidden.guides.thirds.visible, false);
  assert.equal(hidden.guides.safeArea.visible, false);
  assert.equal(
    hidden.handles.find((h) => h.id === 'rotate').visible,
    false,
  );

  const noThirds = computePreviewState(s, {
    preview: { width: 800, height: 450 },
    showThirds: false,
    showCenter: true,
  });
  assert.equal(noThirds.guides.thirds.visible, false);
  assert.equal(noThirds.guides.center.visible, true);
  assert.equal(noThirds.guides.center.vertical.length, 1);
  assert.equal(noThirds.guides.center.horizontal.length, 1);
});

test('computePreviewState rotates handle and thirds coordinates', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { cx: 0.5, cy: 0.5, width: 0.5, height: 0.5, rotation: 90 },
  });
  const pv = computePreviewState(s, { preview: { width: 1000, height: 1000 } });
  const byId = Object.fromEntries(pv.handles.map((h) => [h.id, h]));
  // local nw (-250,-250) rotated 90 => (250,-250) => (750, 250)
  approx(byId.nw.x, 750);
  approx(byId.nw.y, 250);
  // local se (250,250) rotated 90 => (-250,250) => (250, 750)
  approx(byId.se.x, 250);
  approx(byId.se.y, 750);
  // local rotate handle (0, -250-120= -370) rotated 90 => (370, 0) => (870,500)
  approx(byId.rotate.x, 870);
  approx(byId.rotate.y, 500);
  // vertical thirds lines become horizontal after 90deg rotation
  const line = pv.guides.thirds.vertical[0];
  approx(line.y1, line.y2);
  assert.ok(Math.abs(line.x2 - line.x1) > 1);
});

test('applyAction is a pure reducer and validates actions', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { width: 0.5, height: 0.5 },
  });
  const snapshot = JSON.parse(JSON.stringify(s));

  const next = applyAction(s, {
    type: 'dragHandle',
    handle: 'se',
    pointer: { x: 0.9, y: 0.9 },
  });
  approx(next.transform.width, 0.65);
  assert.deepEqual(s, snapshot);

  const locked = applyAction(s, { type: 'setAspectLock', locked: true, aspect: 1 });
  assert.equal(locked.aspectLocked, true);
  assert.equal(locked.aspect, 1);

  const preset = applyAction(s, { type: 'setAspectPreset', preset: '1:1' });
  assert.equal(preset.cropAspect, '1:1');
  assert.equal(preset.aspectLocked, true);

  const rotated = applyAction(s, { type: 'setRotation', rotation: 450 });
  assert.equal(rotated.transform.rotation, 90);

  const moved = applyAction(s, {
    type: 'setTransform',
    cx: 0.3,
    cy: 0.7,
    width: 0.4,
    height: 0.2,
  });
  approx(moved.transform.cx, 0.3);
  approx(moved.transform.cy, 0.7);
  approx(moved.transform.width, 0.4);

  const numeric = applyAction(s, {
    type: 'setNumeric',
    values: { centerX: 30, centerY: 30, width: 20, height: 20, rotation: 15 },
  });
  approx(numeric.transform.cx, 0.3);
  approx(numeric.transform.width, 0.2);
  assert.equal(numeric.transform.rotation, 15);

  const q = evaluateAction(s, { type: 'query', query: 'cropRect' });
  assert.equal(q.state, s);
  assert.equal(q.result.source.width, 500);
  assert.deepEqual(s, snapshot);

  assert.throws(() => applyAction(s, { type: 'nope' }));
  assert.throws(() => applyAction(s, {}));
  assert.throws(() => evaluateAction(s, { type: 'query', query: 'nope' }));
});

test('runRecipe drives preset, rotate, drag and queries end-to-end', () => {
  const recipe = {
    canvas: { width: 1920, height: 1080 },
    actions: [
      { type: 'setAspectPreset', preset: '16:9' },
      {
        type: 'rotate',
        // center px (960,540), r=200, canvas angle -45deg => raw rotation 45
        pointer: {
          x: 960 + 200 * Math.cos(-Math.PI / 4),
          y: 540 + 200 * Math.sin(-Math.PI / 4),
        },
        options: { pointerSpace: 'pixel' },
      },
      { type: 'query', query: 'safeArea' },
      { type: 'query', query: 'cropRect' },
      { type: 'query', query: 'preview', options: { preview: { width: 800, height: 450 } } },
    ],
  };
  const out = runRecipe(recipe);
  assert.equal(out.steps.length, 5);
  assert.equal(out.state.transform.rotation, 45);
  assert.equal(out.state.aspectLocked, true);

  const safeArea = out.results[2];
  assert.equal(typeof safeArea.safe, 'boolean');

  const crop = out.results[3];
  assert.equal(crop.rotation, 45);
  approx(crop.source.width / crop.source.height, 16 / 9, 1e-9);
  assert.ok(crop.bounds.width > 0 && crop.bounds.height > 0);

  const preview = out.results[4];
  assert.equal(preview.size.width, 800);
  assert.equal(preview.handles.length, 9);
  assert.equal(preview.numeric.rotation, 45);
  assert.equal(preview.numeric.aspectPreset, '16:9');

  // final preview query reflects final state
  const direct = computePreviewState(out.state, { preview: { width: 800, height: 450 } });
  assert.deepEqual(preview.numeric, direct.numeric);
});

test('runRecipe supports drag drag with preview pointer space', () => {
  const recipe = {
    canvas: { width: 1920, height: 1080 },
    transform: { width: 0.5, height: 0.5 },
    actions: [
      {
        type: 'dragHandle',
        handle: 'se',
        pointer: { x: 0.9 * 800, y: 0.9 * 450 },
        options: {
          pointerSpace: 'preview',
          preview: { width: 800, height: 450 },
        },
      },
      { type: 'query', query: 'cropRect' },
    ],
  };
  const out = runRecipe(recipe);
  approx(out.state.transform.width, 0.65);
  approx(out.state.transform.height, 0.65);
  approx(out.state.transform.cx, 0.575);
  approx(out.state.transform.cy, 0.575);
  approx(out.results[1].source.width, 0.65 * 1920);
  approx(out.results[1].source.height, 0.65 * 1080);
  assert.throws(() => runRecipe({ actions: 'nope' }));
});

test('rotation snap boundary and aspect preset numeric input', () => {
  const s = createInitialState({
    canvas: { width: 1000, height: 1000 },
    transform: { width: 0.5, height: 0.5 },
  });
  // canvas angle 7.5deg => raw 97.5 => midpoint rounds to 105 (Math.round(6.5)=7)
  const r = 300;
  const angle = (7.5 * Math.PI) / 180;
  const plan = planRotationDrag(
    s,
    { pointer: { x: 500 + r * Math.cos(angle), y: 500 + r * Math.sin(angle) } },
    { pointerSpace: 'pixel' },
  );
  approx(plan.rawRotation, 97.5, 1e-6);
  assert.equal(plan.rotation, 105);

  // aspect preset then numeric width keeps preset aspect via clamp
  const preset = applyAspectPreset(s, '9:16');
  const updated = applyNumericInput(preset, { width: 50 });
  const f = getFrameGeometry(updated);
  approx(f.width / f.height, 9 / 16, 1e-9);
});
