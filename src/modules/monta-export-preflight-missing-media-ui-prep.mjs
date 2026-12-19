// DOM-free pure module: MontaCut pre-export missing/offline media preflight.
// Platform-agnostic: no fs/path/electron/DOM access. Paths are opaque strings.

export const AVAILABILITY = Object.freeze({ ONLINE: 'online', OFFLINE: 'offline', MISSING: 'missing' });
export const ISSUE = Object.freeze({
  MISSING_ORIGINAL: 'missing-original',
  OFFLINE_ORIGINAL: 'offline-original',
  INSUFFICIENT_LENGTH: 'insufficient-length',
});
export const VERDICT = Object.freeze({ OK: 'ok', WARNING: 'warning', BLOCKED: 'blocked' });
const AVAIL = Object.values(AVAILABILITY);
const VERDICTS = Object.values(VERDICT);

// Operation descriptor: AI API / recipe callers use the same id + schemas.
const CLIP_PROPS = {
  clipId: { type: 'string' }, mediaId: { type: 'string' }, sourcePath: { type: 'string' },
  availability: { enum: AVAIL }, durationSec: { type: 'number' },
  trimStartSec: { type: 'number', default: 0 }, trimEndSec: { type: 'number', default: 'durationSec' },
};
export const PREFLIGHT_OPERATION = Object.freeze({
  id: 'montacut.export.preflight',
  version: 1,
  title: 'Pre-export missing/offline media preflight',
  inputSchema: {
    type: 'object', required: ['clips'],
    properties: {
      clips: { type: 'array', items: {
        type: 'object', required: ['clipId', 'sourcePath', 'availability', 'durationSec'], properties: CLIP_PROPS,
      } },
      relinks: { type: 'array', items: { type: 'object', properties: {
        mediaId: { type: 'string' }, sourcePath: { type: 'string' },
        availability: { enum: AVAIL }, durationSec: { type: 'number' },
      } } },
    },
  },
  outputSchema: {
    type: 'object', required: ['verdict', 'blocking', 'warnings', 'missingMedia', 'checkedClipCount'],
    properties: {
      verdict: { enum: VERDICTS }, blocking: { type: 'array' }, warnings: { type: 'array' },
      missingMedia: { type: 'array' }, checkedClipCount: { type: 'number' },
    },
  },
});

const fail = (message) => {
  const err = new Error(`preflight input: ${message}`); err.code = 'E_PREFLIGHT_INPUT'; throw err;
};
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonEmptyStr = (v) => typeof v === 'string' && v.trim().length > 0;

const normalizeClip = (raw, index) => {
  const at = `clips[${index}]`;
  if (!isPlainObject(raw)) fail(`${at} must be an object`);
  if (!nonEmptyStr(raw.clipId)) fail(`${at}.clipId must be a non-empty string`);
  if (raw.mediaId !== undefined && !nonEmptyStr(raw.mediaId)) fail(`${at}.mediaId must be a non-empty string`);
  if (!nonEmptyStr(raw.sourcePath)) fail(`${at}.sourcePath must be a non-empty string`);
  if (!AVAIL.includes(raw.availability)) fail(`${at}.availability is invalid`);
  if (!isFiniteNum(raw.durationSec) || raw.durationSec <= 0) fail(`${at}.durationSec must be positive finite`);
  const trimStartSec = raw.trimStartSec === undefined ? 0 : raw.trimStartSec;
  if (!isFiniteNum(trimStartSec) || trimStartSec < 0) fail(`${at}.trimStartSec must be >= 0 finite`);
  const trimEndSec = raw.trimEndSec === undefined ? raw.durationSec : raw.trimEndSec;
  if (!isFiniteNum(trimEndSec) || trimEndSec <= trimStartSec) fail(`${at}.trimEndSec must be > trimStartSec`);
  return {
    clipId: raw.clipId, mediaId: raw.mediaId ?? null, sourcePath: raw.sourcePath,
    availability: raw.availability, durationSec: raw.durationSec, trimStartSec, trimEndSec,
  };
};

const mediaKeyOf = (clip) => clip.mediaId ?? clip.sourcePath;

