// Pure, DOM-free pre-export timeline health warning list UI state module (MontaCut prep).
// It does not analyze media or render: it only manages state transitions for supplied check results.
// Reuses the existing timeline gap finder and missing/offline media preflight modules.

import { findGaps, formatTime } from './monta-timeline-gap-find-nav-ui-prep.mjs';
import { evaluatePreflight } from './monta-export-preflight-missing-media-ui-prep.mjs';

export const TIMELINE_HEALTH_WARNING_VERSION = 1;
export const TIMELINE_HEALTH_WARNING_KIND = 'timeline-health-warning';
export const TIMELINE_HEALTH_WARNING_VIEW_KIND = 'timeline-health-warning-view';
export const TIMELINE_HEALTH_WARNING_OPERATION_ID = 'montacut.timeline.healthWarnings';

export const TIMELINE_HEALTH_WARNING_TYPES = Object.freeze([
  'gap',
  'black-frame',
  'long-silence',
  'clip-overlap',
  'offline-media',
  'subtitle-overlap',
]);

export const TIMELINE_HEALTH_WARNING_SEVERITIES = Object.freeze(['blocking', 'warning', 'info']);

export const TIMELINE_HEALTH_DEFAULT_SEVERITY = Object.freeze({
  gap: 'warning',
  'black-frame': 'warning',
  'long-silence': 'info',
  'clip-overlap': 'warning',
  'offline-media': 'blocking',
  'subtitle-overlap': 'warning',
});

export const TIMELINE_HEALTH_SEVERITY_RANK = Object.freeze({
  info: 1,
  warning: 2,
  blocking: 3,
});

export const TIMELINE_HEALTH_TYPE_LABELS = Object.freeze({
  gap: '빈 구간',
  'black-frame': '검은 프레임',
  'long-silence': '긴 무음',
  'clip-overlap': '클립 겹침',
  'offline-media': '오프라인 미디어',
  'subtitle-overlap': '자막 겹침',
});

export const TIMELINE_HEALTH_SEVERITY_LABELS = Object.freeze({
  blocking: '차단',
  warning: '경고',
  info: '참고',
});

export const TIMELINE_HEALTH_WARNING_ICONS = Object.freeze({
  gap: 'square-dashed',
  'black-frame': 'square',
  'long-silence': 'volume-x',
  'clip-overlap': 'layers',
  'offline-media': 'cloud-off',
  'subtitle-overlap': 'captions',
});

export const TIMELINE_HEALTH_SEVERITY_ICONS = Object.freeze({
  blocking: 'octagon-x',
  warning: 'triangle-alert',
  info: 'circle-info',
});

export const TIMELINE_HEALTH_STATUS_ICONS = Object.freeze({
  active: 'circle-alert',
  ignored: 'eye-off',
  resolved: 'circle-check',
});

export const TIMELINE_HEALTH_EXPORT_STATUS_ICONS = Object.freeze({
  blocked: 'octagon-x',
  warning: 'triangle-alert',
  ok: 'circle-check',
});

export const TIMELINE_HEALTH_BLOCK_REASONS = Object.freeze({
  INVALID_INPUT: 'invalid-input',
  INVALID_STATE: 'invalid-state',
  INVALID_COMMAND: 'invalid-command',
  UNKNOWN_COMMAND: 'unknown-command',
  INVALID_FILTER: 'invalid-filter',
  INVALID_MARK: 'invalid-mark',
  INVALID_RECIPE: 'invalid-recipe',
  WARNING_NOT_FOUND: 'warning-not-found',
});

export class TimelineHealthWarningError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TimelineHealthWarningError';
    this.code = code;
  }
}

const fail = (code, message) => {
  throw new TimelineHealthWarningError(code, message);
};

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonEmptyStr = (value) => typeof value === 'string' && value.trim().length > 0;
const isFiniteNum = (value) => typeof value === 'number' && Number.isFinite(value);
const round = (value) => Math.round(value * 1e6) / 1e6;

const TYPE_ALIASES = new Map([
  ['gap', 'gap'],
  ['gaps', 'gap'],
  ['empty-gap', 'gap'],
  ['emptygap', 'gap'],
  ['빈구간', 'gap'],
  ['빈 구간', 'gap'],
  ['black-frame', 'black-frame'],
  ['blackframe', 'black-frame'],
  ['black', 'black-frame'],
  ['검은프레임', 'black-frame'],
  ['검은 프레임', 'black-frame'],
  ['long-silence', 'long-silence'],
  ['longsilence', 'long-silence'],
  ['silence', 'long-silence'],
  ['긴무음', 'long-silence'],
  ['긴 무음', 'long-silence'],
  ['clip-overlap', 'clip-overlap'],
  ['clipoverlap', 'clip-overlap'],
  ['overlap', 'clip-overlap'],
  ['클립겹침', 'clip-overlap'],
  ['클립 겹침', 'clip-overlap'],
  ['offline-media', 'offline-media'],
  ['offlinemedia', 'offline-media'],
  ['offline', 'offline-media'],
  ['missing-media', 'offline-media'],
  ['media-offline', 'offline-media'],
  ['오프라인미디어', 'offline-media'],
  ['오프라인 미디어', 'offline-media'],
  ['subtitle-overlap', 'subtitle-overlap'],
  ['subtitleoverlap', 'subtitle-overlap'],
  ['subtitle', 'subtitle-overlap'],
  ['자막겹침', 'subtitle-overlap'],
  ['자막 겹침', 'subtitle-overlap'],
]);

const SEVERITY_ALIASES = new Map([
  ['blocking', 'blocking'],
  ['block', 'blocking'],
  ['blocker', 'blocking'],
  ['critical', 'blocking'],
  ['error', 'blocking'],
  ['차단', 'blocking'],
  ['warning', 'warning'],
  ['warn', 'warning'],
  ['경고', 'warning'],
  ['info', 'info'],
  ['information', 'info'],
  ['hint', 'info'],
  ['notice', 'info'],
  ['참고', 'info'],
]);

function normalizeWarningType(type) {
  if (typeof type !== 'string' || type.trim() === '') {
    fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'warning type must be a non-empty string');
  }
  const key = type.trim().toLowerCase();
  const normalized = TYPE_ALIASES.get(key) ?? (TIMELINE_HEALTH_WARNING_TYPES.includes(key) ? key : null);
  if (!normalized) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, `unknown warning type: ${type}`);
  return normalized;
}

function normalizeWarningSeverity(severity) {
  if (typeof severity !== 'string' || severity.trim() === '') {
    fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'warning severity must be a non-empty string');
  }
  const key = severity.trim().toLowerCase();
  const normalized = SEVERITY_ALIASES.get(key) ?? (TIMELINE_HEALTH_WARNING_SEVERITIES.includes(key) ? key : null);
  if (!normalized) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, `unknown warning severity: ${severity}`);
  return normalized;
}

