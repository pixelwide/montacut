// Pure preview playback speed state model.
// Immutable: every transition returns a new deeply frozen state.
// Speed changes preserve the playhead position and report pitch-preserve status.
// Preview speed is preview-only and never feeds the render/export plan.

import { PREVIEW_SPEED_ERROR_CODES as CODE, PreviewSpeedError } from './errors.mjs';
import {
  PREVIEW_SPEED_DEFAULT,
  PREVIEW_SPEED_STEPS,
  normalizeSpeed,
  formatSpeedLabel,
  isDefaultPreviewSpeed,
  cycleSpeed,
} from './speeds.mjs';
import { getPlatformProfile, resolveSpeedShortcut, PLATFORM_DEV_BASELINE } from './platform.mjs';
import { PREVIEW_SPEED_RENDER_BOUNDARY } from './render-boundary.mjs';

export const PREVIEW_SPEED_SCHEMA_VERSION = 1;
export const PREVIEW_SPEED_STATE_VERSION = PREVIEW_SPEED_SCHEMA_VERSION;

const PITCH_LABEL_PRESERVED = '피치 유지';
const PITCH_LABEL_SHIFTED = '피치 변동';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function deepFreeze(value) {
  if (Array.isArray(value)) {
    for (const child of value) deepFreeze(child);
    return Object.freeze(value);
  }
  if (isObject(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    return Object.freeze(value);
  }
  return value;
}

function validateTimelineFrames(timelineFrames) {
  if (!Number.isSafeInteger(timelineFrames) || timelineFrames < 1) {
    throw new PreviewSpeedError(
      CODE.INVALID_TIMELINE,
      `timelineFrames must be an integer >= 1, got ${String(timelineFrames)}`,
    );
  }
  return timelineFrames;
}

function validateFps(fps) {
  if (typeof fps !== 'number' || !Number.isFinite(fps) || !(fps > 0)) {
    throw new PreviewSpeedError(CODE.INVALID_FPS, `fps must be a finite number > 0, got ${String(fps)}`);
  }
  return fps;
}

function validatePositionFrames(positionFrames, timelineFrames) {
  if (
    typeof positionFrames !== 'number' ||
    !Number.isFinite(positionFrames) ||
    positionFrames < 0 ||
    positionFrames > timelineFrames
  ) {
    throw new PreviewSpeedError(
      CODE.INVALID_POSITION,
      `positionFrames must be within [0, ${timelineFrames}], got ${String(positionFrames)}`,
    );
  }
  return positionFrames;
}

function validateBoolean(value, code, name) {
  if (typeof value !== 'boolean') {
    throw new PreviewSpeedError(code, `${name} must be a boolean, got ${String(value)}`);
  }
  return value;
}

export function validatePreviewSpeedState(state) {
  if (!isObject(state)) {
    throw new PreviewSpeedError(CODE.INVALID_STATE, 'state must be an object');
  }
  if (state.version !== PREVIEW_SPEED_SCHEMA_VERSION) {
    throw new PreviewSpeedError(
      CODE.UNSUPPORTED_VERSION,
      `unsupported preview speed state version: ${String(state.version)}`,
    );
  }
  normalizeSpeed(state.speed);
  validateTimelineFrames(state.timelineFrames);
  validateFps(state.fps);
  validatePositionFrames(state.positionFrames, state.timelineFrames);
  validateBoolean(state.isPlaying, CODE.INVALID_PLAYING_FLAG, 'isPlaying');
  validateBoolean(state.pitchPreserved, CODE.INVALID_PITCH_FLAG, 'pitchPreserved');
  return state;
}

function freezeState(state) {
  return deepFreeze({
    version: PREVIEW_SPEED_SCHEMA_VERSION,
    speed: state.speed,
    positionFrames: state.positionFrames,
    timelineFrames: state.timelineFrames,
    fps: state.fps,
    isPlaying: state.isPlaying,
    pitchPreserved: state.pitchPreserved,
  });
}

export function createPreviewSpeedState(options = {}) {
  if (!isObject(options)) {
    throw new PreviewSpeedError(CODE.INVALID_STATE, 'options must be an object');
  }
  const state = {
    version: PREVIEW_SPEED_SCHEMA_VERSION,
    speed: options.speed ?? PREVIEW_SPEED_DEFAULT,
    positionFrames: options.positionFrames ?? 0,
    timelineFrames: options.timelineFrames ?? 300,
    fps: options.fps ?? 30,
    isPlaying: options.isPlaying ?? false,
    pitchPreserved: options.pitchPreserved ?? true,
  };
  return freezeState(validatePreviewSpeedState(state));
}

function pitchLabelOf(pitchPreserved) {
  return pitchPreserved ? PITCH_LABEL_PRESERVED : PITCH_LABEL_SHIFTED;
}

export function setPreviewSpeed(state, speed) {
  validatePreviewSpeedState(state);
  const nextSpeed = normalizeSpeed(speed);
  return freezeState({ ...state, speed: nextSpeed });
}

export function cyclePreviewSpeed(state, direction) {
  validatePreviewSpeedState(state);
  return freezeState({ ...state, speed: cycleSpeed(state.speed, direction) });
}

function resolveTargetSpeed(currentSpeed, action) {
  if (typeof action === 'number') return normalizeSpeed(action);
  if (action === 'reset') return PREVIEW_SPEED_DEFAULT;
  if (action === 'up' || action === 'down' || action === 'next' || action === 'prev') {
    return cycleSpeed(currentSpeed, action);
  }
  throw new PreviewSpeedError(
    CODE.INVALID_DIRECTION,
    `speed action must be a speed, up|down|next|prev, or reset, got ${String(action)}`,
  );
}

// Change speed while keeping playhead position and pitch-preserve flag intact.
// Returns { state, change } where `change` is the UI-facing status payload.
export function changePreviewSpeed(state, action) {
  validatePreviewSpeedState(state);
  const targetSpeed = resolveTargetSpeed(state.speed, action);
  const next = freezeState({ ...state, speed: targetSpeed });
  const change = deepFreeze({
    fromSpeed: state.speed,
    toSpeed: targetSpeed,
    changed: targetSpeed !== state.speed,
    speedLabel: formatSpeedLabel(targetSpeed),
    positionFrames: next.positionFrames,
    positionSeconds: next.positionFrames / next.fps,
    positionPreserved: next.positionFrames === state.positionFrames,
    pitchPreserved: next.pitchPreserved,
    pitchLabel: pitchLabelOf(next.pitchPreserved),
    previewOnly: true,
    affectsRenderOutput: PREVIEW_SPEED_RENDER_BOUNDARY.affectsRenderOutput,
  });
  return { state: next, change };
}

export function setPreviewPitchPreserved(state, pitchPreserved) {
  validatePreviewSpeedState(state);
  validateBoolean(pitchPreserved, CODE.INVALID_PITCH_FLAG, 'pitchPreserved');
  return freezeState({ ...state, pitchPreserved });
}

export function setPreviewPlaying(state, isPlaying) {
  validatePreviewSpeedState(state);
  validateBoolean(isPlaying, CODE.INVALID_PLAYING_FLAG, 'isPlaying');
  return freezeState({ ...state, isPlaying });
}

export function seekPreviewPosition(state, positionFrames) {
  validatePreviewSpeedState(state);
  if (typeof positionFrames !== 'number' || !Number.isFinite(positionFrames)) {
    throw new PreviewSpeedError(
      CODE.INVALID_POSITION,
      `positionFrames must be a finite number, got ${String(positionFrames)}`,
    );
  }
  const clamped = Math.min(Math.max(positionFrames, 0), state.timelineFrames);
  return freezeState({ ...state, positionFrames: clamped });
}

// Shortcut handling delegates key mapping to the platform boundary. Host
// modifiers (⌘/Ctrl/Alt) return matched:false so existing host shortcuts win.
export function handlePreviewSpeedShortcut(state, event, options = {}) {
  validatePreviewSpeedState(state);
  const resolved = resolveSpeedShortcut(event, options);
  if (!resolved.action) {
    return Object.freeze({ matched: false, action: null, state, change: null, binding: null });
  }
  const action = resolved.action === 'speedDown'
    ? 'down'
    : resolved.action === 'speedUp'
      ? 'up'
      : 'reset';
  const result = changePreviewSpeed(state, action);
  return Object.freeze({
    matched: true,
    action: resolved.action,
    state: result.state,
    change: result.change,
    binding: resolved.binding,
  });
}

export function getPreviewSpeedUiModel(state, options = {}) {
  validatePreviewSpeedState(state);
  const profile = getPlatformProfile(options.platform ?? PLATFORM_DEV_BASELINE);
  const positionSeconds = state.positionFrames / state.fps;
  return deepFreeze({
    speed: state.speed,
    speedLabel: formatSpeedLabel(state.speed),
    isDefaultSpeed: isDefaultPreviewSpeed(state.speed),
    positionFrames: state.positionFrames,
    positionSeconds,
    isPlaying: state.isPlaying,
    pitchPreserved: state.pitchPreserved,
    pitchLabel: pitchLabelOf(state.pitchPreserved),
    previewOnly: true,
    affectsRenderOutput: PREVIEW_SPEED_RENDER_BOUNDARY.affectsRenderOutput,
    renderNote: PREVIEW_SPEED_RENDER_BOUNDARY.note,
    platformProfile: profile.id,
    shortcuts: Object.freeze({
      speedDown: profile.bindings.speedDown.label,
      speedUp: profile.bindings.speedUp.label,
      speedReset: profile.bindings.speedReset.label,
    }),
    speedSteps: PREVIEW_SPEED_STEPS,
  });
}

export function serializePreviewSpeedState(state) {
  validatePreviewSpeedState(state);
  return JSON.stringify({
    version: PREVIEW_SPEED_SCHEMA_VERSION,
    speed: state.speed,
    positionFrames: state.positionFrames,
    timelineFrames: state.timelineFrames,
    fps: state.fps,
    isPlaying: state.isPlaying,
    pitchPreserved: state.pitchPreserved,
  });
}

export function deserializePreviewSpeedState(input) {
  let obj = input;
  if (typeof input === 'string') {
    try {
      obj = JSON.parse(input);
    } catch {
      throw new PreviewSpeedError(CODE.INVALID_SERIALIZATION, 'invalid JSON for preview speed state');
    }
  }
  if (!isObject(obj)) {
    throw new PreviewSpeedError(CODE.INVALID_SERIALIZATION, 'serialized preview speed state must be an object');
  }
  if (obj.version !== PREVIEW_SPEED_SCHEMA_VERSION) {
    throw new PreviewSpeedError(
      CODE.UNSUPPORTED_VERSION,
      `unsupported preview speed state version: ${String(obj.version)}`,
    );
  }
  const state = {
    version: obj.version,
    speed: obj.speed,
    positionFrames: obj.positionFrames,
    timelineFrames: obj.timelineFrames,
    fps: obj.fps,
    isPlaying: obj.isPlaying,
    pitchPreserved: obj.pitchPreserved,
  };
  return freezeState(validatePreviewSpeedState(state));
}
