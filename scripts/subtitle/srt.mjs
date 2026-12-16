/**
 * Pure SRT (SubRip) parsing and serialization module.
 *
 * No filesystem, process, or UI dependencies. Cue numbers, time ranges,
 * multi-line text, and inline style tags (e.g. <i>, <b>, <font>) are
 * preserved. Invalid input throws a descriptive error.
 */

const TIMESTAMP_RE = /^(\d{2,}):([0-5]\d):([0-5]\d)[,.](\d{3})$/;
const TIMING_LINE_RE = /^(\S+)\s+-->\s+(\S+)(?:\s+(.*))?$/;
const CUE_INDEX_RE = /^\d+$/;

export class SrtParseError extends Error {
  constructor(message, { block = null, line = null } = {}) {
    super(message);
    this.name = 'SrtParseError';
    this.block = block;
    this.line = line;
  }
}

function describeLocation({ block, line }) {
  const parts = [];
  if (block != null) parts.push(`block ${block}`);
  if (line != null) parts.push(`line ${line}`);
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

/**
 * Parse a timestamp (`HH:MM:SS,mmm`, also accepts `.` as decimal separator)
 * into non-negative integer milliseconds.
 */
export function parseTimestamp(value) {
  if (typeof value !== 'string') {
    throw new SrtParseError('SRT timestamp must be a string');
  }
  const match = TIMESTAMP_RE.exec(value.trim());
  if (!match) {
    throw new SrtParseError(`Invalid SRT timestamp: ${JSON.stringify(value)}`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number(match[4]);
  const total =
    hours * 3_600_000 + minutes * 60_000 + seconds * 1_000 + millis;
  if (!Number.isSafeInteger(total)) {
    throw new SrtParseError(`SRT timestamp out of range: ${JSON.stringify(value)}`);
  }
  return total;
}

/**
 * Format non-negative integer milliseconds as an SRT timestamp
 * (`HH:MM:SS,mmm`). Hours are zero-padded to at least two digits.
 */
export function formatTimestamp(ms) {
  if (!Number.isSafeInteger(ms) || ms < 0) {
    throw new RangeError(
      `SRT timestamp milliseconds must be a non-negative safe integer, got ${String(ms)}`,
    );
  }
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  const seconds = Math.floor((ms % 60_000) / 1_000);
  const millis = ms % 1_000;
  return (
    `${String(hours).padStart(2, '0')}:` +
    `${String(minutes).padStart(2, '0')}:` +
    `${String(seconds).padStart(2, '0')},` +
    String(millis).padStart(3, '0')
  );
}

function parseBlock(lines, blockNumber, startLine) {
  if (lines.length < 2) {
    throw new SrtParseError(
      `Malformed SRT cue${describeLocation({ block: blockNumber, line: startLine })}: ` +
        'expected cue number and timing line',
      { block: blockNumber, line: startLine },
    );
  }

  const indexText = lines[0].trim();
  if (!CUE_INDEX_RE.test(indexText)) {
    throw new SrtParseError(
      `Invalid cue number ${JSON.stringify(lines[0])}` +
        describeLocation({ block: blockNumber, line: startLine }),
      { block: blockNumber, line: startLine },
    );
  }
  const index = Number(indexText);
  if (!Number.isSafeInteger(index) || index < 1) {
    throw new SrtParseError(
      `Cue number must be a positive integer, got ${JSON.stringify(lines[0])}` +
        describeLocation({ block: blockNumber, line: startLine }),
      { block: blockNumber, line: startLine },
    );
  }

  const timingLine = lines[1].trim();
  const timingMatch = TIMING_LINE_RE.exec(timingLine);
  if (!timingMatch) {
    throw new SrtParseError(
      `Invalid timing line ${JSON.stringify(lines[1])}` +
        describeLocation({ block: blockNumber, line: startLine + 1 }),
      { block: blockNumber, line: startLine + 1 },
    );
  }

  let startMs;
  let endMs;
  try {
    startMs = parseTimestamp(timingMatch[1]);
    endMs = parseTimestamp(timingMatch[2]);
  } catch (error) {
    if (error instanceof SrtParseError) {
      throw new SrtParseError(
        `${error.message}${describeLocation({
          block: blockNumber,
          line: startLine + 1,
        })}`,
        { block: blockNumber, line: startLine + 1 },
      );
    }
    throw error;
  }
  if (endMs <= startMs) {
    throw new SrtParseError(
      `Cue end time must be after start time (${timingMatch[1]} --> ${timingMatch[2]})` +
        describeLocation({ block: blockNumber, line: startLine + 1 }),
      { block: blockNumber, line: startLine + 1 },
    );
  }

  const textLines = lines.slice(2);
  if (textLines.length === 0) {
    throw new SrtParseError(
      `Missing cue text${describeLocation({ block: blockNumber, line: startLine })}`,
      { block: blockNumber, line: startLine },
    );
  }

  return {
    index,
    startMs,
    endMs,
    text: textLines.join('\n'),
    settings: timingMatch[3] ? timingMatch[3].trim() : '',
  };
}

/**
 * Parse SRT text into cues:
 *   [{ index, startMs, endMs, text, settings }]
 *
 * - UTF-8 BOM and CRLF/CR line endings are normalized.
 * - Multi-line cue text is joined with `\n`.
 * - Inline style tags are preserved verbatim.
 * - Empty/whitespace-only input yields an empty array.
 * - Malformed input throws SrtParseError with block/line context.
 */
export function parseSrt(input) {
  if (typeof input !== 'string') {
    throw new SrtParseError('SRT input must be a string');
  }

  const normalized = input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');
  if (normalized.trim() === '') return [];

  const lines = normalized.split('\n');
  const blocks = [];
  let current = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '') {
      if (current) {
        blocks.push(current);
        current = null;
      }
      continue;
    }
    if (!current) {
      current = { lines: [], startLine: i + 1 };
    }
    current.lines.push(line);
  }
  if (current) blocks.push(current);

  return blocks.map((block, i) =>
    parseBlock(block.lines, i + 1, block.startLine),
  );
}

function validateCue(cue, position) {
  if (cue === null || typeof cue !== 'object' || Array.isArray(cue)) {
    throw new TypeError(`Cue at position ${position} must be an object`);
  }
  if (!Number.isSafeInteger(cue.index) || cue.index < 1) {
    throw new RangeError(
      `Cue at position ${position} must have a positive integer index`,
    );
  }
  if (!Number.isSafeInteger(cue.startMs) || cue.startMs < 0) {
    throw new RangeError(
      `Cue ${cue.index} startMs must be a non-negative safe integer`,
    );
  }
  if (!Number.isSafeInteger(cue.endMs) || cue.endMs < 0) {
    throw new RangeError(
      `Cue ${cue.index} endMs must be a non-negative safe integer`,
    );
  }
  if (cue.endMs <= cue.startMs) {
    throw new RangeError(`Cue ${cue.index} endMs must be greater than startMs`);
  }
  if (typeof cue.text !== 'string' || cue.text.trim() === '') {
    throw new TypeError(`Cue ${cue.index} text must be a non-empty string`);
  }
  const text = cue.text.replace(/\r\n?/g, '\n');
  const textLines = text.split('\n');
  if (textLines.some((line) => line.trim() === '')) {
    throw new RangeError(
      `Cue ${cue.index} text must not contain blank lines`,
    );
  }
  if (cue.settings !== undefined && typeof cue.settings !== 'string') {
    throw new TypeError(`Cue ${cue.index} settings must be a string when provided`);
  }
  const settings = cue.settings === undefined ? '' : cue.settings.trim();
  if (/[\r\n]/.test(settings)) {
    throw new RangeError(`Cue ${cue.index} settings must be a single line`);
  }
  return { ...cue, text, settings };
}

/**
 * Serialize cues to SRT text. Cues are validated before output; line endings
 * are normalized to `\n`, timestamps to `HH:MM:SS,mmm`, and a trailing
 * newline is included for non-empty output.
 */
export function stringifySrt(cues) {
  if (!Array.isArray(cues)) {
    throw new TypeError('SRT cues must be an array');
  }
  if (cues.length === 0) return '';

  const blocks = cues.map((cue, i) => {
    const { index, startMs, endMs, text, settings } = validateCue(cue, i);
    const timing = `${formatTimestamp(startMs)} --> ${formatTimestamp(endMs)}`;
    const timingLine = settings ? `${timing} ${settings}` : timing;
    return `${index}\n${timingLine}\n${text}`;
  });

  return `${blocks.join('\n\n')}\n`;
}