export function classifyWarning(type, severity) {
  const normalizedType = normalizeWarningType(type);
  const normalizedSeverity = severity === undefined || severity === null || severity === ''
    ? TIMELINE_HEALTH_DEFAULT_SEVERITY[normalizedType]
    : normalizeWarningSeverity(severity);
  return {
    type: normalizedType,
    severity: normalizedSeverity,
    blocking: normalizedSeverity === 'blocking',
    severityRank: TIMELINE_HEALTH_SEVERITY_RANK[normalizedSeverity],
    typeLabel: TIMELINE_HEALTH_TYPE_LABELS[normalizedType],
    severityLabel: TIMELINE_HEALTH_SEVERITY_LABELS[normalizedSeverity],
    typeIcon: TIMELINE_HEALTH_WARNING_ICONS[normalizedType],
    severityIcon: TIMELINE_HEALTH_SEVERITY_ICONS[normalizedSeverity],
  };
}

function normalizeTrackId(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (nonEmptyStr(value)) return value.trim();
  return null;
}

function normalizeRange(raw, label) {
  if (!isPlainObject(raw)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, `${label} must be an object`);
  const rawStart = raw.start ?? raw.from ?? raw.begin ?? 0;
  if (!isFiniteNum(rawStart) || rawStart < 0) {
    fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, `${label}.start must be a finite number >= 0`);
  }
  const start = round(rawStart);
  let rawEnd = raw.end ?? raw.to ?? raw.finish;
  if (rawEnd === undefined && isFiniteNum(raw.duration)) rawEnd = start + raw.duration;
  if (rawEnd === undefined) rawEnd = start;
  if (!isFiniteNum(rawEnd) || rawEnd < 0) {
    fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, `${label}.end must be a finite number >= 0`);
  }
  const end = round(rawEnd);
  if (end < start) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, `${label}.end must be >= start`);
  return { start, end, duration: round(end - start) };
}

function cloneJsonValue(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return value;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return String(value);
  }
}

const METADATA_FIELDS = [
  'clipId', 'clipIds', 'conflictClipId', 'mediaId', 'mediaKey', 'sourcePath',
  'subtitleId', 'subtitleIds', 'level', 'preflightKind', 'kind',
];

function extractMetadata(raw) {
  const metadata = {};
  if (isPlainObject(raw.metadata)) {
    for (const [key, value] of Object.entries(raw.metadata)) {
      metadata[key] = cloneJsonValue(value);
    }
  }
  if (isPlainObject(raw.meta)) {
    for (const [key, value] of Object.entries(raw.meta)) {
      if (metadata[key] === undefined) metadata[key] = cloneJsonValue(value);
    }
  }
  for (const key of METADATA_FIELDS) {
    if (raw[key] !== undefined && metadata[key] === undefined) metadata[key] = cloneJsonValue(raw[key]);
  }
  return metadata;
}

function makeWarningKey(type, trackId, start, end, raw) {
  if (nonEmptyStr(raw.key)) return raw.key.trim();
  const refCandidates = [
    raw.refId,
    raw.clipId,
    raw.conflictClipId,
    raw.mediaId,
    raw.mediaKey,
    raw.sourcePath,
    raw.subtitleId,
    Array.isArray(raw.clipIds) ? raw.clipIds.join('+') : undefined,
    Array.isArray(raw.subtitleIds) ? raw.subtitleIds.join('+') : undefined,
  ];
  const ref = refCandidates.find((value) => nonEmptyStr(value)) ?? '';
  const base = `${type}|${trackId ?? '-'}|${start}|${end}`;
  return ref ? `${base}|${ref}` : base;
}

function normalizeMarks(rawMarks) {
  if (rawMarks === undefined || rawMarks === null) return {};
  if (!isPlainObject(rawMarks)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_STATE, 'marks must be an object');
  const marks = {};
  for (const [key, value] of Object.entries(rawMarks)) {
    if (!nonEmptyStr(key) || !isPlainObject(value)) {
      fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_STATE, 'marks entries must be objects keyed by warning key');
    }
    const ignoredRaw = value.ignored ?? false;
    const resolvedRaw = value.resolved ?? false;
    if (typeof ignoredRaw !== 'boolean' || typeof resolvedRaw !== 'boolean') {
      fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_STATE, `mark ${key} ignored/resolved must be booleans`);
    }
    const resolved = resolvedRaw;
    const ignored = !resolved && ignoredRaw;
    if (ignored || resolved) marks[key] = { ignored, resolved };
  }
  return marks;
}

function statusOf(ignored, resolved) {
  if (resolved) return 'resolved';
  if (ignored) return 'ignored';
  return 'active';
}

function normalizeWarningList(rawWarnings, marks = {}) {
  if (!Array.isArray(rawWarnings)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'warnings must be an array');
  const keyOccurrences = new Map();
  const seenIds = new Set();
  return rawWarnings.map((raw, index) => {
    const label = `warnings[${index}]`;
    if (!isPlainObject(raw)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, `${label} must be an object`);
    const type = normalizeWarningType(raw.type);
    const severity = raw.severity === undefined || raw.severity === null || raw.severity === ''
      ? TIMELINE_HEALTH_DEFAULT_SEVERITY[type]
      : normalizeWarningSeverity(raw.severity);
    const trackId = normalizeTrackId(raw.trackId ?? raw.track);
    const range = normalizeRange(raw, label);
    const rawPosition = raw.position === undefined ? range.start : raw.position;
    if (!isFiniteNum(rawPosition) || rawPosition < 0) {
      fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, `${label}.position must be a finite number >= 0`);
    }
    const position = round(rawPosition);

    const baseKey = makeWarningKey(type, trackId, range.start, range.end, raw);
    const occurrence = (keyOccurrences.get(baseKey) ?? 0) + 1;
    keyOccurrences.set(baseKey, occurrence);
    const key = occurrence > 1 ? `${baseKey}#${occurrence}` : baseKey;

    let id;
    if (nonEmptyStr(raw.id)) {
      id = raw.id.trim();
      if (seenIds.has(id)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, `duplicate warning id: ${id}`);
    } else {
      id = key;
      let suffix = 2;
      while (seenIds.has(id)) {
        id = `${key}#${suffix}`;
        suffix += 1;
      }
    }
    seenIds.add(id);

    const mark = marks[key];
    const ignored = Boolean(mark?.ignored);
    const resolved = Boolean(mark?.resolved) && !ignored;
    const metadata = extractMetadata(raw);
    const title = nonEmptyStr(raw.title) ? raw.title.trim() : TIMELINE_HEALTH_TYPE_LABELS[type];
    const message = nonEmptyStr(raw.message) ? raw.message : '';

    return {
      id,
      key,
      type,
      severity,
      trackId,
      start: range.start,
      end: range.end,
      duration: range.duration,
      position,
      title,
      message,
      metadata,
      ignored,
      resolved,
      status: statusOf(ignored, resolved),
    };
  });
}

