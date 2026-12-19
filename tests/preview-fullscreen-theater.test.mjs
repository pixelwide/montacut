import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PREVIEW_FULLSCREEN_ACTION_TYPES,
  PREVIEW_FULLSCREEN_DEFAULT_AUTOHIDE_MS,
  PREVIEW_FULLSCREEN_DEFAULT_DISPLAY,
  PREVIEW_FULLSCREEN_DEFAULT_MODE,
  PREVIEW_FULLSCREEN_DEFAULT_PLAYBACK,
  PREVIEW_FULLSCREEN_DEFAULT_RESOLUTION,
  PREVIEW_FULLSCREEN_ERROR_CODES,
  PREVIEW_FULLSCREEN_ICON_NAMES,
  PREVIEW_FULLSCREEN_MAC_ONLY_FEATURES,
  PREVIEW_FULLSCREEN_MODES,
  PREVIEW_FULLSCREEN_PLATFORM_BASELINE,
  PREVIEW_FULLSCREEN_PLATFORM_BOUNDARY,
  PREVIEW_FULLSCREEN_PLATFORM_PROFILES,
  PREVIEW_FULLSCREEN_SCHEMA_VERSION,
  PREVIEW_FULLSCREEN_STATE_VERSION,
  PreviewFullscreenError,
  applyPreviewFullscreenAction,
  applyPreviewFullscreenActions,
  applyPreviewFullscreenKey,
  assertPreviewFullscreenResolution,
  assertPreviewFullscreenState,
  computePreviewFullscreenLetterbox,
  createPreviewFullscreenState,
  deserializePreviewFullscreenState,
  enterPreviewFullscreen,
  enterPreviewTheater,
  exitPreviewFullscreen,
  exitPreviewTheater,
  getPreviewFullscreenAutoHideDelayMs,
  getPreviewFullscreenControlsState,
  getPreviewFullscreenPlatformProfile,
  getPreviewFullscreenStageLayout,
  getPreviewFullscreenToggleModel,
  handlePreviewFullscreenEscape,
  isPreviewFullscreenError,
  isPreviewFullscreenEscapeEvent,
  isPreviewFullscreenMode,
  normalizePreviewFullscreenMode,
  notePreviewFullscreenPointerActivity,
  parsePreviewFullscreenResolution,
  seekPreviewFullscreenPlayhead,
  serializePreviewFullscreenState,
  setPreviewFullscreenAutoHideMs,
  setPreviewFullscreenDisplay,
  setPreviewFullscreenDisplayOption,
  setPreviewFullscreenMode,
  setPreviewFullscreenPlayback,
  setPreviewFullscreenPlaying,
  setPreviewFullscreenSpeed,
  tickPreviewFullscreenControls,
  togglePreviewFullscreen,
  togglePreviewFullscreenDisplayOption,
  togglePreviewFullscreenTheater,
  validatePreviewFullscreenState,
} from '../src/modules/preview-fullscreen-theater.mjs';

