import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SAFE_AREA_GUIDE_VERSION,
  SAFE_AREA_GUIDE_FORMAT,
  SAFE_AREA_GUIDE_SCOPE,
  SAFE_AREA_LAYERS,
  GUIDE_LAYERS,
  OVERLAY_LAYERS,
  DEFAULT_SAFE_RATIOS,
  DEFAULT_VISIBLE,
  SAFE_AREA_GUIDE_DEFAULT_OPACITY,
  DEFAULT_LINE_WIDTH,
  MAX_LINE_WIDTH,
  CANVAS_PRESETS,
  LAYER_META,
  GUIDE_BLOCK_REASONS,
  resolveCanvasSize,
  describeCanvasSize,
  normalizeSafeAreaRatios,
  normalizeSafeAreaGuideVisibility,
  normalizeSafeAreaGuideState,
  createSafeAreaGuideState,
  toggleSafeAreaGuideLayer,
  setSafeAreaGuideLayerVisible,
  setSafeAreaGuideCanvas,
  setSafeAreaGuideRatio,
  setSafeAreaGuideOpacity,
  setSafeAreaGuideLineWidth,
  resetSafeAreaGuideState,
  getVisibleSafeAreaGuideLayers,
  getSafeAreaGuideCombinationKey,
  getSafeAreaGuideToggleButtons,
  getSafeAreaGuideSummary,
  computeSafeAreaRects,
  computeGuideLines,
  computeCanvasGuideGeometry,
  normalizeViewTransform,
  computeContainTransform,
  composePreviewTransform,
  transformPoint,
  inverseTransformPoint,
  transformGuideGeometry,
  resolveSafeAreaGuideRender,
  serializeSafeAreaGuideState,
  deserializeSafeAreaGuideState,
  executeSafeAreaGuideCommand,
  runSafeAreaGuideRecipe,
  describeSafeAreaGuideCatalog,
} from '../src/modules/preview-safe-area-guide.mjs';

