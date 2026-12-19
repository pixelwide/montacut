// MontaCut audio sync offset nudge: pure, DOM-free state module.
// No DOM, no I/O, no platform APIs. All offsets are in milliseconds (ms).
//
// Model:
//   state = { version, offsetMs, fps, stepMs }
//   clip  = { id, offsetMs, ...extra }  (inputs are never mutated)
// All returned state/result objects are frozen.

export const AUDIO_SYNC_OFFSET_NUDGE_VERSION = 1;
export const OFFSET_MIN_MS = -2000;
export const OFFSET_MAX_MS = 2000;
export const OFFSET_STEPS = Object.freeze([1, 5, 10, 50]);
export const DEFAULT_STEP_MS = 10;
export const SUPPORTED_FPS = Object.freeze([24, 25, 30, 60]);
export const BATCH_MODES = Object.freeze({
  RELATIVE: "relative",
  ABSOLUTE: "absolute",
});

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function requireFiniteNumber(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number`);
  }
  return value;
}

// Rounding policy: half away from zero, symmetric for negative values.
function roundHalfAwayFromZero(value) {
  requireFiniteNumber(value, "value");
  const sign = value < 0 ? -1 : 1;
  const rounded = sign * Math.floor(Math.abs(value) + 0.5);
  return rounded === 0 ? 0 : rounded;
}

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  const rounded = roundHalfAwayFromZero(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

const roundMs = (ms) => roundTo(ms, 3);

export function validateFps(fps) {
  requireFiniteNumber(fps, "fps");
  if (!SUPPORTED_FPS.includes(fps)) {
    throw new RangeError(`fps must be one of ${SUPPORTED_FPS.join(", ")}`);
  }
  return fps;
}

export function validateStepMs(stepMs) {
  requireFiniteNumber(stepMs, "stepMs");
  if (!OFFSET_STEPS.includes(stepMs)) {
    throw new RangeError(`stepMs must be one of ${OFFSET_STEPS.join(", ")}`);
  }
  return stepMs;
}

function validateDirection(direction) {
  if (typeof direction !== "number" || !Number.isFinite(direction)) {
    throw new TypeError("direction must be 1 or -1");
  }
  if (direction !== 1 && direction !== -1) {
    throw new RangeError("direction must be 1 or -1");
  }
  return direction;
}

function clampToRange(ms, minMs, maxMs) {
  return roundMs(Math.min(maxMs, Math.max(minMs, ms)));
}

export function clampOffsetMs(ms) {
  requireFiniteNumber(ms, "offsetMs");
  return clampToRange(ms, OFFSET_MIN_MS, OFFSET_MAX_MS);
}

// --- Frame conversion (24/25/30/60 fps only) -------------------------------

// ms -> frames: round half away from zero.
export function msToFrames(ms, fps) {
  requireFiniteNumber(ms, "ms");
  validateFps(fps);
  return roundHalfAwayFromZero((ms * fps) / 1000);
}

// frames -> ms: round half away from zero to 3 decimal places.
export function framesToMs(frames, fps) {
  requireFiniteNumber(frames, "frames");
  validateFps(fps);
  return roundTo((frames * 1000) / fps, 3);
}

// Snap an offset to the nearest frame boundary, then clamp to ±2000ms.
export function snapOffsetToFrame(ms, fps) {
  requireFiniteNumber(ms, "ms");
  validateFps(fps);
  const frames = msToFrames(ms, fps);
  return clampOffsetMs(framesToMs(frames, fps));
}

// --- State model -----------------------------------------------------------

function makeState({ offsetMs, fps, stepMs }) {
  return Object.freeze({
    version: AUDIO_SYNC_OFFSET_NUDGE_VERSION,
    offsetMs,
    fps,
    stepMs,
  });
}

export function createOffsetNudgeState(config = {}) {
  if (!isPlainObject(config)) throw new TypeError("config must be an object");
  const offsetMs = clampOffsetMs(
    config.offsetMs === undefined ? 0 : requireFiniteNumber(config.offsetMs, "offsetMs"),
  );
  let fps = null;
  if (config.fps !== undefined && config.fps !== null) {
    fps = validateFps(config.fps);
  }
  const stepMs =
    config.stepMs === undefined ? DEFAULT_STEP_MS : validateStepMs(config.stepMs);
  return makeState({ offsetMs, fps, stepMs });
}

function normalizeState(state) {
  if (!isPlainObject(state)) throw new TypeError("state must be an object");
  if (state.version !== undefined && state.version !== AUDIO_SYNC_OFFSET_NUDGE_VERSION) {
    throw new RangeError(`unsupported state version: ${state.version}`);
  }
  requireFiniteNumber(state.offsetMs, "state.offsetMs");
  let fps = null;
  if (state.fps !== undefined && state.fps !== null) fps = validateFps(state.fps);
  const stepMs =
    state.stepMs === undefined ? DEFAULT_STEP_MS : validateStepMs(state.stepMs);
  return makeState({
    offsetMs: clampOffsetMs(state.offsetMs),
    fps,
    stepMs,
  });
}

export function nudgeOffset(state, stepMs, direction = 1) {
  const base = normalizeState(state);
  validateStepMs(stepMs);
  validateDirection(direction);
  return makeState({
    ...base,
    offsetMs: clampOffsetMs(base.offsetMs + stepMs * direction),
  });
}

export function setOffset(state, offsetMs) {
  const base = normalizeState(state);
  requireFiniteNumber(offsetMs, "offsetMs");
  return makeState({ ...base, offsetMs: clampOffsetMs(offsetMs) });
}

export function resetOffset(state) {
  const base = normalizeState(state);
  return makeState({ ...base, offsetMs: 0 });
}

export function setStep(state, stepMs) {
  const base = normalizeState(state);
  validateStepMs(stepMs);
  return makeState({ ...base, stepMs });
}

export function setFps(state, fps) {
  const base = normalizeState(state);
  validateFps(fps);
  return makeState({ ...base, fps });
}

export function formatOffsetMs(offsetMs) {
  requireFiniteNumber(offsetMs, "offsetMs");
  const ms = roundMs(offsetMs);
  if (ms === 0) return "0 ms";
  return `${ms > 0 ? "+" : ""}${ms} ms`;
}

// View model for the icon-first -/+ offset UI.
export function getNudgeView(state) {
  const base = normalizeState(state);
  return Object.freeze({
    offsetMs: base.offsetMs,
    label: formatOffsetMs(base.offsetMs),
    stepMs: base.stepMs,
    fps: base.fps,
    frames: base.fps === null ? null : msToFrames(base.offsetMs, base.fps),
    canIncrease: base.offsetMs < OFFSET_MAX_MS,
    canDecrease: base.offsetMs > OFFSET_MIN_MS,
  });
}

// --- Batch apply to selected clips -----------------------------------------

function validateClipId(id, index) {
  if (typeof id === "string" && id.length > 0) return id;
  if (typeof id === "number" && Number.isFinite(id)) return id;
  throw new TypeError(`clips[${index}].id must be a non-empty string or finite number`);
}

// Apply one offset to all selected clips.
// mode "relative": requested = clip.offsetMs + offsetMs
// mode "absolute": requested = offsetMs
// Clips whose requested value falls outside [minMs, maxMs] are clamped and
// listed in `outOfRange`.
export function applyBatchOffset(clips, offsetMs, options = {}) {
  if (!Array.isArray(clips)) throw new TypeError("clips must be an array");
  requireFiniteNumber(offsetMs, "offsetMs");
  if (!isPlainObject(options)) throw new TypeError("options must be an object");
  const mode = options.mode === undefined ? BATCH_MODES.RELATIVE : options.mode;
  if (mode !== BATCH_MODES.RELATIVE && mode !== BATCH_MODES.ABSOLUTE) {
    throw new RangeError(`mode must be "${BATCH_MODES.RELATIVE}" or "${BATCH_MODES.ABSOLUTE}"`);
  }
  const minMs =
    options.minMs === undefined
      ? OFFSET_MIN_MS
      : requireFiniteNumber(options.minMs, "minMs");
  const maxMs =
    options.maxMs === undefined
      ? OFFSET_MAX_MS
      : requireFiniteNumber(options.maxMs, "maxMs");
  if (minMs > maxMs) throw new RangeError("minMs must be <= maxMs");

  const updatedClips = [];
  const outOfRange = [];
  let changedCount = 0;
  const appliedMs = roundMs(offsetMs);

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    if (!isPlainObject(clip)) throw new TypeError(`clips[${i}] must be an object`);
    const id = validateClipId(clip.id, i);
    const previousMs =
      clip.offsetMs === undefined
        ? 0
        : requireFiniteNumber(clip.offsetMs, `clips[${i}].offsetMs`);
    const requestedRaw =
      mode === BATCH_MODES.RELATIVE ? previousMs + appliedMs : appliedMs;
    const requestedMs = roundMs(requestedRaw);
    const clampedMs = clampToRange(requestedMs, minMs, maxMs);
    const exceeded = requestedMs < minMs || requestedMs > maxMs;
    if (exceeded) {
      outOfRange.push(Object.freeze({ id, requestedMs, clampedMs }));
    }
    if (clampedMs !== previousMs) changedCount += 1;
    updatedClips.push(Object.freeze({ ...clip, offsetMs: clampedMs }));
  }

  return Object.freeze({
    mode,
    appliedMs,
    clips: Object.freeze(updatedClips),
    outOfRange: Object.freeze(outOfRange),
    changedCount,
  });
}

export function nudgeBatchOffset(clips, stepMs, direction = 1, options = {}) {
  validateStepMs(stepMs);
  validateDirection(direction);
  if (!isPlainObject(options)) throw new TypeError("options must be an object");
  const mode = options.mode === undefined ? BATCH_MODES.RELATIVE : options.mode;
  if (mode === BATCH_MODES.ABSOLUTE) {
    throw new RangeError("nudgeBatchOffset requires relative mode");
  }
  return applyBatchOffset(clips, stepMs * direction, { ...options, mode });
}

// --- AI / API commands and recipes -----------------------------------------

export function executeOffsetNudgeCommand(state, command) {
  const base = normalizeState(state);
  if (!isPlainObject(command)) throw new TypeError("command must be an object");
  if (typeof command.type !== "string") throw new TypeError("command.type must be a string");
  switch (command.type) {
    case "nudge":
      return nudgeOffset(base, command.stepMs, command.direction === undefined ? 1 : command.direction);
    case "set":
      return setOffset(base, command.offsetMs);
    case "reset":
      return resetOffset(base);
    case "setStep":
      return setStep(base, command.stepMs);
    case "setFps":
      return setFps(base, command.fps);
    default:
      throw new RangeError(`unknown command type: ${command.type}`);
  }
}

function parseRecipeObject(recipe, label) {
  let parsed = recipe;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      throw new RangeError(`invalid ${label} JSON`);
    }
  }
  if (!isPlainObject(parsed)) throw new TypeError(`${label} must be an object`);
  if (
    parsed.version !== undefined &&
    parsed.version !== AUDIO_SYNC_OFFSET_NUDGE_VERSION
  ) {
    throw new RangeError(`unsupported ${label} version: ${parsed.version}`);
  }
  if (!Array.isArray(parsed.steps)) throw new TypeError(`${label}.steps must be an array`);
  return parsed;
}

export function runOffsetNudgeRecipe(state, recipe) {
  const parsed = parseRecipeObject(recipe, "recipe");
  let next = normalizeState(state);
  for (let i = 0; i < parsed.steps.length; i++) {
    const step = parsed.steps[i];
    if (!isPlainObject(step)) throw new TypeError(`recipe.steps[${i}] must be an object`);
    next = executeOffsetNudgeCommand(next, step);
  }
  return next;
}

export function executeBatchOffsetCommand(clips, command) {
  if (!isPlainObject(command)) throw new TypeError("command must be an object");
  if (typeof command.type !== "string") throw new TypeError("command.type must be a string");
  const bounds = {};
  if (command.minMs !== undefined) bounds.minMs = command.minMs;
  if (command.maxMs !== undefined) bounds.maxMs = command.maxMs;
  switch (command.type) {
    case "apply":
      return applyBatchOffset(clips, command.offsetMs, {
        ...bounds,
        mode: command.mode === undefined ? BATCH_MODES.RELATIVE : command.mode,
      });
    case "nudge": {
      validateStepMs(command.stepMs);
      validateDirection(command.direction === undefined ? 1 : command.direction);
      const mode = command.mode === undefined ? BATCH_MODES.RELATIVE : command.mode;
      if (mode === BATCH_MODES.ABSOLUTE) {
        throw new RangeError("batch nudge requires relative mode");
      }
      return applyBatchOffset(clips, command.stepMs * (command.direction ?? 1), {
        ...bounds,
        mode,
      });
    }
    case "reset":
      return applyBatchOffset(clips, 0, { ...bounds, mode: BATCH_MODES.ABSOLUTE });
    default:
      throw new RangeError(`unknown batch command type: ${command.type}`);
  }
}

export function runBatchOffsetRecipe(clips, recipe) {
  if (!Array.isArray(clips)) throw new TypeError("clips must be an array");
  const parsed = parseRecipeObject(recipe, "recipe");
  let currentClips = clips;
  const results = [];
  const outOfRange = [];
  for (let i = 0; i < parsed.steps.length; i++) {
    const step = parsed.steps[i];
    if (!isPlainObject(step)) throw new TypeError(`recipe.steps[${i}] must be an object`);
    const result = executeBatchOffsetCommand(currentClips, step);
    results.push(result);
    outOfRange.push(...result.outOfRange);
    currentClips = result.clips;
  }
  return Object.freeze({
    clips: Object.freeze([...currentClips]),
    results: Object.freeze(results),
    outOfRange: Object.freeze(outOfRange),
  });
}

// --- Project save serialization / restore ----------------------------------

export function serializeOffsetNudgeState(state) {
  const base = normalizeState(state);
  return JSON.stringify({
    version: base.version,
    offsetMs: base.offsetMs,
    fps: base.fps,
    stepMs: base.stepMs,
  });
}

export function deserializeOffsetNudgeState(input) {
  let data = input;
  if (typeof input === "string") {
    try {
      data = JSON.parse(input);
    } catch {
      throw new RangeError("invalid state JSON");
    }
  }
  if (!isPlainObject(data)) throw new TypeError("state data must be an object");
  if (data.version !== AUDIO_SYNC_OFFSET_NUDGE_VERSION) {
    throw new RangeError(`unsupported state version: ${data.version}`);
  }
  if (data.offsetMs === null || data.offsetMs === undefined) {
    throw new TypeError("state.offsetMs must be a finite number");
  }
  requireFiniteNumber(data.offsetMs, "state.offsetMs");
  let fps = null;
  if (data.fps !== undefined && data.fps !== null) fps = validateFps(data.fps);
  const stepMs =
    data.stepMs === undefined ? DEFAULT_STEP_MS : validateStepMs(data.stepMs);
  return createOffsetNudgeState({ offsetMs: data.offsetMs, fps, stepMs });
}
