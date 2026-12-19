import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PREVIEW_ZOOM_PAN_VERSION,
  PREVIEW_ZOOM_PAN_SCOPE,
  PREVIEW_ZOOM_FIT_PRESET_ID,
  MAX_ZOOM_SCALE,
  PREVIEW_ZOOM_PRESETS,
  PREVIEW_ZOOM_PRESET_IDS,
  PREVIEW_ZOOM_BLOCK_REASONS,
  computeFitScale,
  getZoomBounds,
  clampZoomScale,
  resolveZoomPreset,
  findNearestZoomPresetId,
  computePanLimits,
  clampPanOffset,
  computeFitTransform,
  computeContentRect,
  computeAnchoredZoom,
  computeCursorAnchoredZoom,
  computeCenterAnchoredZoom,
  createPreviewZoomPanState,
  normalizePreviewZoomPanState,
  applyPreviewZoomPreset,
  stepPreviewZoom,
  setPreviewZoomScale,
  panPreviewBy,
  panPreviewTo,
  resetPreviewZoomFit,
  isFitPreviewZoom,
  getPreviewZoomDisplay,
  getPreviewZoomRenderSeparation,
  executePreviewZoomPanCommand,
  runPreviewZoomPanRecipe,
  serializePreviewZoomPanState,
  deserializePreviewZoomPanState,
} from '../src/modules/preview-zoom-pan.mjs';

const near = (actual, expected, epsilon = 1e-9) => {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
};

// 1920x1080 source inside 960x540 viewport -> fitScale = 0.5
const VIEW = {
  sourceWidth: 1920,
  sourceHeight: 1080,
  viewportWidth: 960,
  viewportHeight: 540,
};

function makeState(extra = {}) {
  return createPreviewZoomPanState({ ...VIEW, ...extra });
}

test('presets: ids, labels, steps, and invalid preset defense', () => {
  assert.equal(PREVIEW_ZOOM_PAN_VERSION, 1);
  assert.equal(PREVIEW_ZOOM_PAN_SCOPE, 'preview-only');
  assert.equal(PREVIEW_ZOOM_FIT_PRESET_ID, 'fit');
  assert.equal(MAX_ZOOM_SCALE, 4);
  assert.deepEqual(PREVIEW_ZOOM_PRESET_IDS, ['fit', '50', '100', '200', '400']);
  assert.deepEqual(
    PREVIEW_ZOOM_PRESETS.map((preset) => preset.label),
    ['맞춤', '50%', '100%', '200%', '400%'],
  );
  assert.ok(Object.isFrozen(PREVIEW_ZOOM_PRESETS));
  assert.ok(Object.isFrozen(PREVIEW_ZOOM_PRESETS[0]));

  near(resolveZoomPreset('fit', VIEW), 0.5);
  near(resolveZoomPreset('50', VIEW), 0.5);
  near(resolveZoomPreset('100', VIEW), 1);
  near(resolveZoomPreset('200', VIEW), 2);
  near(resolveZoomPreset('400', VIEW), 4);

  assert.throws(() => resolveZoomPreset('300', VIEW), RangeError);
  assert.throws(() => resolveZoomPreset(null, VIEW), TypeError);
  assert.throws(() => resolveZoomPreset('fit', { ...VIEW, sourceWidth: 0 }), RangeError);
  assert.throws(() => resolveZoomPreset('fit', { ...VIEW, viewportHeight: -1 }), RangeError);
});

test('fit scale and bounds: contain fit, min=fit, max=400%', () => {
  near(computeFitScale(VIEW), 0.5);
  // tall source constrained by height
  near(
    computeFitScale({
      sourceWidth: 1000,
      sourceHeight: 2000,
      viewportWidth: 800,
      viewportHeight: 800,
    }),
    0.4,
  );
  const bounds = getZoomBounds(VIEW);
  near(bounds.minScale, 0.5);
  near(bounds.maxScale, 4);

  // fit larger than 400% keeps max at fit so bounds stay valid
  const huge = {
    sourceWidth: 10,
    sourceHeight: 10,
    viewportWidth: 100,
    viewportHeight: 100,
  };
  const hugeBounds = getZoomBounds(huge);
  near(hugeBounds.minScale, 10);
  near(hugeBounds.maxScale, 10);
});