function preflightBlockingToRawWarnings(preflightInputOrResult) {
  const isResult = isPlainObject(preflightInputOrResult)
    && typeof preflightInputOrResult.verdict === 'string'
    && Array.isArray(preflightInputOrResult.blocking);
  const preflightInput = isResult
    ? preflightInputOrResult
    : (isPlainObject(preflightInputOrResult) ? preflightInputOrResult : { clips: [] });
  const clips = Array.isArray(preflightInput.clips) ? preflightInput.clips : [];
  const preflightForCall = isResult
    ? preflightInput
    : {
        ...preflightInput,
        // The shared preflight snapshot requires a string mediaId when present; fill the
        // optional key from sourcePath/clipId so callers can omit mediaId.
        clips: clips.map((clip) => (
          isPlainObject(clip) && clip.mediaId === undefined
            ? { ...clip, mediaId: clip.sourcePath ?? clip.clipId }
            : clip
        )),
      };
  const result = isResult ? preflightInputOrResult : evaluatePreflight(preflightForCall);
  const clipMeta = new Map();
  for (const clip of clips) {
    if (isPlainObject(clip) && nonEmptyStr(clip.clipId)) clipMeta.set(clip.clipId, clip);
  }
  const raw = [];
  for (const item of Array.isArray(result.blocking) ? result.blocking : []) {
    if (!isPlainObject(item)) continue;
    const meta = clipMeta.get(item.clipId) ?? {};
    const start = isFiniteNum(meta.start)
      ? meta.start
      : isFiniteNum(meta.timelineStart) ? meta.timelineStart : 0;
    let end = start;
    if (isFiniteNum(meta.end)) end = meta.end;
    else if (isFiniteNum(meta.duration)) end = start + meta.duration;
    raw.push({
      type: 'offline-media',
      severity: 'blocking',
      trackId: meta.trackId ?? item.trackId,
      start,
      end,
      clipId: item.clipId,
      mediaId: meta.mediaId ?? item.mediaKey,
      mediaKey: item.mediaKey,
      sourcePath: item.sourcePath ?? meta.sourcePath,
      preflightKind: item.kind,
      title: nonEmptyStr(meta.title) ? meta.title : undefined,
    });
  }
  return raw;
}

function collectRawWarnings(input) {
  if (Array.isArray(input)) return input.map((item) => (isPlainObject(item) ? { ...item } : item));
  if (!isPlainObject(input)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'input must be an object or array');

  const out = [];
  const push = (items, defaultType, label) => {
    if (items === undefined) return;
    if (!Array.isArray(items)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, `${label} must be an array`);
    for (const item of items) {
      if (!isPlainObject(item)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, `${label} entries must be objects`);
      out.push({ ...item, type: item.type ?? defaultType });
    }
  };

  push(input.warnings, undefined, 'warnings');
  if (Array.isArray(input.gaps)) push(input.gaps, 'gap', 'gaps');
  else if (input.timeline !== undefined) {
    const minGapMs = input.minGapMs ?? input.gapMinMs ?? 0;
    const gaps = findGaps(input.timeline, { minGapMs });
    push(gaps, 'gap', 'timeline');
  }
  push(input.gapWarnings, 'gap', 'gapWarnings');
  push(input.blackFrames, 'black-frame', 'blackFrames');
  push(input.silences, 'long-silence', 'silences');
  push(input.longSilences, 'long-silence', 'longSilences');
  push(input.overlaps, 'clip-overlap', 'overlaps');
  push(input.clipOverlaps, 'clip-overlap', 'clipOverlaps');
  push(input.subtitleOverlaps, 'subtitle-overlap', 'subtitleOverlaps');

  if (Array.isArray(input.offlineMedia)) {
    push(input.offlineMedia, 'offline-media', 'offlineMedia');
  } else if (Array.isArray(input.missingMedia)) {
    push(input.missingMedia, 'offline-media', 'missingMedia');
  } else if (input.preflight !== undefined) {
    push(preflightBlockingToRawWarnings(input.preflight), undefined, 'preflight');
  } else if (input.preflightResult !== undefined) {
    push(preflightBlockingToRawWarnings(input.preflightResult), undefined, 'preflightResult');
  } else if (Array.isArray(input.blocking) && typeof input.verdict === 'string') {
    push(preflightBlockingToRawWarnings(input), undefined, 'preflight');
  } else if (Array.isArray(input.clips)) {
    push(preflightBlockingToRawWarnings({ clips: input.clips, relinks: input.relinks }), undefined, 'clips');
  }

  return out;
}

function normalizeFilterList(value, allowedValues, normalizeFn, label) {
  if (value === undefined || value === null || value === 'all' || value === '*') return [...allowedValues];
  if (!Array.isArray(value)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_FILTER, `${label} must be an array or 'all'`);
  const normalized = [];
  for (const item of value) {
    let next;
    try {
      next = normalizeFn(item);
    } catch (error) {
      fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_FILTER, `${label}: ${error?.message ?? String(error)}`);
    }
    if (!normalized.includes(next)) normalized.push(next);
  }
  return allowedValues.filter((item) => normalized.includes(item));
}

export function normalizeWarningFilter(filter) {
  if (filter === undefined || filter === null) {
    return {
      types: [...TIMELINE_HEALTH_WARNING_TYPES],
      severities: [...TIMELINE_HEALTH_WARNING_SEVERITIES],
    };
  }
  if (!isPlainObject(filter)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_FILTER, 'filter must be an object');
  let typesInput = filter.types;
  if (typesInput === undefined && filter.type !== undefined) {
    typesInput = filter.type === null || filter.type === 'all' ? 'all' : [filter.type];
  }
  let severitiesInput = filter.severities;
  if (severitiesInput === undefined && filter.severity !== undefined) {
    severitiesInput = filter.severity === null || filter.severity === 'all' ? 'all' : [filter.severity];
  }
  return {
    types: normalizeFilterList(typesInput, TIMELINE_HEALTH_WARNING_TYPES, normalizeWarningType, 'filter.types'),
    severities: normalizeFilterList(
      severitiesInput,
      TIMELINE_HEALTH_WARNING_SEVERITIES,
      normalizeWarningSeverity,
      'filter.severities',
    ),
  };
}

export function buildTimelineHealthWarnings(input) {
  const source = Array.isArray(input) ? { warnings: input } : input;
  if (!isPlainObject(source)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'input must be an object or array');
  const marks = normalizeMarks(source.marks);
  return normalizeWarningList(collectRawWarnings(source), marks);
}

export function createTimelineHealthWarningState(input = {}) {
  const source = Array.isArray(input) ? { warnings: input } : input;
  if (!isPlainObject(source)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'input must be an object or array');
  const marks = normalizeMarks(source.marks);
  const warnings = normalizeWarningList(collectRawWarnings(source), marks);
  const filter = normalizeWarningFilter(source.filter);
  const selectedWarningId = nonEmptyStr(source.selectedWarningId)
    && warnings.some((warning) => warning.id === source.selectedWarningId)
    ? source.selectedWarningId
    : null;
  return deepFreeze({
    version: TIMELINE_HEALTH_WARNING_VERSION,
    kind: TIMELINE_HEALTH_WARNING_KIND,
    warnings,
    marks,
    filter,
    selectedWarningId,
    playheadRequest: null,
    playheadRequestSeq: 0,
    revision: 0,
  });
}

