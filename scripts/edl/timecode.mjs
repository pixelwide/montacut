// Pure CMX3600 timecode conversion (non-drop and drop-frame).
//
// A timecode is HH:MM:SS:FF (non-drop) or HH:MM:SS;FF (drop-frame; a colon is also
// accepted on input for drop-frame files, which is common in real EDLs). Hours wrap
// at 24 (00:00:00:00 .. 23:59:59:FF). No media, DOM or Node-only APIs are used.

export class TimecodeError extends Error {
  constructor(message, code = 'TC_INVALID') {
    super(message);
    this.name = 'TimecodeError';
    this.code = code;
  }
}

const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;

/**
 * Resolve a numeric/rational fps into the nominal integer timecode base.
 * 23.976 -> 24, 29.97 -> 30, 59.94 -> 60. Fractional rates round to the
 * nearest nominal base, matching how NLEs label timecode.
 *
 * @param {number | { num: number, den: number }} fps
 * @returns {{ fpsValue: number, nominalFps: number, dropFrameAllowed: boolean }}
 */
export function resolveTimecodeRate(fps) {
  let fpsValue;
  if (typeof fps === 'number') {
    fpsValue = fps;
  } else if (fps && typeof fps === 'object' && typeof fps.num === 'number' && typeof fps.den === 'number') {
    if (!Number.isFinite(fps.num) || !Number.isFinite(fps.den) || fps.num <= 0 || fps.den <= 0) {
      throw new TimecodeError(`invalid fps rational ${fps.num}/${fps.den}`, 'TC_BAD_FPS');
    }
    fpsValue = fps.num / fps.den;
  } else {
    throw new TimecodeError('fps must be a positive number or { num, den }', 'TC_BAD_FPS');
  }
  if (!Number.isFinite(fpsValue) || fpsValue <= 0) {
    throw new TimecodeError(`invalid fps ${String(fps)}`, 'TC_BAD_FPS');
  }
  const nominalFps = Math.round(fpsValue);
  if (nominalFps < 1 || nominalFps > 99) {
    throw new TimecodeError(`unsupported nominal fps ${nominalFps}`, 'TC_BAD_FPS');
  }
  return {
    fpsValue,
    nominalFps,
    dropFrameAllowed: nominalFps === 30 || nominalFps === 60,
  };
}

/** Frames dropped at the start of each non-10th minute (2 at 29.97, 4 at 59.94). */
export function dropFramesPerMinute(nominalFps) {
  if (nominalFps === 30) return 2;
  if (nominalFps === 60) return 4;
  return 0;
}

/**
 * Number of frame indices in one 24-hour timecode day.
 *
 * @param {number | { num: number, den: number }} fps
 * @param {boolean} dropFrame
 */
export function framesPerDay(fps, dropFrame = false) {
  const { nominalFps, dropFrameAllowed } = resolveTimecodeRate(fps);
  if (dropFrame && !dropFrameAllowed) {
    throw new TimecodeError(
      `drop-frame timecode requires 29.97/30 or 59.94/60 fps (got nominal ${nominalFps})`,
      'TC_DROP_UNSUPPORTED'
    );
  }
  const nominalDay = HOURS_PER_DAY * 3600 * nominalFps;
  if (!dropFrame) return nominalDay;
  const dropFrames = dropFramesPerMinute(nominalFps);
  const totalMinutes = HOURS_PER_DAY * MINUTES_PER_HOUR;
  const droppedMinutes = totalMinutes - Math.floor(totalMinutes / 10);
  return nominalDay - dropFrames * droppedMinutes;
}

function checkDropFrameSupport(nominalFps, dropFrame) {
  if (dropFrame && !(nominalFps === 30 || nominalFps === 60)) {
    throw new TimecodeError(
      `drop-frame timecode requires 29.97/30 or 59.94/60 fps (got nominal ${nominalFps})`,
      'TC_DROP_UNSUPPORTED'
    );
  }
}

/**
 * Parse a timecode string into an absolute frame index (0-based).
 *
 * @param {string} text
 * @param {{ fps?: number | { num: number, den: number }, dropFrame?: boolean }} [options]
 * @returns {number}
 */