test('scale clamp: lower bound fit, upper bound 400%', () => {
  near(clampZoomScale(0.1, VIEW), 0.5);
  near(clampZoomScale(0.5, VIEW), 0.5);
  near(clampZoomScale(1, VIEW), 1);
  near(clampZoomScale(4, VIEW), 4);
  near(clampZoomScale(9, VIEW), 4);
  assert.throws(() => clampZoomScale(0, VIEW), RangeError);
  assert.throws(() => clampZoomScale(NaN, VIEW), RangeError);
  assert.throws(() => clampZoomScale('1', VIEW), TypeError);
});

test('nearest preset id: exact matches and custom detection', () => {
  assert.equal(findNearestZoomPresetId(0.5, VIEW), 'fit');
  assert.equal(findNearestZoomPresetId(1, VIEW), '100');
  assert.equal(findNearestZoomPresetId(2, VIEW), '200');
  assert.equal(findNearestZoomPresetId(4, VIEW), '400');
  assert.equal(findNearestZoomPresetId(1.5, VIEW), '100');
  assert.equal(findNearestZoomPresetId(0.75, VIEW), 'fit');
  assert.equal(findNearestZoomPresetId(0.6, VIEW), 'fit');
});

test('fit transform centers content and equals viewport on constrained axis', () => {
  const fit = computeFitTransform(VIEW);
  near(fit.scale, 0.5);
  near(fit.contentWidth, 960);
  near(fit.contentHeight, 540);
  near(fit.offsetX, 0);
  near(fit.offsetY, 0);

  // vertical 9:16 source in wide viewport -> centered horizontally
  const vertical = computeFitTransform({
    sourceWidth: 1080,
    sourceHeight: 1920,
    viewportWidth: 960,
    viewportHeight: 540,
  });
  near(vertical.scale, 540 / 1920);
  near(vertical.contentWidth, (1080 * 540) / 1920);
  near(vertical.offsetX, (960 - vertical.contentWidth) / 2);
  near(vertical.offsetY, 0);
});

test('pan limits: no gaps when zoomed, centered on slack axis', () => {
  const atFit = computePanLimits(0.5, VIEW);
  near(atFit.minX, 0);
  near(atFit.maxX, 0);
  near(atFit.minY, 0);
  near(atFit.maxY, 0);

  const at200 = computePanLimits(2, VIEW);
  // content 3840x2160 in 960x540 viewport
  near(at200.minX, 960 - 3840);
  near(at200.maxX, 0);
  near(at200.minY, 540 - 2160);
  near(at200.maxY, 0);
  assert.equal(at200.canPanX, true);
  assert.equal(at200.canPanY, true);

  const clamped = clampPanOffset(-99999, 99999, 2, VIEW);
  near(clamped.offsetX, 960 - 3840);
  near(clamped.offsetY, 0);

  const slack = clampPanOffset(123, 456, 0.5, VIEW);
  near(slack.offsetX, 0);
  near(slack.offsetY, 0);
});

test('cursor-anchored zoom keeps source point under cursor fixed', () => {
  const state = setPreviewZoomScale(makeState(), 1);
  const cursorX = 300;
  const cursorY = 200;
  const sourceX = (cursorX - state.offsetX) / state.scale;
  const sourceY = (cursorY - state.offsetY) / state.scale;

  const result = computeCursorAnchoredZoom(state, {
    cursorX,
    cursorY,
    scale: 2,
  });
  near(result.scale, 2);
  near((cursorX - result.offsetX) / result.scale, sourceX);
  near((cursorY - result.offsetY) / result.scale, sourceY);

  // near edge, anchor is preserved as far as pan clamp allows
  const edge = computeCursorAnchoredZoom(state, { cursorX: 0, cursorY: 0, scale: 2 });
  near(edge.offsetX, -960);
  near(edge.offsetY, -540);
  assert.equal(edge.clamped, false);

  // far cursor zooming out clamps into pan limits
  const out = computeCursorAnchoredZoom(state, { cursorX: 950, cursorY: 530, scale: 0.5 });
  near(out.scale, 0.5);
  near(out.offsetX, 0);
  near(out.offsetY, 0);
  assert.equal(out.clamped, true);
});