function assertState(state) {
  if (!isPlainObject(state)
    || state.version !== TIMELINE_HEALTH_WARNING_VERSION
    || state.kind !== TIMELINE_HEALTH_WARNING_KIND
    || !Array.isArray(state.warnings)
    || !isPlainObject(state.marks)
    || !isPlainObject(state.filter)) {
    fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_STATE, 'invalid timeline health warning state');
  }
  return state;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function findWarning(state, warningId) {
  if (!nonEmptyStr(warningId)) return null;
  return state.warnings.find((warning) => warning.id === warningId) ?? null;
}

function requireWarning(state, warningId) {
  const warning = findWarning(state, warningId);
  if (!warning) fail(TIMELINE_HEALTH_BLOCK_REASONS.WARNING_NOT_FOUND, `warning not found: ${String(warningId)}`);
  return warning;
}

function warningMatchesFilter(warning, filter) {
  return filter.types.includes(warning.type) && filter.severities.includes(warning.severity);
}

function sortWarnings(warnings, sortBy = 'severity') {
  if (!Array.isArray(warnings)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'warnings must be an array');
  if (sortBy !== 'severity' && sortBy !== 'timeline') {
    fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, "sortBy must be 'severity' or 'timeline'");
  }
  const rank = (warning) => TIMELINE_HEALTH_SEVERITY_RANK[warning.severity] ?? 0;
  const copy = [...warnings];
  const compareTail = (a, b) => (a.start - b.start)
    || (b.end - a.end)
    || String(a.trackId ?? '').localeCompare(String(b.trackId ?? ''))
    || a.type.localeCompare(b.type)
    || a.key.localeCompare(b.key);
  if (sortBy === 'timeline') {
    copy.sort((a, b) => compareTail(a, b) || (rank(b) - rank(a)));
  } else {
    copy.sort((a, b) => (rank(b) - rank(a)) || compareTail(a, b));
  }
  return copy;
}

export function setWarningFilter(state, patch = {}) {
  assertState(state);
  if (!isPlainObject(patch)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_FILTER, 'filter patch must be an object');
  const nextInput = { ...state.filter };
  if ('types' in patch) nextInput.types = patch.types;
  else if ('type' in patch) nextInput.types = patch.type === null || patch.type === 'all' ? 'all' : [patch.type];
  if ('severities' in patch) nextInput.severities = patch.severities;
  else if ('severity' in patch) {
    nextInput.severities = patch.severity === null || patch.severity === 'all' ? 'all' : [patch.severity];
  }
  const filter = normalizeWarningFilter(nextInput);
  const selected = state.selectedWarningId
    ? state.warnings.find((warning) => warning.id === state.selectedWarningId)
    : null;
  const selectedWarningId = selected && warningMatchesFilter(selected, filter) ? selected.id : null;
  return deepFreeze({
    ...state,
    filter,
    selectedWarningId,
    revision: state.revision + 1,
  });
}

export function resetWarningFilter(state) {
  return setWarningFilter(state, { types: 'all', severities: 'all' });
}

export function toggleWarningFilterType(state, type, enabled) {
  assertState(state);
  const normalized = normalizeWarningType(type);
  const current = new Set(state.filter.types);
  const shouldEnable = enabled === undefined ? !current.has(normalized) : Boolean(enabled);
  if (shouldEnable) current.add(normalized);
  else current.delete(normalized);
  return setWarningFilter(state, { types: [...current] });
}

export function toggleWarningFilterSeverity(state, severity, enabled) {
  assertState(state);
  const normalized = normalizeWarningSeverity(severity);
  const current = new Set(state.filter.severities);
  const shouldEnable = enabled === undefined ? !current.has(normalized) : Boolean(enabled);
  if (shouldEnable) current.add(normalized);
  else current.delete(normalized);
  return setWarningFilter(state, { severities: [...current] });
}

export function getVisibleWarnings(state, options = {}) {
  assertState(state);
  if (!isPlainObject(options)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'options must be an object');
  const filtered = state.warnings.filter((warning) => warningMatchesFilter(warning, state.filter));
  return sortWarnings(filtered, options.sortBy ?? 'severity');
}

export function countWarnings(warnings, filter) {
  if (!Array.isArray(warnings)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'warnings must be an array');
  const activeFilter = filter === undefined ? null : normalizeWarningFilter(filter);
  const byType = Object.fromEntries(TIMELINE_HEALTH_WARNING_TYPES.map((type) => [type, 0]));
  const bySeverity = Object.fromEntries(TIMELINE_HEALTH_WARNING_SEVERITIES.map((severity) => [severity, 0]));
  const activeByType = Object.fromEntries(TIMELINE_HEALTH_WARNING_TYPES.map((type) => [type, 0]));
  const activeBySeverity = Object.fromEntries(TIMELINE_HEALTH_WARNING_SEVERITIES.map((severity) => [severity, 0]));
  const visibleByType = Object.fromEntries(TIMELINE_HEALTH_WARNING_TYPES.map((type) => [type, 0]));
  const visibleBySeverity = Object.fromEntries(TIMELINE_HEALTH_WARNING_SEVERITIES.map((severity) => [severity, 0]));

  const counts = {
    total: 0,
    active: 0,
    ignored: 0,
    resolved: 0,
    activeBlocking: 0,
    activeWarning: 0,
    activeInfo: 0,
    visibleTotal: 0,
    byType,
    bySeverity,
    activeByType,
    activeBySeverity,
    visibleByType,
    visibleBySeverity,
  };

  for (const warning of warnings) {
    if (!isPlainObject(warning) || !TIMELINE_HEALTH_WARNING_TYPES.includes(warning.type)) {
      fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'warnings must contain normalized warnings');
    }
    const status = warning.resolved ? 'resolved' : warning.ignored ? 'ignored' : 'active';
    counts.total += 1;
    counts.byType[warning.type] += 1;
    counts.bySeverity[warning.severity] += 1;
    if (status === 'active') {
      counts.active += 1;
      counts.activeByType[warning.type] += 1;
      counts.activeBySeverity[warning.severity] += 1;
      if (warning.severity === 'blocking') counts.activeBlocking += 1;
      else if (warning.severity === 'warning') counts.activeWarning += 1;
      else if (warning.severity === 'info') counts.activeInfo += 1;
    } else if (status === 'ignored') {
      counts.ignored += 1;
    } else {
      counts.resolved += 1;
    }
    if (!activeFilter || warningMatchesFilter(warning, activeFilter)) {
      counts.visibleTotal += 1;
      counts.visibleByType[warning.type] += 1;
      counts.visibleBySeverity[warning.severity] += 1;
    }
  }
  return counts;
}

export function summarizeTimelineHealthWarnings(state) {
  assertState(state);
  const counts = countWarnings(state.warnings, state.filter);
  return {
    ...counts,
    filter: state.filter,
    activeBlockingCount: counts.activeBlocking,
    canExport: counts.activeBlocking === 0,
  };
}

