import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TIMELINE_ZOOM_VERSION,
  DEFAULT_ZOOM_VIEWPORT_WIDTH_PX,
  DEFAULT_ZOOM_STEP_FACTOR,
  CUSTOM_ZOOM_PRESET_ID,
  ZOOM_PRESETS,
  ZOOM_PRESET_IDS,
  ZOOM_BLOCK_REASONS,
  getZoomPreset,
  getPresetSpanSec,
  findNearestZoomPreset,
  computeMaxScrollPx,
  clampZoomScrollPx,
  computeFitAllZoom,
  computeFitRangeZoom,
  computeBoundingClipRange,
  fitClipsToViewport,
  computePlayheadAnchoredZoom,
  createZoomState,
  normalizeZoomState,
  applyZoomPreset,
  zoomStateByFactor,
  zoomStateTo,
  fitZoomStateAll,
  fitZoomStateRange,
  fitZoomStateClips,
  getZoomVisibleRange,
  findNearestZoomPresetForState,
  executeZoomCommand,
  runZoomRecipe,
  serializeZoomState,
  deserializeZoomState,
} from '../src/modules/timeline-zoom-preset-fit.mjs';

const near = (actual, expected, epsilon = 1e-9) => {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
};

function makeState(extra = {}) {
  return createZoomState({
    projectDurationSec: 120,
    viewportWidthPx: 1000,
    ...extra,
  });
}

test('presets: ids, labels, spans, and invalid preset defense', () => {
  assert.equal(TIMELINE_ZOOM_VERSION, 1);
  assert.equal(DEFAULT_ZOOM_VIEWPORT_WIDTH_PX, 1000);
  assert.equal(DEFAULT_ZOOM_STEP_FACTOR, 1.25);
  assert.equal(CUSTOM_ZOOM_PRESET_ID, 'custom');
  assert.deepEqual(ZOOM_PRESET_IDS, ['all', '1m', '30s', '10s', '1s']);
  assert.deepEqual(
    ZOOM_PRESETS.map((preset) => preset.label),
    ['전체', '1분', '30초', '10초', '1초'],
  );
  assert.ok(Object.isFrozen(ZOOM_PRESETS));
  assert.ok(Object.isFrozen(ZOOM_PRESETS[0]));

  assert.equal(getPresetSpanSec('all', 180), 180);
  assert.equal(getPresetSpanSec('1m', 180), 60);
  assert.equal(getPresetSpanSec('30s', 180), 30);
  assert.equal(getPresetSpanSec('10s', 180), 10);
  assert.equal(getPresetSpanSec('1s', 180), 1);
  assert.equal(getZoomPreset('10s').spanSec, 10);

  assert.throws(() => getPresetSpanSec('all', 0), RangeError);
  assert.throws(() => getPresetSpanSec('all', -5), RangeError);
  assert.throws(() => getPresetSpanSec('all', NaN), RangeError);
  assert.throws(() => getPresetSpanSec('2m', 180), RangeError);
  assert.throws(() => getZoomPreset(null), TypeError);
  assert.throws(() => getPresetSpanSec('all', null), TypeError);
});

test('findNearestZoomPreset: picks the closest visible span deterministically', () => {
  assert.equal(findNearestZoomPreset(180, 180), 'all');
  assert.equal(findNearestZoomPreset(55, 180), '1m');
  assert.equal(findNearestZoomPreset(12, 180), '10s');
  assert.equal(findNearestZoomPreset(0.9, 180), '1s');
  // 20 is equidistant from 30 and 10; preset order tie-break picks 30s.
  assert.equal(findNearestZoomPreset(20, 180), '30s');
  // When the project itself is shorter than a preset, "all" can still win.
  assert.equal(findNearestZoomPreset(0.5, 0.5), 'all');
  assert.equal(findNearestZoomPreset(4, 0.5), '1s');

  assert.throws(() => findNearestZoomPreset(0, 120), RangeError);
  assert.throws(() => findNearestZoomPreset(-1, 120), RangeError);
  assert.throws(() => findNearestZoomPreset(10, 0), RangeError);
  assert.throws(() => findNearestZoomPreset(null, 120), TypeError);
});

