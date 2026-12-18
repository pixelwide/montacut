import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../src/modules/preview-playback-speed/index.mjs';
import {
  PREVIEW_SPEED_ERROR_CODES as CODE,
  PreviewSpeedError,
  isPreviewSpeedError,
  PREVIEW_SPEED_STEPS,
  PREVIEW_SPEED_DEFAULT,
  isPreviewSpeed,
  normalizeSpeed,
  formatSpeedLabel,
  isDefaultPreviewSpeed,
  speedToPlaybackRate,
  normalizeCycleDirection,
  speedIndex,
  cycleSpeed,
  PLATFORM_DEV_BASELINE,
  MAC_ONLY_FEATURES,
  PLATFORM_PROFILES,
  PLATFORM_BOUNDARY,
  getPlatformProfile,
  listMacOnlyFeatures,
  resolveSpeedShortcut,
  createSpeedKeyResolver,
  PREVIEW_SPEED_RENDER_BOUNDARY,
  isPreviewSpeedRenderAffecting,
  createRenderHandoff,
  PREVIEW_SPEED_SCHEMA_VERSION,
  PREVIEW_SPEED_STATE_VERSION,
  validatePreviewSpeedState,
  createPreviewSpeedState,
  setPreviewSpeed,
  cyclePreviewSpeed,
  changePreviewSpeed,
  setPreviewPitchPreserved,
  setPreviewPlaying,
  seekPreviewPosition,
  handlePreviewSpeedShortcut,
  getPreviewSpeedUiModel,
  serializePreviewSpeedState,
  deserializePreviewSpeedState,
} from '../src/modules/preview-playback-speed/index.mjs';

const rejectsCode = (fn, code) =>
  assert.throws(fn, (err) => err instanceof PreviewSpeedError && err.code === code);

test('speed ladder is fixed to 0.5 / 1 / 1.5 / 2 and helpers validate', () => {
  assert.deepEqual([...PREVIEW_SPEED_STEPS], [0.5, 1, 1.5, 2]);
  assert.equal(PREVIEW_SPEED_DEFAULT, 1);
  assert.ok(Object.isFrozen(PREVIEW_SPEED_STEPS));
  for (const s of PREVIEW_SPEED_STEPS) {
    assert.equal(isPreviewSpeed(s), true);
    assert.equal(normalizeSpeed(s), s);
    assert.equal(speedToPlaybackRate(s), s);
    assert.equal(formatSpeedLabel(s), `${s}×`);
  }
  assert.equal(isPreviewSpeed(0.25), false);
  assert.equal(isPreviewSpeed(4), false);
  assert.equal(isDefaultPreviewSpeed(1), true);
  assert.equal(isDefaultPreviewSpeed(1.5), false);
  for (const bad of [0, 0.25, 3, 4, NaN, Infinity, '1', null, undefined]) {
    rejectsCode(() => normalizeSpeed(bad), CODE.INVALID_SPEED);
    rejectsCode(() => formatSpeedLabel(bad), CODE.INVALID_SPEED);
  }
  assert.equal(isPreviewSpeedError(new PreviewSpeedError(CODE.INVALID_SPEED, 'x')), true);
  assert.equal(isPreviewSpeedError(new Error('x')), false);
});

test('cycle direction normalization and wrap-around ladder', () => {
  assert.equal(normalizeCycleDirection('up'), 1);
  assert.equal(normalizeCycleDirection('next'), 1);
  assert.equal(normalizeCycleDirection(1), 1);
  assert.equal(normalizeCycleDirection('down'), -1);
  assert.equal(normalizeCycleDirection('prev'), -1);
  assert.equal(normalizeCycleDirection(-1), -1);
  rejectsCode(() => normalizeCycleDirection('sideways'), CODE.INVALID_DIRECTION);

  assert.equal(speedIndex(0.5), 0);
  assert.equal(speedIndex(2), 3);
  assert.equal(cycleSpeed(0.5, 'down'), 2);
  assert.equal(cycleSpeed(0.5, 'up'), 1);
  assert.equal(cycleSpeed(1, 'up'), 1.5);
  assert.equal(cycleSpeed(1.5, 'up'), 2);
  assert.equal(cycleSpeed(2, 'up'), 0.5);
  assert.equal(cycleSpeed(2, 'down'), 1.5);
  rejectsCode(() => cycleSpeed(3, 'up'), CODE.INVALID_SPEED);
});