export function evaluateTimelineHealthExport(state) {
  assertState(state);
  const active = state.warnings.filter((warning) => !warning.ignored && !warning.resolved);
  const activeBlocking = active.filter((warning) => warning.severity === 'blocking');
  const activeWarnings = active.filter((warning) => warning.severity === 'warning');
  const activeInfos = active.filter((warning) => warning.severity === 'info');
  const ignoredBlocking = state.warnings.filter((warning) => warning.ignored && warning.severity === 'blocking');
  const resolvedBlocking = state.warnings.filter((warning) => warning.resolved && warning.severity === 'blocking');
  const canExport = activeBlocking.length === 0;
  const status = !canExport ? 'blocked' : activeWarnings.length > 0 ? 'warning' : 'ok';
  return {
    canExport,
    status,
    verdict: status,
    blockingCount: activeBlocking.length,
    warningCount: activeWarnings.length,
    infoCount: activeInfos.length,
    activeCount: active.length,
    ignoredCount: state.warnings.filter((warning) => warning.ignored).length,
    resolvedCount: state.warnings.filter((warning) => warning.resolved).length,
    blockingWarningIds: activeBlocking.map((warning) => warning.id),
    ignoredBlockingCount: ignoredBlocking.length,
    resolvedBlockingCount: resolvedBlocking.length,
    icon: TIMELINE_HEALTH_EXPORT_STATUS_ICONS[status],
  };
}

function hydrateWarnings(warnings, marks) {
  return warnings.map((warning) => {
    const mark = marks[warning.key];
    const resolved = Boolean(mark?.resolved);
    const ignored = !resolved && Boolean(mark?.ignored);
    return {
      ...warning,
      ignored,
      resolved,
      status: statusOf(ignored, resolved),
    };
  });
}

function setMarkInternal(state, warningId, ignored, resolved) {
  const warning = requireWarning(state, warningId);
  const marks = { ...state.marks };
  if (ignored || resolved) marks[warning.key] = { ignored, resolved };
  else delete marks[warning.key];
  return deepFreeze({
    ...state,
    warnings: hydrateWarnings(state.warnings, marks),
    marks,
    revision: state.revision + 1,
  });
}

export function setWarningMark(state, warningId, patch = {}) {
  assertState(state);
  if (!isPlainObject(patch)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_MARK, 'mark patch must be an object');
  const warning = requireWarning(state, warningId);
  if (!('ignored' in patch) && !('resolved' in patch)) {
    fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_MARK, 'mark patch requires ignored or resolved boolean');
  }
  if ('ignored' in patch && typeof patch.ignored !== 'boolean') {
    fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_MARK, 'mark ignored must be a boolean');
  }
  if ('resolved' in patch && typeof patch.resolved !== 'boolean') {
    fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_MARK, 'mark resolved must be a boolean');
  }
  let ignored = warning.ignored;
  let resolved = warning.resolved;
  if ('ignored' in patch) {
    ignored = patch.ignored;
    if (ignored) resolved = false;
  }
  if ('resolved' in patch) {
    resolved = patch.resolved;
    if (resolved) ignored = false;
  }
  return setMarkInternal(state, warningId, ignored, resolved);
}

export const ignoreWarning = (state, warningId) => setWarningMark(state, warningId, { ignored: true });
export const resolveWarning = (state, warningId) => setWarningMark(state, warningId, { resolved: true });
export const unignoreWarning = (state, warningId) => setWarningMark(state, warningId, { ignored: false });
export const unresolveWarning = (state, warningId) => setWarningMark(state, warningId, { resolved: false });
export const clearWarningMark = (state, warningId) => setWarningMark(state, warningId, { ignored: false, resolved: false });

export function toggleIgnoreWarning(state, warningId) {
  assertState(state);
  const warning = requireWarning(state, warningId);
  return warning.ignored
    ? setWarningMark(state, warningId, { ignored: false })
    : setWarningMark(state, warningId, { ignored: true });
}

export function toggleResolveWarning(state, warningId) {
  assertState(state);
  const warning = requireWarning(state, warningId);
  return warning.resolved
    ? setWarningMark(state, warningId, { resolved: false })
    : setWarningMark(state, warningId, { resolved: true });
}

export function selectWarning(state, warningId) {
  assertState(state);
  if (warningId === null || warningId === undefined) {
    if (state.selectedWarningId === null) return state;
    return deepFreeze({ ...state, selectedWarningId: null, revision: state.revision + 1 });
  }
  const warning = requireWarning(state, warningId);
  return deepFreeze({
    ...state,
    selectedWarningId: warning.id,
    revision: state.revision + 1,
  });
}

export function requestPlayheadMove(state, warningId, options = {}) {
  assertState(state);
  if (!isPlainObject(options)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'options must be an object');
  const warning = requireWarning(state, warningId);
  let position = warning.position;
  if (options.position !== undefined) {
    if (!isFiniteNum(options.position) || options.position < 0) {
      fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'position must be a finite number >= 0');
    }
    position = round(options.position);
  }
  const seq = state.playheadRequestSeq + 1;
  const request = {
    warningId: warning.id,
    key: warning.key,
    type: warning.type,
    severity: warning.severity,
    trackId: warning.trackId,
    start: warning.start,
    end: warning.end,
    position,
    seq,
    reason: 'warning-click',
  };
  return deepFreeze({
    ...state,
    selectedWarningId: warning.id,
    playheadRequest: request,
    playheadRequestSeq: seq,
    revision: state.revision + 1,
  });
}

export function clearPlayheadRequest(state) {
  assertState(state);
  if (state.playheadRequest === null) return state;
  return deepFreeze({
    ...state,
    playheadRequest: null,
    revision: state.revision + 1,
  });
}

export function recheckTimelineHealthWarnings(state, input) {
  assertState(state);
  const source = Array.isArray(input) ? { warnings: input } : input;
  if (!isPlainObject(source)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'recheck input must be an object or array');
  const warnings = normalizeWarningList(collectRawWarnings(source), state.marks);
  let playheadRequest = state.playheadRequest;
  if (playheadRequest && !warnings.some((warning) => warning.id === playheadRequest.warningId)) {
    playheadRequest = null;
  }
  let selectedWarningId = state.selectedWarningId;
  if (selectedWarningId) {
    const selected = warnings.find((warning) => warning.id === selectedWarningId);
    if (!selected || !warningMatchesFilter(selected, state.filter)) selectedWarningId = null;
  }
  return deepFreeze({
    ...state,
    warnings,
    selectedWarningId,
    playheadRequest,
    revision: state.revision + 1,
  });
}

