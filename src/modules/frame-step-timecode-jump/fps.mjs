// Project-fps helpers: rational fps normalization and frame-boundary snapping.
// All frame positions are integer timeline frame indices; fps is kept rational
// ({ num, den }, matching the host JsonFps shape) so 29.97 / 23.976 do not drift.

import { FRAME_STEP_ERROR_CODES as CODE, FrameStepTimecodeError } from './errors.mjs';

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isPositiveSafeInt = (v) => Number.isSafeInteger(v) && v > 0;

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function makeRational(num, den) {
  if (!isPositiveSafeInt(num) || !isPositiveSafeInt(den)) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_FPS,
      `fps must be a positive rational number, got ${String(num)}/${String(den)}`,
    );
  }
  const g = gcd(num, den);
  return Object.freeze({ num: num / g, den: den / g });
}

function numberToRational(value) {
  if (!isFiniteNumber(value) || value <= 0) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_FPS,
      `fps must be a finite number > 0, got ${String(value)}`,
    );
  }
  if (Number.isInteger(value)) return makeRational(value, 1);

  const text = String(value);
  let num;
  let den;
  if (/e/i.test(text)) {
    const [mantissa, expText] = text.toLowerCase().split('e');
    const exp = Number(expText);
    const [intPart, fracPart = ''] = mantissa.split('.');
    num = Number(intPart + fracPart);
    den = 10 ** fracPart.length;
    if (exp > 0) num *= 10 ** exp;
    else den *= 10 ** -exp;
  } else {
    const [intPart, fracPart = ''] = text.split('.');
    num = Number(intPart + fracPart);
    den = 10 ** fracPart.length;
  }
  if (!Number.isSafeInteger(num) || !Number.isSafeInteger(den)) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_FPS,
      `fps is too precise to normalize safely: ${String(value)}`,
    );
  }
  return makeRational(num, den);
}

/** Normalize a project fps given as a positive number or `{ num, den }` rational. */
export function normalizeProjectFps(fps) {
  if (isFiniteNumber(fps)) return numberToRational(fps);
  if (fps && typeof fps === 'object' && !Array.isArray(fps)) {
    if (!isPositiveSafeInt(fps.num) || !isPositiveSafeInt(fps.den)) {
      throw new FrameStepTimecodeError(
        CODE.INVALID_FPS,
        'fps rational must have positive safe-integer num and den',
      );
    }
    return makeRational(fps.num, fps.den);
  }
  throw new FrameStepTimecodeError(
    CODE.INVALID_FPS,
    `fps must be a positive number or { num, den }, got ${String(fps)}`,
  );
}

/** Floating-point fps value (for display / host math only; frame math uses the rational). */
export function projectFpsToFloat(fps) {
  const normalized = normalizeProjectFps(fps);
  return normalized.num / normalized.den;
}

/** Nominal timecode fps, matching the host `formatTimecode` (Math.round of real fps). */
export function projectNominalFps(fps) {
  return Math.max(1, Math.round(projectFpsToFloat(fps)));
}

/** Snap an arbitrary frame coordinate to an integer frame boundary. */
export function snapFrameBoundary(rawFrame, mode = 'nearest') {
  if (!isFiniteNumber(rawFrame)) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_FRAME,
      `frame must be a finite number, got ${String(rawFrame)}`,
    );
  }
  let snapped;
  if (mode === 'nearest') snapped = Math.round(rawFrame);
  else if (mode === 'floor') snapped = Math.floor(rawFrame);
  else if (mode === 'ceil') snapped = Math.ceil(rawFrame);
  else {
    throw new FrameStepTimecodeError(
      CODE.INVALID_SNAP_MODE,
      `snap mode must be nearest|floor|ceil, got ${String(mode)}`,
    );
  }
  return snapped === 0 ? 0 : snapped;
}

function validateDuration(durationFrames) {
  if (!Number.isSafeInteger(durationFrames) || durationFrames < 0) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_DURATION,
      `durationFrames must be an integer >= 0, got ${String(durationFrames)}`,
    );
  }
  return durationFrames;
}

/** Convert an integer frame index to its exact boundary time in seconds. */
export function frameToSeconds(frame, fps) {
  if (!Number.isSafeInteger(frame) || frame < 0) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_FRAME,
      `frame must be an integer >= 0, got ${String(frame)}`,
    );
  }
  const { num, den } = normalizeProjectFps(fps);
  return (frame * den) / num;
}

/**
 * Convert seconds to a frame index snapped to the project fps frame boundary.
 * `options.durationFrames` optionally clamps the result to [0, durationFrames].
 */
export function snapSecondsToFrame(seconds, fps, options = {}) {
  if (!isFiniteNumber(seconds)) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_FRAME,
      `seconds must be a finite number, got ${String(seconds)}`,
    );
  }
  const { mode = 'nearest', durationFrames } = options ?? {};
  const { num, den } = normalizeProjectFps(fps);
  const rawFrame = (seconds * num) / den;
  const snapped = snapFrameBoundary(rawFrame, mode);
  if (durationFrames === undefined) return snapped;
  return Math.min(validateDuration(durationFrames), Math.max(0, snapped));
}

/** Snap to an integer frame boundary and clamp into [0, durationFrames]. */
export function clampFrameToRange(rawFrame, durationFrames, options = {}) {
  const { mode = 'nearest' } = options ?? {};
  const max = validateDuration(durationFrames);
  const snapped = snapFrameBoundary(rawFrame, mode);
  return Math.min(max, Math.max(0, snapped));
}