test('createPreviewSpeedState applies defaults, validates, and freezes state', () => {
  const state = createPreviewSpeedState();
  assert.deepEqual(state, {
    version: 1,
    speed: 1,
    positionFrames: 0,
    timelineFrames: 300,
    fps: 30,
    isPlaying: false,
    pitchPreserved: true,
  });
  assert.ok(Object.isFrozen(state));
  assert.equal(PREVIEW_SPEED_SCHEMA_VERSION, 1);
  assert.equal(PREVIEW_SPEED_STATE_VERSION, 1);

  const custom = createPreviewSpeedState({
    speed: 1.5,
    positionFrames: 42,
    timelineFrames: 240,
    fps: 24,
    isPlaying: true,
    pitchPreserved: false,
  });
  assert.equal(custom.speed, 1.5);
  assert.equal(custom.positionFrames, 42);
  assert.equal(custom.pitchPreserved, false);

  rejectsCode(() => createPreviewSpeedState({ speed: 3 }), CODE.INVALID_SPEED);
  rejectsCode(() => createPreviewSpeedState({ timelineFrames: 0 }), CODE.INVALID_TIMELINE);
  rejectsCode(() => createPreviewSpeedState({ fps: 0 }), CODE.INVALID_FPS);
  rejectsCode(() => createPreviewSpeedState({ positionFrames: -1 }), CODE.INVALID_POSITION);
  rejectsCode(() => createPreviewSpeedState({ positionFrames: 301 }), CODE.INVALID_POSITION);
  rejectsCode(() => createPreviewSpeedState({ isPlaying: 'yes' }), CODE.INVALID_PLAYING_FLAG);
  rejectsCode(() => createPreviewSpeedState({ pitchPreserved: 1 }), CODE.INVALID_PITCH_FLAG);
  rejectsCode(() => validatePreviewSpeedState(null), CODE.INVALID_STATE);
  rejectsCode(() => validatePreviewSpeedState({ ...state, version: 2 }), CODE.UNSUPPORTED_VERSION);
});

test('setPreviewSpeed and changePreviewSpeed preserve position, pitch flag, and playing state', () => {
  const start = createPreviewSpeedState({
    speed: 1,
    positionFrames: 90,
    timelineFrames: 300,
    fps: 30,
    isPlaying: true,
    pitchPreserved: true,
  });
  const next = setPreviewSpeed(start, 2);
  assert.equal(next.speed, 2);
  assert.equal(next.positionFrames, 90);
  assert.equal(next.pitchPreserved, true);
  assert.equal(next.isPlaying, true);
  assert.ok(Object.isFrozen(next));
  assert.equal(start.speed, 1, 'original state is not mutated');

  const { state, change } = changePreviewSpeed(start, 'up');
  assert.equal(state.speed, 1.5);
  assert.deepEqual(change, {
    fromSpeed: 1,
    toSpeed: 1.5,
    changed: true,
    speedLabel: '1.5×',
    positionFrames: 90,
    positionSeconds: 3,
    positionPreserved: true,
    pitchPreserved: true,
    pitchLabel: '피치 유지',
    previewOnly: true,
    affectsRenderOutput: false,
  });
  assert.ok(Object.isFrozen(change));

  const same = changePreviewSpeed(start, 1);
  assert.equal(same.change.changed, false);
  assert.equal(same.change.positionPreserved, true);
  assert.equal(same.state.speed, 1);

  const reset = changePreviewSpeed(setPreviewSpeed(start, 0.5), 'reset');
  assert.equal(reset.state.speed, 1);
  assert.equal(reset.change.positionFrames, 90);
  assert.equal(reset.change.positionPreserved, true);

  const target = changePreviewSpeed(start, 2);
  assert.equal(target.state.speed, 2);

  rejectsCode(() => setPreviewSpeed(start, 4), CODE.INVALID_SPEED);
  rejectsCode(() => changePreviewSpeed(start, 'sideways'), CODE.INVALID_DIRECTION);
});