export function buildTimelineHealthWarningView(state) {
  assertState(state);
  const visible = getVisibleWarnings(state);
  const counts = summarizeTimelineHealthWarnings(state);
  const exportState = evaluateTimelineHealthExport(state);
  const typeFilters = TIMELINE_HEALTH_WARNING_TYPES.map((type) => ({
    type,
    label: TIMELINE_HEALTH_TYPE_LABELS[type],
    icon: TIMELINE_HEALTH_WARNING_ICONS[type],
    enabled: state.filter.types.includes(type),
    count: counts.byType[type],
    activeCount: counts.activeByType[type],
  }));
  const severityFilters = TIMELINE_HEALTH_WARNING_SEVERITIES.map((severity) => ({
    severity,
    label: TIMELINE_HEALTH_SEVERITY_LABELS[severity],
    icon: TIMELINE_HEALTH_SEVERITY_ICONS[severity],
    enabled: state.filter.severities.includes(severity),
    count: counts.bySeverity[severity],
    activeCount: counts.activeBySeverity[severity],
  }));
  const rows = visible.map((warning) => ({
    id: warning.id,
    key: warning.key,
    type: warning.type,
    typeLabel: TIMELINE_HEALTH_TYPE_LABELS[warning.type],
    typeIcon: TIMELINE_HEALTH_WARNING_ICONS[warning.type],
    severity: warning.severity,
    severityLabel: TIMELINE_HEALTH_SEVERITY_LABELS[warning.severity],
    severityIcon: TIMELINE_HEALTH_SEVERITY_ICONS[warning.severity],
    severityRank: TIMELINE_HEALTH_SEVERITY_RANK[warning.severity],
    trackId: warning.trackId,
    start: warning.start,
    end: warning.end,
    duration: warning.duration,
    startLabel: formatTime(warning.start),
    endLabel: formatTime(warning.end),
    durationLabel: formatTime(warning.duration),
    title: warning.title,
    message: warning.message,
    status: warning.status,
    statusIcon: TIMELINE_HEALTH_STATUS_ICONS[warning.status],
    ignored: warning.ignored,
    resolved: warning.resolved,
    selected: state.selectedWarningId === warning.id,
    playheadTarget: warning.position,
    metadata: warning.metadata,
  }));
  return {
    kind: TIMELINE_HEALTH_WARNING_VIEW_KIND,
    icon: exportState.icon,
    export: {
      canExport: exportState.canExport,
      status: exportState.status,
      verdict: exportState.verdict,
      icon: exportState.icon,
      blockingCount: exportState.blockingCount,
      warningCount: exportState.warningCount,
      infoCount: exportState.infoCount,
      ignoredBlockingCount: exportState.ignoredBlockingCount,
      resolvedBlockingCount: exportState.resolvedBlockingCount,
    },
    counts,
    filter: state.filter,
    typeFilters,
    severityFilters,
    rows,
    selectedWarningId: state.selectedWarningId,
    playheadRequest: state.playheadRequest,
    empty: rows.length === 0,
  };
}

function normalizeStatusFilter(status) {
  if (status === undefined || status === null || status === 'all') return null;
  const values = Array.isArray(status) ? status : [status];
  const allowed = ['active', 'ignored', 'resolved'];
  const out = [];
  for (const value of values) {
    if (typeof value !== 'string' || !allowed.includes(value.trim().toLowerCase())) {
      fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_FILTER, `unknown warning status: ${String(value)}`);
    }
    const normalized = value.trim().toLowerCase();
    if (!out.includes(normalized)) out.push(normalized);
  }
  return out;
}

export function queryTimelineHealthWarnings(source, query = {}) {
  let state;
  if (typeof source === 'string') {
    state = deserializeTimelineHealthWarningState(source);
    if (!state) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_STATE, 'invalid serialized state');
  } else if (isPlainObject(source) && source.version === TIMELINE_HEALTH_WARNING_VERSION
    && source.kind === TIMELINE_HEALTH_WARNING_KIND) {
    state = source;
  } else {
    state = createTimelineHealthWarningState(source);
  }
  assertState(state);
  if (!isPlainObject(query)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'query must be an object');

  let filter = state.filter;
  const hasFilterOverride = query.filter !== undefined
    || query.types !== undefined || query.type !== undefined
    || query.warningType !== undefined || query.filterType !== undefined
    || query.severities !== undefined || query.severity !== undefined;
  if (hasFilterOverride) {
    const merged = { ...filter, ...(isPlainObject(query.filter) ? query.filter : {}) };
    if (query.filter !== undefined && !isPlainObject(query.filter)) {
      fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_FILTER, 'query.filter must be an object');
    }
    if (query.types !== undefined) merged.types = query.types;
    if (query.type !== undefined) merged.types = query.type === null || query.type === 'all' ? 'all' : [query.type];
    if (query.warningType !== undefined) merged.types = [query.warningType];
    if (query.filterType !== undefined) merged.types = [query.filterType];
    if (query.severities !== undefined) merged.severities = query.severities;
    if (query.severity !== undefined) {
      merged.severities = query.severity === null || query.severity === 'all' ? 'all' : [query.severity];
    }
    filter = normalizeWarningFilter(merged);
  }

  const statusFilter = normalizeStatusFilter(query.status);
  let warnings = state.warnings.filter((warning) => warningMatchesFilter(warning, filter));
  if (statusFilter) warnings = warnings.filter((warning) => statusFilter.includes(warning.status));
  const sortBy = query.sortBy ?? 'severity';
  const sorted = sortWarnings(warnings, sortBy);
  return {
    filter,
    status: statusFilter,
    sortBy,
    warnings: sorted,
    counts: countWarnings(state.warnings, filter),
    export: evaluateTimelineHealthExport(state),
  };
}

function serializeStateInternal(state) {
  return {
    version: state.version,
    kind: state.kind,
    warnings: state.warnings.map((warning) => ({
      id: warning.id,
      key: warning.key,
      type: warning.type,
      severity: warning.severity,
      trackId: warning.trackId,
      start: warning.start,
      end: warning.end,
      position: warning.position,
      title: warning.title,
      message: warning.message,
      metadata: warning.metadata,
      ignored: warning.ignored,
      resolved: warning.resolved,
    })),
    marks: state.marks,
    filter: state.filter,
    selectedWarningId: state.selectedWarningId,
    playheadRequest: state.playheadRequest,
    playheadRequestSeq: state.playheadRequestSeq,
    revision: state.revision,
  };
}

export function serializeTimelineHealthWarningState(state) {
  assertState(state);
  return JSON.stringify(serializeStateInternal(state));
}

