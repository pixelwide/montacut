// Pure CMX3600 EDL parser / generator.
//
// Supported grammar (CMX3600 subset):
//   TITLE: <text>
//   FCM: NON-DROP FRAME | DROP FRAME
//   * <comment>                              (preserved, including FROM CLIP NAME)
//   NNN  REEL     TRACK EDIT [transition] SRC-IN SRC-OUT REC-IN REC-OUT
//
// Edit codes: C (cut), D <duration> (dissolve), W [<pattern>] <duration> (wipe).
// Timecodes are converted to absolute frame indices using the caller supplied fps;
// FCM selects non-drop vs drop-frame. Parse errors always carry a 1-based line number.

import { parseTimecode, formatTimecode, TimecodeError } from './timecode.mjs';

export const FCM_NON_DROP = 'NON-DROP FRAME';
export const FCM_DROP = 'DROP FRAME';
export const EDIT_TYPES = Object.freeze(['C', 'D', 'W']);

export class EdlParseError extends Error {
  /**
   * @param {string} message
   * @param {{ line?: number | null, code?: string }} [options]
   */
  constructor(message, options = {}) {
    const { line = null, code = 'EDL_INVALID' } = options;
    super(line === null ? message : `line ${line}: ${message}`);
    this.name = 'EdlParseError';
    this.line = line;
    this.code = code;
  }
}

export class EdlValidationError extends Error {
  constructor(message, code = 'EDL_INVALID_DOC') {
    super(message);
    this.name = 'EdlValidationError';
    this.code = code;
  }
}

const TRACK_PART = '(?:V\\d*|AA\\d*|A\\d*|B|G)';
const TRACK_RE = new RegExp(`^${TRACK_PART}(?:/${TRACK_PART})*$`);

function normalizeTrackToken(raw) {
  const track = String(raw).trim().toUpperCase();
  return TRACK_RE.test(track) ? track : null;
}

function normalizeFcmValue(raw, makeError) {
  if (typeof raw !== 'string') throw makeError('FCM value must be a string');
  const compact = raw.trim().toUpperCase().replace(/\s+/g, ' ');
  if (compact === 'NON-DROP FRAME' || compact === 'NON DROP FRAME' || compact === 'NDF') {
    return FCM_NON_DROP;
  }
  if (compact === 'DROP FRAME' || compact === 'DF') return FCM_DROP;
  throw makeError(`invalid FCM value ${JSON.stringify(raw.trim())} (expected NON-DROP FRAME or DROP FRAME)`);
}

function parseTransitionArg(token, lineNo, label, { min, max }) {
  if (!/^\d{1,3}$/.test(token)) {
    throw new EdlParseError(`invalid ${label} ${JSON.stringify(token)} (expected 1-3 digits)`, {
      line: lineNo,
      code: 'EDL_TRANSITION',
    });
  }
  const value = Number(token);
  if (value < min || value > max) {
    throw new EdlParseError(`${label} ${value} out of range (${min}..${max})`, {
      line: lineNo,
      code: 'EDL_TRANSITION',
    });
  }
  return value;
}