test('computeFitAllZoom: scales project to viewport and validates bad input', () => {
  const fit = computeFitAllZoom({ projectDurationSec: 120, viewportWidthPx: 1200 });
  near(fit.pxPerSec, 10);
  assert.equal(fit.scrollPx, 0);
  assert.equal(fit.visibleSpanSec, 120);
  assert.equal(fit.presetId, 'all');

  const tiny = computeFitAllZoom({ projectDurationSec: 0.5, viewportWidthPx: 1000 });
  near(tiny.pxPerSec, 2000);
  assert.equal(tiny.scrollPx, 0);

  assert.throws(() => computeFitAllZoom({ projectDurationSec: 0, viewportWidthPx: 1000 }), RangeError);
  assert.throws(() => computeFitAllZoom({ projectDurationSec: 10, viewportWidthPx: 0 }), RangeError);
  assert.throws(() => computeFitAllZoom({ projectDurationSec: 10, viewportWidthPx: -1 }), RangeError);
  assert.throws(() => computeFitAllZoom({ projectDurationSec: 10, viewportWidthPx: NaN }), RangeError);
  assert.throws(() => computeFitAllZoom(null), TypeError);
  assert.throws(() => computeFitAllZoom(), TypeError);
});

test('computeFitRangeZoom: fits selected range with and without padding', () => {
  const fit = computeFitRangeZoom(
    { startSec: 30, endSec: 40 },
    { projectDurationSec: 120, viewportWidthPx: 1000 },
  );
  near(fit.pxPerSec, 100);
  near(fit.scrollPx, 3000);
  near(fit.rangeStartSec, 30);
  near(fit.rangeEndSec, 40);
  near(fit.rangeSpanSec, 10);
  near(fit.visibleSpanSec, 10);
  assert.equal(fit.presetId, 'custom');
  // Selected range maps to viewport x = 0..1000.
  near(fit.rangeStartSec * fit.pxPerSec - fit.scrollPx, 0);
  near(fit.rangeEndSec * fit.pxPerSec - fit.scrollPx, 1000);

  const padded = computeFitRangeZoom(
    { startSec: 30, endSec: 40 },
    { projectDurationSec: 120, viewportWidthPx: 1000, paddingPx: 50 },
  );
  near(padded.pxPerSec, 90);
  near(padded.scrollPx, 2650);
  near(padded.rangeStartSec * padded.pxPerSec - padded.scrollPx, 50);
  near(padded.rangeEndSec * padded.pxPerSec - padded.scrollPx, 950);

  // Range at the very end clamps scroll without hiding the range.
  const tail = computeFitRangeZoom(
    { startSec: 110, endSec: 120 },
    { projectDurationSec: 120, viewportWidthPx: 1000 },
  );
  near(tail.pxPerSec, 100);
  near(tail.scrollPx, 11000);
  near(tail.rangeEndSec * tail.pxPerSec - tail.scrollPx, 1000);

  // Reversed input is normalized.
  const reversed = computeFitRangeZoom(
    { startSec: 40, endSec: 30 },
    { projectDurationSec: 120, viewportWidthPx: 1000 },
  );
  near(reversed.pxPerSec, 100);
  near(reversed.scrollPx, 3000);

  // Full project range with no padding maps back to "all".
  const whole = computeFitRangeZoom(
    { startSec: 0, endSec: 120 },
    { projectDurationSec: 120, viewportWidthPx: 1000 },
  );
  near(whole.pxPerSec, 1000 / 120);
  assert.equal(whole.scrollPx, 0);
  assert.equal(whole.presetId, 'all');
});

