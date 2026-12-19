// Pure bulk subtitle font-size command planner. No DOM/runtime dependencies.

export const COMMAND_TYPE = 'subtitle.fontSize.bulk';

export const DEFAULT_OPTIONS = Object.freeze({
  minFontSize: 12,
  maxFontSize: 120,
  lineHeightRatio: 1.25,
  safeAreaRatio: 0.8,
  preserveOffsets: true,
});

const BASE_FONT_SIZE = 32;
const BASE_CHARS_PER_LINE = 24;
const OPTION_KEYS = ['minFontSize', 'maxFontSize', 'lineHeightRatio', 'safeAreaRatio', 'preserveOffsets'];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function pickDefined(source, keys) {
  const out = {};
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

function normalizeOptions(partial = {}) {
  if (!partial || typeof partial !== 'object' || Array.isArray(partial)) {
    throw new TypeError('options must be an object');
  }
  const opts = { ...DEFAULT_OPTIONS, ...pickDefined(partial, OPTION_KEYS) };
  for (const key of ['minFontSize', 'maxFontSize', 'lineHeightRatio', 'safeAreaRatio']) {
    if (!isNum(opts[key]) || opts[key] <= 0) throw new RangeError(`${key} must be > 0`);
  }
  if (opts.minFontSize > opts.maxFontSize) throw new RangeError('minFontSize must be <= maxFontSize');
  if (opts.safeAreaRatio > 1) throw new RangeError('safeAreaRatio must be in (0, 1]');
  if (typeof opts.preserveOffsets !== 'boolean') throw new TypeError('preserveOffsets must be a boolean');
  return pickDefined(opts, OPTION_KEYS);
}

function normalizeCue(cue) {
  if (!cue || typeof cue !== 'object' || Array.isArray(cue)) throw new TypeError('cue must be an object');
  const { id, fontSize, offset = 0, lineCount, text } = cue;
  if (typeof id !== 'string' || id.trim() === '') throw new TypeError('cue.id must be a non-empty string');
  if (!isNum(fontSize) || fontSize <= 0) throw new RangeError('cue.fontSize must be > 0');
  if (!isNum(offset)) throw new RangeError('cue.offset must be a finite number');
  if (text !== undefined && typeof text !== 'string') throw new TypeError('cue.text must be a string');
  if (lineCount !== undefined && (!Number.isInteger(lineCount) || lineCount < 1)) {
    throw new RangeError('cue.lineCount must be an integer >= 1');
  }
  return { id, fontSize, offset, ...(lineCount !== undefined ? { lineCount } : {}), ...(text !== undefined ? { text } : {}) };
}

function normalizeCommand(command) {
  if (!command || typeof command !== 'object' || Array.isArray(command)) {
    throw new TypeError('command must be an object');
  }
  if (command.type !== COMMAND_TYPE) throw new TypeError(`command.type must be '${COMMAND_TYPE}'`);
  if (command.mode !== 'scale' && command.mode !== 'absolute') {
    throw new RangeError("command.mode must be 'scale' or 'absolute'");
  }
  if (command.mode === 'scale') {
    if (!isNum(command.factor) || command.factor <= 0) throw new RangeError('command.factor must be > 0');
  } else if (!isNum(command.fontSize) || command.fontSize <= 0) {
    throw new RangeError('command.fontSize must be > 0');
  }
  if (!Array.isArray(command.cues) || command.cues.length === 0) {
    throw new TypeError('command.cues must be a non-empty array');
  }
  const cues = command.cues.map(normalizeCue);
  if (new Set(cues.map((c) => c.id)).size !== cues.length) throw new RangeError('cue.id values must be unique');
  const screenHeight = command.screenHeight;
  if (screenHeight !== undefined && (!isNum(screenHeight) || screenHeight <= 0)) {
    throw new RangeError('command.screenHeight must be > 0');
  }
  const options = normalizeOptions(pickDefined(command, OPTION_KEYS));
  return {
    type: COMMAND_TYPE,
    mode: command.mode,
    ...(command.mode === 'scale' ? { factor: command.factor } : { fontSize: command.fontSize }),
    ...(screenHeight !== undefined ? { screenHeight } : {}),
    ...options,
    cues,
  };
}

export function createScaleCommand({ cues, factor, ...rest } = {}) {
  return normalizeCommand({ ...rest, type: COMMAND_TYPE, mode: 'scale', factor, cues });
}

export function createAbsoluteCommand({ cues, fontSize, ...rest } = {}) {
  return normalizeCommand({ ...rest, type: COMMAND_TYPE, mode: 'absolute', fontSize, cues });
}

export function validateCommand(command) {
  return normalizeCommand(command);
}

export function fontSizeToScreenRatio(fontSize, screenHeight, { lineHeightRatio = DEFAULT_OPTIONS.lineHeightRatio, lineCount = 1 } = {}) {
  if (!isNum(fontSize) || fontSize <= 0) throw new RangeError('fontSize must be > 0');
  if (!isNum(screenHeight) || screenHeight <= 0) throw new RangeError('screenHeight must be > 0');
  if (!isNum(lineHeightRatio) || lineHeightRatio <= 0) throw new RangeError('lineHeightRatio must be > 0');
  if (!Number.isInteger(lineCount) || lineCount < 1) throw new RangeError('lineCount must be an integer >= 1');
  return (fontSize * lineHeightRatio * lineCount) / screenHeight;
}

function estimateLineCount(cue, fontSize) {
  const explicit = cue.lineCount ?? 1;
  if (cue.text === undefined) return explicit;
  const charsPerLine = Math.max(1, Math.floor(BASE_CHARS_PER_LINE * (BASE_FONT_SIZE / fontSize)));
  const wrapped = cue.text.split('\n').reduce((sum, segment) => {
    const length = Math.max(1, [...segment.trim()].length);
    return sum + Math.ceil(length / charsPerLine);
  }, 0);
  return Math.max(1, explicit, wrapped);
}

export function applyCommand(command) {
  const cmd = normalizeCommand(command);
  const { minFontSize, maxFontSize, preserveOffsets, lineHeightRatio, safeAreaRatio } = cmd;
  const changes = cmd.cues.map((cue) => {
    const offset = preserveOffsets ? cue.offset : 0;
    const base = cmd.mode === 'scale' ? cue.fontSize - offset : cmd.fontSize;
    const raw = (cmd.mode === 'scale' ? base * cmd.factor : base) + offset;
    const rounded = Math.round(raw);
    const after = clamp(rounded, minFontSize, maxFontSize);
    const lineCount = estimateLineCount(cue, after);
    const screenRatio = cmd.screenHeight === undefined
      ? null
      : fontSizeToScreenRatio(after, cmd.screenHeight, { lineHeightRatio, lineCount });
    const exceedsSafeArea = screenRatio !== null && screenRatio > safeAreaRatio;
    return { id: cue.id, before: cue.fontSize, after, clamped: after !== rounded, lineCount, screenRatio, exceedsSafeArea };
  });
  const warnings = changes
    .filter((c) => c.exceedsSafeArea)
    .map(({ id, after, lineCount, screenRatio }) => ({ id, after, lineCount, screenRatio }));
  return {
    type: COMMAND_TYPE,
    mode: cmd.mode,
    screenHeight: cmd.screenHeight ?? null,
    safeAreaRatio,
    changes,
    warnings,
    overSafeAreaIds: warnings.map((w) => w.id),
  };
}

export function serializeCommand(command) {
  return JSON.stringify(normalizeCommand(command));
}

export function deserializeCommand(json) {
  if (typeof json !== 'string') throw new TypeError('serialized command must be a string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new SyntaxError('serialized command is not valid JSON');
  }
  return normalizeCommand(parsed);
}