test('cyclePreviewSpeed cycles and wraps on the fixed ladder', () => {
  let state = createPreviewSpeedState({ positionFrames: 10 });
  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    state = cyclePreviewSpeed(state, 'up');
    seen.push(state.speed);
  }
  assert.deepEqual(seen, [1.5, 2, 0.5, 1]);
  assert.equal(state.positionFrames, 10);
  const down = cyclePreviewSpeed(state, 'down');
  assert.equal(down.speed, 0.5);
  assert.equal(down.positionFrames, 10);
  const wrappedDown = cyclePreviewSpeed(down, 'down');
  assert.equal(wrappedDown.speed, 2);
  assert.equal(wrappedDown.positionFrames, 10);
});

test('pitch-preserve flag is reported on change and in the UI model', () => {
  let state = createPreviewSpeedState({ speed: 2, positionFrames: 15, fps: 30 });
  let model = getPreviewSpeedUiModel(state);
  assert.equal(model.pitchPreserved, true);
  assert.equal(model.pitchLabel, '피치 유지');
  assert.equal(model.positionFrames, 15);
  assert.equal(model.positionSeconds, 0.5);
  assert.equal(model.speedLabel, '2×');
  assert.equal(model.isDefaultSpeed, false);
  assert.equal(model.previewOnly, true);
  assert.equal(model.affectsRenderOutput, false);
  assert.deepEqual({ ...model.shortcuts }, { speedDown: '-', speedUp: '=', speedReset: '0' });
  assert.deepEqual([...model.speedSteps], [0.5, 1, 1.5, 2]);
  assert.ok(Object.isFrozen(model));
  assert.ok(Object.isFrozen(model.shortcuts));

  state = setPreviewPitchPreserved(state, false);
  const changed = changePreviewSpeed(state, 'down');
  assert.equal(changed.change.pitchPreserved, false);
  assert.equal(changed.change.pitchLabel, '피치 변동');
  model = getPreviewSpeedUiModel(changed.state);
  assert.equal(model.pitchPreserved, false);
  assert.equal(model.pitchLabel, '피치 변동');
  rejectsCode(() => setPreviewPitchPreserved(state, 'no'), CODE.INVALID_PITCH_FLAG);
});

test('seek clamps position and playing flag transitions stay immutable', () => {
  const state = createPreviewSpeedState({ timelineFrames: 120, fps: 24 });
  assert.equal(seekPreviewPosition(state, 60).positionFrames, 60);
  assert.equal(seekPreviewPosition(state, -5).positionFrames, 0);
  assert.equal(seekPreviewPosition(state, 999).positionFrames, 120);
  rejectsCode(() => seekPreviewPosition(state, NaN), CODE.INVALID_POSITION);

  const playing = setPreviewPlaying(state, true);
  assert.equal(playing.isPlaying, true);
  assert.equal(state.isPlaying, false);
  rejectsCode(() => setPreviewPlaying(state, 1), CODE.INVALID_PLAYING_FLAG);

  const moved = seekPreviewPosition(state, 45);
  const afterSpeed = changePreviewSpeed(moved, 2).state;
  assert.equal(afterSpeed.positionFrames, 45);
  assert.equal(afterSpeed.speed, 2);
});