test('center-anchored zoom keeps viewport center over same source point', () => {
  const state = setPreviewZoomScale(makeState(), 1);
  const cx = VIEW.viewportWidth / 2;
  const cy = VIEW.viewportHeight / 2;
  const before = computeContentRect(state);
  const sourceCenterX = (cx - before.x) / state.scale;
  const sourceCenterY = (cy - before.y) / state.scale;

  const result = computeCenterAnchoredZoom(state, { scale: 2 });
  near((cx - result.offsetX) / result.scale, sourceCenterX);
  near((cy - result.offsetY) / result.scale, sourceCenterY);
  near(result.clamped, false);
});

test('anchored zoom validates anchor bounds and target arguments', () => {
  const state = makeState();
  assert.throws(
    () => computeAnchoredZoom(state, { anchorX: 5000, anchorY: 0, scale: 1 }),
    RangeError,
  );
  assert.throws(() => computeAnchoredZoom(state, { anchorX: 10, anchorY: 10 }), TypeError);
  assert.throws(
    () => computeAnchoredZoom(state, { anchorX: 10, anchorY: 10, scale: -1 }),
    RangeError,
  );
});

test('create state: starts at fit, centers, and is preview-only JSON state', () => {
  const state = makeState();
  assert.equal(state.version, PREVIEW_ZOOM_PAN_VERSION);
  assert.equal(state.scope, 'preview-only');
  assert.equal(state.affectsRenderOutput, false);
  near(state.scale, 0.5);
  near(state.offsetX, 0);
  near(state.offsetY, 0);
  assert.equal(state.presetId, 'fit');
  assert.equal(isFitPreviewZoom(state), true);

  const vertical = createPreviewZoomPanState({
    sourceWidth: 1080,
    sourceHeight: 1920,
    viewportWidth: 960,
    viewportHeight: 540,
  });
  near(vertical.offsetY, 0);
  assert.ok(vertical.offsetX > 0);
  assert.equal(isFitPreviewZoom(vertical), true);

  assert.throws(() => createPreviewZoomPanState(null), TypeError);
  assert.throws(() => createPreviewZoomPanState({ ...VIEW, viewportWidth: 0 }), RangeError);
});

test('create state with initial scale/preset clamps into bounds', () => {
  const tooBig = makeState({ initial: { scale: 99 } });
  near(tooBig.scale, 4);
  const tooSmall = makeState({ initial: { scale: 0.01 } });
  near(tooSmall.scale, 0.5);
  const preset = makeState({ initial: { presetId: '200' } });
  near(preset.scale, 2);
  assert.equal(preset.presetId, '200');
});

test('normalize: clamps pan, forces preview-only flags, recomputes preset', () => {
  const normalized = normalizePreviewZoomPanState({
    ...VIEW,
    scale: 2,
    offsetX: -99999,
    offsetY: 99999,
    scope: 'render',
    affectsRenderOutput: true,
  });
  assert.equal(normalized.scope, 'preview-only');
  assert.equal(normalized.affectsRenderOutput, false);
  near(normalized.offsetX, 960 - 3840);
  near(normalized.offsetY, 0);
  assert.equal(normalized.presetId, '200');
  assert.throws(() => normalizePreviewZoomPanState({ ...VIEW, scale: NaN }), RangeError);
  assert.throws(() => normalizePreviewZoomPanState(null), TypeError);
});

