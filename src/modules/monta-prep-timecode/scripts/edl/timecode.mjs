// SMPTE timecode conversion (non-drop and drop-frame).
//
// This module extends the existing Montacut EDL `scripts/edl/timecode.mjs`.
// It keeps the existing EDL API intact:
//   parseTimecode(text, { fps, dropFrame })
//   formatTimecode(frameIndex, { fps, dropFrame })
//   framesPerDay(fps, dropFrame) / dropFramesPerMinute(nominalFps)
// and adds the timecode-check API from the cb-montatimecode prototype:
//   validateTimecode(input, fps, { dropFrame })
//   parseTimecode(input, fps, { dropFrame })
//   framesToTimecode(frameNumber, fps, { dropFrame })
//   frameToSeconds / secondsToFrame / framesToDurationMs / timecodeToSeconds
//
// A timecode is HH:MM:SS:FF (non-drop) or HH:MM:SS;FF (drop-frame).
// The EDL API also accepts ':' for drop-frame input (common in real EDLs);
// the prototype API requires the ';' separator for drop-frame labels.

import { normalizeFps, dropFramesPerMinute } from './fps.mjs';
export { dropFramesPerMinute };

export class TimecodeError extends Error {
  /**
   * Supports both constructor styles used by the two APIs:
   *   new TimecodeError(message, code)              // existing EDL API
   *   new TimecodeError(code, message, details)     // prototype API
   */
  constructor(messageOrCode, codeOrMessage = 'TC_INVALID', details = {}) {
    let message;
    let code;
    if (
      typeof codeOrMessage === 'string' &&
      !codeOrMessage.startsWith('TC_') &&
      /^[A-Z][A-Z0-9_]*$/.test(String(messageOrCode))
    ) {
      code = String(messageOrCode);
      message = codeOrMessage;
    } else {
      message = String(messageOrCode);
      code = codeOrMessage === undefined ? 'TC_INVALID' : String(codeOrMessage);
    }
    super(message);
    this.name = 'TimecodeError';
    this.code = code;
    this.details = details;
  }
}

const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;

const TIMECODE_PATTERN = /^(\d{2}):(\d{2}):(\d{2})([:;])(\d{2})$/;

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

function checkDropFrameSupport(nominalFps, dropFrame) {
  if (dropFrame && !(nominalFps === 30 || nominalFps === 60)) {
    throw new TimecodeError(
      `drop-frame timecode requires 29.97/30 or 59.94/60 fps (got nominal ${nominalFps})`,
      'TC_DROP_UNSUPPORTED'
    );
  }
}

/**
 * Number of frame indices in one 24-hour timecode day.
 * Accepts both the EDL signature (fps, boolean dropFrame) and the prototype
 * signature (fps, { dropFrame }).
 *
 * @param {number | string | object} fps
 * @param {boolean | { dropFrame?: boolean }} [options]
 */
export function framesPerDay(fps, options) {
  if (typeof options === 'boolean') {
    const { nominalFps, dropFrameAllowed } = resolveTimecodeRate(fps);
    if (options && !dropFrameAllowed) {
      throw new TimecodeError(
        `drop-frame timecode requires 29.97/30 or 59.94/60 fps (got nominal ${nominalFps})`,
        'TC_DROP_UNSUPPORTED'
      );
    }
    const nominalDay = HOURS_PER_DAY * 3600 * nominalFps;
    if (!options) return nominalDay;
    const dropFrames = dropFramesPerMinute(nominalFps);
    const totalMinutes = HOURS_PER_DAY * MINUTES_PER_HOUR;
    const droppedMinutes = totalMinutes - Math.floor(totalMinutes / 10);
    return nominalDay - dropFrames * droppedMinutes;
  }

  // When options is omitted, numeric/{num,den} fps keeps the EDL default (NDF);
  // string/catalog descriptors use the prototype default ({} -> NDF).
  if (options === undefined) {
    if (
      typeof fps === 'number' ||
      (fps && typeof fps === 'object' && fps.num !== undefined && fps.den !== undefined && fps.id === undefined)
    ) {
      return framesPerDay(fps, false);
    }
    return framesPerDay(fps, {});
  }

  const d = normalizeFps(fps);
  const dropFrame = Boolean(options.dropFrame);
  if (!dropFrame) return d.nominal * 86400;
  if (!d.supportsDropFrame) {
    throw new TimecodeError(
      'DROP_FRAME_UNSUPPORTED',
      `${d.label} fps는 드롭프레임을 지원하지 않습니다.`,
      { fps: d.label }
    );
  }
  const drop = dropFramesPerMinute(d);
  // 하루 = 144개의 10분 블록, 블록당 drop*9 프레임 드롭
  return d.nominal * 86400 - drop * 9 * 144;
}