function parseEventLine(line, lineNo, { fps, dropFrame }) {
  const tokens = line.trim().split(/\s+/);
  if (tokens.length < 8) {
    throw new EdlParseError(`event line requires at least 8 fields, got ${tokens.length}`, {
      line: lineNo,
      code: 'EDL_EVENT_FIELDS',
    });
  }

  const [numberToken, reel, trackToken, editToken] = tokens;
  if (!/^\d{1,6}$/.test(numberToken)) {
    throw new EdlParseError(`invalid event number ${JSON.stringify(numberToken)}`, {
      line: lineNo,
      code: 'EDL_EVENT_NUMBER',
    });
  }
  const number = Number(numberToken);
  if (number < 1) {
    throw new EdlParseError(`event number must be >= 1 (got ${numberToken})`, {
      line: lineNo,
      code: 'EDL_EVENT_NUMBER',
    });
  }
  if (reel.length < 1 || reel.length > 8) {
    throw new EdlParseError(`reel name ${JSON.stringify(reel)} must be 1-8 characters`, {
      line: lineNo,
      code: 'EDL_REEL',
    });
  }
  const track = normalizeTrackToken(trackToken);
  if (track === null) {
    throw new EdlParseError(`invalid track ${JSON.stringify(trackToken)}`, {
      line: lineNo,
      code: 'EDL_TRACK',
    });
  }
  const editType = editToken.toUpperCase();
  if (!EDIT_TYPES.includes(editType)) {
    throw new EdlParseError(`unsupported edit code ${JSON.stringify(editToken)} (expected C, D or W)`, {
      line: lineNo,
      code: 'EDL_EDIT_CODE',
    });
  }

  const middle = tokens.slice(4, -4);
  let transitionDuration = null;
  let wipePattern = null;
  if (editType === 'C') {
    if (middle.length !== 0) {
      throw new EdlParseError(`C event must not have transition fields (got ${middle.join(' ')})`, {
        line: lineNo,
        code: 'EDL_TRANSITION',
      });
    }
  } else if (editType === 'D') {
    if (middle.length !== 1) {
      throw new EdlParseError(`D event requires exactly one transition duration field`, {
        line: lineNo,
        code: 'EDL_TRANSITION',
      });
    }
    transitionDuration = parseTransitionArg(middle[0], lineNo, 'dissolve duration', { min: 1, max: 999 });
  } else {
    if (middle.length < 1 || middle.length > 2) {
      throw new EdlParseError(`W event requires a duration and optional wipe pattern`, {
        line: lineNo,
        code: 'EDL_TRANSITION',
      });
    }
    if (middle.length === 1) {
      transitionDuration = parseTransitionArg(middle[0], lineNo, 'wipe duration', { min: 1, max: 999 });
    } else {
      wipePattern = parseTransitionArg(middle[0], lineNo, 'wipe pattern', { min: 0, max: 999 });
      transitionDuration = parseTransitionArg(middle[1], lineNo, 'wipe duration', { min: 1, max: 999 });
    }
  }

  const timecodeTokens = tokens.slice(-4);
  const labels = ['source-in', 'source-out', 'record-in', 'record-out'];
  const frames = timecodeTokens.map((token, index) => {
    try {
      return parseTimecode(token, { fps, dropFrame });
    } catch (err) {
      if (err instanceof TimecodeError) {
        throw new EdlParseError(`invalid ${labels[index]} timecode ${JSON.stringify(token)}: ${err.message}`, {
          line: lineNo,
          code: 'EDL_TIMECODE',
        });
      }
      throw err;
    }
  });
  const [srcIn, srcOut, recIn, recOut] = frames;
  if (srcOut <= srcIn) {
    throw new EdlParseError(`source-out must be after source-in`, {
      line: lineNo,
      code: 'EDL_RANGE',
    });
  }
  if (recOut <= recIn) {
    throw new EdlParseError(`record-out must be after record-in`, {
      line: lineNo,
      code: 'EDL_RANGE',
    });
  }
  if (srcOut - srcIn !== recOut - recIn) {
    throw new EdlParseError(
      `source duration ${srcOut - srcIn}f does not match record duration ${recOut - recIn}f`,
      { line: lineNo, code: 'EDL_DURATION' }
    );
  }

  return {
    number,
    reel,
    track,
    editType,
    transitionDuration,
    wipePattern,
    srcIn,
    srcOut,
    recIn,
    recOut,
    comments: [],
  };
}

