import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../src/modules/frame-step-timecode-jump/index.mjs';
import {
  FRAME_STEP_ERROR_CODES as CODE,
  FrameStepTimecodeError,
  FRAME_STEP_VERSION,
  FRAME_STEP_SIZES,
  normalizeProjectFps,
  projectFpsToFloat,
  projectNominalFps,
  frameToSeconds,
  snapFrameBoundary,
  snapSecondsToFrame,
  clampFrameToRange,
  formatFrameTimecode,
  parseFrameTimecode,
  tryParseFrameTimecode,
  createPlayheadState,
  validatePlayheadState,
  setPlayback,
  togglePlayback,
  stepPlayheadFrames,
  seekPlayheadFrame,
  seekPlayheadSeconds,
  jumpPlayheadToTimecode,
  setTimecodeInput,
  submitTimecodeInput,
  handleArrowKey,
  deriveTransportEffects,
  serializePlayheadState,
  deserializePlayheadState,
  resolveArrowAction,
  createKeyBindingResolver,
  getPlatformProfile,
  listMacOnlyFeatures,
  PLATFORM_DEV_BASELINE,
  PLATFORM_PROFILES,
  PLATFORM_BOUNDARY,
  MAC_ONLY_FEATURES,
} from '../src/modules/frame-step-timecode-jump/index.mjs';

const FPS30 = Object.freeze({ num: 30, den: 1 });
const FPS24 = Object.freeze({ num: 24, den: 1 });
const FPS2997 = Object.freeze({ num: 30000, den: 1001 });
const FPS23976 = Object.freeze({ num: 24000, den: 1001 });

const rejectsCode = (fn, code) =>
  assert.throws(fn, (err) => err instanceof FrameStepTimecodeError && err.code === code);

test('fps normalization keeps rational project fps and rejects bad values', () => {
  assert.deepEqual(normalizeProjectFps(30), { num: 30, den: 1 });
  assert.deepEqual(normalizeProjectFps(29.97), { num: 2997, den: 100 });
  assert.deepEqual(normalizeProjectFps(23.976), { num: 2997, den: 125 });
  assert.deepEqual(normalizeProjectFps({ num: 30000, den: 1001 }), { num: 30000, den: 1001 });
  assert.deepEqual(normalizeProjectFps({ num: 60, den: 2 }), { num: 30, den: 1 });
  assert.ok(Object.isFrozen(normalizeProjectFps(30)));
  assert.ok(Math.abs(projectFpsToFloat(FPS2997) - 29.97002997002997) < 1e-12);
  assert.equal(projectNominalFps(FPS2997), 30);
  assert.equal(projectNominalFps(FPS23976), 24);
  assert.equal(projectNominalFps(60), 60);

  for (const bad of [0, -1, NaN, Infinity, '30', null, undefined, [], {}, { num: 0, den: 1 }, { num: 30, den: 0 }, { num: 1.5, den: 1 }]) {
    rejectsCode(() => normalizeProjectFps(bad), CODE.INVALID_FPS);
  }
});

test('frame boundary snapping uses project fps rational and supports floor/ceil/nearest', () => {
  assert.equal(snapFrameBoundary(10.4), 10);
  assert.equal(snapFrameBoundary(10.5), 11);
  assert.equal(snapFrameBoundary(10.9, 'floor'), 10);
  assert.equal(snapFrameBoundary(10.1, 'ceil'), 11);
  assert.equal(Object.is(snapFrameBoundary(-0.4), 0), true);
  rejectsCode(() => snapFrameBoundary(NaN), CODE.INVALID_FRAME);
  rejectsCode(() => snapFrameBoundary(1, 'nope'), CODE.INVALID_SNAP_MODE);

  const boundarySec = frameToSeconds(300, FPS2997);
  assert.ok(Math.abs(boundarySec - (300 * 1001) / 30000) < 1e-15);
  assert.equal(snapSecondsToFrame(boundarySec, FPS2997), 300);
  assert.equal(snapSecondsToFrame(10.5, FPS30), 315);
  assert.equal(snapSecondsToFrame(10.5, FPS30, { mode: 'floor' }), 315);
  assert.equal(snapSecondsToFrame(10.51, FPS30, { mode: 'floor' }), 315);
  assert.equal(snapSecondsToFrame(10.51, FPS30, { mode: 'ceil' }), 316);
  assert.equal(snapSecondsToFrame(100, FPS30, { durationFrames: 100 }), 100);
  assert.equal(snapSecondsToFrame(-5, FPS30, { durationFrames: 100 }), 0);
  rejectsCode(() => frameToSeconds(-1, FPS30), CODE.INVALID_FRAME);
  rejectsCode(() => frameToSeconds(1.5, FPS30), CODE.INVALID_FRAME);
  rejectsCode(() => snapSecondsToFrame(Infinity, FPS30), CODE.INVALID_FRAME);
});