export function parseTimecode(text, options = {}) {
  const { fps = 30, dropFrame = false } = options;
  if (typeof text !== 'string') {
    throw new TimecodeError('timecode must be a string', 'TC_BAD_SYNTAX');
  }
  const match = /^(\d{2}):(\d{2}):(\d{2})([:;])(\d{2})$/.exec(text);
  if (!match) {
    throw new TimecodeError(`malformed timecode ${JSON.stringify(text)} (expected HH:MM:SS:FF)`, 'TC_BAD_SYNTAX');
  }
  const { nominalFps } = resolveTimecodeRate(fps);
  checkDropFrameSupport(nominalFps, dropFrame);

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const separator = match[4];
  const frames = Number(match[5]);

  if (separator === ';' && !dropFrame) {
    throw new TimecodeError(
      `drop-frame separator ';' used with non-drop timecode ${JSON.stringify(text)}`,
      'TC_SEPARATOR'
    );
  }
  if (hours >= HOURS_PER_DAY) {
    throw new TimecodeError(`hours out of range in ${JSON.stringify(text)}`, 'TC_RANGE');
  }
  if (minutes >= MINUTES_PER_HOUR) {
    throw new TimecodeError(`minutes out of range in ${JSON.stringify(text)}`, 'TC_RANGE');
  }
  if (seconds >= SECONDS_PER_MINUTE) {
    throw new TimecodeError(`seconds out of range in ${JSON.stringify(text)}`, 'TC_RANGE');
  }
  if (frames >= nominalFps) {
    throw new TimecodeError(
      `frame ${frames} out of range for ${nominalFps} fps in ${JSON.stringify(text)}`,
      'TC_RANGE'
    );
  }

  const totalMinutes = hours * MINUTES_PER_HOUR + minutes;
  let frameNumber = ((hours * 3600 + minutes * 60 + seconds) * nominalFps) + frames;
  if (dropFrame) {
    const dropFrames = dropFramesPerMinute(nominalFps);
    if (seconds === 0 && totalMinutes % 10 !== 0 && frames < dropFrames) {
      throw new TimecodeError(
        `dropped frame timecode ${JSON.stringify(text)} is not a valid label`,
        'TC_DROPPED'
      );
    }
    frameNumber -= dropFrames * (totalMinutes - Math.floor(totalMinutes / 10));
  }
  return frameNumber;
}

/**
 * Format an absolute frame index (0-based) as a timecode string.
 *
 * @param {number} frameIndex
 * @param {{ fps?: number | { num: number, den: number }, dropFrame?: boolean }} [options]
 * @returns {string}
 */
export function formatTimecode(frameIndex, options = {}) {
  const { fps = 30, dropFrame = false } = options;
  if (!Number.isInteger(frameIndex)) {
    throw new TimecodeError(`frame index must be an integer (got ${String(frameIndex)})`, 'TC_BAD_FRAMES');
  }
  if (frameIndex < 0) {
    throw new TimecodeError(`frame index must be >= 0 (got ${frameIndex})`, 'TC_BAD_FRAMES');
  }
  const { nominalFps } = resolveTimecodeRate(fps);
  checkDropFrameSupport(nominalFps, dropFrame);
  const dayFrames = framesPerDay(fps, dropFrame);
  if (frameIndex >= dayFrames) {
    throw new TimecodeError(
      `frame index ${frameIndex} is outside a 24-hour day (max ${dayFrames - 1})`,
      'TC_OVERFLOW'
    );
  }

  let nominalFrame = frameIndex;
  if (dropFrame) {
    const dropFrames = dropFramesPerMinute(nominalFps);
    const framesPerMinute = nominalFps * 60 - dropFrames;
    const framesPer10Minutes = nominalFps * 600 - dropFrames * 9;
    const tenMinuteBlocks = Math.floor(frameIndex / framesPer10Minutes);
    const remainder = frameIndex % framesPer10Minutes;
    if (remainder > dropFrames) {
      nominalFrame +=
        dropFrames * 9 * tenMinuteBlocks +
        dropFrames * Math.floor((remainder - dropFrames) / framesPerMinute);
    } else {
      nominalFrame += dropFrames * 9 * tenMinuteBlocks;
    }
  }

  const frames = nominalFrame % nominalFps;
  const totalSeconds = Math.floor(nominalFrame / nominalFps);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  if (hours >= HOURS_PER_DAY) {
    throw new TimecodeError(`frame index ${frameIndex} overflows 24-hour timecode`, 'TC_OVERFLOW');
  }
  const pad = (n) => String(n).padStart(2, '0');
  const separator = dropFrame ? ';' : ':';
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${separator}${pad(frames)}`;
}

/** Alias for parseTimecode. */
export const timecodeToFrames = parseTimecode;
/** Alias for formatTimecode. */
export const framesToTimecode = formatTimecode;

/** True when `text` is a valid timecode label for the given rate/mode. */
export function isValidTimecode(text, options = {}) {
  try {
    parseTimecode(text, options);
    return true;
  } catch (err) {
    if (err instanceof TimecodeError) return false;
    throw err;
  }
}