test('computeFitRangeZoom: rejects zero/negative durations, null range, viewport 0, huge padding', () => {
  const opts = { projectDurationSec: 120, viewportWidthPx: 1000 };
  assert.throws(() => computeFitRangeZoom(null, opts), TypeError);
  assert.throws(() => computeFitRangeZoom({ startSec: 10, endSec: 10 }, opts), RangeError);
  assert.throws(() => computeFitRangeZoom({ startSec: 10, endSec: NaN }, opts), RangeError);
  assert.throws(() => computeFitRangeZoom({ startSec: -1, endSec: 10 }, opts), RangeError);
  assert.throws(() => computeFitRangeZoom({ startSec: 0, endSec: 121 }, opts), RangeError);
  assert.throws(
    () => computeFitRangeZoom({ startSec: 0, endSec: 10 }, { ...opts, viewportWidthPx: 0 }),
    RangeError,
  );
  assert.throws(
    () => computeFitRangeZoom({ startSec: 0, endSec: 10 }, { ...opts, paddingPx: 500 }),
    RangeError,
  );
  assert.throws(
    () => computeFitRangeZoom({ startSec: 0, endSec: 10 }, { ...opts, paddingPx: -1 }),
    RangeError,
  );
  assert.throws(() => computeFitRangeZoom({ startSec: 0, endSec: 10 }, null), TypeError);
});

test('clip range helpers: union bounds, fit, and null/zero-length entry defense', () => {
  const clips = [
    { id: 'a', startSec: 10, endSec: 20 },
    { id: 'b', startSec: 35, endSec: 45 },
  ];
  assert.deepEqual(computeBoundingClipRange(clips), { startSec: 10, endSec: 45 });
  assert.deepEqual(
    computeBoundingClipRange([{ start: 2, end: 4 }, { startSec: 1, endSec: 3 }]),
    { startSec: 1, endSec: 4 },
  );

  const fit = fitClipsToViewport(clips, { projectDurationSec: 120, viewportWidthPx: 1000 });
  near(fit.pxPerSec, 1000 / 35);
  near(fit.scrollPx, 10 * (1000 / 35));

  assert.throws(() => computeBoundingClipRange(null), TypeError);
  assert.throws(() => computeBoundingClipRange([]), RangeError);
  assert.throws(() => computeBoundingClipRange([clips[0], null]), TypeError);
  assert.throws(() => computeBoundingClipRange([{ startSec: 5, endSec: 5 }]), RangeError);
  assert.throws(() => computeBoundingClipRange([{ startSec: 5, endSec: 4 }]), RangeError);
  assert.throws(() => computeBoundingClipRange([{ startSec: -1, endSec: 4 }]), RangeError);
  assert.throws(
    () => fitClipsToViewport([{ startSec: 100, endSec: 130 }], {
      projectDurationSec: 120,
      viewportWidthPx: 1000,
    }),
    RangeError,
  );
});

test('computePlayheadAnchoredZoom: keeps playhead x fixed when unclamped', () => {
  const res = computePlayheadAnchoredZoom({
    pxPerSec: 10,
    newPxPerSec: 20,
    scrollPx: 0,
    playheadSec: 50,
    viewportWidthPx: 1000,
    projectDurationSec: 120,
  });
  near(res.anchorScreenPx, 500);
  near(res.pxPerSec, 20);
  near(res.scrollPx, 500);
  near(res.playheadScreenPx, 500);
  assert.equal(res.clamped, false);
  near(res.visibleSpanSec, 50);

  // Zooming out near the start clamps scroll to 0 and reports the change.
  const zoomedOut = computePlayheadAnchoredZoom({
    pxPerSec: 10,
    newPxPerSec: 5,
    scrollPx: 0,
    playheadSec: 50,
    viewportWidthPx: 1000,
    projectDurationSec: 120,
  });
  assert.equal(zoomedOut.scrollPx, 0);
  near(zoomedOut.playheadScreenPx, 250);
  assert.equal(zoomedOut.clamped, true);

  // Clamp near the end of the project.
  const endClamp = computePlayheadAnchoredZoom({
    pxPerSec: 10,
    newPxPerSec: 20,
    scrollPx: 1000,
    playheadSec: 110,
    viewportWidthPx: 1000,
    projectDurationSec: 120,
  });
  near(endClamp.scrollPx, 1400);
  near(endClamp.playheadScreenPx, 800);
  assert.equal(endClamp.clamped, true);
});