const normalizeRelinks = (relinks) => {
  if (relinks === undefined) return new Map();
  if (!Array.isArray(relinks)) fail('relinks must be an array when present');
  const map = new Map();
  relinks.forEach((entry, i) => {
    const at = `relinks[${i}]`;
    if (!isPlainObject(entry)) fail(`${at} must be an object`);
    if (entry.mediaId === undefined && entry.sourcePath === undefined) fail(`${at} requires mediaId or sourcePath`);
    if (entry.mediaId !== undefined && !nonEmptyStr(entry.mediaId)) fail(`${at}.mediaId must be non-empty string`);
    if (entry.sourcePath !== undefined && !nonEmptyStr(entry.sourcePath)) fail(`${at}.sourcePath must be non-empty string`);
    const availability = entry.availability ?? AVAILABILITY.ONLINE;
    if (!AVAIL.includes(availability)) fail(`${at}.availability is invalid`);
    if (entry.durationSec !== undefined && (!isFiniteNum(entry.durationSec) || entry.durationSec <= 0)) fail(`${at}.durationSec must be positive finite`);
    map.set(entry.mediaId ?? entry.sourcePath, {
      sourcePath: entry.sourcePath, availability, durationSec: entry.durationSec,
    });
  });
  return map;
};

export function relinkClips(clips, relinks) {
  if (!Array.isArray(clips)) fail('clips must be an array');
  const map = normalizeRelinks(relinks);
  return clips.map((raw, i) => {
    const clip = normalizeClip(raw, i);
    const patch = map.get(mediaKeyOf(clip));
    if (!patch) return clip;
    return normalizeClip({
      ...clip,
      sourcePath: patch.sourcePath ?? clip.sourcePath,
      availability: patch.availability,
      durationSec: patch.durationSec ?? clip.durationSec,
    }, i);
  });
}

export function evaluatePreflight(input) {
  if (!isPlainObject(input)) fail('input must be an object');
  if (!Array.isArray(input.clips)) fail('clips must be an array');
  const seen = new Set();
  const clips = input.clips.map((raw, i) => {
    const clip = normalizeClip(raw, i);
    if (seen.has(clip.clipId)) fail(`duplicate clipId: ${clip.clipId}`);
    seen.add(clip.clipId);
    return clip;
  });
  const effective = relinkClips(clips, input.relinks);
  const blocking = [];
  const warnings = [];
  const missingByKey = new Map();

  for (const clip of effective) {
    const key = mediaKeyOf(clip);
    if (clip.availability !== AVAILABILITY.ONLINE) {
      const kind = clip.availability === AVAILABILITY.MISSING
        ? ISSUE.MISSING_ORIGINAL : ISSUE.OFFLINE_ORIGINAL;
      blocking.push({ clipId: clip.clipId, mediaKey: key, kind, sourcePath: clip.sourcePath });
      if (!missingByKey.has(key)) {
        missingByKey.set(key, {
          mediaKey: key, mediaId: clip.mediaId, sourcePath: clip.sourcePath,
          availability: clip.availability, clipIds: [],
        });
      }
      missingByKey.get(key).clipIds.push(clip.clipId);
    }
    if (clip.trimEndSec > clip.durationSec) {
      warnings.push({
        clipId: clip.clipId, mediaKey: key, kind: ISSUE.INSUFFICIENT_LENGTH,
        requiredEndSec: clip.trimEndSec, availableSec: clip.durationSec,
        shortfallSec: Number((clip.trimEndSec - clip.durationSec).toFixed(6)),
      });
    }
  }

  const verdict = blocking.length > 0 ? VERDICT.BLOCKED : warnings.length > 0 ? VERDICT.WARNING : VERDICT.OK;
  return { verdict, blocking, warnings, missingMedia: [...missingByKey.values()], checkedClipCount: effective.length };
}

// AI API / recipe entry point: same computation as evaluatePreflight.
export function runPreflightOperation(request) {
  if (!isPlainObject(request)) fail('operation request must be an object');
  if (request.operation !== PREFLIGHT_OPERATION.id) fail(`unsupported operation: ${String(request.operation)}`);
  return evaluatePreflight(request.input);
}

const validateResult = (result) => {
  if (!isPlainObject(result)) fail('result must be an object');
  if (!VERDICTS.includes(result.verdict)) fail('result.verdict is invalid');
  for (const key of ['blocking', 'warnings', 'missingMedia']) {
    if (!Array.isArray(result[key])) fail(`result.${key} must be an array`);
  }
  if (!Number.isInteger(result.checkedClipCount) || result.checkedClipCount < 0) fail('result.checkedClipCount must be non-negative integer');
};

export function serializePreflight(result) {
  validateResult(result);
  return JSON.stringify({ schemaVersion: PREFLIGHT_OPERATION.version, result });
}

export function deserializePreflight(text) {
  if (typeof text !== 'string') fail('serialized preflight must be a string');
  let parsed;
  try { parsed = JSON.parse(text); } catch { fail('serialized preflight is not valid JSON'); }
  if (!isPlainObject(parsed) || parsed.schemaVersion !== PREFLIGHT_OPERATION.version) {
    fail('serialized preflight schemaVersion mismatch');
  }
  validateResult(parsed.result);
  return parsed.result;
}