const close = (actual, expected, eps = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} to be ~${expected}`);
};

test('constants, layer lists and metadata are frozen and complete', () => {
  assert.equal(SAFE_AREA_GUIDE_VERSION, 1);
  assert.equal(SAFE_AREA_GUIDE_FORMAT, 'monta-preview-safe-area-guide@1');
  assert.equal(SAFE_AREA_GUIDE_SCOPE, 'preview-only');
  assert.deepEqual([...SAFE_AREA_LAYERS], ['actionSafe', 'subtitleSafe', 'titleSafe']);
  assert.deepEqual([...GUIDE_LAYERS], ['center', 'thirds']);
  assert.deepEqual([...OVERLAY_LAYERS], ['actionSafe', 'subtitleSafe', 'titleSafe', 'center', 'thirds']);
  assert.equal(DEFAULT_SAFE_RATIOS.actionSafe, 0.93);
  assert.equal(DEFAULT_SAFE_RATIOS.subtitleSafe, 0.9);
  assert.equal(DEFAULT_VISIBLE.actionSafe, true);
  assert.equal(DEFAULT_VISIBLE.subtitleSafe, true);
  assert.equal(DEFAULT_VISIBLE.center, false);
  assert.equal(DEFAULT_VISIBLE.thirds, false);
  assert.equal(SAFE_AREA_GUIDE_DEFAULT_OPACITY, 0.75);
  assert.equal(DEFAULT_LINE_WIDTH, 1);
  assert.ok(Object.isFrozen(DEFAULT_SAFE_RATIOS));
  assert.ok(Object.isFrozen(CANVAS_PRESETS));
  for (const layer of OVERLAY_LAYERS) {
    assert.equal(LAYER_META[layer].id, layer);
    assert.ok(typeof LAYER_META[layer].icon === 'string' && LAYER_META[layer].icon.length > 0);
    assert.ok(typeof LAYER_META[layer].label === 'string' && LAYER_META[layer].label.length > 0);
  }
  assert.ok(Object.isFrozen(GUIDE_BLOCK_REASONS));
});

test('canvas presets cover landscape, portrait and square and reject invalid input', () => {
  const landscape = resolveCanvasSize('16:9');
  assert.deepEqual({ ...landscape }, { width: 1920, height: 1080 });
  const portrait = resolveCanvasSize('9:16');
  assert.deepEqual({ ...portrait }, { width: 1080, height: 1920 });
  const square = resolveCanvasSize('1:1');
  assert.deepEqual({ ...square }, { width: 1080, height: 1080 });

  assert.deepEqual({ ...resolveCanvasSize({ width: 1280, height: 720 }) }, { width: 1280, height: 720 });
  assert.deepEqual(
    { ...resolveCanvasSize({ aspectRatio: { width: 9, height: 16 }, longEdge: 1440 }) },
    { width: 810, height: 1440 },
  );
  assert.deepEqual({ ...resolveCanvasSize('5:4') }, { ...CANVAS_PRESETS['5:4'] });
  const derived = resolveCanvasSize('7:3');
  assert.equal(derived.width, 1920);
  assert.ok(derived.height > 0);

  assert.equal(describeCanvasSize('16:9').orientation, 'landscape');
  assert.equal(describeCanvasSize('9:16').orientation, 'portrait');
  assert.equal(describeCanvasSize('1:1').orientation, 'square');
  close(describeCanvasSize({ width: 1080, height: 1920 }).aspectRatio, 1080 / 1920);

  for (const bad of [0, -1, NaN, Infinity, null, undefined, '16x9', '0:9', { width: 0, height: 1 }, { width: 1, height: -2 }, { foo: 1 }]) {
    assert.throws(() => resolveCanvasSize(bad), Error);
  }
  assert.throws(() => resolveCanvasSize({ width: '1920', height: 1080 }), TypeError);
  assert.throws(() => resolveCanvasSize({ width: 1920, height: 1080, extra: 1 }), TypeError);
});

test('safe-area rects use ratio parameters for landscape, portrait and square', () => {
  const land = computeSafeAreaRects({ canvas: '16:9' });
  const action = land.rects.actionSafe;
  assert.equal(action.kind, 'safe');
  close(action.width, 1920 * 0.93);
  close(action.height, 1080 * 0.93);
  close(action.x, (1920 - 1920 * 0.93) / 2);
  close(action.y, (1080 - 1080 * 0.93) / 2);
  close(action.right, action.x + action.width);
  close(action.bottom, action.y + action.height);
  assert.deepEqual(action.normalized, { x: (1 - 0.93) / 2, y: (1 - 0.93) / 2, width: 0.93, height: 0.93 });

  const subtitle = land.rects.subtitleSafe;
  close(subtitle.width, 1920 * 0.9);
  close(subtitle.height, 1080 * 0.9);
  close(subtitle.normalized.width, 0.9);

  const port = computeSafeAreaRects({ canvas: '9:16' });
  close(port.rects.actionSafe.width, 1080 * 0.93);
  close(port.rects.actionSafe.height, 1920 * 0.93);
  close(port.rects.subtitleSafe.width, 1080 * 0.9);
  close(port.rects.subtitleSafe.height, 1920 * 0.9);
  assert.equal(port.canvas.orientation, 'portrait');

  const sq = computeSafeAreaRects({ canvas: '1:1' });
  close(sq.rects.actionSafe.width, 1080 * 0.93);
  close(sq.rects.actionSafe.height, 1080 * 0.93);
  assert.equal(sq.canvas.orientation, 'square');

  const custom = computeSafeAreaRects({ canvas: { width: 1000, height: 500 }, ratios: { subtitleSafe: 0.8, actionSafe: 0.95 } });
  close(custom.rects.subtitleSafe.width, 800);
  close(custom.rects.subtitleSafe.height, 400);
  close(custom.rects.subtitleSafe.x, 100);
  close(custom.rects.subtitleSafe.y, 50);
  close(custom.rects.actionSafe.width, 950);
  close(custom.rects.titleSafe.width, 900);
  assert.ok(Object.isFrozen(custom.rects.subtitleSafe));
  assert.ok(Object.isFrozen(custom.rects.subtitleSafe.normalized));
});

test('safe ratio validation and normalization', () => {
  assert.deepEqual({ ...normalizeSafeAreaRatios() }, { ...DEFAULT_SAFE_RATIOS });
  assert.deepEqual({ ...normalizeSafeAreaRatios({ actionSafe: 0.9 }) }, { actionSafe: 0.9, subtitleSafe: 0.9, titleSafe: 0.9 });
  assert.throws(() => normalizeSafeAreaRatios({ actionSafe: 0 }), RangeError);
  assert.throws(() => normalizeSafeAreaRatios({ actionSafe: -0.1 }), RangeError);
  assert.throws(() => normalizeSafeAreaRatios({ actionSafe: 1.01 }), RangeError);
  assert.throws(() => normalizeSafeAreaRatios({ actionSafe: NaN }), TypeError);
  assert.throws(() => normalizeSafeAreaRatios({ center: 0.9 }), TypeError);
  assert.throws(() => computeSafeAreaRects({ canvas: '16:9', ratios: { subtitleSafe: 0 } }), RangeError);
  assert.throws(() => computeSafeAreaRects({ canvas: '16:9', ratios: { actionSafe: '93%' } }), TypeError);
});

test('center and thirds guide lines stay in canvas coordinates per aspect', () => {
  const landCenter = computeGuideLines({ canvas: '16:9', kind: 'center' });
  assert.equal(landCenter.length, 2);
  assert.deepEqual(
    landCenter.map((l) => [l.id, l.orientation, l.x1, l.y1, l.x2, l.y2]),
    [
      ['center-horizontal', 'horizontal', 0, 540, 1920, 540],
      ['center-vertical', 'vertical', 960, 0, 960, 1080],
    ],
  );

  const landThirds = computeGuideLines({ canvas: '16:9', kind: 'thirds' });
  assert.equal(landThirds.length, 4);
  close(landThirds[0].x1, 640);
  close(landThirds[1].x1, 1280);
  close(landThirds[2].y1, 360);
  close(landThirds[3].y1, 720);

  const port = computeGuideLines({ canvas: '9:16', kind: 'thirds' });
  close(port[0].x1, 360);
  close(port[0].x2, 360);
  close(port[0].y2, 1920);
  close(port[2].y1, 640);
  close(port[2].x2, 1080);

  const sq = computeGuideLines({ canvas: '1:1', kind: 'thirds' });
  close(sq[0].x1, 360);
  close(sq[2].y1, 360);

  assert.throws(() => computeGuideLines({ canvas: '16:9', kind: 'golden' }), RangeError);
  assert.throws(() => computeGuideLines({ canvas: '16:9' }), RangeError);
});

test('state creation, defaults and validation', () => {
  const state = createSafeAreaGuideState();
  assert.equal(state.version, 1);
  assert.deepEqual({ ...state.canvas }, { width: 1920, height: 1080 });
  assert.deepEqual({ ...state.safeRatios }, { ...DEFAULT_SAFE_RATIOS });
  assert.deepEqual({ ...state.visible }, { ...DEFAULT_VISIBLE });
  assert.equal(state.opacity, SAFE_AREA_GUIDE_DEFAULT_OPACITY);
  assert.equal(state.lineWidth, DEFAULT_LINE_WIDTH);
  assert.equal(state.exportExclude, true);
  assert.equal(state.affectsRenderOutput, false);
  assert.ok(Object.isFrozen(state));
  assert.ok(Object.isFrozen(state.visible));
  assert.ok(Object.isFrozen(state.canvas));

  const portrait = createSafeAreaGuideState({ canvas: '9:16', visible: { thirds: true }, opacity: 0.5, lineWidth: 2 });
  assert.deepEqual({ ...portrait.canvas }, { width: 1080, height: 1920 });
  assert.equal(portrait.visible.thirds, true);
  assert.equal(portrait.visible.actionSafe, true);
  assert.equal(portrait.opacity, 0.5);
  assert.equal(portrait.lineWidth, 2);

  assert.throws(() => normalizeSafeAreaGuideState({ version: 2 }), RangeError);
  assert.throws(() => normalizeSafeAreaGuideState({ exportExclude: false }), RangeError);
  assert.throws(() => normalizeSafeAreaGuideState({ affectsRenderOutput: true }), RangeError);
  assert.throws(() => normalizeSafeAreaGuideState({ opacity: -0.01 }), RangeError);
  assert.throws(() => normalizeSafeAreaGuideState({ opacity: 1.01 }), RangeError);
  assert.throws(() => normalizeSafeAreaGuideState({ opacity: NaN }), TypeError);
  assert.throws(() => normalizeSafeAreaGuideState({ lineWidth: 0 }), RangeError);
  assert.throws(() => normalizeSafeAreaGuideState({ lineWidth: MAX_LINE_WIDTH + 0.1 }), RangeError);
  assert.throws(() => normalizeSafeAreaGuideState({ visible: { bogus: true } }), TypeError);
  assert.throws(() => normalizeSafeAreaGuideState({ visible: { center: 'yes' } }), TypeError);
  assert.throws(() => normalizeSafeAreaGuideState({ extra: 1 }), TypeError);
  assert.throws(() => normalizeSafeAreaGuideState([]), TypeError);
  assert.deepEqual(normalizeSafeAreaGuideState(null), state);
  assert.throws(() => normalizeSafeAreaGuideVisibility({ thirds: 1 }), TypeError);
});

test('layer toggles combine independently and return new frozen states', () => {
  const base = createSafeAreaGuideState({ visible: { actionSafe: true, subtitleSafe: true } });
  assert.deepEqual([...getVisibleSafeAreaGuideLayers(base)], ['actionSafe', 'subtitleSafe']);
  assert.equal(getSafeAreaGuideCombinationKey(base), 'actionSafe+subtitleSafe');

  const withCenter = toggleSafeAreaGuideLayer(base, 'center');
  assert.equal(withCenter.visible.center, true);
  assert.equal(base.visible.center, false);
  assert.deepEqual([...getVisibleSafeAreaGuideLayers(withCenter)], ['actionSafe', 'subtitleSafe', 'center']);
  assert.equal(getSafeAreaGuideCombinationKey(withCenter), 'actionSafe+subtitleSafe+center');
  assert.notEqual(withCenter, base);

  const withThirds = toggleSafeAreaGuideLayer(withCenter, 'thirds');
  assert.deepEqual([...getVisibleSafeAreaGuideLayers(withThirds)], ['actionSafe', 'subtitleSafe', 'center', 'thirds']);

  const hidden = setSafeAreaGuideLayerVisible(withThirds, 'actionSafe', false);
  assert.equal(hidden.visible.actionSafe, false);
  assert.equal(withThirds.visible.actionSafe, true);
  assert.equal(getSafeAreaGuideCombinationKey(hidden), 'subtitleSafe+center+thirds');

  const none = OVERLAY_LAYERS.reduce((s, layer) => setSafeAreaGuideLayerVisible(s, layer, false), base);
  assert.deepEqual([...getVisibleSafeAreaGuideLayers(none)], []);
  assert.equal(getSafeAreaGuideCombinationKey(none), 'none');

  assert.throws(() => toggleSafeAreaGuideLayer(base, 'golden'), RangeError);
  assert.throws(() => setSafeAreaGuideLayerVisible(base, 'center', 'on'), TypeError);
  assert.throws(() => toggleSafeAreaGuideLayer({ opacity: 5 }, 'center'), RangeError);
});

test('setters update canvas, ratios, opacity and line width; reset keeps canvas', () => {
  const base = createSafeAreaGuideState({ canvas: '16:9' });
  const portrait = setSafeAreaGuideCanvas(base, '9:16');
  assert.deepEqual({ ...portrait.canvas }, { width: 1080, height: 1920 });
  assert.deepEqual({ ...base.canvas }, { width: 1920, height: 1080 });

  const ratio = setSafeAreaGuideRatio(base, 'subtitleSafe', 0.85);
  assert.equal(ratio.safeRatios.subtitleSafe, 0.85);
  assert.equal(base.safeRatios.subtitleSafe, 0.9);
  assert.throws(() => setSafeAreaGuideRatio(base, 'center', 0.8), RangeError);
  assert.throws(() => setSafeAreaGuideRatio(base, 'subtitleSafe', 0), RangeError);

  assert.equal(setSafeAreaGuideOpacity(base, 0.25).opacity, 0.25);
  assert.equal(setSafeAreaGuideLineWidth(base, 3).lineWidth, 3);

  const changed = setSafeAreaGuideOpacity(
    setSafeAreaGuideLineWidth(setSafeAreaGuideRatio(toggleSafeAreaGuideLayer(portrait, 'thirds'), 'actionSafe', 0.9), 4),
    0.4,
  );
  const reset = resetSafeAreaGuideState(changed);
  assert.deepEqual({ ...reset.canvas }, { width: 1080, height: 1920 });
  assert.deepEqual({ ...reset.visible }, { ...DEFAULT_VISIBLE });
  assert.deepEqual({ ...reset.safeRatios }, { ...DEFAULT_SAFE_RATIOS });
  assert.equal(reset.opacity, SAFE_AREA_GUIDE_DEFAULT_OPACITY);
  assert.equal(reset.lineWidth, DEFAULT_LINE_WIDTH);
});

test('icon toggle button model reflects active states', () => {
  const state = createSafeAreaGuideState({ visible: { actionSafe: false, thirds: true } });
  const buttons = getSafeAreaGuideToggleButtons(state);
  assert.equal(buttons.length, OVERLAY_LAYERS.length);
  assert.deepEqual(buttons.map((b) => b.id), [...OVERLAY_LAYERS]);
  assert.deepEqual(buttons.map((b) => b.icon), OVERLAY_LAYERS.map((l) => LAYER_META[l].icon));
  const action = buttons.find((b) => b.id === 'actionSafe');
  const thirds = buttons.find((b) => b.id === 'thirds');
  assert.equal(action.active, false);
  assert.equal(action.ariaPressed, false);
  assert.equal(thirds.active, true);
  assert.equal(thirds.ariaPressed, true);
  assert.equal(thirds.group, 'guide');
  assert.ok(Object.isFrozen(buttons));
  assert.ok(Object.isFrozen(buttons[0]));

  const toggled = toggleSafeAreaGuideLayer(state, 'actionSafe');
  const updated = getSafeAreaGuideToggleButtons(toggled).find((b) => b.id === 'actionSafe');
  assert.equal(updated.active, true);
  assert.equal(updated.ariaPressed, true);
});

test('canvas guide geometry combines visible safe rects and guide lines', () => {
  const state = createSafeAreaGuideState({
    canvas: '9:16',
    visible: { actionSafe: true, subtitleSafe: false, titleSafe: true, center: true, thirds: false },
  });
  const geo = computeCanvasGuideGeometry(state);
  assert.equal(geo.space, 'canvas');
  assert.equal(geo.canvas.orientation, 'portrait');
  assert.deepEqual([...geo.visibleLayers], ['actionSafe', 'titleSafe', 'center']);
  assert.equal(geo.visibleRects.length, 2);
  assert.equal(geo.visibleRects[0].id, 'actionSafe-area');
  assert.equal(geo.visibleRects[1].id, 'titleSafe-area');
  assert.equal(geo.visibleLines.length, 2);
  assert.equal(geo.visibleLines[0].id, 'center-horizontal');
  assert.equal(geo.layers.subtitleSafe.visible, false);
  assert.ok(geo.layers.subtitleSafe.rect);
  assert.equal(geo.layers.thirds.lines.length, 4);
  assert.ok(Object.isFrozen(geo.layers.actionSafe.rect));
  assert.ok(Object.isFrozen(geo.visibleLines));
});

test('contain transform handles letterbox, pillarbox and exact fit', () => {
  const portraitInLandscape = computeContainTransform({
    canvas: '9:16',
    viewport: { width: 800, height: 600 },
  });
  close(portraitInLandscape.scale, 600 / 1920);
  close(portraitInLandscape.offsetX, (800 - 1080 * (600 / 1920)) / 2);
  close(portraitInLandscape.offsetY, 0);
  assert.equal(portraitInLandscape.fitMode, 'pillarbox');

  const landscapeInPortrait = computeContainTransform({
    canvas: '16:9',
    viewport: { width: 600, height: 800 },
  });
  close(landscapeInPortrait.scale, 600 / 1920);
  close(landscapeInPortrait.offsetX, 0);
  close(landscapeInPortrait.offsetY, (800 - 1080 * (600 / 1920)) / 2);
  assert.equal(landscapeInPortrait.fitMode, 'letterbox');

  const exact = computeContainTransform({ canvas: { width: 400, height: 300 }, viewport: { width: 800, height: 600 } });
  close(exact.scale, 2);
  close(exact.offsetX, 0);
  close(exact.offsetY, 0);
  assert.equal(exact.fitMode, 'exact');

  assert.throws(() => computeContainTransform({ canvas: '16:9', viewport: { width: 0, height: 10 } }), RangeError);
  assert.throws(() => computeContainTransform({ canvas: '16:9', viewport: null }), TypeError);
});

test('zoom/pan keeps canvas guide coordinates fixed and transforms viewport coordinates', () => {
  const state = createSafeAreaGuideState({
    canvas: '16:9',
    visible: { actionSafe: true, subtitleSafe: true, center: true, thirds: true },
  });
  const viewport = { width: 800, height: 600 };
  const fit = resolveSafeAreaGuideRender({ state, viewport });
  const zoomed = resolveSafeAreaGuideRender({ state, viewport, zoom: 2 });
  const panned = resolveSafeAreaGuideRender({ state, viewport, zoom: 2, panX: 30, panY: -20 });

  // Canvas-space geometry is identical regardless of zoom/pan.
  assert.deepEqual(zoomed.canvasSpace, fit.canvasSpace);
  assert.deepEqual(panned.canvasSpace, fit.canvasSpace);
  assert.deepEqual(fit.canvasSpace.visibleRects[0], panned.canvasSpace.visibleRects[0]);

  // Pure zoom scales around viewport center: canvas center stays at viewport center.
  close(zoomed.transform.scale, fit.transform.scale * 2);
  const canvasCenter = transformPoint({ x: 960, y: 540 }, zoomed.transform);
  close(canvasCenter.x, 400);
  close(canvasCenter.y, 300);

  // Pan shifts viewport coordinates by the pan amount.
  const pannedCenter = transformPoint({ x: 960, y: 540 }, panned.transform);
  close(pannedCenter.x, 400 + 30);
  close(pannedCenter.y, 300 - 20);

  // Viewport rect equals transform applied to canvas rect.
  const canvasRect = panned.canvasSpace.layers.actionSafe.rect;
  const viewRect = panned.viewportSpace.layers.actionSafe.rect;
  close(viewRect.x, canvasRect.x * panned.transform.scale + panned.transform.offsetX);
  close(viewRect.y, canvasRect.y * panned.transform.scale + panned.transform.offsetY);
  close(viewRect.width, canvasRect.width * panned.transform.scale);
  close(viewRect.height, canvasRect.height * panned.transform.scale);
  assert.deepEqual(viewRect.normalized, canvasRect.normalized);

  // Inverse transform round-trips canvas points.
  const screen = transformPoint({ x: 123.5, y: 678.25 }, panned.transform);
  const back = inverseTransformPoint(screen, panned.transform);
  close(back.x, 123.5);
  close(back.y, 678.25);

  // Lines are transformed consistently.
  const canvasLine = panned.canvasSpace.layers.center.lines[0];
  const viewLine = panned.viewportSpace.layers.center.lines[0];
  close(viewLine.y1, canvasLine.y1 * panned.transform.scale + panned.transform.offsetY);
  close(viewLine.x2, canvasLine.x2 * panned.transform.scale + panned.transform.offsetX);
});

test('explicit preview transform is accepted and validated', () => {
  const state = createSafeAreaGuideState({ canvas: '1:1', visible: { center: true } });
  const transform = normalizeViewTransform({ scale: 0.5, offsetX: 10, offsetY: 20 });
  const render = resolveSafeAreaGuideRender({
    state,
    viewport: { width: 600, height: 600 },
    transform,
  });
  assert.deepEqual({ ...render.transform }, { scale: 0.5, offsetX: 10, offsetY: 20 });
  close(render.draw.lines[0].y1, 540 * 0.5 + 20);
  close(render.draw.lines[0].x2, 1080 * 0.5 + 10);

  assert.throws(() => normalizeViewTransform({ scale: 0 }), RangeError);
  assert.throws(() => normalizeViewTransform({ scale: 1, offsetX: NaN }), TypeError);
  assert.throws(() => normalizeViewTransform({ scale: 1, extra: 2 }), TypeError);
  assert.throws(() => transformPoint({ x: 0, y: 0 }, { scale: -1 }), RangeError);
  const transformed = transformGuideGeometry(computeCanvasGuideGeometry(state), { scale: 1 });
  assert.equal(transformed.space, 'viewport');
  assert.equal(transformed.transform.offsetX, 0);
  assert.equal(transformed.transform.offsetY, 0);
});

test('render draw payload only contains visible layers and marks preview-only', () => {
  const state = createSafeAreaGuideState({
    canvas: '9:16',
    visible: { actionSafe: true, subtitleSafe: false, titleSafe: false, center: false, thirds: true },
    opacity: 0.6,
    lineWidth: 2,
  });
  const render = resolveSafeAreaGuideRender({ state, viewport: { width: 360, height: 640 }, zoom: 1.5, panX: 5, panY: 6 });
  assert.equal(render.exportExclude, true);
  assert.equal(render.affectsRenderOutput, false);
  assert.equal(render.draw.opacity, 0.6);
  assert.equal(render.draw.lineWidth, 2);
  assert.equal(render.draw.rects.length, 1);
  assert.equal(render.draw.rects[0].id, 'actionSafe-area');
  assert.equal(render.draw.lines.length, 4);
  assert.ok(render.draw.lines.every((l) => l.kind === 'thirds'));
  assert.deepEqual([...render.visibleLayers], ['actionSafe', 'thirds']);
  assert.ok(Object.isFrozen(render.draw));
  assert.ok(Object.isFrozen(render.draw.rects));
  assert.ok(Object.isFrozen(render.draw.lines));

  const hidden = resolveSafeAreaGuideRender({
    state: createSafeAreaGuideState({ visible: { actionSafe: false, subtitleSafe: false, titleSafe: false, center: false, thirds: false } }),
    viewport: { width: 320, height: 180 },
  });
  assert.equal(hidden.draw.rects.length, 0);
  assert.equal(hidden.draw.lines.length, 0);
});

test('state serialization roundtrip and malformed input rejection', () => {
  const original = createSafeAreaGuideState({
    canvas: '9:16',
    safeRatios: { actionSafe: 0.94, subtitleSafe: 0.88 },
    visible: { actionSafe: false, center: true, thirds: true },
    opacity: 0.42,
    lineWidth: 2.5,
  });
  const serialized = serializeSafeAreaGuideState(original);
  assert.equal(typeof serialized, 'string');
  const parsed = JSON.parse(serialized);
  assert.equal(parsed.format, SAFE_AREA_GUIDE_FORMAT);
  assert.equal(parsed.state.version, 1);

  const restored = deserializeSafeAreaGuideState(serialized);
  assert.deepEqual(restored, original);
  assert.ok(Object.isFrozen(restored));
  assert.ok(Object.isFrozen(restored.visible));

  // Accepts a plain object payload too.
  const restoredFromObject = deserializeSafeAreaGuideState(parsed);
  assert.deepEqual(restoredFromObject, original);

  assert.throws(() => deserializeSafeAreaGuideState('not json'), RangeError);
  assert.throws(() => deserializeSafeAreaGuideState('[]'), TypeError);
  assert.throws(() => deserializeSafeAreaGuideState(123), TypeError);
  assert.throws(() => deserializeSafeAreaGuideState({ format: 'other@1', state: original }), RangeError);
  assert.throws(() => deserializeSafeAreaGuideState({ format: SAFE_AREA_GUIDE_FORMAT, state: { opacity: 2 } }), RangeError);
  assert.throws(() => serializeSafeAreaGuideState({ opacity: -1 }), RangeError);
});

test('command API applies toggles, combinations, geometry options and blocks invalid input', () => {
  const base = createSafeAreaGuideState();

  const toggled = executeSafeAreaGuideCommand(base, { type: 'toggle', layer: 'center' });
  assert.equal(toggled.ok, true);
  assert.equal(toggled.status, 'applied');
  assert.equal(toggled.blocked, false);
  assert.equal(toggled.state.visible.center, true);
  assert.equal(base.visible.center, false);
  assert.deepEqual([...toggled.result.visibleLayers], ['actionSafe', 'subtitleSafe', 'center']);

  const setVis = executeSafeAreaGuideCommand(toggled.state, { type: 'setVisible', layer: 'center', visible: false });
  assert.equal(setVis.ok, true);
  assert.equal(setVis.state.visible.center, false);

  const shown = executeSafeAreaGuideCommand(base, { type: 'show', layers: ['center', 'thirds'] });
  assert.equal(shown.ok, true);
  assert.equal(shown.state.visible.center, true);
  assert.equal(shown.state.visible.thirds, true);

  const hidden = executeSafeAreaGuideCommand(shown.state, { type: 'hide', layers: ['actionSafe', 'subtitleSafe'] });
  assert.equal(hidden.ok, true);
  assert.equal(hidden.state.visible.actionSafe, false);
  assert.equal(hidden.state.visible.subtitleSafe, false);
  assert.equal(getSafeAreaGuideCombinationKey(hidden.state), 'center+thirds');

  const only = executeSafeAreaGuideCommand(shown.state, { type: 'only', layers: ['thirds'] });
  assert.equal(only.ok, true);
  assert.equal(getSafeAreaGuideCombinationKey(only.state), 'thirds');

  const canvas = executeSafeAreaGuideCommand(base, { type: 'setCanvas', canvas: '9:16' });
  assert.equal(canvas.ok, true);
  assert.deepEqual({ ...canvas.state.canvas }, { width: 1080, height: 1920 });

  const ratio = executeSafeAreaGuideCommand(base, { type: 'setSafeRatio', layer: 'subtitleSafe', ratio: 0.86 });
  assert.equal(ratio.ok, true);
  assert.equal(ratio.state.safeRatios.subtitleSafe, 0.86);

  const styled = executeSafeAreaGuideCommand(base, { type: 'setOpacity', opacity: 0.3 });
  assert.equal(styled.ok, true);
  assert.equal(styled.state.opacity, 0.3);
  const width = executeSafeAreaGuideCommand(styled.state, { type: 'setLineWidth', lineWidth: 3 });
  assert.equal(width.ok, true);
  assert.equal(width.state.lineWidth, 3);

  const reset = executeSafeAreaGuideCommand(width.state, { type: 'reset' });
  assert.equal(reset.ok, true);
  assert.equal(reset.state.opacity, SAFE_AREA_GUIDE_DEFAULT_OPACITY);
  assert.equal(reset.state.lineWidth, DEFAULT_LINE_WIDTH);

  const unknown = executeSafeAreaGuideCommand(base, { type: 'zoom' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.blocked, true);
  assert.equal(unknown.reason, GUIDE_BLOCK_REASONS.UNKNOWN_COMMAND);
  assert.deepEqual(unknown.state, base);

  const badLayer = executeSafeAreaGuideCommand(base, { type: 'toggle', layer: 'golden' });
  assert.equal(badLayer.ok, false);
  assert.equal(badLayer.reason, GUIDE_BLOCK_REASONS.INVALID_LAYER);
  assert.deepEqual(badLayer.state, base);

  const badInput = executeSafeAreaGuideCommand(base, { type: 'setOpacity', opacity: 5 });
  assert.equal(badInput.ok, false);
  assert.equal(badInput.reason, GUIDE_BLOCK_REASONS.INVALID_INPUT);
  assert.deepEqual(badInput.state, base);

  const badCommand = executeSafeAreaGuideCommand(base, null);
  assert.equal(badCommand.ok, false);
  assert.equal(badCommand.reason, GUIDE_BLOCK_REASONS.INVALID_COMMAND);

  const badState = executeSafeAreaGuideCommand({ opacity: 9 }, { type: 'toggle', layer: 'center' });
  assert.equal(badState.ok, false);
  assert.equal(badState.reason, GUIDE_BLOCK_REASONS.INVALID_STATE);

  const partialShow = executeSafeAreaGuideCommand(base, { type: 'show', layers: ['center', 'golden'] });
  assert.equal(partialShow.ok, false);
  assert.equal(partialShow.reason, GUIDE_BLOCK_REASONS.INVALID_LAYER);
  assert.equal(partialShow.state.visible.center, false);
});

test('recipe runs commands in order and stops at first blocked step', () => {
  const base = createSafeAreaGuideState();
  const recipe = {
    steps: [
      { type: 'setCanvas', canvas: '9:16' },
      { type: 'only', layers: ['subtitleSafe', 'center'] },
      { type: 'setOpacity', opacity: 0.5 },
    ],
  };
  const ok = runSafeAreaGuideRecipe(base, recipe);
  assert.equal(ok.ok, true);
  assert.equal(ok.status, 'applied');
  assert.equal(ok.failedStepIndex, null);
  assert.equal(ok.results.length, 3);
  assert.deepEqual({ ...ok.state.canvas }, { width: 1080, height: 1920 });
  assert.equal(getSafeAreaGuideCombinationKey(ok.state), 'subtitleSafe+center');
  assert.equal(ok.state.opacity, 0.5);
  assert.equal(base.opacity, SAFE_AREA_GUIDE_DEFAULT_OPACITY);

  // Array form is accepted.
  const arrayForm = runSafeAreaGuideRecipe(base, [{ type: 'toggle', layer: 'thirds' }]);
  assert.equal(arrayForm.ok, true);
  assert.equal(arrayForm.state.visible.thirds, true);

  const blocked = runSafeAreaGuideRecipe(base, [
    { type: 'toggle', layer: 'center' },
    { type: 'setOpacity', opacity: 9 },
    { type: 'toggle', layer: 'thirds' },
  ]);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.reason, GUIDE_BLOCK_REASONS.INVALID_INPUT);
  assert.equal(blocked.failedStepIndex, 1);
  assert.equal(blocked.results.length, 2);
  assert.equal(blocked.state.visible.center, true);
  assert.equal(blocked.state.visible.thirds, false);

  const invalidRecipe = runSafeAreaGuideRecipe(base, 'nope');
  assert.equal(invalidRecipe.ok, false);
  assert.equal(invalidRecipe.reason, GUIDE_BLOCK_REASONS.INVALID_RECIPE);
  assert.deepEqual(invalidRecipe.state, base);
});

test('catalog exposes layers, ratios, canvas presets and commands for AI/API', () => {
  const catalog = describeSafeAreaGuideCatalog();
  assert.equal(catalog.version, 1);
  assert.equal(catalog.format, SAFE_AREA_GUIDE_FORMAT);
  assert.equal(catalog.scope, 'preview-only');
  assert.deepEqual(catalog.layers.map((l) => l.id), [...OVERLAY_LAYERS]);
  assert.equal(catalog.layers.find((l) => l.id === 'subtitleSafe').defaultRatio, 0.9);
  assert.equal(catalog.layers.find((l) => l.id === 'center').defaultRatio, undefined);
  assert.equal(catalog.layers.find((l) => l.id === 'thirds').icon, 'guide-thirds');
  assert.equal(catalog.defaultRatios.actionSafe, 0.93);
  assert.equal(catalog.canvasPresets['9:16'].width, 1080);
  assert.ok(catalog.commands.includes('only'));
  assert.ok(catalog.commands.includes('setSafeRatio'));
  assert.equal(catalog.notes.previewOnly, true);
  assert.equal(catalog.notes.affectsRenderOutput, false);
  assert.ok(Object.isFrozen(catalog));
  assert.ok(Object.isFrozen(catalog.layers[0]));
});

test('summary helper reports active combination', () => {
  const state = createSafeAreaGuideState({ visible: { actionSafe: false, subtitleSafe: true, titleSafe: true, center: true, thirds: false } });
  const summary = getSafeAreaGuideSummary(state);
  assert.deepEqual([...summary.visibleLayers], ['subtitleSafe', 'titleSafe', 'center']);
  assert.equal(summary.activeCount, 3);
  assert.equal(summary.combinationKey, 'subtitleSafe+titleSafe+center');
  assert.ok(Object.isFrozen(summary));
});