test('applyPreviewZoomPreset: fit/50/100/200/400 and cursor anchor', () => {
  let state = makeState();
  state = applyPreviewZoomPreset(state, '100');
  near(state.scale, 1);
  assert.equal(state.presetId, '100');
  assert.equal(isFitPreviewZoom(state), false);

  state = applyPreviewZoomPreset(state, '400');
  near(state.scale, 4);
  assert.equal(state.presetId, '400');

  state = applyPreviewZoomPreset(state, 'fit');
  near(state.scale, 0.5);
  assert.equal(isFitPreviewZoom(state), true);
  near(state.offsetX, 0);
  near(state.offsetY, 0);

  // anchor via cursor coordinates
  const base = applyPreviewZoomPreset(makeState(), '100');
  const anchored = applyPreviewZoomPreset(base, '200', { cursorX: 200, cursorY: 150 });
  near(anchored.scale, 2);
  const sourceX = (200 - base.offsetX) / base.scale;
  near((200 - anchored.offsetX) / anchored.scale, sourceX);
});

test('stepPreviewZoom: walks fit -> 50 -> 100 -> 200 -> 400 and clamps at ends', () => {
  let state = makeState(); // fit = 50% for this viewport
  assert.equal(state.presetId, 'fit');
  state = stepPreviewZoom(state, 'in');
  near(state.scale, 1);
  assert.equal(state.presetId, '100');
  state = stepPreviewZoom(state, 'in');
  near(state.scale, 2);
  state = stepPreviewZoom(state, 'in');
  near(state.scale, 4);
  state = stepPreviewZoom(state, 'in');
  near(state.scale, 4);
  assert.equal(state.presetId, '400');

  state = stepPreviewZoom(state, 'out');
  near(state.scale, 2);
  state = stepPreviewZoom(state, 'out');
  near(state.scale, 1);
  state = stepPreviewZoom(state, 'out');
  near(state.scale, 0.5);
  assert.equal(isFitPreviewZoom(state), true);
  state = stepPreviewZoom(state, 'out');
  near(state.scale, 0.5);
  assert.equal(isFitPreviewZoom(state), true);

  assert.throws(() => stepPreviewZoom(state, 'sideways'), RangeError);
});

test('setPreviewZoomScale clamps and resetPreviewZoomFit returns to fit', () => {
  let state = makeState();
  state = setPreviewZoomScale(state, 10);
  near(state.scale, 4);
  state = panPreviewBy(state, { dx: -500, dy: -300 });
  assert.equal(isFitPreviewZoom(state), false);
  state = resetPreviewZoomFit(state);
  assert.equal(isFitPreviewZoom(state), true);
  near(state.scale, 0.5);
  near(state.offsetX, 0);
  near(state.offsetY, 0);
});

test('drag pan: moves within limits and never loses the frame', () => {
  const base = setPreviewZoomScale(makeState(), 2);
  // center-anchored zoom puts 200% content centered: (960-3840)/2, (540-2160)/2
  near(base.offsetX, -1440);
  near(base.offsetY, -810);
  let state = panPreviewBy(base, { dx: -400, dy: -200 });
  near(state.offsetX, -1840);
  near(state.offsetY, -1010);

  // oversized drag clamps to the far edge (frame still covers viewport)
  state = panPreviewBy(state, { dx: -100000, dy: -100000 });
  near(state.offsetX, 960 - 3840);
  near(state.offsetY, 540 - 2160);
  const rect = computeContentRect(state);
  assert.ok(rect.x <= 0 && rect.right >= VIEW.viewportWidth);
  assert.ok(rect.y <= 0 && rect.bottom >= VIEW.viewportHeight);

  // drag back past origin clamps at 0
  state = panPreviewBy(state, { dx: 100000, dy: 100000 });
  near(state.offsetX, 0);
  near(state.offsetY, 0);

  // absolute pan is clamped too
  state = panPreviewTo(state, { offsetX: -100000, offsetY: 5 });
  near(state.offsetX, 960 - 3840);
  near(state.offsetY, 0);

  // panning at fit stays centered
  const fit = panPreviewBy(makeState(), { dx: 200, dy: 200 });
  near(fit.offsetX, 0);
  near(fit.offsetY, 0);
  assert.equal(isFitPreviewZoom(fit), true);

  assert.throws(() => panPreviewBy(state, null), TypeError);
  assert.throws(() => panPreviewBy(state, { dx: NaN, dy: 0 }), RangeError);
});