export function deserializeTimelineHealthWarningState(input) {
  let parsed = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(parsed)
    || parsed.version !== TIMELINE_HEALTH_WARNING_VERSION
    || parsed.kind !== TIMELINE_HEALTH_WARNING_KIND) {
    return null;
  }
  try {
    if (!Array.isArray(parsed.warnings) || !isPlainObject(parsed.filter)) return null;
    if (!Number.isInteger(parsed.playheadRequestSeq) || parsed.playheadRequestSeq < 0) return null;
    if (!Number.isInteger(parsed.revision) || parsed.revision < 0) return null;
    const marks = normalizeMarks(parsed.marks);
    const storedKeySet = new Set();
    const storedWarnings = parsed.warnings.map((warning) => {
      if (!isPlainObject(warning)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_STATE, 'warning must be object');
      if (!nonEmptyStr(warning.key)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_STATE, 'warning key required');
      const key = warning.key.trim();
      if (storedKeySet.has(key)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_STATE, `duplicate warning key: ${key}`);
      storedKeySet.add(key);
      return {
        ...warning,
        metadata: isPlainObject(warning.metadata) ? warning.metadata : {},
      };
    });
    const warnings = normalizeWarningList(storedWarnings, marks);
    const warningKeys = new Set(warnings.map((warning) => warning.key));
    if (warningKeys.size !== warnings.length) return null;
    const filter = normalizeWarningFilter(parsed.filter);
    let selectedWarningId = parsed.selectedWarningId ?? null;
    if (selectedWarningId !== null && !warnings.some((warning) => warning.id === selectedWarningId)) return null;
    let playheadRequest = parsed.playheadRequest ?? null;
    if (playheadRequest !== null) {
      if (!isPlainObject(playheadRequest)) return null;
      if (!nonEmptyStr(playheadRequest.warningId)
        || !warnings.some((warning) => warning.id === playheadRequest.warningId)
        || !isFiniteNum(playheadRequest.position)
        || playheadRequest.position < 0) {
        return null;
      }
      if (playheadRequest.seq !== undefined && (!Number.isInteger(playheadRequest.seq) || playheadRequest.seq < 0)) {
        return null;
      }
      if (!Number.isInteger(playheadRequest.seq) || playheadRequest.seq > parsed.playheadRequestSeq) return null;
      playheadRequest = { ...playheadRequest };
    }
    return deepFreeze({
      version: TIMELINE_HEALTH_WARNING_VERSION,
      kind: TIMELINE_HEALTH_WARNING_KIND,
      warnings,
      marks,
      filter,
      selectedWarningId,
      playheadRequest,
      playheadRequestSeq: parsed.playheadRequestSeq,
      revision: parsed.revision,
    });
  } catch {
    return null;
  }
}

const COMMAND_NAMES = Object.freeze([
  'recheck',
  'refresh',
  'setFilter',
  'resetFilter',
  'toggleFilterType',
  'toggleFilterSeverity',
  'selectWarning',
  'clickWarning',
  'requestPlayhead',
  'clearPlayhead',
  'ignoreWarning',
  'resolveWarning',
  'unignoreWarning',
  'unresolveWarning',
  'clearWarningMark',
  'toggleIgnoreWarning',
  'toggleResolveWarning',
  'setMark',
  'listWarnings',
  'counts',
  'summary',
  'evaluateExport',
  'classify',
  'view',
  'serialize',
  'deserialize',
]);

export const TIMELINE_HEALTH_WARNING_OPERATION = Object.freeze({
  id: TIMELINE_HEALTH_WARNING_OPERATION_ID,
  version: TIMELINE_HEALTH_WARNING_VERSION,
  title: 'Pre-export timeline health warning list state and export readiness',
  kind: 'pure-operation',
  pure: true,
  deterministic: true,
  platformIndependent: true,
  commands: COMMAND_NAMES,
  inputs: [
    'warnings[] (typed warning results)',
    'timeline { tracks: [{ id, clips: [{ start, end }] }] } (+ minGapMs) -> reused findGaps()',
    'gaps[] | blackFrames[] | silences[] | overlaps[] | subtitleOverlaps[]',
    'clips[] (preflight input) | preflight result/input | offlineMedia[] -> reused evaluatePreflight()',
  ],
  outputs: [
    'warnings with type/severity/track/range/position/ignored/resolved',
    'filter { types, severities } and counts by type/severity/status',
    'playheadRequest { warningId, position, trackId, ... }',
    'export { canExport, status: blocked|warning|ok, blockingCount, ... }',
  ],
  example: {
    operation: TIMELINE_HEALTH_WARNING_OPERATION_ID,
    input: {
      warnings: [
        { type: 'offline-media', severity: 'blocking', trackId: 'v1', start: 1200, end: 2400, clipId: 'c1' },
        { type: 'long-silence', trackId: 'a1', start: 3000, end: 4200 },
      ],
    },
    command: { type: 'evaluateExport' },
  },
});

export function getTimelineHealthWarningOperation() {
  return TIMELINE_HEALTH_WARNING_OPERATION;
}