test('clampFrameToRange snaps then clamps to timeline bounds', () => {
  assert.equal(clampFrameToRange(-0.2, 100), 0);
  assert.equal(clampFrameToRange(150, 100), 100);
  assert.equal(clampFrameToRange(42.6, 100), 43);
  assert.equal(clampFrameToRange(42.2, 100, { mode: 'floor' }), 42);
  rejectsCode(() => clampFrameToRange(1, -1), CODE.INVALID_DURATION);
  rejectsCode(() => clampFrameToRange(1, 1.5), CODE.INVALID_DURATION);
});

test('timecode formatting matches host NDF nominal-fps convention', () => {
  assert.equal(formatFrameTimecode(0, FPS30), '00:00:00:00');
  assert.equal(formatFrameTimecode(9015, FPS30), '00:05:00:15');
  assert.equal(formatFrameTimecode(240, FPS24), '00:00:10:00');
  assert.equal(formatFrameTimecode(300, FPS2997), '00:00:10:00');
  assert.equal(formatFrameTimecode(299, FPS2997), '00:00:09:29');
  assert.equal(formatFrameTimecode(60 * 60 * 60, 60), '01:00:00:00');
  rejectsCode(() => formatFrameTimecode(-1, FPS30), CODE.INVALID_FRAME);
  rejectsCode(() => formatFrameTimecode(1.5, FPS30), CODE.INVALID_FRAME);
});

test('timecode parsing round-trips and reports precise validation errors', () => {
  for (const [fps, frames] of [
    [FPS24, [0, 23, 24, 240, 86400]],
    [FPS30, [0, 29, 30, 9015]],
    [FPS2997, [0, 29, 30, 300, 1799]],
    [60, [0, 59, 60, 3600]],
  ]) {
    for (const frame of frames) {
      const tc = formatFrameTimecode(frame, fps);
      assert.equal(parseFrameTimecode(tc, fps), frame);
    }
  }
  assert.equal(parseFrameTimecode('  00:00:01:15  ', FPS30), 45);
  assert.equal(parseFrameTimecode('01:02:03:04', FPS24), (3723 * 24) + 4);

  rejectsCode(() => parseFrameTimecode('', FPS30), CODE.TIMECODE_EMPTY);
  rejectsCode(() => parseFrameTimecode('   ', FPS30), CODE.TIMECODE_EMPTY);
  rejectsCode(() => parseFrameTimecode('00:00:01', FPS30), CODE.TIMECODE_FORMAT);
  rejectsCode(() => parseFrameTimecode('0:00:01:00', FPS30), CODE.TIMECODE_FORMAT);
  rejectsCode(() => parseFrameTimecode('00:00:01:5', FPS30), CODE.TIMECODE_FORMAT);
  rejectsCode(() => parseFrameTimecode('abc', FPS30), CODE.TIMECODE_FORMAT);
  rejectsCode(() => parseFrameTimecode(123, FPS30), CODE.TIMECODE_FORMAT);
  rejectsCode(() => parseFrameTimecode('00:60:00:00', FPS30), CODE.TIMECODE_RANGE);
  rejectsCode(() => parseFrameTimecode('00:00:60:00', FPS30), CODE.TIMECODE_RANGE);
  rejectsCode(() => parseFrameTimecode('00:00:00:30', FPS30), CODE.TIMECODE_FRAME_RANGE);
  rejectsCode(() => parseFrameTimecode('00:00:00:24', FPS24), CODE.TIMECODE_FRAME_RANGE);

  const ok = tryParseFrameTimecode('00:00:10:00', FPS2997);
  assert.deepEqual(ok, { ok: true, frame: 300, timecode: '00:00:10:00' });
  const bad = tryParseFrameTimecode('00:00:00:30', FPS2997);
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, CODE.TIMECODE_FRAME_RANGE);
  assert.match(bad.error.message, /0\.\.29/);
});

