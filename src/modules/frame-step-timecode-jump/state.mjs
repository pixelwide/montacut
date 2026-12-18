// Pure playhead / frame-step / timecode-jump state model.
// Immutable: every transition returns a new deeply frozen state.

import { FRAME_STEP_ERROR_CODES as CODE, FrameStepTimecodeError } from './errors.mjs';
import {
  clampFrameToRange,
  normalizeProjectFps,
  snapFrameBoundary,
  snapSecondsToFrame,
} from './fps.mjs';
import { formatFrameTimecode, parseFrameTimecode } from './timecode.mjs';
import { resolveArrowAction } from './platform.mjs';

export const FRAME_STEP_VERSION = 1;
export const FRAME_STEP_SIZES = Object.freeze([1, 10]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function deepFreeze(value) {
  if (isObject(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    return Object.freeze(value);
  }
  if (Array.isArray(value)) {
    for (const child of value) deepFreeze(child);
    return Object.freeze(value);
  }
  return value;
}

function validateDurationFrames(durationFrames) {
  if (!Number.isSafeInteger(durationFrames) || durationFrames < 0) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_DURATION,
      `durationFrames must be an integer >= 0, got ${String(durationFrames)}`,
    );
  }
  return durationFrames;
}

function normalizeDirection(direction) {
  if (direction === 'left' || direction === 'prev' || direction === 'backward' || direction === -1) {
    return -1;
  }
  if (direction === 'right' || direction === 'next' || direction === 'forward' || direction === 1) {
    return 1;
  }
  throw new FrameStepTimecodeError(
    CODE.INVALID_DIRECTION,
    `direction must be left|right (or -1|+1), got ${String(direction)}`,
  );
}

function normalizeStep(step) {
  if (!Number.isSafeInteger(step) || step <= 0) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_STEP,
      `step must be a positive integer frame count (1 or 10 are UI presets), got ${String(step)}`,
    );
  }
  return step;
}

function validateTimecodeError(error) {
  if (error === null) return null;
  if (!isObject(error) || typeof error.code !== 'string' || typeof error.message !== 'string') {
    throw new FrameStepTimecodeError(
      CODE.INVALID_STATE,
      'timecodeInput.error must be null or { code, message, input? }',
    );
  }
  if (error.input !== undefined && typeof error.input !== 'string') {
    throw new FrameStepTimecodeError(
      CODE.INVALID_STATE,
      'timecodeInput.error.input must be a string when present',
    );
  }
  return {
    code: error.code,
    message: error.message,
    ...(error.input !== undefined ? { input: error.input } : {}),
  };
}

/** Validate a playhead state and return it (throws FrameStepTimecodeError on invalid shape). */
export function validatePlayheadState(state) {
  if (!isObject(state)) {
    throw new FrameStepTimecodeError(CODE.INVALID_STATE, 'state must be an object');
  }
  if (state.version !== FRAME_STEP_VERSION) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_STATE,
      `state.version must be ${FRAME_STEP_VERSION}`,
    );
  }
  normalizeProjectFps(state.fps);
  validateDurationFrames(state.durationFrames);
  if (!Number.isSafeInteger(state.frame) || state.frame < 0 || state.frame > state.durationFrames) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_STATE,
      `state.frame must be an integer in [0, ${state.durationFrames}], got ${String(state.frame)}`,
    );
  }
  if (typeof state.isPlaying !== 'boolean') {
    throw new FrameStepTimecodeError(CODE.INVALID_STATE, 'state.isPlaying must be a boolean');
  }
  if (!isObject(state.timecodeInput) || typeof state.timecodeInput.value !== 'string') {
    throw new FrameStepTimecodeError(
      CODE.INVALID_STATE,
      'state.timecodeInput must be { value: string, error: null | object }',
    );
  }
  validateTimecodeError(state.timecodeInput.error);
  return state;
}