const approx = (actual, expected, epsilon = 1e-6) => {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be ~${expected}`,
  );
};

const RICH_STATE = () =>
  createPreviewFullscreenState({
    playback: { playing: true, playhead: 12.5, speed: 1.5 },
    display: { safeArea: true, subtitles: true, overlayInfo: true },
  });

test('defaults: normal mode, playback/display defaults, frozen state', () => {
  const state = createPreviewFullscreenState();
  assert.equal(state.version, PREVIEW_FULLSCREEN_STATE_VERSION);
  assert.equal(PREVIEW_FULLSCREEN_STATE_VERSION, PREVIEW_FULLSCREEN_SCHEMA_VERSION);
  assert.equal(state.mode, 'normal');
  assert.equal(state.restoreMode, 'normal');
  assert.deepEqual(state.playback, PREVIEW_FULLSCREEN_DEFAULT_PLAYBACK);
  assert.deepEqual(state.display, PREVIEW_FULLSCREEN_DEFAULT_DISPLAY);
  assert.deepEqual(state.controls, {
    visible: true,
    idleMs: 0,
    autoHideMs: PREVIEW_FULLSCREEN_DEFAULT_AUTOHIDE_MS,
  });
  assert.equal(Object.isFrozen(state), true);
  assert.equal(Object.isFrozen(state.playback), true);
  assert.equal(Object.isFrozen(state.display), true);
  assert.equal(Object.isFrozen(state.controls), true);
  assert.deepEqual(PREVIEW_FULLSCREEN_MODES, ['normal', 'theater', 'fullscreen']);
  assert.equal(PREVIEW_FULLSCREEN_DEFAULT_MODE, 'normal');
});

test('mode normalization accepts aliases and rejects garbage', () => {
  assert.equal(normalizePreviewFullscreenMode('normal'), 'normal');
  assert.equal(normalizePreviewFullscreenMode('일반'), 'normal');
  assert.equal(normalizePreviewFullscreenMode(' Theater '), 'theater');
  assert.equal(normalizePreviewFullscreenMode('시어터'), 'theater');
  assert.equal(normalizePreviewFullscreenMode('full-screen'), 'fullscreen');
  assert.equal(normalizePreviewFullscreenMode('전체화면'), 'fullscreen');
  for (const mode of PREVIEW_FULLSCREEN_MODES) assert.equal(isPreviewFullscreenMode(mode), true);
  assert.equal(isPreviewFullscreenMode('cinema'), false);
  assert.equal(isPreviewFullscreenMode(null), false);
  assert.throws(
    () => normalizePreviewFullscreenMode('cinema'),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_MODE,
  );
  assert.throws(
    () => createPreviewFullscreenState({ mode: 'cinema' }),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_MODE,
  );
});

test('theater icon toggle: normal <-> theater, duplicate-safe, immutable input', () => {
  const initial = createPreviewFullscreenState();
  const snapshot = JSON.stringify(initial);
  const theater = togglePreviewFullscreenTheater(initial);
  assert.equal(theater.mode, 'theater');
  assert.equal(theater.restoreMode, 'theater');
  assert.equal(initial.mode, 'normal');
  assert.equal(JSON.stringify(initial), snapshot);

  const back = togglePreviewFullscreenTheater(theater);
  assert.equal(back.mode, 'normal');
  assert.equal(back.restoreMode, 'normal');

  const again = enterPreviewTheater(theater);
  assert.equal(again, theater, 'duplicate theater enter returns same state');
  const exitNormal = exitPreviewTheater(initial);
  assert.equal(exitNormal, initial, 'exit theater in normal is a no-op');
  const fromFullscreen = togglePreviewFullscreenTheater(
    enterPreviewFullscreen(createPreviewFullscreenState({ mode: 'theater' })),
  );
  assert.equal(fromFullscreen.mode, 'theater');
});

test('fullscreen enter/exit restores previous non-fullscreen mode', () => {
  const normal = createPreviewFullscreenState();
  const fullFromNormal = enterPreviewFullscreen(normal);
  assert.equal(fullFromNormal.mode, 'fullscreen');
  assert.equal(fullFromNormal.restoreMode, 'normal');
  assert.equal(exitPreviewFullscreen(fullFromNormal).mode, 'normal');

  const theater = createPreviewFullscreenState({ mode: 'theater' });
  const fullFromTheater = enterPreviewFullscreen(theater);
  assert.equal(fullFromTheater.mode, 'fullscreen');
  assert.equal(fullFromTheater.restoreMode, 'theater');
  const restored = exitPreviewFullscreen(fullFromTheater);
  assert.equal(restored.mode, 'theater');
  assert.equal(restored.restoreMode, 'theater');

  // duplicate enter/exit defense
  assert.equal(enterPreviewFullscreen(fullFromTheater), fullFromTheater);
  assert.equal(exitPreviewFullscreen(theater), theater);
  const normal2 = createPreviewFullscreenState();
  assert.equal(exitPreviewFullscreen(normal2), normal2);

  // toggle round trip
  assert.equal(togglePreviewFullscreen(fullFromNormal).mode, 'normal');
  assert.equal(togglePreviewFullscreen(normal).mode, 'fullscreen');

  // explicit setMode
  assert.equal(setPreviewFullscreenMode(fullFromTheater, 'theater').mode, 'theater');
  assert.equal(setPreviewFullscreenMode(fullFromTheater, 'normal').mode, 'normal');
  assert.equal(setPreviewFullscreenMode(normal, 'normal'), normal);
  const explicitFull = setPreviewFullscreenMode(theater, 'fullscreen');
  assert.equal(explicitFull.restoreMode, 'theater');
  assert.equal(setPreviewFullscreenMode(explicitFull, 'fullscreen'), explicitFull);
});

test('Escape exits fullscreen to previous mode and is a no-op elsewhere', () => {
  const normal = createPreviewFullscreenState();
  const theater = createPreviewFullscreenState({ mode: 'theater' });
  const fullFromNormal = enterPreviewFullscreen(normal);
  const fullFromTheater = enterPreviewFullscreen(theater);

  assert.equal(handlePreviewFullscreenEscape(fullFromNormal).mode, 'normal');
  assert.equal(handlePreviewFullscreenEscape(fullFromTheater).mode, 'theater');
  assert.equal(handlePreviewFullscreenEscape(theater), theater);
  assert.equal(handlePreviewFullscreenEscape(normal), normal);
  assert.equal(handlePreviewFullscreenEscape(fullFromTheater).mode, 'theater');

  assert.equal(isPreviewFullscreenEscapeEvent({ key: 'Escape' }), true);
  assert.equal(isPreviewFullscreenEscapeEvent({ key: 'Esc' }), true);
  assert.equal(isPreviewFullscreenEscapeEvent({ code: 'Escape' }), true);
  assert.equal(isPreviewFullscreenEscapeEvent({ key: 'Enter' }), false);
  assert.equal(isPreviewFullscreenEscapeEvent(null), false);

  assert.equal(applyPreviewFullscreenKey(fullFromTheater, { key: 'Escape' }).mode, 'theater');
  assert.equal(applyPreviewFullscreenKey(fullFromTheater, { key: 'Enter' }), fullFromTheater);
  assert.equal(applyPreviewFullscreenKey(theater, { key: 'Escape' }), theater);
  assert.throws(
    () => applyPreviewFullscreenKey(fullFromTheater, { key: 'Escape' }, 'amiga'),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_PLATFORM,
  );
});

test('mode transitions preserve playback and display options without interrupting playback', () => {
  const start = RICH_STATE();
  const steps = [
    enterPreviewTheater(start),
    togglePreviewFullscreenTheater(enterPreviewTheater(start)),
    enterPreviewFullscreen(start),
    exitPreviewFullscreen(enterPreviewFullscreen(start)),
    enterPreviewFullscreen(enterPreviewTheater(start)),
    exitPreviewFullscreen(enterPreviewFullscreen(enterPreviewTheater(start))),
    togglePreviewFullscreen(enterPreviewTheater(start)),
    setPreviewFullscreenMode(start, 'fullscreen'),
    setPreviewFullscreenMode(enterPreviewFullscreen(start), 'theater'),
  ];
  for (const state of steps) {
    assert.deepEqual(state.playback, start.playback);
    assert.deepEqual(state.display, start.display);
    assert.equal(state.playback.playing, true, 'mode switch never pauses playback');
    assert.equal(state.playback.playhead, 12.5);
    assert.equal(state.playback.speed, 1.5);
    assert.equal(state.display.safeArea, true);
    assert.equal(state.display.subtitles, true);
    assert.equal(state.display.overlayInfo, true);
  }
  const full = enterPreviewFullscreen(start);
  assert.equal(full.display.safeArea, true, 'fullscreen keeps safe area setting');
  assert.equal(full.playback.playing, true);
});

test('playback setters validate and keep other fields intact', () => {
  let state = createPreviewFullscreenState();
  state = setPreviewFullscreenPlaying(state, true);
  state = seekPreviewFullscreenPlayhead(state, 42.25);
  state = setPreviewFullscreenSpeed(state, 0.5);
  assert.deepEqual(state.playback, { playing: true, playhead: 42.25, speed: 0.5 });
  assert.equal(state.mode, 'normal');
  assert.equal(setPreviewFullscreenPlaying(state, true), state);

  const patched = setPreviewFullscreenPlayback(state, { speed: 2 });
  assert.deepEqual(patched.playback, { playing: true, playhead: 42.25, speed: 2 });
  assert.equal(state.playback.speed, 0.5);

  for (const bad of [
    () => setPreviewFullscreenPlaying(state, 'yes'),
    () => seekPreviewFullscreenPlayhead(state, -1),
    () => seekPreviewFullscreenPlayhead(state, Number.NaN),
    () => setPreviewFullscreenSpeed(state, 0),
    () => setPreviewFullscreenSpeed(state, -2),
    () => setPreviewFullscreenSpeed(state, Number.POSITIVE_INFINITY),
    () => setPreviewFullscreenPlayback(state, null),
  ]) {
    assert.throws(
      bad,
      (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_PLAYBACK,
    );
  }
});

test('display option setters preserve values across modes and reject bad options', () => {
  let state = createPreviewFullscreenState();
  state = setPreviewFullscreenDisplayOption(state, 'safeArea', true);
  state = togglePreviewFullscreenDisplayOption(state, 'subtitles');
  state = setPreviewFullscreenDisplay(state, { overlayInfo: true });
  assert.deepEqual(state.display, { safeArea: true, subtitles: true, overlayInfo: true });
  assert.equal(setPreviewFullscreenDisplayOption(state, 'safeArea', true), state);

  const inFullscreen = enterPreviewFullscreen(state);
  assert.deepEqual(inFullscreen.display, state.display);
  assert.deepEqual(exitPreviewFullscreen(inFullscreen).display, state.display);

  assert.throws(
    () => setPreviewFullscreenDisplayOption(state, 'grid', true),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_DISPLAY_OPTION,
  );
  assert.throws(
    () => setPreviewFullscreenDisplayOption(state, 'safeArea', 'yes'),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_DISPLAY_OPTION,
  );
  assert.throws(
    () => setPreviewFullscreenDisplay(state, { safeArea: 1 }),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_DISPLAY,
  );
});

test('controls auto-hide only in fullscreen: idle ticks hide, pointer activity re-shows', () => {
  const normal = createPreviewFullscreenState();
  const normalTick = tickPreviewFullscreenControls(normal, 999999);
  assert.equal(normalTick, normal);
  assert.equal(getPreviewFullscreenControlsState(normal).visible, true);
  assert.equal(getPreviewFullscreenControlsState(normal).autoHideActive, false);
  assert.equal(getPreviewFullscreenAutoHideDelayMs(normal), null);

  let state = enterPreviewFullscreen(normal);
  assert.equal(state.controls.visible, true);
  assert.equal(state.controls.idleMs, 0);
  assert.equal(getPreviewFullscreenAutoHideDelayMs(state), PREVIEW_FULLSCREEN_DEFAULT_AUTOHIDE_MS);

  state = tickPreviewFullscreenControls(state, 1000);
  assert.equal(state.controls.visible, true);
  assert.equal(state.controls.idleMs, 1000);
  let info = getPreviewFullscreenControlsState(state);
  assert.equal(info.remainingMs, 1500);
  assert.equal(info.shouldHideNow, false);
  assert.equal(getPreviewFullscreenAutoHideDelayMs(state), 1500);

  state = tickPreviewFullscreenControls(state, 1499);
  assert.equal(state.controls.visible, true);
  assert.equal(getPreviewFullscreenAutoHideDelayMs(state), 1);

  state = tickPreviewFullscreenControls(state, 1);
  assert.equal(state.controls.visible, false);
  assert.equal(state.controls.idleMs, PREVIEW_FULLSCREEN_DEFAULT_AUTOHIDE_MS);
  info = getPreviewFullscreenControlsState(state);
  assert.equal(info.visible, false);
  assert.equal(info.remainingMs, 0);
  assert.equal(info.shouldHideNow, true);
  assert.equal(getPreviewFullscreenAutoHideDelayMs(state), null);

  const hiddenThenTick = tickPreviewFullscreenControls(state, 5000);
  assert.equal(hiddenThenTick, state, 'already hidden state stays capped and unchanged');

  const shown = notePreviewFullscreenPointerActivity(state);
  assert.equal(shown.controls.visible, true);
  assert.equal(shown.controls.idleMs, 0);
  assert.equal(getPreviewFullscreenAutoHideDelayMs(shown), PREVIEW_FULLSCREEN_DEFAULT_AUTOHIDE_MS);
  assert.equal(notePreviewFullscreenPointerActivity(shown), shown);

  // invalid deltas are treated as zero
  const mid = tickPreviewFullscreenControls(shown, 500);
  assert.equal(tickPreviewFullscreenControls(mid, Number.NaN), mid);
  assert.equal(tickPreviewFullscreenControls(mid, -100), mid);
  assert.equal(tickPreviewFullscreenControls(mid, Number.POSITIVE_INFINITY), mid);

  // leaving fullscreen resets to always-visible controls
  const exited = exitPreviewFullscreen(state);
  assert.equal(exited.controls.visible, true);
  assert.equal(exited.controls.idleMs, 0);
  assert.equal(getPreviewFullscreenControlsState(exited).visible, true);
  assert.equal(getPreviewFullscreenAutoHideDelayMs(exited), null);

  // re-entering fullscreen starts visible with a fresh timer
  const reentered = enterPreviewFullscreen(exited);
  assert.equal(reentered.controls.visible, true);
  assert.equal(reentered.controls.idleMs, 0);
  assert.equal(getPreviewFullscreenAutoHideDelayMs(reentered), PREVIEW_FULLSCREEN_DEFAULT_AUTOHIDE_MS);
});

test('auto-hide timeout is configurable and validated', () => {
  let state = enterPreviewFullscreen(createPreviewFullscreenState());
  state = setPreviewFullscreenAutoHideMs(state, 800);
  assert.equal(getPreviewFullscreenAutoHideDelayMs(state), 800);
  state = tickPreviewFullscreenControls(state, 300);
  state = setPreviewFullscreenAutoHideMs(state, 200);
  assert.equal(state.controls.visible, false, 'lowering timeout below elapsed idle hides controls');
  assert.equal(state.controls.idleMs, 200);

  const zero = setPreviewFullscreenAutoHideMs(enterPreviewFullscreen(createPreviewFullscreenState()), 0);
  assert.equal(getPreviewFullscreenControlsState(zero).visible, false);
  assert.equal(getPreviewFullscreenAutoHideDelayMs(zero), null);

  for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY, '2500']) {
    assert.throws(
      () => setPreviewFullscreenAutoHideMs(state, bad),
      (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_CONTROLS,
    );
  }
});

test('icon-only toggle model exposes icons and pressed state without text buttons', () => {
  const normalModel = getPreviewFullscreenToggleModel(createPreviewFullscreenState());
  assert.equal(normalModel.mode, 'normal');
  assert.equal(normalModel.theater.icon, PREVIEW_FULLSCREEN_ICON_NAMES.theaterEnter);
  assert.equal(normalModel.theater.iconOnly, true);
  assert.equal(normalModel.theater.active, false);
  assert.equal(normalModel.theater.pressed, false);
  assert.equal(normalModel.fullscreen.icon, PREVIEW_FULLSCREEN_ICON_NAMES.fullscreenEnter);
  assert.equal(normalModel.fullscreen.active, false);
  assert.equal(Object.isFrozen(normalModel), true);

  const theaterModel = getPreviewFullscreenToggleModel(createPreviewFullscreenState({ mode: 'theater' }));
  assert.equal(theaterModel.theater.icon, PREVIEW_FULLSCREEN_ICON_NAMES.theaterExit);
  assert.equal(theaterModel.theater.active, true);
  assert.equal(theaterModel.theater.pressed, true);
  assert.equal(theaterModel.fullscreen.active, false);

  const fullModel = getPreviewFullscreenToggleModel(createPreviewFullscreenState({ mode: 'fullscreen' }));
  assert.equal(fullModel.fullscreen.icon, PREVIEW_FULLSCREEN_ICON_NAMES.fullscreenExit);
  assert.equal(fullModel.fullscreen.active, true);
  assert.equal(fullModel.fullscreen.pressed, true);
  assert.equal(fullModel.theater.active, false);
});

test('letterbox: exact, letterbox, pillarbox and vertical project fit', () => {
  const exact = computePreviewFullscreenLetterbox({ width: 1920, height: 1080 }, { width: 1920, height: 1080 });
  assert.equal(exact.valid, true);
  assert.equal(exact.fit, 'exact');
  assert.equal(exact.scale, 1);
  assert.equal(exact.width, 1920);
  assert.equal(exact.height, 1080);
  assert.equal(exact.x, 0);
  assert.equal(exact.y, 0);
  assert.deepEqual(exact.bars, { top: 0, bottom: 0, left: 0, right: 0 });

  const letterbox = computePreviewFullscreenLetterbox({ width: 1920, height: 1080 }, { width: 1280, height: 960 });
  assert.equal(letterbox.valid, true);
  assert.equal(letterbox.fit, 'letterbox');
  approx(letterbox.scale, 2 / 3);
  approx(letterbox.width, 1280);
  approx(letterbox.height, 720);
  approx(letterbox.x, 0);
  approx(letterbox.y, 120);
  approx(letterbox.bars.top, 120);
  approx(letterbox.bars.bottom, 120);
  assert.equal(letterbox.bars.left, 0);
  assert.equal(letterbox.bars.right, 0);
  approx(letterbox.width + letterbox.bars.left + letterbox.bars.right, 1280);
  approx(letterbox.height + letterbox.bars.top + letterbox.bars.bottom, 960);

  const pillarbox = computePreviewFullscreenLetterbox({ width: 1920, height: 1080 }, { width: 2560, height: 1080 });
  assert.equal(pillarbox.fit, 'pillarbox');
  assert.equal(pillarbox.height, 1080);
  assert.equal(pillarbox.width, 1920);
  assert.equal(pillarbox.x, 320);
  assert.equal(pillarbox.y, 0);
  assert.deepEqual(pillarbox.bars, { top: 0, bottom: 0, left: 320, right: 320 });

  const vertical = computePreviewFullscreenLetterbox({ width: 1080, height: 1920 }, { width: 1920, height: 1080 });
  assert.equal(vertical.fit, 'pillarbox');
  assert.equal(vertical.valid, true);
  approx(vertical.height, 1080);
  approx(vertical.width, 607.5);
  approx(vertical.x, 656.25);
  approx(vertical.bars.left, 656.25);
  approx(vertical.bars.right, 656.25);
  approx(vertical.width + vertical.bars.left + vertical.bars.right, 1920);

  const square = computePreviewFullscreenLetterbox({ width: 1000, height: 1000 }, { width: 800, height: 600 });
  assert.equal(square.fit, 'pillarbox');
  assert.equal(square.width, 600);
  assert.equal(square.height, 600);
  assert.equal(square.x, 100);
  assert.equal(square.y, 0);
  assert.equal(Object.isFrozen(letterbox), true);
  assert.equal(Object.isFrozen(letterbox.bars), true);
});

test('letterbox defends against NaN, zero, negative, non-finite and malformed inputs', () => {
  const good = { width: 1920, height: 1080 };
  const badList = [
    null,
    undefined,
    {},
    { width: 1920 },
    { width: Number.NaN, height: 1080 },
    { width: 1920, height: Number.NaN },
    { width: 0, height: 1080 },
    { width: 1920, height: 0 },
    { width: -1920, height: 1080 },
    { width: 1920, height: -1080 },
    { width: Number.POSITIVE_INFINITY, height: 1080 },
    { width: 1920, height: Number.NEGATIVE_INFINITY },
    { width: '1920', height: '1080' },
    '1920x1080',
    42,
    [],
  ];

  for (const bad of badList) {
    const asProject = computePreviewFullscreenLetterbox(bad, { width: 1280, height: 720 });
    assert.equal(asProject.valid, false);
    assert.deepEqual(asProject.issues, ['project']);
    assert.deepEqual(asProject.project, PREVIEW_FULLSCREEN_DEFAULT_RESOLUTION);
    for (const value of [asProject.scale, asProject.width, asProject.height, asProject.x, asProject.y]) {
      assert.ok(Number.isFinite(value), 'fallback rect stays finite');
    }
    assert.ok(asProject.width > 0 && asProject.height > 0 && asProject.scale > 0);
    assert.ok(asProject.x >= 0 && asProject.y >= 0);
    assert.ok(asProject.bars.top >= 0 && asProject.bars.bottom >= 0);
    assert.ok(asProject.bars.left >= 0 && asProject.bars.right >= 0);

    const asScreen = computePreviewFullscreenLetterbox(good, bad);
    assert.equal(asScreen.valid, false);
    assert.deepEqual(asScreen.issues, ['screen']);
    for (const value of [asScreen.scale, asScreen.width, asScreen.height, asScreen.x, asScreen.y]) {
      assert.ok(Number.isFinite(value));
    }
  }

  const bothBad = computePreviewFullscreenLetterbox({ width: Number.NaN, height: -1 }, { width: 0, height: 0 });
  assert.equal(bothBad.valid, false);
  assert.deepEqual(bothBad.issues, ['project', 'screen']);
  assert.equal(JSON.stringify(bothBad).includes('null'), false);

  assert.equal(parsePreviewFullscreenResolution({ width: 1280, height: 720 }).width, 1280);
  assert.deepEqual(parsePreviewFullscreenResolution([1280, 720]), { width: 1280, height: 720 });
  assert.equal(parsePreviewFullscreenResolution({ width: Number.NaN, height: 720 }), null);
  assert.equal(parsePreviewFullscreenResolution({ width: 0, height: 720 }), null);
  assert.equal(parsePreviewFullscreenResolution({ width: -1, height: 720 }), null);
  assert.equal(parsePreviewFullscreenResolution('nope'), null);

  assert.throws(
    () => assertPreviewFullscreenResolution({ width: 0, height: 1080 }),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_RESOLUTION,
  );
  assert.throws(
    () => assertPreviewFullscreenResolution(null, 'screen'),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_RESOLUTION,
  );
  assert.deepEqual(assertPreviewFullscreenResolution(good), good);
});

test('stage layout combines mode, controls decision and letterbox', () => {
  let state = enterPreviewFullscreen(createPreviewFullscreenState());
  state = tickPreviewFullscreenControls(state, 3000);
  const layout = getPreviewFullscreenStageLayout(state, {
    project: { width: 1920, height: 1080 },
    screen: { width: 1280, height: 960 },
  });
  assert.equal(layout.mode, 'fullscreen');
  assert.equal(layout.fullscreen, true);
  assert.equal(layout.theater, false);
  assert.equal(layout.controlsVisible, false);
  assert.equal(layout.autoHideActive, true);
  assert.equal(layout.letterbox.fit, 'letterbox');
  assert.equal(Object.isFrozen(layout), true);

  const theaterLayout = getPreviewFullscreenStageLayout(createPreviewFullscreenState({ mode: 'theater' }), {
    project: { width: 1920, height: 1080 },
    screen: { width: 2560, height: 1080 },
  });
  assert.equal(theaterLayout.mode, 'theater');
  assert.equal(theaterLayout.theater, true);
  assert.equal(theaterLayout.controlsVisible, true);
  assert.equal(theaterLayout.autoHideActive, false);
  assert.equal(theaterLayout.letterbox.fit, 'pillarbox');

  const invalidLayout = getPreviewFullscreenStageLayout(createPreviewFullscreenState(), {
    project: { width: Number.NaN, height: 0 },
    screen: { width: -10, height: 0 },
  });
  assert.equal(invalidLayout.letterbox.valid, false);
  assert.ok(Number.isFinite(invalidLayout.letterbox.width));
});

test('serialization round-trips and safely falls back on corrupt input', () => {
  let state = enterPreviewFullscreen(
    createPreviewFullscreenState({
      mode: 'theater',
      playback: { playing: true, playhead: 33.125, speed: 1.25 },
      display: { safeArea: true, subtitles: false, overlayInfo: true },
      controls: { autoHideMs: 4000 },
    }),
  );
  state = tickPreviewFullscreenControls(state, 1200);
  const json = serializePreviewFullscreenState(state);
  const restored = deserializePreviewFullscreenState(json);
  assert.deepEqual(restored, state);
  assert.equal(Object.isFrozen(restored), true);
  assert.equal(restored.mode, 'fullscreen');
  assert.equal(restored.restoreMode, 'theater');
  assert.deepEqual(restored.playback, { playing: true, playhead: 33.125, speed: 1.25 });
  assert.deepEqual(restored.display, { safeArea: true, subtitles: false, overlayInfo: true });
  assert.equal(restored.controls.idleMs, 1200);
  assert.equal(restored.controls.autoHideMs, 4000);

  const defaults = createPreviewFullscreenState();
  for (const corrupt of ['not json', '', null, undefined, 42, [], { mode: 'bogus' }]) {
    const fallback = deserializePreviewFullscreenState(corrupt);
    assert.deepEqual(fallback, defaults);
  }
  const partial = deserializePreviewFullscreenState(JSON.stringify({
    mode: 'fullscreen',
    restoreMode: 'theater',
    playback: { playing: true, playhead: -5, speed: 1.5 },
    display: { safeArea: 'yes' },
    controls: { autoHideMs: -1 },
  }));
  assert.equal(partial.mode, 'fullscreen');
  assert.equal(partial.restoreMode, 'theater');
  assert.deepEqual(partial.playback, PREVIEW_FULLSCREEN_DEFAULT_PLAYBACK);
  assert.deepEqual(partial.display, PREVIEW_FULLSCREEN_DEFAULT_DISPLAY);
  assert.equal(partial.controls.autoHideMs, PREVIEW_FULLSCREEN_DEFAULT_AUTOHIDE_MS);

  assert.throws(
    () => serializePreviewFullscreenState({ mode: 'normal' }),
    (error) => isPreviewFullscreenError(error),
  );
  assert.throws(
    () => serializePreviewFullscreenState({ ...defaults, mode: 'bogus' }),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_MODE,
  );
});

test('action dispatcher covers every action type and aliases for AI recipes', () => {
  const base = createPreviewFullscreenState();
  assert.equal(applyPreviewFullscreenAction(base, 'enterTheater').mode, 'theater');
  assert.equal(applyPreviewFullscreenAction(base, 'toggleTheater').mode, 'theater');
  assert.equal(applyPreviewFullscreenAction(base, { type: 'setMode', mode: 'fullscreen' }).mode, 'fullscreen');
  assert.equal(applyPreviewFullscreenAction(base, 'fullscreen.enter').mode, 'fullscreen');
  assert.equal(applyPreviewFullscreenAction(enterPreviewFullscreen(base), 'fullscreen.exit').mode, 'normal');
  assert.equal(applyPreviewFullscreenAction(base, 'toggleFullscreen').mode, 'fullscreen');
  assert.equal(applyPreviewFullscreenAction(base, 'enterTheater').mode, 'theater');
  assert.equal(applyPreviewFullscreenAction(enterPreviewTheater(base), 'exitTheater').mode, 'normal');

  const fullFromTheater = enterPreviewFullscreen(enterPreviewTheater(base));
  assert.equal(applyPreviewFullscreenAction(fullFromTheater, 'escape').mode, 'theater');

  let state = applyPreviewFullscreenAction(base, { type: 'setPlayback', playback: { playing: true, playhead: 5, speed: 2 } });
  assert.deepEqual(state.playback, { playing: true, playhead: 5, speed: 2 });
  state = applyPreviewFullscreenAction(state, { type: 'setPlaying', playing: false });
  assert.equal(state.playback.playing, false);
  state = applyPreviewFullscreenAction(state, { type: 'seek', playhead: 9.5 });
  assert.equal(state.playback.playhead, 9.5);
  state = applyPreviewFullscreenAction(state, { type: 'setSpeed', speed: 0.5 });
  assert.equal(state.playback.speed, 0.5);

  state = applyPreviewFullscreenAction(state, { type: 'setDisplayOption', option: 'safeArea', value: true });
  assert.equal(state.display.safeArea, true);
  state = applyPreviewFullscreenAction(state, { type: 'toggleDisplayOption', option: 'subtitles' });
  assert.equal(state.display.subtitles, true);
  state = applyPreviewFullscreenAction(state, { type: 'setDisplay', display: { overlayInfo: true } });
  assert.equal(state.display.overlayInfo, true);

  state = applyPreviewFullscreenAction(enterPreviewFullscreen(state), { type: 'pointerActivity' });
  assert.equal(state.controls.visible, true);
  state = applyPreviewFullscreenAction(state, { type: 'tickControls', deltaMs: 900 });
  assert.equal(state.controls.idleMs, 900);
  state = applyPreviewFullscreenAction(state, { type: 'setAutoHideMs', autoHideMs: 500 });
  assert.equal(state.controls.visible, false);
  state = applyPreviewFullscreenAction(state, 'pointer.move');
  assert.equal(state.controls.visible, true);
  assert.equal(state.controls.idleMs, 0);

  assert.deepEqual(applyPreviewFullscreenAction(state, 'reset'), createPreviewFullscreenState());

  for (const type of PREVIEW_FULLSCREEN_ACTION_TYPES) {
    assert.equal(typeof type, 'string');
  }
  assert.throws(
    () => applyPreviewFullscreenAction(base, 'warpDrive'),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_ACTION,
  );
  assert.throws(
    () => applyPreviewFullscreenAction(base, null),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_ACTION,
  );
  assert.throws(
    () => applyPreviewFullscreenActions(base, 'enterTheater'),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_RECIPE,
  );
  assert.equal(applyPreviewFullscreenActions(base, []), base);
});

test('AI recipe: full preview flow keeps playback and restores theater after Escape', () => {
  const initial = RICH_STATE();
  const final = applyPreviewFullscreenActions(initial, [
    { type: 'setPlayback', playback: { playing: true, playhead: 7.75, speed: 1.25 } },
    { type: 'toggleTheater' },
    { type: 'pointerActivity' },
    { type: 'tickControls', deltaMs: 1000 },
    { type: 'enterFullscreen' },
    { type: 'tickControls', deltaMs: 2600 },
    { type: 'pointerActivity' },
    { type: 'setDisplayOption', option: 'safeArea', value: true },
    { type: 'escape' },
  ]);
  assert.equal(final.mode, 'theater');
  assert.equal(final.restoreMode, 'theater');
  assert.equal(final.controls.visible, true);
  assert.equal(final.controls.idleMs, 0);
  assert.deepEqual(final.playback, { playing: true, playhead: 7.75, speed: 1.25 });
  assert.equal(final.display.safeArea, true);
  assert.equal(final.display.subtitles, true);
  assert.equal(final.display.overlayInfo, true);
  assert.deepEqual(initial, RICH_STATE(), 'recipe never mutates the initial state');
});

test('state validation rejects malformed states and normalizes copies', () => {
  const state = createPreviewFullscreenState();
  assert.equal(assertPreviewFullscreenState(state), state);
  assert.deepEqual(validatePreviewFullscreenState(state), state);
  assert.notEqual(validatePreviewFullscreenState(state), state);
  assert.equal(Object.isFrozen(validatePreviewFullscreenState(state)), true);

  const badStates = [
    null,
    {},
    { mode: 'bogus', restoreMode: 'normal', playback: {}, display: {}, controls: {} },
    { mode: 'normal', restoreMode: 'fullscreen', playback: state.playback, display: state.display, controls: state.controls },
    { mode: 'normal', restoreMode: 'normal', playback: { playing: true, playhead: -1, speed: 1 }, display: state.display, controls: state.controls },
    { mode: 'normal', restoreMode: 'normal', playback: state.playback, display: { safeArea: 'yes', subtitles: false, overlayInfo: false }, controls: state.controls },
    { mode: 'normal', restoreMode: 'normal', playback: state.playback, display: state.display, controls: { visible: 'yes', idleMs: 0, autoHideMs: 100 } },
    { mode: 'fullscreen', restoreMode: 'normal', playback: state.playback, display: state.display, controls: { visible: true, idleMs: Number.NaN, autoHideMs: 100 } },
  ];
  for (const bad of badStates) {
    assert.throws(
      () => assertPreviewFullscreenState(bad),
      (error) => isPreviewFullscreenError(error),
    );
  }

  const created = createPreviewFullscreenState({
    mode: 'fullscreen',
    restoreMode: 'fullscreen',
    controls: { visible: false, idleMs: 100, autoHideMs: 2500 },
  });
  assert.equal(created.restoreMode, 'normal');
  assert.equal(created.controls.visible, false);
  assert.equal(created.controls.idleMs, 2500);

  const nonFullscreen = createPreviewFullscreenState({
    mode: 'theater',
    controls: { visible: false, idleMs: 999, autoHideMs: 2500 },
  });
  assert.equal(nonFullscreen.controls.visible, true);
  assert.equal(nonFullscreen.controls.idleMs, 0);
  assert.equal(nonFullscreen.controls.autoHideMs, 2500);
});

test('platform boundary is macOS-first and isolated', () => {
  assert.equal(PREVIEW_FULLSCREEN_PLATFORM_BASELINE, 'macos');
  assert.equal(PREVIEW_FULLSCREEN_PLATFORM_BOUNDARY.baseline, 'macos');
  assert.equal(PREVIEW_FULLSCREEN_PLATFORM_BOUNDARY.domFree, true);
  assert.equal(PREVIEW_FULLSCREEN_PLATFORM_BOUNDARY.hostOwnsFullscreenApi, true);
  assert.equal(PREVIEW_FULLSCREEN_PLATFORM_BOUNDARY.hostOwnsAutoHideTimer, true);
  assert.ok(PREVIEW_FULLSCREEN_MAC_ONLY_FEATURES.length >= 3);

  const mac = getPreviewFullscreenPlatformProfile();
  assert.equal(mac.id, 'macos');
  assert.equal(mac.devBaseline, true);
  assert.equal(mac.macOnly, true);
  assert.equal(mac.escapeKey.key, 'Escape');
  assert.equal(getPreviewFullscreenPlatformProfile('darwin').id, 'macos');
  assert.equal(getPreviewFullscreenPlatformProfile('win32').id, 'generic');
  assert.equal(PREVIEW_FULLSCREEN_PLATFORM_PROFILES.generic.macOnly, false);
  assert.throws(
    () => getPreviewFullscreenPlatformProfile('beos'),
    (error) => isPreviewFullscreenError(error) && error.code === PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_PLATFORM,
  );
  assert.equal(isPreviewFullscreenEscapeEvent({ key: 'Escape' }, 'generic'), true);
});

test('all exported functions keep state immutable and frozen', () => {
  const state = createPreviewFullscreenState({
    playback: { playing: true, playhead: 3, speed: 1 },
    display: { safeArea: true, subtitles: false, overlayInfo: false },
  });
  const before = JSON.stringify(state);
  const outputs = [
    togglePreviewFullscreenTheater(state),
    enterPreviewFullscreen(state),
    enterPreviewTheater(state),
    setPreviewFullscreenPlaying(state, false),
    seekPreviewFullscreenPlayhead(state, 10),
    setPreviewFullscreenSpeed(state, 2),
    togglePreviewFullscreenDisplayOption(state, 'overlayInfo'),
    notePreviewFullscreenPointerActivity(enterPreviewFullscreen(state)),
    tickPreviewFullscreenControls(enterPreviewFullscreen(state), 1000),
    setPreviewFullscreenAutoHideMs(state, 1000),
  ];
  assert.equal(JSON.stringify(state), before);
  for (const output of outputs) {
    assert.equal(Object.isFrozen(output), true);
    assert.equal(Object.isFrozen(output.playback), true);
    assert.equal(Object.isFrozen(output.display), true);
    assert.equal(Object.isFrozen(output.controls), true);
  }
});