test('vertical source pan limits keep the frame on screen', () => {
  const verticalView = {
    sourceWidth: 1080,
    sourceHeight: 1920,
    viewportWidth: 960,
    viewportHeight: 540,
  };
  let state = createPreviewZoomPanState(verticalView);
  const fit = state;
  near(fit.offsetY, 0);
  assert.ok(fit.offsetX > 0);
  // panning at fit keeps horizontal centering
  state = panPreviewBy(state, { dx: 500, dy: 0 });
  near(state.offsetX, fit.offsetX);
  near(state.offsetY, 0);

  state = setPreviewZoomScale(state, 1);
  const limits = computePanLimits(1, verticalView);
  near(limits.minX, 960 - 1080);
  near(limits.maxX, 0);
  near(limits.minY, 540 - 1920);
  near(limits.maxY, 0);
  const far = panPreviewBy(state, { dx: 99999, dy: 99999 });
  near(far.offsetX, 0);
  near(far.offsetY, 0);
});

test('display model: icon and small label only', () => {
  const fitDisplay = getPreviewZoomDisplay(makeState());
  assert.deepEqual(
    { icon: fitDisplay.icon, label: fitDisplay.label, isFit: fitDisplay.isFit },
    { icon: 'fit', label: '맞춤', isFit: true },
  );

  const zoomDisplay = getPreviewZoomDisplay(setPreviewZoomScale(makeState(), 2));
  assert.equal(zoomDisplay.icon, 'zoom');
  assert.equal(zoomDisplay.label, '200%');
  assert.equal(zoomDisplay.isFit, false);
  assert.equal(zoomDisplay.percentOfSource, 200);

  const custom = getPreviewZoomDisplay(setPreviewZoomScale(makeState(), 1.5));
  assert.equal(custom.presetId, 'custom');
  assert.equal(custom.label, '150%');
});

test('render separation: preview zoom/pan never affects render output coordinates', () => {
  const fit = makeState();
  const baseZoom = setPreviewZoomScale(fit, 4);
  const zoomed = panPreviewBy(baseZoom, { dx: -800, dy: -400 });
  const sep = getPreviewZoomRenderSeparation(zoomed);
  assert.equal(sep.scope, 'preview-only');
  assert.equal(sep.affectsRenderOutput, false);
  assert.deepEqual(sep.renderTransform, { scale: 1, offsetX: 0, offsetY: 0 });
  near(sep.previewTransform.scale, 4);
  near(sep.previewTransform.offsetX, baseZoom.offsetX - 800);

  const fitSep = getPreviewZoomRenderSeparation(fit);
  assert.deepEqual(fitSep.renderTransform, { scale: 1, offsetX: 0, offsetY: 0 });
  assert.equal(zoomed.affectsRenderOutput, false);
  assert.equal(fit.affectsRenderOutput, false);
});