export function executeTimelineHealthCommand(state, command = {}) {
  try {
    assertState(state);
    if (!isPlainObject(command)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_COMMAND, 'command must be an object');
    const commandType = command.type ?? command.command ?? command.op;
    if (!nonEmptyStr(commandType)) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_COMMAND, 'command.type is required');

    const ok = (nextState, result) => ({
      ok: true,
      status: 'ok',
      state: nextState,
      blocked: false,
      reason: null,
      result,
    });
    const warningId = command.warningId ?? command.id ?? command.targetId;
    const warningResult = (nextState, id) => nextState.warnings.find((warning) => warning.id === id) ?? null;

    switch (commandType) {
      case 'recheck':
      case 'refresh': {
        const input = command.input ?? command.result ?? command.data ?? command.warnings;
        if (input === undefined) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'recheck requires input');
        const next = recheckTimelineHealthWarnings(state, input);
        return ok(next, {
          warnings: getVisibleWarnings(next),
          counts: summarizeTimelineHealthWarnings(next),
          export: evaluateTimelineHealthExport(next),
        });
      }
      case 'setFilter': {
        const patch = command.filter ?? command.patch ?? {
          ...(command.types !== undefined ? { types: command.types } : {}),
          ...(command.warningType !== undefined ? { type: command.warningType } : {}),
          ...(command.filterType !== undefined ? { type: command.filterType } : {}),
          ...(command.severities !== undefined ? { severities: command.severities } : {}),
          ...(command.severity !== undefined ? { severity: command.severity } : {}),
        };
        const next = setWarningFilter(state, patch);
        return ok(next, {
          filter: next.filter,
          warnings: getVisibleWarnings(next),
          counts: summarizeTimelineHealthWarnings(next),
        });
      }
      case 'resetFilter': {
        const next = resetWarningFilter(state);
        return ok(next, {
          filter: next.filter,
          warnings: getVisibleWarnings(next),
          counts: summarizeTimelineHealthWarnings(next),
        });
      }
      case 'toggleFilterType': {
        const next = toggleWarningFilterType(state, command.warningType ?? command.filterType, command.enabled);
        return ok(next, { filter: next.filter, warnings: getVisibleWarnings(next) });
      }
      case 'toggleFilterSeverity': {
        const next = toggleWarningFilterSeverity(state, command.severity ?? command.filterSeverity, command.enabled);
        return ok(next, { filter: next.filter, warnings: getVisibleWarnings(next) });
      }
      case 'selectWarning':
      case 'select': {
        const next = selectWarning(state, warningId ?? null);
        return ok(next, next.selectedWarningId ? warningResult(next, next.selectedWarningId) : null);
      }
      case 'clickWarning':
      case 'focusWarning':
      case 'requestPlayhead':
      case 'jump': {
        const next = requestPlayheadMove(state, warningId, command.options ?? (command.position !== undefined ? { position: command.position } : {}));
        return ok(next, next.playheadRequest);
      }
      case 'clearPlayhead':
      case 'clearPlayheadRequest': {
        const next = clearPlayheadRequest(state);
        return ok(next, null);
      }
      case 'ignoreWarning': {
        const next = ignoreWarning(state, warningId);
        return ok(next, warningResult(next, warningId));
      }
      case 'resolveWarning': {
        const next = resolveWarning(state, warningId);
        return ok(next, warningResult(next, warningId));
      }
      case 'unignoreWarning': {
        const next = unignoreWarning(state, warningId);
        return ok(next, warningResult(next, warningId));
      }
      case 'unresolveWarning': {
        const next = unresolveWarning(state, warningId);
        return ok(next, warningResult(next, warningId));
      }
      case 'clearWarningMark':
      case 'clearMark': {
        const next = clearWarningMark(state, warningId);
        return ok(next, warningResult(next, warningId));
      }
      case 'toggleIgnoreWarning': {
        const next = toggleIgnoreWarning(state, warningId);
        return ok(next, warningResult(next, warningId));
      }
      case 'toggleResolveWarning': {
        const next = toggleResolveWarning(state, warningId);
        return ok(next, warningResult(next, warningId));
      }
      case 'setMark': {
        const patch = command.mark ?? command.patch ?? {
          ...(command.ignored !== undefined ? { ignored: command.ignored } : {}),
          ...(command.resolved !== undefined ? { resolved: command.resolved } : {}),
        };
        const next = setWarningMark(state, warningId, patch);
        return ok(next, warningResult(next, warningId));
      }
      case 'listWarnings':
      case 'visibleWarnings':
      case 'list': {
        const query = isPlainObject(command.query) ? command.query : {
          ...(command.filter !== undefined ? { filter: command.filter } : {}),
          ...(command.types !== undefined ? { types: command.types } : {}),
          ...(command.warningType !== undefined ? { type: command.warningType } : {}),
          ...(command.filterType !== undefined ? { type: command.filterType } : {}),
          ...(command.severities !== undefined ? { severities: command.severities } : {}),
          ...(command.severity !== undefined ? { severity: command.severity } : {}),
          ...(command.status !== undefined ? { status: command.status } : {}),
          ...(command.sortBy !== undefined ? { sortBy: command.sortBy } : {}),
        };
        return ok(state, queryTimelineHealthWarnings(state, query));
      }
      case 'counts':
      case 'summary': {
        return ok(state, summarizeTimelineHealthWarnings(state));
      }
      case 'evaluateExport':
      case 'readiness':
      case 'canExport':
      case 'judge': {
        return ok(state, evaluateTimelineHealthExport(state));
      }
      case 'classify': {
        return ok(state, classifyWarning(command.warningType ?? command.targetType ?? command.value, command.severity));
      }
      case 'view': {
        return ok(state, buildTimelineHealthWarningView(state));
      }
      case 'serialize': {
        return ok(state, serializeTimelineHealthWarningState(state));
      }
      case 'deserialize': {
        const next = deserializeTimelineHealthWarningState(command.json ?? command.state);
        if (!next) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_STATE, 'invalid serialized state');
        return ok(next, next);
      }
      default:
        fail(TIMELINE_HEALTH_BLOCK_REASONS.UNKNOWN_COMMAND, `unknown command: ${String(commandType)}`);
    }
  } catch (error) {
    const code = error?.code ?? TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT;
    return {
      ok: false,
      status: 'blocked',
      state,
      blocked: true,
      reason: { code, message: error?.message ?? String(error) },
      result: null,
    };
  }
}

export function runTimelineHealthRecipe(state, recipeOrJson) {
  let recipe = recipeOrJson;
  if (typeof recipe === 'string') {
    try {
      recipe = JSON.parse(recipe);
    } catch {
      return {
        ok: false,
        status: 'blocked',
        state,
        blocked: true,
        reason: { code: TIMELINE_HEALTH_BLOCK_REASONS.INVALID_RECIPE, message: 'recipe is not valid JSON' },
        results: [],
        failedStepIndex: null,
      };
    }
  }
  let steps;
  if (Array.isArray(recipe)) steps = recipe;
  else if (isPlainObject(recipe) && Array.isArray(recipe.steps)) steps = recipe.steps;
  else {
    return {
      ok: false,
      status: 'blocked',
      state,
      blocked: true,
      reason: { code: TIMELINE_HEALTH_BLOCK_REASONS.INVALID_RECIPE, message: 'recipe must be an array or { steps: [] }' },
      results: [],
      failedStepIndex: null,
    };
  }

  let current = state;
  const results = [];
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (!isPlainObject(step)) {
      return {
        ok: false,
        status: 'blocked',
        state: current,
        blocked: true,
        reason: { code: TIMELINE_HEALTH_BLOCK_REASONS.INVALID_RECIPE, message: `step ${index} must be an object` },
        results,
        failedStepIndex: index,
      };
    }
    const command = isPlainObject(step.command) ? step.command : step;
    const outcome = executeTimelineHealthCommand(current, command);
    if (outcome.ok) {
      current = outcome.state;
      results.push(outcome.result);
    } else if (step.optional === true) {
      results.push({ skipped: true, reason: outcome.reason });
    } else {
      return {
        ok: false,
        status: 'blocked',
        state: current,
        blocked: true,
        reason: outcome.reason,
        results,
        failedStepIndex: index,
      };
    }
  }
  return {
    ok: true,
    status: 'ok',
    state: current,
    blocked: false,
    reason: null,
    results,
    failedStepIndex: null,
  };
}

export function runTimelineHealthOperation(request) {
  if (!isPlainObject(request)) {
    fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_INPUT, 'operation request must be an object');
  }
  if (request.operation !== undefined && request.operation !== TIMELINE_HEALTH_WARNING_OPERATION_ID) {
    fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_COMMAND, `unsupported operation: ${String(request.operation)}`);
  }
  let state;
  if (request.state !== undefined) {
    state = typeof request.state === 'string'
      ? deserializeTimelineHealthWarningState(request.state)
      : request.state;
    if (!state) fail(TIMELINE_HEALTH_BLOCK_REASONS.INVALID_STATE, 'invalid state');
    assertState(state);
  } else {
    state = createTimelineHealthWarningState(request.input ?? request);
  }
  if (request.command !== undefined) return executeTimelineHealthCommand(state, request.command);
  if (request.recipe !== undefined) return runTimelineHealthRecipe(state, request.recipe);
  if (request.query !== undefined) {
    return {
      ok: true,
      status: 'ok',
      state,
      blocked: false,
      reason: null,
      result: queryTimelineHealthWarnings(state, request.query),
    };
  }
  return {
    ok: true,
    status: 'ok',
    state,
    blocked: false,
    reason: null,
    result: {
      warnings: getVisibleWarnings(state),
      counts: summarizeTimelineHealthWarnings(state),
      export: evaluateTimelineHealthExport(state),
    },
  };
}