/**
 * Parse a CMX3600 EDL text.
 *
 * @param {string} text
 * @param {{ fps?: number | { num: number, den: number }, dropFrame?: boolean }} [options]
 * @returns {{
 *   title: string | null,
 *   fcm: 'NON-DROP FRAME' | 'DROP FRAME',
 *   comments: string[],
 *   events: Array<{
 *     number: number,
 *     reel: string,
 *     track: string,
 *     editType: 'C' | 'D' | 'W',
 *     transitionDuration: number | null,
 *     wipePattern: number | null,
 *     srcIn: number,
 *     srcOut: number,
 *     recIn: number,
 *     recOut: number,
 *     comments: string[]
 *   }>
 * }}
 */
export function parseEdl(text, options = {}) {
  if (typeof text !== 'string') {
    throw new EdlParseError('EDL input must be a string', { code: 'EDL_INPUT' });
  }
  const { fps = 30, dropFrame: optionDropFrame = false } = options;
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);

  let title = null;
  let seenTitle = false;
  let fcm = null;
  let seenFcm = false;
  let dropFrame = Boolean(optionDropFrame);
  const documentComments = [];
  const events = [];
  const eventLines = new Map();
  let currentEvent = null;
  let sawEvent = false;

  for (let index = 0; index < lines.length; index += 1) {
    const lineNo = index + 1;
    const trimmed = lines[index].trim();
    if (trimmed === '') continue;

    if (trimmed.startsWith('*')) {
      const comment = trimmed.slice(1).trim();
      if (currentEvent !== null) currentEvent.comments.push(comment);
      else documentComments.push(comment);
      continue;
    }

    const titleMatch = /^TITLE:\s*(.*)$/i.exec(trimmed);
    if (titleMatch) {
      if (sawEvent) {
        throw new EdlParseError('TITLE header must appear before events', {
          line: lineNo,
          code: 'EDL_HEADER_ORDER',
        });
      }
      if (seenTitle) {
        throw new EdlParseError('duplicate TITLE header', { line: lineNo, code: 'EDL_HEADER_DUP' });
      }
      seenTitle = true;
      title = titleMatch[1].trim();
      continue;
    }

    const fcmMatch = /^FCM:\s*(.*)$/i.exec(trimmed);
    if (fcmMatch) {
      if (sawEvent) {
        throw new EdlParseError('FCM header must appear before events', {
          line: lineNo,
          code: 'EDL_HEADER_ORDER',
        });
      }
      if (seenFcm) {
        throw new EdlParseError('duplicate FCM header', { line: lineNo, code: 'EDL_HEADER_DUP' });
      }
      seenFcm = true;
      fcm = normalizeFcmValue(
        fcmMatch[1],
        (message) => new EdlParseError(message, { line: lineNo, code: 'EDL_FCM' })
      );
      dropFrame = fcm === FCM_DROP;
      continue;
    }

    const event = parseEventLine(trimmed, lineNo, { fps, dropFrame });
    if (eventLines.has(event.number)) {
      throw new EdlParseError(
        `duplicate event number ${String(event.number).padStart(3, '0')} (first seen on line ${eventLines.get(event.number)})`,
        { line: lineNo, code: 'EDL_DUP_EVENT' }
      );
    }
    eventLines.set(event.number, lineNo);
    events.push(event);
    currentEvent = event;
    sawEvent = true;
  }

  if (events.length === 0) {
    throw new EdlParseError('EDL contains no events', { line: 1, code: 'EDL_NO_EVENTS' });
  }

  return {
    title,
    fcm: fcm ?? (optionDropFrame ? FCM_DROP : FCM_NON_DROP),
    comments: documentComments,
    events,
  };
}

function validateCommentText(text, context) {
  if (typeof text !== 'string') {
    throw new EdlValidationError(`${context} must be a string`, 'EDL_COMMENT');
  }
  if (/[\r\n]/.test(text)) {
    throw new EdlValidationError(`${context} must not contain a newline`, 'EDL_COMMENT');
  }
  return text;
}

function validateCommentArray(comments, context) {
  if (!Array.isArray(comments)) {
    throw new EdlValidationError(`${context} must be an array`, 'EDL_COMMENT');
  }
  return comments.map((comment, index) => validateCommentText(comment, `${context}[${index}]`));
}