test('AI/API command execution: applies valid commands and blocks invalid ones', () => {
  const base = makeState();
  const zoomed = executePreviewZoomPanCommand(base, { type: 'setPreset', presetId: '200' });
  assert.equal(zoomed.ok, true);
  assert.equal(zoomed.status, 'applied');
  near(zoomed.state.scale, 2);
  // input not mutated
  near(base.scale, 0.5);

  const panned = executePreviewZoomPanCommand(zoomed.state, { type: 'panBy', dx: -100, dy: 50 });
  assert.equal(panned.ok, true);
  near(panned.state.offsetX, zoomed.state.offsetX - 100);
  near(panned.state.offsetY, zoomed.state.offsetY + 50);

  const stepped = executePreviewZoomPanCommand(base, { type: 'zoomIn' });
  assert.equal(stepped.ok, true);
  near(stepped.state.scale, 1);

  const toPercent = executePreviewZoomPanCommand(base, { type: 'zoomTo', percent: 150 });
  assert.equal(toPercent.ok, true);
  near(toPercent.state.scale, 1.5);

  const toScale = executePreviewZoomPanCommand(base, { type: 'zoomTo', scale: 99 });
  assert.equal(toScale.ok, true);
  near(toScale.state.scale, 4);

  const reset = executePreviewZoomPanCommand(panned.state, { type: 'fit' });
  assert.equal(reset.ok, true);
  assert.equal(isFitPreviewZoom(reset.state), true);

  const unknown = executePreviewZoomPanCommand(base, { type: 'spin' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.blocked, PREVIEW_ZOOM_BLOCK_REASONS.UNKNOWN_COMMAND);
  assert.equal(unknown.state, base);

  const invalid = executePreviewZoomPanCommand(base, { type: 'zoomTo' });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.blocked, PREVIEW_ZOOM_BLOCK_REASONS.INVALID_INPUT);
  assert.equal(invalid.state, base);

  const noType = executePreviewZoomPanCommand(base, {});
  assert.equal(noType.blocked, PREVIEW_ZOOM_BLOCK_REASONS.INVALID_COMMAND);

  const notObject = executePreviewZoomPanCommand(base, null);
  assert.equal(notObject.blocked, PREVIEW_ZOOM_BLOCK_REASONS.INVALID_COMMAND);

  const badState = executePreviewZoomPanCommand({ ...VIEW, viewportWidth: 0 }, { type: 'fit' });
  assert.equal(badState.blocked, PREVIEW_ZOOM_BLOCK_REASONS.INVALID_STATE);
});

test('AI/API recipe runner: runs steps and stops at first blocked step', () => {
  const base = makeState();
  const recipe = [
    { type: 'setPreset', presetId: '100' },
    { type: 'zoomIn' },
    { type: 'panBy', dx: -150, dy: -80 },
  ];
  const result = runPreviewZoomPanRecipe(base, { steps: recipe });
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 3);
  near(result.state.scale, 2);
  // 200% centered at -1440/-810, then pan -150/-80
  near(result.state.offsetX, -1590);
  near(result.state.offsetY, -890);
  near(base.scale, 0.5);

  const failed = runPreviewZoomPanRecipe(base, [
    { type: 'zoomIn' },
    { type: 'nope' },
    { type: 'fit' },
  ]);
  assert.equal(failed.ok, false);
  assert.equal(failed.failedStepIndex, 1);
  assert.equal(failed.results.length, 2);
  assert.equal(failed.blocked, PREVIEW_ZOOM_BLOCK_REASONS.UNKNOWN_COMMAND);
  near(failed.state.scale, 1);

  const invalid = runPreviewZoomPanRecipe(base, { nope: true });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.blocked, PREVIEW_ZOOM_BLOCK_REASONS.INVALID_RECIPE);
  assert.equal(invalid.failedStepIndex, -1);
});

test('serialization: round trip, corrupt input returns null', () => {
  const state = panPreviewBy(setPreviewZoomScale(makeState(), 2), { dx: -300, dy: -120 });
  const json = serializePreviewZoomPanState(state);
  assert.equal(typeof json, 'string');
  const parsed = JSON.parse(json);
  assert.equal(parsed.scope, 'preview-only');
  assert.equal(parsed.affectsRenderOutput, false);

  const restored = deserializePreviewZoomPanState(json);
  assert.deepEqual(restored, state);

  // object input accepted
  assert.deepEqual(deserializePreviewZoomPanState({ ...state }), state);

  // out-of-range values normalize on restore
  const normalized = deserializePreviewZoomPanState({
    ...VIEW,
    scale: 99,
    offsetX: 123456,
    offsetY: -123456,
  });
  near(normalized.scale, 4);
  near(normalized.offsetX, 0);
  near(normalized.offsetY, 540 - 4320);

  assert.equal(deserializePreviewZoomPanState('not json'), null);
  assert.equal(deserializePreviewZoomPanState(null), null);
  assert.equal(deserializePreviewZoomPanState([]), null);
  assert.equal(deserializePreviewZoomPanState({ ...VIEW, viewportWidth: 0 }), null);
  assert.equal(deserializePreviewZoomPanState({ ...VIEW, scale: 'big' }), null);
});
