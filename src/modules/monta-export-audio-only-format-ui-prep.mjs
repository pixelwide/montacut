export const AUDIO_ONLY_SCHEMA = 'monta.audioOnlyExport.v1';
export const AUDIO_ONLY_OPERATION = 'export_audio_only';

// Platform boundary: encoders are resolved here and may be overridden per host.
export const AUDIO_FORMATS = Object.freeze({
  wav: Object.freeze({
    sampleRates: Object.freeze([8000, 11025, 16000, 22050, 24000, 32000, 44100, 48000, 96000]),
    bitratesKbps: Object.freeze([]),
    defaultEncoder: 'pcm_s16le',
  }),
  mp3: Object.freeze({
    sampleRates: Object.freeze([8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]),
    bitratesKbps: Object.freeze([64, 96, 128, 160, 192, 256, 320]),
    defaultEncoder: 'libmp3lame',
  }),
});

export const ALLOWED_CHANNELS = Object.freeze([1, 2]);

export class AudioOnlyExportError extends Error {
  constructor(errors) {
    super(errors.map((e) => `${e.field}: ${e.message}`).join('; '));
    this.name = 'AudioOnlyExportError';
    this.code = 'AUDIO_ONLY_EXPORT_INVALID';
    this.errors = errors;
  }
}

const isInt = (n) => Number.isInteger(n);

function validateFileName(fileName, format, fail) {
  if (typeof fileName !== 'string' || fileName.trim() === '') {
    fail('fileName', 'invalid_file_name', 'fileName must be a non-empty string');
    return null;
  }
  if (/[/\\]/.test(fileName)) {
    fail('fileName', 'invalid_file_name', 'fileName must not contain path separators');
    return null;
  }
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0 || dot === fileName.length - 1) {
    fail('fileName', 'invalid_file_name', 'fileName must have a base name and extension');
    return null;
  }
  const ext = fileName.slice(dot + 1).toLowerCase();
  if (format && ext !== format) {
    fail('fileName', 'extension_mismatch', `fileName extension ".${ext}" must match format "${format}"`);
    return null;
  }
  return `${fileName.slice(0, dot)}.${format ?? ext}`;
}

export function validateAudioOnlyExport(input) {
  const errors = [];
  const fail = (field, code, message) => errors.push({ field, code, message });
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    fail('config', 'invalid_input', 'config must be an object');
    return { ok: false, errors, value: null };
  }
  const { format, sampleRate, bitrateKbps, channels, startMs, endMs, durationMs, fileName } = input;
  const spec = Object.prototype.hasOwnProperty.call(AUDIO_FORMATS, format) ? AUDIO_FORMATS[format] : null;
  if (!spec) {
    fail('format', 'invalid_format', `format must be one of: ${Object.keys(AUDIO_FORMATS).join(', ')}`);
  } else if (!spec.sampleRates.includes(sampleRate)) {
    fail('sampleRate', 'unsupported_sample_rate', `${format} supports sample rates: ${spec.sampleRates.join(', ')}`);
  }
  if (format === 'mp3') {
    if (!spec.bitratesKbps.includes(bitrateKbps)) {
      fail('bitrateKbps', 'unsupported_bitrate', `mp3 supports bitrates (kbps): ${spec.bitratesKbps.join(', ')}`);
    }
  } else if (format === 'wav' && bitrateKbps !== undefined && bitrateKbps !== null) {
    fail('bitrateKbps', 'unsupported_bitrate', 'wav is lossless; bitrateKbps must be null or omitted');
  }
  if (!ALLOWED_CHANNELS.includes(channels)) {
    fail('channels', 'invalid_channels', `channels must be one of: ${ALLOWED_CHANNELS.join(', ')}`);
  }
  const startOk = isInt(startMs) && startMs >= 0;
  if (!startOk) fail('startMs', 'invalid_start', 'startMs must be an integer >= 0');
  const endOk = isInt(endMs) && endMs > 0;
  if (!endOk) fail('endMs', 'invalid_end', 'endMs must be an integer > 0');
  if (startOk && endOk && endMs <= startMs) {
    fail('endMs', 'end_before_start', 'endMs must be greater than startMs');
  }
  let durationOut = null;
  if (durationMs !== undefined && durationMs !== null) {
    if (!isInt(durationMs) || durationMs <= 0) {
      fail('durationMs', 'invalid_duration', 'durationMs must be an integer > 0');
    } else {
      durationOut = durationMs;
      if (endOk && endMs > durationMs) {
        fail('endMs', 'end_exceeds_duration', 'endMs must not exceed durationMs');
      }
    }
  }
  const normalizedName = validateFileName(fileName, spec ? format : null, fail);
  if (errors.length > 0) return { ok: false, errors, value: null };
  return {
    ok: true,
    errors: [],
    value: {
      format,
      sampleRate,
      bitrateKbps: format === 'mp3' ? bitrateKbps : null,
      channels,
      startMs,
      endMs,
      durationMs: durationOut,
      fileName: normalizedName,
    },
  };
}

export function resolveEncoder(format, encoderOverrides = {}) {
  const spec = Object.prototype.hasOwnProperty.call(AUDIO_FORMATS, format) ? AUDIO_FORMATS[format] : null;
  if (!spec) {
    throw new AudioOnlyExportError([{ field: 'format', code: 'invalid_format', message: `unknown format: ${format}` }]);
  }
  return (encoderOverrides && encoderOverrides[format]) || spec.defaultEncoder;
}

export function serializeAudioOnlyExport(input) {
  const result = validateAudioOnlyExport(input);
  if (!result.ok) throw new AudioOnlyExportError(result.errors);
  return JSON.stringify({ schema: AUDIO_ONLY_SCHEMA, ...result.value });
}

export function deserializeAudioOnlyExport(json) {
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, errors: [{ field: 'json', code: 'invalid_json', message: 'invalid JSON' }], value: null };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, errors: [{ field: 'json', code: 'invalid_input', message: 'serialized config must be an object' }], value: null };
  }
  if (parsed.schema !== AUDIO_ONLY_SCHEMA) {
    return { ok: false, errors: [{ field: 'schema', code: 'invalid_schema', message: `schema must be ${AUDIO_ONLY_SCHEMA}` }], value: null };
  }
  const { schema: _schema, ...config } = parsed;
  return validateAudioOnlyExport(config);
}

export function toAudioOnlyOperation(input) {
  const result = validateAudioOnlyExport(input);
  if (!result.ok) throw new AudioOnlyExportError(result.errors);
  return { op: AUDIO_ONLY_OPERATION, version: 1, params: result.value };
}

export function fromAudioOnlyOperation(operation) {
  if (operation === null || typeof operation !== 'object' || Array.isArray(operation)) {
    return { ok: false, errors: [{ field: 'operation', code: 'invalid_input', message: 'operation must be an object' }], value: null };
  }
  const errors = [];
  if (operation.op !== AUDIO_ONLY_OPERATION) {
    errors.push({ field: 'op', code: 'invalid_op', message: `op must be ${AUDIO_ONLY_OPERATION}` });
  }
  if (operation.version !== 1) {
    errors.push({ field: 'version', code: 'unsupported_version', message: 'version must be 1' });
  }
  if (errors.length > 0) return { ok: false, errors, value: null };
  const result = validateAudioOnlyExport(operation.params);
  return result.ok ? { ok: true, errors: [], value: { op: AUDIO_ONLY_OPERATION, version: 1, params: result.value } } : result;
}