test('createPlayheadState builds a frozen, snapped, clamped initial state', () => {
  const s = createPlayheadState({ fps: FPS2997, durationFrames: 500, frame: 42.6, isPlaying: true });
  assert.equal(s.version, FRAME_STEP_VERSION);
  assert.deepEqual(s.fps, { num: 30000, den: 1001 });
  assert.equal(s.frame, 43);
  assert.equal(s.isPlaying, true);
  assert.deepEqual(s.timecodeInput, { value: '00:00:01:13', error: null });
  assert.ok(Object.isFrozen(s));
  assert.ok(Object.isFrozen(s.fps));
  assert.ok(Object.isFrozen(s.timecodeInput));
  assert.equal(validatePlayheadState(s), s);

  const clamped = createPlayheadState({ fps: 30, durationFrames: 100, frame: 999 });
  assert.equal(clamped.frame, 100);
  const low = createPlayheadState({ fps: 30, durationFrames: 100, frame: -5 });
  assert.equal(low.frame, 0);
  const empty = createPlayheadState({ fps: 30, durationFrames: 0 });
  assert.equal(empty.frame, 0);

  rejectsCode(() => createPlayheadState({ fps: 30, durationFrames: -1 }), CODE.INVALID_DURATION);
  rejectsCode(() => createPlayheadState({ fps: 30, durationFrames: 10, isPlaying: 'yes' }), CODE.INVALID_STATE);
  rejectsCode(() => createPlayheadState({ fps: 0, durationFrames: 10 }), CODE.INVALID_FPS);
});

test('stepPlayheadFrames moves ±1 / ±10 frames, clamps at both edges, and stays immutable', () => {
  const base = createPlayheadState({ fps: 30, durationFrames: 25, frame: 5 });
  const right1 = stepPlayheadFrames(base, 'right', 1);
  assert.equal(right1.frame, 6);
  assert.equal(base.frame, 5);
  assert.ok(Object.isFrozen(right1));
  assert.equal(stepPlayheadFrames(base, 'left', 1).frame, 4);
  assert.equal(stepPlayheadFrames(base, 'right', 10).frame, 15);
  assert.equal(stepPlayheadFrames(base, 'left', 10).frame, 0);
  assert.equal(stepPlayheadFrames(base, 1, 10).frame, 15);
  assert.equal(stepPlayheadFrames(base, -1, 10).frame, 0);
  assert.equal(stepPlayheadFrames(base, 'next', 1).frame, 6);
  assert.equal(stepPlayheadFrames(base, 'prev', 1).frame, 4);
  assert.deepEqual([...FRAME_STEP_SIZES], [1, 10]);

  const atEnd = createPlayheadState({ fps: 30, durationFrames: 25, frame: 25 });
  assert.equal(stepPlayheadFrames(atEnd, 'right', 1).frame, 25);
  assert.equal(stepPlayheadFrames(atEnd, 'left', 10).frame, 15);
  assert.equal(stepPlayheadFrames(atEnd, 'right', 10).timecodeInput.value, '00:00:00:25');

  rejectsCode(() => stepPlayheadFrames(base, 'up', 1), CODE.INVALID_DIRECTION);
  rejectsCode(() => stepPlayheadFrames(base, 'right', 0), CODE.INVALID_STEP);
  rejectsCode(() => stepPlayheadFrames(base, 'right', -1), CODE.INVALID_STEP);
  rejectsCode(() => stepPlayheadFrames(base, 'right', 1.5), CODE.INVALID_STEP);
  rejectsCode(() => stepPlayheadFrames(base, 'right', NaN), CODE.INVALID_STEP);
});