test('shortcut handling cycles speed, resets to 1x, and yields to host modifiers', () => {
  const state = createPreviewSpeedState({ positionFrames: 33 });

  const up = handlePreviewSpeedShortcut(state, { code: 'Equal', key: '=' });
  assert.equal(up.matched, true);
  assert.equal(up.action, 'speedUp');
  assert.equal(up.state.speed, 1.5);
  assert.equal(up.state.positionFrames, 33);
  assert.equal(up.change.positionPreserved, true);
  assert.equal(up.binding.code, 'Equal');

  const down = handlePreviewSpeedShortcut(state, { code: 'Minus', key: '-' });
  assert.equal(down.action, 'speedDown');
  assert.equal(down.state.speed, 0.5);

  const wrappedDown = handlePreviewSpeedShortcut(down.state, { code: 'Minus', key: '-' });
  assert.equal(wrappedDown.state.speed, 2);

  const reset = handlePreviewSpeedShortcut(wrappedDown.state, { code: 'Digit0', key: '0' });
  assert.equal(reset.action, 'speedReset');
  assert.equal(reset.state.speed, 1);

  // Host zoom shortcut ⌘=/⌘- must win over preview speed shortcuts.
  for (const mod of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
    const ignored = handlePreviewSpeedShortcut(state, { code: 'Equal', key: '=', ...mod });
    assert.equal(ignored.matched, false);
    assert.equal(ignored.action, null);
    assert.equal(ignored.state, state);
    assert.equal(ignored.change, null);
  }

  const shifted = handlePreviewSpeedShortcut(state, { code: 'Equal', key: '=', shiftKey: true });
  assert.equal(shifted.matched, false);

  const unknown = handlePreviewSpeedShortcut(state, { code: 'KeyZ', key: 'z' });
  assert.equal(unknown.matched, false);
  assert.equal(unknown.state, state);

  rejectsCode(() => handlePreviewSpeedShortcut(state, null), CODE.INVALID_KEY_EVENT);
});

test('platform boundary exposes macOS baseline, replaceable profiles, and resolvers', () => {
  assert.equal(PLATFORM_DEV_BASELINE, 'macos');
  assert.ok(Array.isArray(MAC_ONLY_FEATURES));
  assert.ok(MAC_ONLY_FEATURES.length >= 3);
  assert.ok(Object.isFrozen(MAC_ONLY_FEATURES));
  const listed = listMacOnlyFeatures();
  assert.deepEqual(listed, [...MAC_ONLY_FEATURES]);
  listed.push('mutated');
  assert.equal(listMacOnlyFeatures().length, MAC_ONLY_FEATURES.length);

  const mac = getPlatformProfile();
  assert.equal(mac.id, 'macos');
  assert.equal(mac.devBaseline, true);
  assert.equal(mac.pathSeparator, '/');
  assert.equal(mac.encoderOwner, 'host');
  assert.ok(Object.isFrozen(mac));
  assert.ok(Object.isFrozen(PLATFORM_PROFILES));
  assert.equal(getPlatformProfile('generic').devBaseline, false);
  rejectsCode(() => getPlatformProfile('windows'), CODE.INVALID_PLATFORM);

  assert.equal(PLATFORM_BOUNDARY.devBaseline, 'macos');
  assert.ok(PLATFORM_BOUNDARY.shortcutSwapPoint.includes('bindings'));
  assert.ok(Object.isFrozen(PLATFORM_BOUNDARY));

  const resolved = resolveSpeedShortcut({ code: 'Equal', key: '=' });
  assert.equal(resolved.action, 'speedUp');
  assert.equal(resolved.profile.id, 'macos');
  assert.ok(Object.isFrozen(resolved));

  const resolveGeneric = createSpeedKeyResolver('generic');
  assert.equal(resolveGeneric({ code: 'Minus', key: '-' }).action, 'speedDown');
  assert.equal(resolveGeneric({ code: 'KeyZ', key: 'z' }).action, null);
  const genericUi = getPreviewSpeedUiModel(createPreviewSpeedState(), { platform: 'generic' });
  assert.equal(genericUi.platformProfile, 'generic');
  assert.equal(genericUi.shortcuts.speedUp, 'Equal');
});