function computeDroppedFrameNumber(d, hh, mm, ss, ff) {
  return Boolean(d.supportsDropFrame) && ss === 0 && mm % 10 !== 0 && ff < dropFramesPerMinute(d);
}

/**
 * 타임코드 문자열을 검증하고 가능한 모든 오류를 수집한다.
 * @returns {{valid: boolean, errors: Array<{code:string,message:string,details:object}>, frame: number|null, canonical: string|null, parsed: object|null, dropFrame: boolean, fps: string}}
 */
export function validateTimecode(input, fps, options = {}) {
  const d = normalizeFps(fps);
  const dropFrame = Boolean(options.dropFrame);
  const errors = [];
  const base = { dropFrame, fps: d.label };

  if (typeof input !== 'string') {
    errors.push({
      code: 'INVALID_FORMAT',
      message: `타임코드는 문자열이어야 합니다: ${String(input)}`,
      details: { input },
    });
    return { ...base, valid: false, errors, frame: null, canonical: null, parsed: null };
  }

  if (dropFrame && !d.supportsDropFrame) {
    errors.push({
      code: 'DROP_FRAME_UNSUPPORTED',
      message: `${d.label} fps는 드롭프레임 타임코드를 지원하지 않습니다.`,
      details: { fps: d.label, input },
    });
  }

  const match = TIMECODE_PATTERN.exec(input);
  if (!match) {
    errors.push({
      code: 'INVALID_FORMAT',
      message: `타임코드 형식이 올바르지 않습니다(HH:MM:SS:FF 또는 HH:MM:SS;FF): "${input}"`,
      details: { input },
    });
    return { ...base, valid: false, errors, frame: null, canonical: null, parsed: null };
  }

  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const ss = Number(match[3]);
  const separator = match[4];
  const ff = Number(match[5]);

  const rangeOk = { hh: hh <= 23, mm: mm <= 59, ss: ss <= 59, ff: ff < d.nominal };
  if (!rangeOk.hh) {
    errors.push({
      code: 'OUT_OF_RANGE',
      message: `시(hours)가 범위를 벗어났습니다: ${hh} (0-23)`,
      details: { field: 'hours', value: hh, min: 0, max: 23 },
    });
  }
  if (!rangeOk.mm) {
    errors.push({
      code: 'OUT_OF_RANGE',
      message: `분(minutes)이 범위를 벗어났습니다: ${mm} (0-59)`,
      details: { field: 'minutes', value: mm, min: 0, max: 59 },
    });
  }
  if (!rangeOk.ss) {
    errors.push({
      code: 'OUT_OF_RANGE',
      message: `초(seconds)가 범위를 벗어났습니다: ${ss} (0-59)`,
      details: { field: 'seconds', value: ss, min: 0, max: 59 },
    });
  }
  if (!rangeOk.ff) {
    errors.push({
      code: 'OUT_OF_RANGE',
      message: `프레임(frames)이 ${d.label} fps의 명목 범위를 벗어났습니다: ${ff} (0-${d.nominal - 1})`,
      details: { field: 'frames', value: ff, min: 0, max: d.nominal - 1 },
    });
  }

  const expectedSeparator = dropFrame ? ';' : ':';
  if (separator !== expectedSeparator) {
    errors.push({
      code: 'SEPARATOR_MISMATCH',
      message:
        dropFrame
          ? `드롭프레임 타임코드는 ';' 구분자가 필요합니다: "${input}"`
          : `비드롭프레임 타임코드는 ':' 구분자가 필요합니다: "${input}"`,
      details: { expected: expectedSeparator, actual: separator, dropFrame },
    });
  }

  const rangeAllOk = rangeOk.hh && rangeOk.mm && rangeOk.ss && rangeOk.ff;
  if (dropFrame && d.supportsDropFrame && rangeAllOk && computeDroppedFrameNumber(d, hh, mm, ss, ff)) {
    errors.push({
      code: 'DROPPED_FRAME_NUMBER',
      message: `드롭프레임에서 존재하지 않는 번호입니다: "${input}" (${d.label} DF는 10분 경계가 아닌 분 시작에서 ${dropFramesPerMinute(d)}프레임을 건너뜁니다)`,
      details: {
        timecode: input,
        hours: hh,
        minutes: mm,
        seconds: ss,
        frames: ff,
        droppedPerMinute: dropFramesPerMinute(d),
      },
    });
  }

  if (errors.length > 0) {
    return { ...base, valid: false, errors, frame: null, canonical: null, parsed: null };
  }

  let frame =
    hh * 3600 * d.nominal + mm * 60 * d.nominal + ss * d.nominal + ff;
  if (dropFrame) {
    const totalMinutes = hh * 60 + mm;
    frame -= dropFramesPerMinute(d) * (totalMinutes - Math.floor(totalMinutes / 10));
  }

  const parsed = { hours: hh, minutes: mm, seconds: ss, frames: ff, separator };
  const canonical = framesToTimecode(frame, d, { dropFrame });
  return { ...base, valid: true, errors, frame, canonical, parsed };
}