test('arrow keys map to 1 frame and Shift+Arrow to 10 frames with modifier priority', () => {
  const base = createPlayheadState({ fps: 30, durationFrames: 500, frame: 100 });
  assert.equal(handleArrowKey(base, 'ArrowLeft').frame, 99);
  assert.equal(handleArrowKey(base, 'ArrowRight').frame, 101);
  assert.equal(handleArrowKey(base, 'ArrowLeft', { shiftKey: true }).frame, 90);
  assert.equal(handleArrowKey(base, 'ArrowRight', { shiftKey: true }).frame, 110);

  assert.equal(handleArrowKey(base, 'ArrowLeft', { metaKey: true }), base);
  assert.equal(handleArrowKey(base, 'ArrowLeft', { ctrlKey: true }), base);
  assert.equal(handleArrowKey(base, 'ArrowLeft', { altKey: true }), base);
  assert.equal(handleArrowKey(base, 'KeyA'), base);

  assert.deepEqual(resolveArrowAction('ArrowRight'), { direction: 'right', step: 1, label: '→' });
  assert.deepEqual(resolveArrowAction('ArrowRight', { shiftKey: true }), { direction: 'right', step: 10, label: '⇧→' });
  assert.equal(resolveArrowAction('ArrowUp'), null);

  const custom = createKeyBindingResolver({
    bindings: {
      back: { key: 'KeyH', shift: false, direction: 'left', step: 1 },
      forward: { key: 'KeyL', shift: false, direction: 'right', step: 10 },
    },
  });
  assert.deepEqual(custom('KeyH'), { direction: 'left', step: 1, label: '' });
  assert.deepEqual(custom('KeyL'), { direction: 'right', step: 10, label: '' });
  assert.equal(custom('ArrowRight'), null);
  const swapped = handleArrowKey(base, 'KeyL', {
    bindings: { f: { key: 'KeyL', shift: false, direction: 'right', step: 10 } },
  });
  assert.equal(swapped.frame, 110);
});

test('playing state pauses before frame step / seek / valid timecode jump', () => {
  const playing = createPlayheadState({ fps: 30, durationFrames: 300, frame: 50, isPlaying: true });
  const stepped = stepPlayheadFrames(playing, 'right', 1);
  assert.equal(stepped.frame, 51);
  assert.equal(stepped.isPlaying, false);
  assert.deepEqual(deriveTransportEffects(playing, stepped), [
    { type: 'pause' },
    { type: 'seek', fromFrame: 50, frame: 51 },
  ]);

  const sought = seekPlayheadFrame(playing, 120);
  assert.deepEqual([sought.frame, sought.isPlaying], [120, false]);
  const soughtSec = seekPlayheadSeconds(playing, 2);
  assert.deepEqual([soughtSec.frame, soughtSec.isPlaying], [60, false]);

  const jumped = jumpPlayheadToTimecode(playing, '00:00:05:00');
  assert.deepEqual([jumped.frame, jumped.isPlaying, jumped.timecodeInput.error], [150, false, null]);
  assert.deepEqual(deriveTransportEffects(playing, jumped), [
    { type: 'pause' },
    { type: 'seek', fromFrame: 50, frame: 150 },
  ]);

  assert.equal(togglePlayback(stepped).isPlaying, true);
  assert.equal(setPlayback(stepped, true).isPlaying, true);
  assert.equal(setPlayback(playing, false).isPlaying, false);
  rejectsCode(() => setPlayback(playing, 'yes'), CODE.INVALID_STATE);
});

test('seekPlayheadFrame/Seconds snap to frame boundaries and clamp to range', () => {
  const s = createPlayheadState({ fps: FPS2997, durationFrames: 500, frame: 0 });
  assert.equal(seekPlayheadFrame(s, 12.6).frame, 13);
  assert.equal(seekPlayheadFrame(s, 12.4, { mode: 'floor' }).frame, 12);
  assert.equal(seekPlayheadFrame(s, -10).frame, 0);
  assert.equal(seekPlayheadFrame(s, 9999).frame, 500);
  assert.equal(seekPlayheadSeconds(s, 1).frame, 30);
  assert.equal(seekPlayheadSeconds(s, 100).frame, 500);
  assert.equal(seekPlayheadSeconds(s, -3).frame, 0);
  assert.equal(seekPlayheadSeconds(s, frameToSeconds(123, FPS2997)).frame, 123);
  rejectsCode(() => seekPlayheadFrame(s, NaN), CODE.INVALID_FRAME);
  rejectsCode(() => seekPlayheadSeconds(s, Infinity), CODE.INVALID_FRAME);
});