test('computePlayheadAnchoredZoom: rejects bad numbers and null params', () => {
  const base = {
    pxPerSec: 10,
    newPxPerSec: 20,
    scrollPx: 0,
    playheadSec: 50,
    viewportWidthPx: 1000,
    projectDurationSec: 120,
  };
  assert.throws(() => computePlayheadAnchoredZoom(null), TypeError);
  assert.throws(() => computePlayheadAnchoredZoom({ ...base, pxPerSec: 0 }), RangeError);
  assert.throws(() => computePlayheadAnchoredZoom({ ...base, newPxPerSec: -1 }), RangeError);
  assert.throws(() => computePlayheadAnchoredZoom({ ...base, viewportWidthPx: 0 }), RangeError);
  assert.throws(() => computePlayheadAnchoredZoom({ ...base, projectDurationSec: 0 }), RangeError);
  assert.throws(() => computePlayheadAnchoredZoom({ ...base, scrollPx: -1 }), RangeError);
  assert.throws(() => computePlayheadAnchoredZoom({ ...base, scrollPx: NaN }), RangeError);
  assert.throws(() => computePlayheadAnchoredZoom({ ...base, playheadSec: -1 }), RangeError);
  assert.throws(() => computePlayheadAnchoredZoom({ ...base, playheadSec: 121 }), RangeError);
});

test('createZoomState / normalizeZoomState: defaults, presets, custom, clamping, validation', () => {
  const all = createZoomState({ projectDurationSec: 60, viewportWidthPx: 1000 });
  assert.equal(all.version, TIMELINE_ZOOM_VERSION);
  assert.equal(all.presetId, 'all');
  near(all.pxPerSec, 1000 / 60);
  assert.equal(all.scrollPx, 0);
  assert.deepEqual(normalizeZoomState(all), all);

  const defaults = createZoomState();
  assert.equal(defaults.projectDurationSec, 60);
  assert.equal(defaults.viewportWidthPx, DEFAULT_ZOOM_VIEWPORT_WIDTH_PX);
  assert.equal(defaults.presetId, 'all');

  const preset = createZoomState({
    projectDurationSec: 120,
    viewportWidthPx: 1000,
    presetId: '30s',
  });
  assert.equal(preset.presetId, '30s');
  near(preset.pxPerSec, 1000 / 30);
  assert.equal(preset.scrollPx, 0);

  const custom = createZoomState({
    projectDurationSec: 120,
    viewportWidthPx: 1000,
    pxPerSec: 100,
    scrollPx: 999999,
  });
  assert.equal(custom.presetId, 'custom');
  near(custom.pxPerSec, 100);
  near(custom.scrollPx, 120 * 100 - 1000);

  const customPreset = createZoomState({
    projectDurationSec: 120,
    viewportWidthPx: 1000,
    presetId: 'custom',
    pxPerSec: 50,
    scrollPx: -50,
  });
  assert.equal(customPreset.scrollPx, 0);

  assert.throws(() => createZoomState(null), TypeError);
  assert.throws(() => createZoomState({ projectDurationSec: 0 }), RangeError);
  assert.throws(() => createZoomState({ projectDurationSec: -1 }), RangeError);
  assert.throws(() => createZoomState({ viewportWidthPx: 0 }), RangeError);
  assert.throws(() => createZoomState({ pxPerSec: 0 }), RangeError);
  assert.throws(() => createZoomState({ presetId: 'custom' }), RangeError);
  assert.throws(() => createZoomState({ presetId: '2m' }), RangeError);
  assert.throws(() => createZoomState({ pxPerSec: 10, scrollPx: NaN }), RangeError);

  assert.throws(() => normalizeZoomState(null), TypeError);
  assert.throws(() => normalizeZoomState({ ...all, version: 2 }), RangeError);
  assert.throws(() => normalizeZoomState({ ...all, viewportWidthPx: 0 }), RangeError);
  assert.throws(() => normalizeZoomState({ ...all, presetId: 'bogus' }), RangeError);
  assert.throws(
    () => normalizeZoomState({ ...all, presetId: 'custom', pxPerSec: 0 }),
    RangeError,
  );
});

test('max scroll and clamp helpers', () => {
  near(computeMaxScrollPx(10, 1000, 120), 200);
  assert.equal(computeMaxScrollPx(1, 1000, 120), 0);
  assert.equal(clampZoomScrollPx(-50, 10, 1000, 120), 0);
  assert.equal(clampZoomScrollPx(9999, 10, 1000, 120), 200);
  assert.equal(clampZoomScrollPx(150, 10, 1000, 120), 150);
  assert.throws(() => computeMaxScrollPx(0, 1000, 120), RangeError);
  assert.throws(() => computeMaxScrollPx(10, 0, 120), RangeError);
  assert.throws(() => clampZoomScrollPx(NaN, 10, 1000, 120), RangeError);
});