function formatComment(text) {
  return text === '' ? '*' : `* ${text}`;
}

function validateEventForGenerate(event, index, fps, dropFrame) {
  const where = `events[${index}]`;
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new EdlValidationError(`${where} must be an object`, 'EDL_EVENT');
  }
  if (!Number.isInteger(event.number) || event.number < 1 || event.number > 999999) {
    throw new EdlValidationError(`${where}.number must be an integer in 1..999999`, 'EDL_EVENT_NUMBER');
  }
  if (typeof event.reel !== 'string' || event.reel.length < 1 || event.reel.length > 8 || /\s/.test(event.reel)) {
    throw new EdlValidationError(`${where}.reel must be 1-8 non-whitespace characters`, 'EDL_REEL');
  }
  const track = normalizeTrackToken(event.track);
  if (track === null) {
    throw new EdlValidationError(`${where}.track is invalid: ${JSON.stringify(event.track)}`, 'EDL_TRACK');
  }
  const editType = typeof event.editType === 'string' ? event.editType.toUpperCase() : '';
  if (!EDIT_TYPES.includes(editType)) {
    throw new EdlValidationError(`${where}.editType must be C, D or W`, 'EDL_EDIT_CODE');
  }

  let transitionDuration = null;
  let wipePattern = null;
  if (editType === 'C') {
    if (event.transitionDuration != null || event.wipePattern != null) {
      throw new EdlValidationError(`${where}: C event must not have transition fields`, 'EDL_TRANSITION');
    }
  } else if (editType === 'D') {
    if (!Number.isInteger(event.transitionDuration) || event.transitionDuration < 1 || event.transitionDuration > 999) {
      throw new EdlValidationError(`${where}.transitionDuration must be an integer in 1..999`, 'EDL_TRANSITION');
    }
    if (event.wipePattern != null) {
      throw new EdlValidationError(`${where}: D event must not have a wipePattern`, 'EDL_TRANSITION');
    }
    transitionDuration = event.transitionDuration;
  } else {
    if (!Number.isInteger(event.transitionDuration) || event.transitionDuration < 1 || event.transitionDuration > 999) {
      throw new EdlValidationError(`${where}.transitionDuration must be an integer in 1..999`, 'EDL_TRANSITION');
    }
    if (event.wipePattern != null) {
      if (!Number.isInteger(event.wipePattern) || event.wipePattern < 0 || event.wipePattern > 999) {
        throw new EdlValidationError(`${where}.wipePattern must be an integer in 0..999`, 'EDL_TRANSITION');
      }
      wipePattern = event.wipePattern;
    }
    transitionDuration = event.transitionDuration;
  }

  const frameFields = ['srcIn', 'srcOut', 'recIn', 'recOut'];
  for (const field of frameFields) {
    if (!Number.isInteger(event[field]) || event[field] < 0) {
      throw new EdlValidationError(`${where}.${field} must be a non-negative integer frame index`, 'EDL_FRAMES');
    }
  }
  if (event.srcOut <= event.srcIn) {
    throw new EdlValidationError(`${where}: source-out must be after source-in`, 'EDL_RANGE');
  }
  if (event.recOut <= event.recIn) {
    throw new EdlValidationError(`${where}: record-out must be after record-in`, 'EDL_RANGE');
  }
  if (event.srcOut - event.srcIn !== event.recOut - event.recIn) {
    throw new EdlValidationError(`${where}: source and record durations differ`, 'EDL_DURATION');
  }

  const formatFrame = (frame, label) => {
    try {
      return formatTimecode(frame, { fps, dropFrame });
    } catch (err) {
      if (err instanceof TimecodeError) {
        throw new EdlValidationError(`${where}.${label}: ${err.message}`, err.code);
      }
      throw err;
    }
  };

  return {
    number: event.number,
    reel: event.reel,
    track,
    editType,
    transitionDuration,
    wipePattern,
    srcIn: event.srcIn,
    srcOut: event.srcOut,
    recIn: event.recIn,
    recOut: event.recOut,
    comments: validateCommentArray(event.comments ?? [], `${where}.comments`),
    formatted: {
      srcIn: formatFrame(event.srcIn, 'srcIn'),
      srcOut: formatFrame(event.srcOut, 'srcOut'),
      recIn: formatFrame(event.recIn, 'recIn'),
      recOut: formatFrame(event.recOut, 'recOut'),
    },
  };
}