test('serialization round-trips speed, position, pitch flag, and playing state', () => {
  const state = createPreviewSpeedState({
    speed: 0.5,
    positionFrames: 77,
    timelineFrames: 600,
    fps: 29.97,
    isPlaying: true,
    pitchPreserved: false,
  });
  const json = serializePreviewSpeedState(state);
  assert.equal(typeof json, 'string');
  const parsed = JSON.parse(json);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.speed, 0.5);

  const restored = deserializePreviewSpeedState(json);
  assert.deepEqual(restored, state);
  assert.ok(Object.isFrozen(restored));

  const fromObject = deserializePreviewSpeedState(JSON.parse(json));
  assert.deepEqual(fromObject, state);

  for (const speed of PREVIEW_SPEED_STEPS) {
    const s = setPreviewSpeed(state, speed);
    assert.equal(deserializePreviewSpeedState(serializePreviewSpeedState(s)).speed, speed);
  }

  rejectsCode(() => deserializePreviewSpeedState('{oops'), CODE.INVALID_SERIALIZATION);
  rejectsCode(() => deserializePreviewSpeedState(null), CODE.INVALID_SERIALIZATION);
  rejectsCode(
    () => deserializePreviewSpeedState({ ...parsed, version: 2 }),
    CODE.UNSUPPORTED_VERSION,
  );
  rejectsCode(
    () => deserializePreviewSpeedState({ ...parsed, speed: 4 }),
    CODE.INVALID_SPEED,
  );
});

test('render boundary states preview speed never affects render output', () => {
  assert.equal(PREVIEW_SPEED_RENDER_BOUNDARY.scope, 'preview');
  assert.equal(PREVIEW_SPEED_RENDER_BOUNDARY.affectsRenderOutput, false);
  assert.deepEqual([...PREVIEW_SPEED_RENDER_BOUNDARY.previewOnlyFields], ['speed', 'pitchPreserved']);
  assert.equal(PREVIEW_SPEED_RENDER_BOUNDARY.renderSpeedSource, 'clip-speed-and-timeline');
  assert.ok(PREVIEW_SPEED_RENDER_BOUNDARY.note.includes('영향을 주지 않는다'));
  assert.ok(Object.isFrozen(PREVIEW_SPEED_RENDER_BOUNDARY));
  assert.equal(isPreviewSpeedRenderAffecting(), false);

  const base = createPreviewSpeedState({ timelineFrames: 480, fps: 30 });
  const slow = setPreviewSpeed(base, 0.5);
  const fast = setPreviewSpeed(base, 2);
  const slowHandoff = createRenderHandoff(slow);
  const fastHandoff = createRenderHandoff(fast);
  assert.deepEqual(slowHandoff, fastHandoff);
  assert.deepEqual(slowHandoff, {
    timelineFrames: 480,
    fps: 30,
    speedSource: 'clip-speed-and-timeline',
    previewSpeedApplied: false,
    affectsRenderOutput: false,
  });
  assert.equal('speed' in slowHandoff, false);
  assert.equal('pitchPreserved' in slowHandoff, false);
  assert.ok(Object.isFrozen(slowHandoff));

  rejectsCode(() => createRenderHandoff(null), CODE.INVALID_RENDER_STATE);
  rejectsCode(() => createRenderHandoff({ timelineFrames: 0, fps: 30 }), CODE.INVALID_RENDER_STATE);
  rejectsCode(() => createRenderHandoff({ timelineFrames: 10, fps: 0 }), CODE.INVALID_RENDER_STATE);
});

test('barrel exports are unique and frozen constants stay intact', () => {
  const names = Object.keys(api);
  assert.equal(new Set(names).size, names.length);
  assert.equal(names.length, 38);
  assert.equal(typeof api.createPreviewSpeedState, 'function');
  assert.equal(typeof api.changePreviewSpeed, 'function');
  assert.equal(typeof api.createRenderHandoff, 'function');
  assert.ok(Object.isFrozen(PLATFORM_PROFILES.macos.bindings));
  assert.ok(Object.isFrozen(PLATFORM_PROFILES.generic.bindings));
});