// ---------------------------------------------------------------- EDL API

function parseTimecodeEdl(text, options = {}) {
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

function parseTimecodePrototype(input, fps, options = {}) {
  const result = validateTimecode(input, fps, options);
  if (!result.valid) {
    const first = result.errors[0];
    throw new TimecodeError(first.code, first.message, {
      ...first.details,
      errors: result.errors,
      input,
      fps: result.fps,
      dropFrame: result.dropFrame,
    });
  }
  return result.frame;
}

function isEdlParseCall(args) {
  if (args.length > 2) return false;
  const opts = args[1];
  if (opts === undefined) return true;
  if (opts && typeof opts === 'object' && !Array.isArray(opts)) {
    if (Object.prototype.hasOwnProperty.call(opts, 'fps')) return true;
    return Object.keys(opts).every((key) => key === 'dropFrame');
  }
  return false;
}

/**
 * Parse a timecode string into an absolute frame index (0-based).
 * Supports both:
 *   parseTimecode(text, { fps, dropFrame })   // existing EDL API
 *   parseTimecode(input, fps, { dropFrame })  // prototype validation API
 */
export function parseTimecode(input, fpsOrOptions, maybeOptions) {
  if (isEdlParseCall(Array.from(arguments))) {
    return parseTimecodeEdl(input, fpsOrOptions);
  }
  return parseTimecodePrototype(input, fpsOrOptions, maybeOptions ?? {});
}

/** Alias for parseTimecode. */
export const timecodeToFrames = parseTimecode;

// ---------------------------------------------------------------- formatting

function formatTimecodeEdl(frameIndex, options = {}) {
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

function formatTimecodePrototype(frameNumber, fps, options = {}) {
  const d = normalizeFps(fps);
  const dropFrame = Boolean(options.dropFrame);

  if (!Number.isInteger(frameNumber)) {
    throw new TimecodeError('NON_INTEGER_FRAME', `프레임 번호는 정수여야 합니다: ${frameNumber}`, {
      frameNumber,
    });
  }
  if (dropFrame && !d.supportsDropFrame) {
    throw new TimecodeError(
      'DROP_FRAME_UNSUPPORTED',
      `${d.label} fps는 드롭프레임을 지원하지 않습니다.`,
      { fps: d.label }
    );
  }
  const dayFrames = framesPerDay(d, { dropFrame });
  if (frameNumber < 0 || frameNumber >= dayFrames) {
    throw new TimecodeError(
      'FRAME_OUT_OF_RANGE',
      `프레임 번호가 하루 범위를 벗어났습니다: ${frameNumber} (0-${dayFrames - 1})`,
      { frameNumber, min: 0, max: dayFrames - 1 }
    );
  }

  let adjusted = frameNumber;
  if (dropFrame) {
    const drop = dropFramesPerMinute(d);
    const framesPerMinute = d.nominal * 60 - drop;
    const framesPer10Minutes = d.nominal * 600 - drop * 9;
    const tenMinuteBlocks = Math.floor(adjusted / framesPer10Minutes);
    const remainder = adjusted % framesPer10Minutes;
    adjusted += drop * 9 * tenMinuteBlocks;
    if (remainder >= drop) {
      adjusted += drop * Math.floor((remainder - drop) / framesPerMinute);
    }
  }

  const nominal = d.nominal;
  const ff = adjusted % nominal;
  const totalSeconds = Math.floor(adjusted / nominal);
  const ss = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const mm = totalMinutes % 60;
  const hh = Math.floor(totalMinutes / 60) % 24;
  const separator = dropFrame ? ';' : ':';
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}${separator}${pad(ff)}`;
}

function isEdlFormatCall(args) {
  if (args.length > 2) return false;
  const opts = args[1];
  if (opts === undefined) return true;
  if (opts && typeof opts === 'object' && !Array.isArray(opts)) {
    if (Object.prototype.hasOwnProperty.call(opts, 'fps')) return true;
    return Object.keys(opts).every((key) => key === 'dropFrame');
  }
  return false;
}

/**
 * Format an absolute frame index (0-based) as a timecode string.
 * Supports both:
 *   formatTimecode(frameIndex, { fps, dropFrame })  // existing EDL API
 *   framesToTimecode(frameNumber, fps, { dropFrame }) // prototype API
 */
export function formatTimecode(frameNumber, fpsOrOptions, maybeOptions) {
  if (isEdlFormatCall(Array.from(arguments))) {
    return formatTimecodeEdl(frameNumber, fpsOrOptions);
  }
  return formatTimecodePrototype(frameNumber, fpsOrOptions, maybeOptions ?? {});
}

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

// ---------------------------------------------------------------- prototype extras

export function frameToSeconds(frameNumber, fps) {
  const d = normalizeFps(fps);
  if (!Number.isFinite(frameNumber)) {
    throw new TimecodeError('NON_FINITE_FRAME', `프레임 값이 유한수가 아닙니다: ${frameNumber}`, {
      frameNumber,
    });
  }
  return (frameNumber * d.den) / d.num;
}

export function secondsToFrame(seconds, fps, rounding = 'round') {
  const d = normalizeFps(fps);
  if (!Number.isFinite(seconds)) {
    throw new TimecodeError('NON_FINITE_SECONDS', `초 값이 유한수가 아닙니다: ${seconds}`, { seconds });
  }
  const exact = (seconds * d.num) / d.den;
  if (rounding === 'round') return Math.round(exact);
  if (rounding === 'floor') return Math.floor(exact);
  if (rounding === 'ceil') return Math.ceil(exact);
  throw new TimecodeError('INVALID_ROUNDING', `지원하지 않는 반올림 방식입니다: ${rounding}`, { rounding });
}

export function framesToDurationMs(frameCount, fps) {
  return frameToSeconds(frameCount, fps) * 1000;
}

export function timecodeToSeconds(input, fps, options = {}) {
  const frame = parseTimecode(input, fps, options);
  return frameToSeconds(frame, fps);
}