function formatEventLine(event) {
  const number = String(event.number).padStart(3, '0');
  const reel = event.reel.padEnd(8);
  const track = event.track.padEnd(5);
  let editField;
  if (event.editType === 'C') {
    editField = 'C';
  } else if (event.editType === 'D') {
    editField = `D    ${String(event.transitionDuration).padStart(3, '0')}`;
  } else if (event.wipePattern == null) {
    editField = `W    ${String(event.transitionDuration).padStart(3, '0')}`;
  } else {
    editField = `W    ${String(event.wipePattern).padStart(3, '0')} ${String(event.transitionDuration).padStart(3, '0')}`;
  }
  const { srcIn, srcOut, recIn, recOut } = event.formatted;
  return `${number}  ${reel} ${track} ${editField.padEnd(8)} ${srcIn} ${srcOut} ${recIn} ${recOut}`;
}

/**
 * Generate a canonical CMX3600 EDL text from a document produced by parseEdl
 * (or an equivalent object).
 *
 * @param {{
 *   title?: string | null,
 *   fcm?: 'NON-DROP FRAME' | 'DROP FRAME',
 *   comments?: string[],
 *   events: Array<object>
 * }} doc
 * @param {{ fps?: number | { num: number, den: number }, lineEnding?: string }} [options]
 * @returns {string}
 */
export function generateEdl(doc, options = {}) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new EdlValidationError('EDL document must be an object', 'EDL_DOC');
  }
  const { fps = 30, lineEnding = '\n' } = options;
  if (lineEnding !== '\n' && lineEnding !== '\r\n') {
    throw new EdlValidationError('lineEnding must be "\\n" or "\\r\\n"', 'EDL_LINE_ENDING');
  }

  const fcm = doc.fcm === undefined
    ? FCM_NON_DROP
    : normalizeFcmValue(doc.fcm, (message) => new EdlValidationError(message, 'EDL_FCM'));
  const dropFrame = fcm === FCM_DROP;

  const title = doc.title ?? null;
  if (title !== null) {
    if (typeof title !== 'string') {
      throw new EdlValidationError('title must be a string or null', 'EDL_TITLE');
    }
    if (/[\r\n]/.test(title)) {
      throw new EdlValidationError('title must not contain a newline', 'EDL_TITLE');
    }
  }
  const documentComments = validateCommentArray(doc.comments ?? [], 'document comments');
  if (!Array.isArray(doc.events) || doc.events.length === 0) {
    throw new EdlValidationError('EDL document must contain at least one event', 'EDL_NO_EVENTS');
  }

  const lines = [];
  if (title !== null) lines.push(title === '' ? 'TITLE:' : `TITLE: ${title}`);
  lines.push(`FCM: ${fcm}`);
  for (const comment of documentComments) lines.push(formatComment(comment));
  lines.push('');

  const seenNumbers = new Set();
  doc.events.forEach((rawEvent, index) => {
    const event = validateEventForGenerate(rawEvent, index, fps, dropFrame);
    if (seenNumbers.has(event.number)) {
      throw new EdlValidationError(`duplicate event number ${String(event.number).padStart(3, '0')}`, 'EDL_DUP_EVENT');
    }
    seenNumbers.add(event.number);
    lines.push(formatEventLine(event));
    for (const comment of event.comments) lines.push(formatComment(comment));
  });

  return lines.join(lineEnding) + lineEnding;
}
