// Non-drop-frame HH:MM:SS:FF timecode conversion using the project's nominal fps.
// Matches the host timelineMath formatTimecode convention (nominal fps = round(real fps)).

import { FRAME_STEP_ERROR_CODES as CODE, FrameStepTimecodeError } from './errors.mjs';
import { projectNominalFps } from './fps.mjs';

const TC_PATTERN = /^(\d{2,}):(\d{2}):(\d{2}):(\d{2,})$/;

const pad2 = (value) => String(value).padStart(2, '0');

/** Format an integer frame index as HH:MM:SS:FF. */
export function formatFrameTimecode(frame, fps) {
  if (!Number.isSafeInteger(frame) || frame < 0) {
    throw new FrameStepTimecodeError(
      CODE.INVALID_FRAME,
      `frame must be an integer >= 0, got ${String(frame)}`,
    );
  }
  const nominal = projectNominalFps(fps);
  const ff = frame % nominal;
  const totalSeconds = Math.floor(frame / nominal);
  const ss = totalSeconds % 60;
  const mm = Math.floor(totalSeconds / 60) % 60;
  const hh = Math.floor(totalSeconds / 3600);
  return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}:${pad2(ff)}`;
}

/** Parse HH:MM:SS:FF to an integer frame index; throws FrameStepTimecodeError on bad input. */
export function parseFrameTimecode(text, fps) {
  const nominal = projectNominalFps(fps);
  if (typeof text !== 'string') {
    throw new FrameStepTimecodeError(
      CODE.TIMECODE_FORMAT,
      `timecode must be a string, got ${typeof text}`,
    );
  }
  const trimmed = text.trim();
  if (trimmed === '') {
    throw new FrameStepTimecodeError(CODE.TIMECODE_EMPTY, 'timecode is empty');
  }
  const match = TC_PATTERN.exec(trimmed);
  if (!match) {
    throw new FrameStepTimecodeError(
      CODE.TIMECODE_FORMAT,
      `timecode must look like HH:MM:SS:FF, got "${trimmed}"`,
    );
  }
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const ss = Number(match[3]);
  const ff = Number(match[4]);
  if (mm > 59 || ss > 59) {
    throw new FrameStepTimecodeError(
      CODE.TIMECODE_RANGE,
      `timecode minutes/seconds must be 00..59, got "${trimmed}"`,
    );
  }
  if (ff >= nominal) {
    throw new FrameStepTimecodeError(
      CODE.TIMECODE_FRAME_RANGE,
      `frame field must be 0..${nominal - 1} at ${nominal}fps nominal, got ${ff}`,
    );
  }
  const totalFrames = (hh * 3600 + mm * 60 + ss) * nominal + ff;
  if (!Number.isSafeInteger(totalFrames)) {
    throw new FrameStepTimecodeError(
      CODE.TIMECODE_RANGE,
      `timecode is too large to represent safely: "${trimmed}"`,
    );
  }
  return totalFrames;
}

/** Non-throwing parser for UI submit handling: returns { ok, frame, timecode } or { ok, error }. */
export function tryParseFrameTimecode(text, fps) {
  try {
    const frame = parseFrameTimecode(text, fps);
    return { ok: true, frame, timecode: formatFrameTimecode(frame, fps) };
  } catch (error) {
    if (!(error instanceof FrameStepTimecodeError)) throw error;
    return {
      ok: false,
      error: Object.freeze({ code: error.code, message: error.message }),
    };
  }
}
