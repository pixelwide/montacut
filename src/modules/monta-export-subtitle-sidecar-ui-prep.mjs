// DOM-independent subtitle sidecar export rules: format selection validation,
// language-suffixed filenames with collision avoidance, burn-in mutual exclusion,
// and JSON command roundtrip so UI, AI API, and recipes share one operation.

export const FORMATS = Object.freeze({ SRT: 'srt', VTT: 'vtt' });
export const MODES = Object.freeze({ BURN_IN: 'burn-in', SIDECAR: 'sidecar' });
export const COMMAND_TYPE = 'export.subtitle.sidecar';
export const VERSION = 1;

const FORMAT_VALUES = new Set(Object.values(FORMATS));
const MODE_VALUES = new Set(Object.values(MODES));
const LANGUAGE_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

function typeError(message) { throw new TypeError(message); }
function rangeError(message) { throw new RangeError(message); }
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeLanguage(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') typeError('language must be a string or null');
  const trimmed = value.trim();
  if (!LANGUAGE_RE.test(trimmed)) rangeError(`invalid language code: ${value}`);
  return trimmed.split('-').map((part, index) => {
    if (index === 0) return part.toLowerCase();
    return part.length === 2 ? part.toUpperCase() : part.toLowerCase();
  }).join('-');
}

function normalizeOutputName(value) {
  if (typeof value !== 'string') typeError('outputName must be a string');
  const name = value.trim();
  if (name === '' || name === '.' || name === '..') rangeError('outputName must be non-empty');
  if (/[\\/]/.test(name)) rangeError('outputName must not contain path separators');
  if (CONTROL_RE.test(name)) rangeError('outputName must not contain control characters');
  const base = baseNameOf(name);
  if (base === '' || base === '.' || base === '..') rangeError('outputName has no file base name');
  return name;
}

function baseNameOf(outputName) {
  const dot = outputName.lastIndexOf('.');
  if (dot === 0) return '';
  return dot > 0 ? outputName.slice(0, dot) : outputName;
}

function normalizeFormats(rawFormats, mode) {
  if (rawFormats === undefined || rawFormats === null) {
    return mode === MODES.SIDECAR ? [FORMATS.SRT] : [];
  }
  if (!Array.isArray(rawFormats)) typeError('formats must be an array');
  const seen = new Set();
  const formats = [];
  for (const raw of rawFormats) {
    if (typeof raw !== 'string') typeError('format must be a string');
    const format = raw.trim().toLowerCase();
    if (!FORMAT_VALUES.has(format)) rangeError(`unsupported subtitle format: ${raw}`);
    if (seen.has(format)) rangeError(`duplicate subtitle format: ${format}`);
    seen.add(format);
    formats.push(format);
  }
  if (mode === MODES.SIDECAR && formats.length === 0) {
    rangeError('sidecar mode requires at least one format');
  }
  if (mode === MODES.BURN_IN && formats.length > 0) {
    rangeError('burn-in mode cannot include sidecar formats');
  }
  return formats;
}

function normalizeCommand(raw) {
  if (!isPlainObject(raw)) typeError('command must be an object');
  if (raw.type !== undefined && raw.type !== COMMAND_TYPE) {
    rangeError(`invalid command type: ${raw.type}`);
  }
  if (raw.version !== undefined && raw.version !== VERSION) {
    rangeError(`unsupported version: ${raw.version}`);
  }
  if (!MODE_VALUES.has(raw.mode)) rangeError(`invalid subtitle mode: ${raw.mode}`);
  const outputName = normalizeOutputName(raw.outputName);
  const language = normalizeLanguage(raw.language);
  const formats = normalizeFormats(raw.formats, raw.mode);
  return Object.freeze({
    type: COMMAND_TYPE,
    version: VERSION,
    mode: raw.mode,
    formats: Object.freeze(formats),
    language,
    outputName,
  });
}

export function createSubtitleSidecarCommand(options = {}) {
  if (!isPlainObject(options)) typeError('options must be an object');
  const mode = options.mode === undefined ? MODES.SIDECAR : options.mode;
  return normalizeCommand({ ...options, mode });
}

export function validateCommand(command) {
  return normalizeCommand(command);
}

export function buildSidecarFileName(outputName, format, language = null, index = 1) {
  const name = normalizeOutputName(outputName);
  if (typeof format !== 'string' || !FORMAT_VALUES.has(format.trim().toLowerCase())) {
    rangeError(`unsupported subtitle format: ${format}`);
  }
  const lang = normalizeLanguage(language);
  if (!Number.isInteger(index) || index < 1) rangeError('index must be a positive integer');
  const parts = [baseNameOf(name)];
  if (lang) parts.push(lang);
  if (index > 1) parts.push(String(index));
  parts.push(format.trim().toLowerCase());
  return parts.join('.');
}

export function planSidecarOutput(rawCommand, existingNames = []) {
  const command = normalizeCommand(rawCommand);
  if (!Array.isArray(existingNames)) typeError('existingNames must be an array');
  const used = new Set();
  for (const name of existingNames) {
    if (typeof name !== 'string' || name.trim() === '') {
      typeError('existingNames must be non-empty strings');
    }
    used.add(name.trim().toLowerCase());
  }
  const files = [];
  if (command.mode === MODES.SIDECAR) {
    for (const format of command.formats) {
      let index = 1;
      let fileName;
      do {
        fileName = buildSidecarFileName(command.outputName, format, command.language, index);
        index += 1;
      } while (used.has(fileName.toLowerCase()));
      used.add(fileName.toLowerCase());
      files.push(Object.freeze({ format, fileName, language: command.language }));
    }
  }
  return Object.freeze({
    type: command.type,
    version: command.version,
    mode: command.mode,
    outputName: command.outputName,
    language: command.language,
    formats: command.formats,
    files: Object.freeze(files),
  });
}

export function serializeCommand(command) {
  return JSON.stringify(normalizeCommand(command));
}

export function deserializeCommand(json) {
  if (typeof json !== 'string') typeError('json must be a string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    typeError('invalid JSON command');
  }
  return normalizeCommand(parsed);
}