test('applyZoomPreset: anchors on playhead and fit-all resets scroll', () => {
  const initial = makeState(); // 120s, 1000px -> 8.333 px/s, all
  near(initial.pxPerSec, 1000 / 120);
  near(initial.pxPerSec * 30 - initial.scrollPx, 250);

  const tenSec = applyZoomPreset(initial, '10s', 30);
  assert.equal(tenSec.presetId, '10s');
  near(tenSec.pxPerSec, 100);
  near(tenSec.scrollPx, 2750);
  near(tenSec.pxPerSec * 30 - tenSec.scrollPx, 250);
  // Input is not mutated.
  assert.equal(initial.presetId, 'all');
  assert.equal(initial.scrollPx, 0);

  const allAgain = applyZoomPreset(tenSec, 'all', 30);
  assert.equal(allAgain.presetId, 'all');
  near(allAgain.pxPerSec, 1000 / 120);
  assert.equal(allAgain.scrollPx, 0);

  // Without a playhead, scroll is preserved/clamped rather than anchored.
  const noPlayhead = applyZoomPreset(tenSec, '30s');
  assert.equal(noPlayhead.presetId, '30s');
  near(noPlayhead.pxPerSec, 1000 / 30);
  near(noPlayhead.scrollPx, 2750);

  assert.throws(() => applyZoomPreset(initial, 'custom', 30), RangeError);
  assert.throws(() => applyZoomPreset(initial, 'nope', 30), RangeError);
  assert.throws(() => applyZoomPreset(initial, '10s', -1), RangeError);
});

test('zoomStateByFactor / zoomStateTo: continuous zoom stays playhead-anchored', () => {
  const state = makeState({ presetId: '10s', scrollPx: 2750 }); // playhead 30 at x=250
  const zoomedIn = zoomStateByFactor(state, 2, 30);
  assert.equal(zoomedIn.presetId, 'custom');
  near(zoomedIn.pxPerSec, 200);
  near(zoomedIn.scrollPx, 30 * 200 - 250);
  near(zoomedIn.pxPerSec * 30 - zoomedIn.scrollPx, 250);

  const zoomedOut = zoomStateByFactor(state, 0.5, 30);
  near(zoomedOut.pxPerSec, 50);
  near(zoomedOut.scrollPx, 30 * 50 - 250);

  const explicit = zoomStateTo(state, 80, 30);
  assert.equal(explicit.presetId, 'custom');
  near(explicit.pxPerSec, 80);
  near(explicit.pxPerSec * 30 - explicit.scrollPx, 250);

  const unchanged = zoomStateByFactor(state, 1, 30);
  assert.equal(unchanged.presetId, '10s');
  near(unchanged.pxPerSec, state.pxPerSec);
  near(unchanged.scrollPx, state.scrollPx);

  assert.throws(() => zoomStateByFactor(state, 0, 30), RangeError);
  assert.throws(() => zoomStateByFactor(state, -2, 30), RangeError);
  assert.throws(() => zoomStateTo(state, 0, 30), RangeError);
  assert.throws(() => zoomStateTo(state, 100, 121), RangeError);
});

test('state fit helpers and visible range', () => {
  const state = makeState();
  const fitted = fitZoomStateRange(state, { startSec: 30, endSec: 40 }, { paddingPx: 0 });
  assert.equal(fitted.presetId, 'custom');
  near(fitted.pxPerSec, 100);
  near(fitted.scrollPx, 3000);
  const visible = getZoomVisibleRange(fitted);
  near(visible.startSec, 30);
  near(visible.endSec, 40);
  near(visible.spanSec, 10);
  assert.equal(findNearestZoomPresetForState(fitted), '10s');

  const fittedClips = fitZoomStateClips(
    state,
    [
      { startSec: 10, endSec: 15 },
      { startSec: 20, endSec: 30 },
    ],
    { paddingPx: 25 },
  );
  near(fittedClips.pxPerSec, 950 / 20);
  near(fittedClips.scrollPx, 10 * (950 / 20) - 25);

  const all = fitZoomStateAll(fitted);
  assert.equal(all.presetId, 'all');
  assert.equal(all.scrollPx, 0);
  near(all.pxPerSec, 1000 / 120);

  assert.throws(() => fitZoomStateRange(state, null), TypeError);
  assert.throws(() => fitZoomStateRange(state, { startSec: 0, endSec: 10 }, null), TypeError);
  assert.throws(() => fitZoomStateClips(state, [null]), TypeError);
});