function buildState({ fps, durationFrames, frame, isPlaying, timecodeInput }) {
  return deepFreeze({
    version: FRAME_STEP_VERSION,
    fps: { num: fps.num, den: fps.den },
    durationFrames,
    frame,
    isPlaying,
    timecodeInput: {
      value: timecodeInput.value,
      error: timecodeInput.error
        ? {
            code: timecodeInput.error.code,
            message: timecodeInput.error.message,
            ...(timecodeInput.error.input !== undefined ? { input: timecodeInput.error.input } : {}),
          }
        : null,
    },
  });
}

/** Create a frozen playhead state with the timecode input initialized from the current frame. */
export function createPlayheadState(options = {}) {
  const { fps, durationFrames, frame = 0, isPlaying = false } = options ?? {};
  const normalizedFps = normalizeProjectFps(fps);
  const max = validateDurationFrames(durationFrames);
  if (typeof isPlaying !== 'boolean') {
    throw new FrameStepTimecodeError(CODE.INVALID_STATE, 'isPlaying must be a boolean');
  }
  const nextFrame = clampFrameToRange(frame, max, { mode: 'nearest' });
  return buildState({
    fps: normalizedFps,
    durationFrames: max,
    frame: nextFrame,
    isPlaying,
    timecodeInput: { value: formatFrameTimecode(nextFrame, normalizedFps), error: null },
  });
}

function stateWithFrame(state, nextFrame, { isPlaying = state.isPlaying, error = null } = {}) {
  return buildState({
    fps: state.fps,
    durationFrames: state.durationFrames,
    frame: nextFrame,
    isPlaying,
    timecodeInput: {
      value: formatFrameTimecode(nextFrame, state.fps),
      error,
    },
  });
}

export function setPlayback(state, isPlaying) {
  validatePlayheadState(state);
  if (typeof isPlaying !== 'boolean') {
    throw new FrameStepTimecodeError(CODE.INVALID_STATE, 'isPlaying must be a boolean');
  }
  return buildState({ ...state, isPlaying, timecodeInput: state.timecodeInput });
}

export function togglePlayback(state) {
  validatePlayheadState(state);
  return setPlayback(state, !state.isPlaying);
}

/**
 * Step the playhead by `direction` × `step` frames.
 * If playback is active it pauses first, then moves; result clamps to [0, durationFrames].
 */
export function stepPlayheadFrames(state, direction, step = 1) {
  validatePlayheadState(state);
  const sign = normalizeDirection(direction);
  const amount = normalizeStep(step);
  const nextFrame = clampFrameToRange(state.frame + sign * amount, state.durationFrames);
  return stateWithFrame(state, nextFrame, { isPlaying: false, error: null });
}

/** Snap a raw frame coordinate to the frame boundary, clamp, and pause playback. */
export function seekPlayheadFrame(state, rawFrame, options = {}) {
  validatePlayheadState(state);
  const { mode = 'nearest' } = options ?? {};
  const nextFrame = clampFrameToRange(rawFrame, state.durationFrames, { mode });
  return stateWithFrame(state, nextFrame, { isPlaying: false, error: null });
}

/** Convert seconds using the project fps, snap to the frame boundary, clamp, and pause. */
export function seekPlayheadSeconds(state, seconds, options = {}) {
  validatePlayheadState(state);
  const { mode = 'nearest' } = options ?? {};
  const rawFrame = snapSecondsToFrame(seconds, state.fps, { mode });
  const nextFrame = Math.min(state.durationFrames, Math.max(0, rawFrame));
  return stateWithFrame(state, nextFrame, { isPlaying: false, error: null });
}

/**
 * Jump to a typed HH:MM:SS:FF timecode.
 * Valid input: pause playback, snap is inherent (integer frame), clamp out-of-range,
 * and normalize the input text to the clamped frame's timecode.
 * Invalid input: keep frame/playback untouched, restore the previous valid timecode
 * text, and expose the error in `state.timecodeInput.error`.
 */
