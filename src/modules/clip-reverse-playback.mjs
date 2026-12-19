// Pure (DOM-free) module for clip reverse playback decisions.
// Timeline math is frame-based so reverse toggling is deterministic and reversible.
// No platform-specific code (macOS/Windows/Linux agnostic).

export const REVERSE_PLAYBACK_AUDIO_MODES = Object.freeze(['mute', 'reverse']);
const AUDIO_MODES = new Set(REVERSE_PLAYBACK_AUDIO_MODES);
const SETTING_KEYS = new Set([
  'startMs',
  'endMs',
  'speed',
  'frameRate',
  'audio',
  'reversed',
  'timelineStartMs',
]);
const TOGGLE_OVERRIDE_KEYS = new Set(['audio', 'speed']);
const AUDIO_DECISION_KEYS = new Set(['reversed', 'audio', 'hasAudio']);
const STATE_VERSION = 1;

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function assertFiniteNumber(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

function assertPositive(name, value) {
  assertFiniteNumber(name, value);
  if (value <= 0) throw new RangeError(`${name} must be greater than 0`);
}

function assertNonNegative(name, value) {
  assertFiniteNumber(name, value);
  if (value < 0) throw new RangeError(`${name} must be 0 or greater`);
}

function rejectUnknownKeys(name, object, allowed) {
  for (const key of Object.keys(object)) {
    if (!allowed.has(key)) throw new TypeError(`${name} has unknown key: ${key}`);
  }
}

/** Validate and canonicalize reverse playback settings. */
export function normalizeReverseClipSettings(input) {
  if (!isPlainObject(input)) throw new TypeError('settings must be an object');
  rejectUnknownKeys('settings', input, SETTING_KEYS);
  assertNonNegative('startMs', input.startMs);
  assertFiniteNumber('endMs', input.endMs);
  if (input.endMs <= input.startMs) {
    throw new RangeError('endMs must be greater than startMs');
  }
  const speed = input.speed === undefined ? 1 : input.speed;
  const frameRate = input.frameRate === undefined ? 30 : input.frameRate;
  const audio = input.audio === undefined ? 'mute' : input.audio;
  const reversed = input.reversed === undefined ? false : input.reversed;
  const timelineStartMs = input.timelineStartMs === undefined ? 0 : input.timelineStartMs;
  assertPositive('speed', speed);
  assertPositive('frameRate', frameRate);
  assertNonNegative('timelineStartMs', timelineStartMs);
  if (!AUDIO_MODES.has(audio)) {
    throw new RangeError('audio must be "mute" or "reverse"');
  }
  if (typeof reversed !== 'boolean') {
    throw new TypeError('reversed must be a boolean');
  }
  return { startMs: input.startMs, endMs: input.endMs, speed, frameRate, audio, reversed, timelineStartMs };
}

function frameBounds(settings) {
  const startFrame = Math.round((settings.startMs * settings.frameRate) / 1000);
  const endFrame = Math.round((settings.endMs * settings.frameRate) / 1000);
  if (endFrame <= startFrame) {
    throw new RangeError('range must contain at least one frame');
  }
  return { startFrame, endFrame };
}

/**
 * Decide how a clip's audio behaves in reverse mode.
 * Reversed clips are excluded from sound-position alignment because their
 * audio timeline no longer matches the forward source positions.
 */
export function decideReverseAudio(input) {
  if (!isPlainObject(input)) throw new TypeError('audio decision input must be an object');
  rejectUnknownKeys('audio decision', input, AUDIO_DECISION_KEYS);
  const reversed = input.reversed === undefined ? false : input.reversed;
  const audio = input.audio === undefined ? 'mute' : input.audio;
  const hasAudio = input.hasAudio === undefined ? true : input.hasAudio;
  if (typeof reversed !== 'boolean') throw new TypeError('reversed must be a boolean');
  if (typeof hasAudio !== 'boolean') throw new TypeError('hasAudio must be a boolean');
  if (!AUDIO_MODES.has(audio)) {
    throw new RangeError('audio must be "mute" or "reverse"');
  }
  if (!reversed) {
    return {
      mode: 'original',
      gain: hasAudio ? 1 : 0,
      reversed: false,
      excludeFromSoundAlignment: false,
      reason: 'not-reversed',
    };
  }
  if (!hasAudio) {
    return {
      mode: 'mute',
      gain: 0,
      reversed: false,
      excludeFromSoundAlignment: true,
      reason: 'no-audio',
    };
  }
  if (audio === 'mute') {
    return {
      mode: 'mute',
      gain: 0,
      reversed: false,
      excludeFromSoundAlignment: true,
      reason: 'reverse-audio-muted',
    };
  }
  return {
    mode: 'reverse',
    gain: 1,
    reversed: true,
    excludeFromSoundAlignment: true,
    reason: 'reverse-audio-reversed',
  };
}

/** Build a frame-accurate plan for forward or reverse playback. */
export function buildReverseClipPlan(input) {
  const settings = normalizeReverseClipSettings(input);
  const { startFrame, endFrame } = frameBounds(settings);
  const sourceFrameCount = endFrame - startFrame;
  const outputFrameCount = Math.max(1, Math.ceil(sourceFrameCount / settings.speed));
  const durationMs = (outputFrameCount * 1000) / settings.frameRate;
  const audio = decideReverseAudio({
    reversed: settings.reversed,
    audio: settings.audio,
  });
  return {
    type: 'reverse-clip-plan',
    reversed: settings.reversed,
    sourceRange: { startMs: settings.startMs, endMs: settings.endMs },
    timelineStartMs: settings.timelineStartMs,
    frameRate: settings.frameRate,
    speed: settings.speed,
    startFrame,
    endFrame,
    sourceFrameCount,
    outputFrameCount,
    durationMs,
    audio,
    excludeFromSoundAlignment: audio.excludeFromSoundAlignment,
    // Icon-only UI contract: only a small reverse icon is shown when reversed.
    indicator: settings.reversed ? { icon: 'reverse', labelKey: 'clip.reverse' } : null,
  };
}

/**
 * Toggle reverse playback while preserving the original source range.
 * Applying this twice with no overrides restores the normalized input exactly.
 */
export function toggleReversePlayback(input, overrides) {
  const settings = normalizeReverseClipSettings(input);
  if (overrides !== undefined) {
    if (!isPlainObject(overrides)) throw new TypeError('overrides must be an object');
    rejectUnknownKeys('overrides', overrides, TOGGLE_OVERRIDE_KEYS);
  }
  return normalizeReverseClipSettings({
    ...settings,
    ...(overrides ?? {}),
    reversed: !settings.reversed,
  });
}

/** Map an absolute timeline position (ms) to the source frame and audio state. */
export function mapReverseTimelineToSource(plan, timelineMs) {
  if (!isPlainObject(plan) || plan.type !== 'reverse-clip-plan') {
    throw new TypeError('plan must be created by buildReverseClipPlan');
  }
  assertFiniteNumber('timelineMs', timelineMs);
  const localMs = timelineMs - plan.timelineStartMs;
  if (localMs < 0 || localMs >= plan.durationMs) {
    throw new RangeError(
      `timelineMs must be in [${plan.timelineStartMs}, ${plan.timelineStartMs + plan.durationMs})`,
    );
  }
  const rawOutputFrame = Math.floor((localMs * plan.frameRate) / 1000 + 1e-9);
  const outputFrame = Math.min(plan.outputFrameCount - 1, Math.max(0, rawOutputFrame));
  const offsetFrames = Math.floor(outputFrame * plan.speed + 1e-9);
  const sourceFrame = plan.reversed
    ? Math.max(plan.startFrame, plan.endFrame - 1 - offsetFrames)
    : Math.min(plan.endFrame - 1, plan.startFrame + offsetFrames);
  return {
    timelineMs,
    localMs,
    outputFrame,
    sourceFrame,
    sourceTimeMs: (sourceFrame * 1000) / plan.frameRate,
    direction: plan.reversed ? 'reverse' : 'forward',
    reversed: plan.reversed,
    audio: { ...plan.audio },
  };
}

/** One-call decision bundle for UI, AI API and recipes. */
export function evaluateReversePlayback(input) {
  const settings = normalizeReverseClipSettings(input);
  const plan = buildReverseClipPlan(settings);
  return {
    settings,
    plan,
    audio: plan.audio,
    excludeFromSoundAlignment: plan.excludeFromSoundAlignment,
    indicator: plan.indicator,
  };
}

/** Serialize validated reverse playback settings to a stable JSON string. */
export function serializeReversePlaybackState(input) {
  const settings = normalizeReverseClipSettings(input);
  return JSON.stringify({ version: STATE_VERSION, ...settings });
}

/** Parse and validate settings produced by serializeReversePlaybackState. */
export function deserializeReversePlaybackState(json) {
  if (typeof json !== 'string') throw new TypeError('serialized state must be a string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new SyntaxError(`invalid state JSON: ${error.message}`);
  }
  if (!isPlainObject(parsed)) throw new TypeError('serialized state must be a JSON object');
  if (parsed.version !== STATE_VERSION) {
    throw new RangeError(`unsupported state version: ${String(parsed.version)}`);
  }
  const { version, ...rest } = parsed;
  return normalizeReverseClipSettings(rest);
}