test('valid timecode jump clamps out-of-range input and normalizes displayed value', () => {
  const s = createPlayheadState({ fps: 30, durationFrames: 100, frame: 0 });
  const jumped = jumpPlayheadToTimecode(s, '00:00:10:00');
  assert.equal(jumped.frame, 100);
  assert.equal(jumped.isPlaying, false);
  assert.deepEqual(jumped.timecodeInput, { value: '00:00:03:10', error: null });

  const exact = jumpPlayheadToTimecode(s, '00:00:02:15');
  assert.equal(exact.frame, 75);
  assert.equal(exact.timecodeInput.value, '00:00:02:15');
});

test('invalid timecode shows error, restores original value, and leaves frame/playback intact', () => {
  const base = createPlayheadState({ fps: 30, durationFrames: 300, frame: 42, isPlaying: true });
  const originalValue = formatFrameTimecode(42, FPS30);
  assert.equal(originalValue, '00:00:01:12');

  const typed = setTimecodeInput(base, 'not-a-timecode');
  assert.deepEqual([typed.frame, typed.isPlaying], [42, true]);
  assert.deepEqual(typed.timecodeInput, { value: 'not-a-timecode', error: null });

  const submitted = submitTimecodeInput(typed);
  assert.equal(submitted.frame, 42);
  assert.equal(submitted.isPlaying, true);
  assert.equal(submitted.timecodeInput.value, originalValue);
  assert.equal(submitted.timecodeInput.error.code, CODE.TIMECODE_FORMAT);
  assert.equal(submitted.timecodeInput.error.input, 'not-a-timecode');
  assert.ok(Object.isFrozen(submitted.timecodeInput.error));
  assert.deepEqual(deriveTransportEffects(typed, submitted), [
    { type: 'timecode-error', error: submitted.timecodeInput.error },
  ]);

  const badFrame = jumpPlayheadToTimecode(base, '00:00:00:30');
  assert.equal(badFrame.frame, 42);
  assert.equal(badFrame.timecodeInput.value, originalValue);
  assert.equal(badFrame.timecodeInput.error.code, CODE.TIMECODE_FRAME_RANGE);

  const fixed = jumpPlayheadToTimecode(submitted, '00:00:02:00');
  assert.equal(fixed.frame, 60);
  assert.equal(fixed.isPlaying, false);
  assert.deepEqual(fixed.timecodeInput, { value: '00:00:02:00', error: null });
  assert.deepEqual(deriveTransportEffects(submitted, fixed), [
    { type: 'pause' },
    { type: 'seek', fromFrame: 42, frame: 60 },
    { type: 'timecode-error-clear' },
  ]);

  rejectsCode(() => setTimecodeInput(base, 123), CODE.INVALID_INPUT);
});

test('state validation and serialization round-trip including error state', () => {
  const base = createPlayheadState({ fps: FPS2997, durationFrames: 500, frame: 30, isPlaying: true });
  const errState = submitTimecodeInput(setTimecodeInput(base, 'bad'));
  assert.equal(errState.timecodeInput.error.code, CODE.TIMECODE_FORMAT);

  const json = serializePlayheadState(errState);
  const restored = deserializePlayheadState(json);
  assert.deepEqual(restored, errState);
  assert.ok(Object.isFrozen(restored));
  assert.ok(Object.isFrozen(restored.timecodeInput.error));
  assert.equal(restored.frame, 30);
  assert.equal(restored.isPlaying, true);

  rejectsCode(() => deserializePlayheadState('{'), CODE.INVALID_SERIALIZATION);
  rejectsCode(() => deserializePlayheadState('null'), CODE.INVALID_SERIALIZATION);
  rejectsCode(() => deserializePlayheadState({}), CODE.INVALID_SERIALIZATION);
  rejectsCode(
    () => deserializePlayheadState(JSON.stringify({ ...base, frame: 999 })),
    CODE.INVALID_SERIALIZATION,
  );
  rejectsCode(
    () => deserializePlayheadState(JSON.stringify({ ...base, version: 2 })),
    CODE.INVALID_SERIALIZATION,
  );
  rejectsCode(() => validatePlayheadState({ ...base, frame: 1.5 }), CODE.INVALID_STATE);
  rejectsCode(() => validatePlayheadState({ ...base, timecodeInput: { value: 1, error: null } }), CODE.INVALID_STATE);
  rejectsCode(
    () => validatePlayheadState({ ...base, timecodeInput: { value: '', error: { code: 1, message: 'x' } } }),
    CODE.INVALID_STATE,
  );
});