export function jumpPlayheadToTimecode(state, text) {
  validatePlayheadState(state);
  let parsedFrame;
  try {
    parsedFrame = parseFrameTimecode(text, state.fps);
  } catch (error) {
    if (!(error instanceof FrameStepTimecodeError)) throw error;
    const originalValue = formatFrameTimecode(state.frame, state.fps);
    return buildState({
      fps: state.fps,
      durationFrames: state.durationFrames,
      frame: state.frame,
      isPlaying: state.isPlaying,
      timecodeInput: {
        value: originalValue,
        error: {
          code: error.code,
          message: error.message,
          input: typeof text === 'string' ? text : String(text),
        },
      },
    });
  }
  const nextFrame = clampFrameToRange(parsedFrame, state.durationFrames);
  return stateWithFrame(state, nextFrame, { isPlaying: false, error: null });
}

/** Update the editable timecode field without moving the playhead (clears prior error). */
export function setTimecodeInput(state, text) {
  validatePlayheadState(state);
  if (typeof text !== 'string') {
    throw new FrameStepTimecodeError(
      CODE.INVALID_INPUT,
      `timecode input must be a string, got ${typeof text}`,
    );
  }
  return buildState({
    ...state,
    timecodeInput: { value: text, error: null },
  });
}

/** Submit the current timecode input field value. */
export function submitTimecodeInput(state) {
  validatePlayheadState(state);
  return jumpPlayheadToTimecode(state, state.timecodeInput.value);
}

/** Handle ArrowLeft/ArrowRight keyboard events using the platform binding profile. */
export function handleArrowKey(state, key, options = {}) {
  validatePlayheadState(state);
  const action = resolveArrowAction(key, options);
  if (!action) return state;
  return stepPlayheadFrames(state, action.direction, action.step);
}

/** Derive host-side playback effects (pause before seek, error notifications) from two states. */
export function deriveTransportEffects(prev, next) {
  validatePlayheadState(prev);
  validatePlayheadState(next);
  const effects = [];
  if (prev.isPlaying && !next.isPlaying) effects.push({ type: 'pause' });
  if (next.frame !== prev.frame) {
    effects.push({ type: 'seek', fromFrame: prev.frame, frame: next.frame });
  }
  const prevError = prev.timecodeInput.error;
  const nextError = next.timecodeInput.error;
  if (nextError && (!prevError || prevError.code !== nextError.code || prevError.message !== nextError.message)) {
    effects.push({ type: 'timecode-error', error: nextError });
  } else if (!nextError && prevError) {
    effects.push({ type: 'timecode-error-clear' });
  }
  return deepFreeze(effects);
}

/** Serialize the full playhead state (including current input error) as JSON. */
export function serializePlayheadState(state) {
  validatePlayheadState(state);
  return JSON.stringify(state);
}

/** Deserialize and validate a playhead state JSON string. */
export function deserializePlayheadState(json) {
  if (typeof json !== 'string') {
    throw new FrameStepTimecodeError(CODE.INVALID_SERIALIZATION, 'serialized state must be a string');
  }
  let raw;
  try {
    raw = JSON.parse(json);
  } catch (error) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_SERIALIZATION,
      `invalid state JSON: ${error.message}`,
    );
  }
  try {
    validatePlayheadState(raw);
  } catch (error) {
    if (error instanceof FrameStepTimecodeError) {
      throw new FrameStepTimecodeError(
        CODE.INVALID_SERIALIZATION,
        `invalid serialized state: ${error.message}`,
      );
    }
    throw error;
  }
  const fps = normalizeProjectFps(raw.fps);
  const error = validateTimecodeError(raw.timecodeInput.error);
  return buildState({
    fps,
    durationFrames: raw.durationFrames,
    frame: snapFrameBoundary(raw.frame, 'nearest'),
    isPlaying: raw.isPlaying,
    timecodeInput: { value: raw.timecodeInput.value, error },
  });
}