test('executeZoomCommand: commands match pure transitions and block bad input', () => {
  const state = makeState();

  const preset = executeZoomCommand(state, { type: 'setPreset', presetId: '10s', playheadSec: 30 });
  assert.equal(preset.ok, true);
  assert.equal(preset.status, 'applied');
  assert.deepEqual(preset.state, applyZoomPreset(state, '10s', 30));

  const zoomIn = executeZoomCommand(state, { type: 'zoomIn', playheadSec: 30 });
  assert.equal(zoomIn.ok, true);
  near(zoomIn.state.pxPerSec, state.pxPerSec * DEFAULT_ZOOM_STEP_FACTOR);
  near(zoomIn.state.pxPerSec * 30 - zoomIn.state.scrollPx, 250);

  const zoomOut = executeZoomCommand(zoomIn.state, { type: 'zoomOut', playheadSec: 30 });
  assert.equal(zoomOut.ok, true);
  near(zoomOut.state.pxPerSec, state.pxPerSec);

  const zoomTo = executeZoomCommand(state, { type: 'zoomTo', pxPerSec: 50, playheadSec: 30 });
  assert.equal(zoomTo.ok, true);
  near(zoomTo.state.pxPerSec, 50);
  near(zoomTo.state.pxPerSec * 30 - zoomTo.state.scrollPx, 250);

  const fitAll = executeZoomCommand(zoomTo.state, { type: 'fitAll' });
  assert.equal(fitAll.ok, true);
  assert.equal(fitAll.state.presetId, 'all');
  assert.equal(fitAll.state.scrollPx, 0);

  const fitRange = executeZoomCommand(state, {
    type: 'fitRange',
    range: { startSec: 30, endSec: 40 },
    paddingPx: 50,
  });
  assert.equal(fitRange.ok, true);
  near(fitRange.state.pxPerSec, 90);
  near(fitRange.state.scrollPx, 2650);

  const fitClips = executeZoomCommand(state, {
    type: 'fitClips',
    clips: [
      { startSec: 10, endSec: 20 },
      { startSec: 30, endSec: 40 },
    ],
  });
  assert.equal(fitClips.ok, true);
  near(fitClips.state.pxPerSec, 1000 / 30);
  near(fitClips.state.scrollPx, (10 * 1000) / 30);

  const invalidState = executeZoomCommand(null, { type: 'fitAll' });
  assert.equal(invalidState.ok, false);
  assert.equal(invalidState.blocked.code, ZOOM_BLOCK_REASONS.INVALID_STATE);
  assert.equal(invalidState.state, null);

  const invalidCommand = executeZoomCommand(state, null);
  assert.equal(invalidCommand.ok, false);
  assert.equal(invalidCommand.blocked.code, ZOOM_BLOCK_REASONS.INVALID_COMMAND);
  assert.equal(invalidCommand.state, state);

  const missingType = executeZoomCommand(state, {});
  assert.equal(missingType.blocked.code, ZOOM_BLOCK_REASONS.INVALID_COMMAND);

  const unknown = executeZoomCommand(state, { type: 'zoomMagic' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.blocked.code, ZOOM_BLOCK_REASONS.UNKNOWN_COMMAND);
  assert.equal(unknown.state, state);

  const badFactor = executeZoomCommand(state, { type: 'zoomIn', factor: 0 });
  assert.equal(badFactor.ok, false);
  assert.equal(badFactor.blocked.code, ZOOM_BLOCK_REASONS.INVALID_INPUT);

  const badRange = executeZoomCommand(state, {
    type: 'fitRange',
    range: { startSec: 10, endSec: 10 },
  });
  assert.equal(badRange.ok, false);
  assert.equal(badRange.blocked.code, ZOOM_BLOCK_REASONS.INVALID_INPUT);
  assert.equal(badRange.state, state);
});

test('runZoomRecipe: sequential recipe, object form, empty recipe, and blocked step', () => {
  const state = makeState();
  const recipe = [
    { type: 'setPreset', presetId: '30s', playheadSec: 60 },
    { type: 'zoomIn', playheadSec: 60 },
    { type: 'fitRange', range: { startSec: 50, endSec: 70 } },
  ];
  const result = runZoomRecipe(state, recipe);
  assert.equal(result.ok, true);
  assert.equal(result.status, 'applied');
  assert.equal(result.results.length, 3);
  assert.equal(result.failedStepIndex, null);
  near(result.state.pxPerSec, 1000 / 20);
  near(result.state.scrollPx, 50 * (1000 / 20));

  const objectForm = runZoomRecipe(state, { steps: [{ type: 'fitAll' }] });
  assert.equal(objectForm.ok, true);
  assert.equal(objectForm.state.presetId, 'all');

  const empty = runZoomRecipe(state, []);
  assert.equal(empty.ok, true);
  assert.equal(empty.status, 'noop');
  assert.deepEqual(empty.state, normalizeZoomState(state));

  const nullStep = runZoomRecipe(state, [{ type: 'fitAll' }, null]);
  assert.equal(nullStep.ok, false);
  assert.equal(nullStep.blocked.code, ZOOM_BLOCK_REASONS.INVALID_RECIPE);
  assert.equal(nullStep.failedStepIndex, 1);
  assert.equal(nullStep.state.presetId, 'all');

  const blockedMid = runZoomRecipe(state, [
    { type: 'fitRange', range: { startSec: 0, endSec: 10 } },
    { type: 'zoomTo', pxPerSec: 0 },
    { type: 'fitAll' },
  ]);
  assert.equal(blockedMid.ok, false);
  assert.equal(blockedMid.blocked.code, ZOOM_BLOCK_REASONS.INVALID_INPUT);
  assert.equal(blockedMid.failedStepIndex, 1);
  assert.equal(blockedMid.results.length, 2);
  near(blockedMid.state.pxPerSec, 100);

  const badRecipe = runZoomRecipe(state, 'not-a-recipe');
  assert.equal(badRecipe.ok, false);
  assert.equal(badRecipe.blocked.code, ZOOM_BLOCK_REASONS.INVALID_RECIPE);

  const badState = runZoomRecipe(null, [{ type: 'fitAll' }]);
  assert.equal(badState.ok, false);
  assert.equal(badState.blocked.code, ZOOM_BLOCK_REASONS.INVALID_STATE);
});

test('serialization: round-trips and returns null for malformed saved state', () => {
  const state = makeState({ presetId: '10s', scrollPx: 2750 });
  const json = serializeZoomState(state);
  assert.equal(typeof json, 'string');
  const restored = deserializeZoomState(json);
  assert.deepEqual(restored, normalizeZoomState(state));
  assert.deepEqual(deserializeZoomState(restored), normalizeZoomState(state));

  const custom = fitZoomStateRange(state, { startSec: 30, endSec: 40 });
  assert.deepEqual(deserializeZoomState(serializeZoomState(custom)), custom);

  // Corrupted / stale / null entries are rejected without throwing.
  assert.equal(deserializeZoomState(null), null);
  assert.equal(deserializeZoomState('{bad json'), null);
  assert.equal(deserializeZoomState('null'), null);
  assert.equal(deserializeZoomState('[]'), null);
  assert.equal(deserializeZoomState({ ...state, version: 99 }), null);
  assert.equal(deserializeZoomState({ ...state, viewportWidthPx: 0 }), null);
  assert.equal(deserializeZoomState({ ...state, projectDurationSec: -1 }), null);
  assert.equal(deserializeZoomState({ ...state, presetId: 'unknown' }), null);
  assert.equal(deserializeZoomState({ ...state, presetId: 'custom', pxPerSec: 0 }), null);
  assert.equal(deserializeZoomState(42), null);

  assert.throws(() => serializeZoomState(null), TypeError);
  assert.throws(() => serializeZoomState({ ...state, viewportWidthPx: 0 }), RangeError);
});