test('platform boundary exposes mac baseline, mac-only list, and swappable profiles', () => {
  assert.equal(PLATFORM_DEV_BASELINE, 'macos');
  const mac = getPlatformProfile();
  assert.equal(mac.id, 'macos');
  assert.equal(mac.devBaseline, true);
  assert.equal(mac.pathSeparator, '/');
  assert.equal(mac.encoderOwner, 'host');
  assert.equal(PLATFORM_PROFILES.macos, mac);
  assert.equal(getPlatformProfile('fallback').id, 'fallback');
  assert.equal(getPlatformProfile(mac), mac);
  rejectsCode(() => getPlatformProfile('plan9'), CODE.INVALID_PLATFORM);

  assert.ok(Array.isArray(MAC_ONLY_FEATURES));
  assert.ok(listMacOnlyFeatures().length >= 3);
  assert.notEqual(listMacOnlyFeatures(), MAC_ONLY_FEATURES);
  assert.equal(PLATFORM_BOUNDARY.devBaseline, 'macos');
  assert.equal(PLATFORM_BOUNDARY.path.separator, '/');
  assert.equal(PLATFORM_BOUNDARY.encoder.owner, 'host');
  assert.equal(PLATFORM_BOUNDARY.shortcuts.replaceable, true);

  assert.deepEqual(resolveArrowAction('ArrowRight', { profile: 'fallback' }), {
    direction: 'right',
    step: 1,
    label: 'Right',
  });
  assert.deepEqual(resolveArrowAction('ArrowRight', { profile: 'fallback', shiftKey: true }), {
    direction: 'right',
    step: 10,
    label: 'Shift+Right',
  });
  rejectsCode(() => resolveArrowAction('ArrowRight', { bindings: 'bad' }), CODE.INVALID_BINDINGS);
  rejectsCode(() => resolveArrowAction('ArrowRight', { profile: 'nope' }), CODE.INVALID_PLATFORM);
});

test('barrel exports are complete, unique, and avoid host timelineMath name collisions', () => {
  const expected = [
    'FRAME_STEP_ERROR_CODES',
    'FrameStepTimecodeError',
    'isFrameStepTimecodeError',
    'normalizeProjectFps',
    'projectFpsToFloat',
    'projectNominalFps',
    'frameToSeconds',
    'snapFrameBoundary',
    'snapSecondsToFrame',
    'clampFrameToRange',
    'formatFrameTimecode',
    'parseFrameTimecode',
    'tryParseFrameTimecode',
    'PLATFORM_DEV_BASELINE',
    'MAC_ONLY_FEATURES',
    'PLATFORM_PROFILES',
    'PLATFORM_BOUNDARY',
    'getPlatformProfile',
    'listMacOnlyFeatures',
    'resolveArrowAction',
    'createKeyBindingResolver',
    'FRAME_STEP_VERSION',
    'FRAME_STEP_SIZES',
    'createPlayheadState',
    'validatePlayheadState',
    'setPlayback',
    'togglePlayback',
    'stepPlayheadFrames',
    'seekPlayheadFrame',
    'seekPlayheadSeconds',
    'jumpPlayheadToTimecode',
    'setTimecodeInput',
    'submitTimecodeInput',
    'handleArrowKey',
    'deriveTransportEffects',
    'serializePlayheadState',
    'deserializePlayheadState',
  ].sort();
  const actual = Object.keys(api).sort();
  assert.deepEqual(actual, expected);
  assert.equal(new Set(actual).size, actual.length);
  for (const hostName of ['formatTimecode', 'fpsToFloat', 'snapFrame']) {
    assert.equal(actual.includes(hostName), false, `${hostName} must not collide with host timelineMath`);
  }
});
