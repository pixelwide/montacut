import { ImportCtaError } from './errors.mjs';
import { getPlatformAdapter } from './platform.mjs';

export const MEDIA_KINDS = Object.freeze({
  VIDEO: 'video',
  AUDIO: 'audio',
});

export const SUPPORTED_FORMATS = Object.freeze({
  video: Object.freeze(['mp4', 'mov', 'mkv', 'webm', 'avi']),
  audio: Object.freeze(['wav', 'mp3', 'm4a']),
});

const VIDEO_EXTENSIONS = new Set(SUPPORTED_FORMATS.video);
const AUDIO_EXTENSIONS = new Set(SUPPORTED_FORMATS.audio);

export const ACCEPT_ATTRIBUTE = Object.freeze(
  [...SUPPORTED_FORMATS.video, ...SUPPORTED_FORMATS.audio].map((ext) => `.${ext}`).join(','),
);

/** 첫 화면에 한 줄로 보여주는 짧은 지원 형식 안내. */
export const SUPPORTED_FORMAT_HINT = 'MP4·MOV·MKV·WebM·AVI / WAV·MP3·M4A';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

function baseNameOf(value) {
  const normalized = value.normalize('NFC').replace(/\\/g, '/');
  const parts = normalized.split('/');
  return parts[parts.length - 1] ?? '';
}

export function getExtension(nameOrPath) {
  if (!isNonEmptyString(nameOrPath)) {
    throw new ImportCtaError('INVALID_INPUT', 'file name or path must be a non-empty string');
  }
  const base = baseNameOf(nameOrPath);
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function classifyFile(file) {
  if (!isObject(file)) {
    throw new ImportCtaError('INVALID_INPUT', 'file must be an object');
  }
  const path = isNonEmptyString(file.path) ? file.path : null;
  const rawName = isNonEmptyString(file.name)
    ? file.name
    : path !== null
      ? baseNameOf(path)
      : '';
  if (!isNonEmptyString(rawName)) {
    throw new ImportCtaError('INVALID_INPUT', 'file must include a non-empty name or path');
  }
  const name = baseNameOf(rawName) || rawName;
  const extension = getExtension(name);
  const kind = VIDEO_EXTENSIONS.has(extension)
    ? MEDIA_KINDS.VIDEO
    : AUDIO_EXTENSIONS.has(extension)
      ? MEDIA_KINDS.AUDIO
      : null;

  if (!kind) {
    return {
      supported: false,
      name,
      path,
      kind: null,
      extension: extension || null,
      reason: 'unsupported-format',
    };
  }
  return { supported: true, name, path, kind, extension };
}

export function classifyFiles(files, { platform = 'darwin' } = {}) {
  if (!Array.isArray(files)) {
    throw new ImportCtaError('INVALID_INPUT', 'files must be an array');
  }
  const adapter = getPlatformAdapter(platform);
  const seen = new Set();
  const accepted = [];
  const rejected = [];
  const duplicates = [];

  for (const file of files) {
    const result = classifyFile(file);
    const key =
      result.path !== null
        ? `path:${adapter.pathKey(result.path)}`
        : `name:${result.name.toLowerCase()}`;
    if (seen.has(key)) {
      duplicates.push(result.name);
      continue;
    }
    seen.add(key);

    if (result.supported) {
      accepted.push({
        name: result.name,
        path: result.path,
        kind: result.kind,
        extension: result.extension,
      });
    } else {
      rejected.push({
        name: result.name,
        path: result.path,
        extension: result.extension,
        reason: result.reason,
      });
    }
  }

  return { accepted, rejected, duplicates };
}
