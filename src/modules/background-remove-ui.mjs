/**
 * MontaCut background removal (person/subject separation) UI state module.
 * Pure ESM, DOM/framework/platform independent.
 *
 * 실제 추론·렌더·파일 쓰기는 하지 않고 상태 전이만 다룬다:
 *  - 대상 클립·구간 선택
 *  - 분리 모드(인물/피사체/자동) + 가장자리 다듬기(페더·수축/확장·스필 억제) 검증
 *  - 배경 대체(투명/단색/이미지/흐림) 선택 + 미리보기 상태
 *  - 처리 큐 등록·시작·완료·취소·실패·재시도
 *  - 적용/되돌리기 스냅샷과 원본 보존 규칙(비파괴 효과 메타데이터)
 *  - AI 레시피/MCP 순수 명령 경계
 *
 * 재사용(중복 구현 없음):
 *  - 페더 최대치/클램프/페더 경계 px 계산: ./mask-edit-ui.mjs
 *  - hex 컬러 파싱/숫자 클램프/0..1 강도 검증: ./chroma-key-plan.mjs
 */

import {
  DEFAULT_FEATHER_MAX,
  clamp01,
  computeFeatherBoundary,
} from './mask-edit-ui.mjs';
import {
  clamp as clampNumber,
  parseHexColor,
  validateIntensity,
} from './chroma-key-plan.mjs';

export const BACKGROUND_REMOVE_VERSION = 1;
export const BACKGROUND_REMOVE_KIND = 'background-remove';
export const BACKGROUND_REMOVE_EFFECT_KIND = 'background-remove-effect';
export const BACKGROUND_REMOVE_UNDO_KIND = 'background-remove-undo';
export const BACKGROUND_REMOVE_PREVIEW_KIND = 'background-remove-preview';
export const BACKGROUND_REMOVE_VIEW_KIND = 'background-remove-view';

export const BACKGROUND_REMOVE_SEPARATION_MODES = Object.freeze([
  'person',
  'subject',
  'auto',
]);

export const BACKGROUND_REMOVE_BACKGROUND_TYPES = Object.freeze([
  'transparent',
  'solid',
  'image',
  'blur',
]);

export const BACKGROUND_REMOVE_PREVIEW_MODES = Object.freeze([
  'composite',
  'original',
  'split',
  'matte',
]);

export const BACKGROUND_REMOVE_QUEUE_STATUSES = Object.freeze([
  'queued',
  'processing',
  'done',
  'failed',
  'cancelled',
]);

export const BACKGROUND_REMOVE_DEFAULT_MAX_ATTEMPTS = 3;

export const BACKGROUND_REMOVE_PARAM_RANGES = Object.freeze({
  // 페더는 mask-edit-ui 의 최대치(DEFAULT_FEATHER_MAX)를 그대로 공유한다.
  feather: Object.freeze({ min: 0, max: DEFAULT_FEATHER_MAX }),
  // 음수 = 수축, 양수 = 확장 (프레임 최소 변 기준 정규화 비율)
  shrinkExpand: Object.freeze({ min: -0.1, max: 0.1 }),
  spillSuppression: Object.freeze({ min: 0, max: 1 }),
});

export const BACKGROUND_REMOVE_DEFAULT_PARAMS = Object.freeze({
  mode: 'auto',
  feather: 0.02,
  shrinkExpand: 0,
  spillSuppression: 0.5,
});

export const BACKGROUND_REMOVE_DEFAULT_BACKGROUND = Object.freeze({
  type: 'transparent',
  color: '#000000',
  imagePath: null,
  blurStrength: 0.5,
});

export const BACKGROUND_REMOVE_DEFAULT_PREVIEW = Object.freeze({
  enabled: true,
  mode: 'composite',
  showEdges: false,
  comparePosition: 0.5,
});

export const BACKGROUND_REMOVE_BLOCK_REASONS = Object.freeze({
  NO_TARGET: 'no-target',
  CLIP_NOT_FOUND: 'clip-not-found',
  TARGET_LOCKED: 'target-locked',
  PROJECT_LOCKED: 'project-locked',
  PROJECT_READ_ONLY: 'project-read-only',
  INVALID_RANGE: 'invalid-range',
  INVALID_PARAMS: 'invalid-params',
  INVALID_BACKGROUND: 'invalid-background',
  INVALID_PREVIEW: 'invalid-preview',
  INVALID_JOB_REQUEST: 'invalid-job-request',
  INVALID_APPLY: 'invalid-apply',
  JOB_NOT_FOUND: 'job-not-found',
  JOB_NOT_QUEUED: 'job-not-queued',
  JOB_NOT_PROCESSING: 'job-not-processing',
  JOB_NOT_FAILED: 'job-not-failed',
  JOB_NOT_DONE: 'job-not-done',
  JOB_NOT_CANCELLABLE: 'job-not-cancellable',
  RETRY_LIMIT_REACHED: 'retry-limit-reached',
  NOTHING_TO_UNDO: 'nothing-to-undo',
  INVALID_STATE: 'invalid-state',
});

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
  } else {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return Object.freeze(value);
}

function firstNonEmptyString(...values) {
  for (const value of values) {
    if (isNonEmptyString(value)) return value;
  }
  return null;
}

function makeError(code, field, message) {
  return { code, field, message };
}

function normalizeFrame(frame) {
  if (frame === undefined || frame === null) return null;
  if (!isPlainObject(frame) || !isFiniteNumber(frame.width) || !isFiniteNumber(frame.height)
    || frame.width <= 0 || frame.height <= 0) {
    throw new RangeError('frame width and height must be positive numbers');
  }
  return { width: frame.width, height: frame.height };
}

function normalizeProject(input) {
  if (!isPlainObject(input)) return { locked: false, readOnly: false };
  return { locked: input.locked === true, readOnly: input.readOnly === true };
}

function getProjectBlockReason(project) {
  if (project?.locked) return BACKGROUND_REMOVE_BLOCK_REASONS.PROJECT_LOCKED;
  if (project?.readOnly) return BACKGROUND_REMOVE_BLOCK_REASONS.PROJECT_READ_ONLY;
  return null;
}

function normalizeError(input) {
  if (input === null || input === undefined) return null;
  if (typeof input === 'string') {
    const message = input.trim();
    return message ? { code: null, message } : null;
  }
  if (isPlainObject(input)) {
    const code = isNonEmptyString(input.code) ? input.code : null;
    const message = isNonEmptyString(input.message)
      ? input.message
      : code ?? 'processing failed';
    return { code, message };
  }
  return { code: null, message: String(input) };
}

// ---------------------------------------------------------------------------
// Clip / range
// ---------------------------------------------------------------------------

export function normalizeBackgroundRemoveClip(input) {
  if (!isPlainObject(input)) throw new TypeError('clip must be an object');
  if (!isNonEmptyString(input.id)) throw new TypeError('clip.id must be a non-empty string');
  if (!isNonEmptyString(input.trackId)) {
    throw new TypeError('clip.trackId must be a non-empty string');
  }
  if (!isFiniteNumber(input.start) || input.start < 0) {
    throw new RangeError('clip.start must be a finite number >= 0');
  }
  if (!isFiniteNumber(input.duration) || input.duration <= 0) {
    throw new RangeError('clip.duration must be a finite number > 0');
  }
  const sourceId = firstNonEmptyString(input.sourceId, input.assetId, input.asset_id);
  const sourceIn = input.sourceIn ?? input.inPoint ?? 0;
  if (!isFiniteNumber(sourceIn) || sourceIn < 0) {
    throw new RangeError('clip.sourceIn must be a finite number >= 0');
  }
  const sourceOut = input.sourceOut ?? input.outPoint ?? sourceIn + input.duration;
  if (!isFiniteNumber(sourceOut) || sourceOut <= sourceIn) {
    throw new RangeError('clip.sourceOut must be a finite number > sourceIn');
  }
  const backgroundRemove = input.backgroundRemove === null || input.backgroundRemove === undefined
    ? null
    : normalizeBackgroundRemoveEffect(input.backgroundRemove, input.duration);

  return deepFreeze({
    ...input,
    id: input.id,
    trackId: input.trackId,
    start: input.start,
    duration: input.duration,
    sourceId,
    sourceIn,
    sourceOut,
    locked: input.locked === true,
    trackLocked: input.trackLocked === true,
    backgroundRemove,
  });
}

export function normalizeBackgroundRemoveRange(range, clipDuration, { allowNull = true } = {}) {
  if (range === null || range === undefined) {
    if (allowNull) return null;
    throw new TypeError('range is required');
  }
  if (!isPlainObject(range)) throw new TypeError('range must be an object');
  const start = range.start ?? range.in;
  const end = range.end ?? range.out;
  if (!isFiniteNumber(start) || !isFiniteNumber(end)) {
    throw new TypeError('range start/end must be finite numbers');
  }
  if (start < 0) throw new RangeError('range.start must be >= 0');
  if (end <= start) throw new RangeError('range.end must be > start');
  if (isFiniteNumber(clipDuration) && end > clipDuration) {
    throw new RangeError('range.end must be <= clip duration');
  }
  return deepFreeze({ start, end });
}

export function resolveBackgroundRemoveRange(state, clipId = state.selectedClipId) {
  const clip = state.clips.find((c) => c.id === clipId) ?? null;
  if (!clip) return null;
  if (clipId === state.selectedClipId && state.selectedRange) {
    return { clipId: clip.id, start: state.selectedRange.start, end: state.selectedRange.end };
  }
  return { clipId: clip.id, start: 0, end: clip.duration };
}

// ---------------------------------------------------------------------------
// Separation params / edge refinement
// ---------------------------------------------------------------------------

export function validateBackgroundRemoveParams(input = {}) {
  const errors = [];
  if (!isPlainObject(input)) {
    return {
      ok: false,
      errors: [makeError('INVALID_PARAMS', 'params', 'params must be an object')],
    };
  }
  const raw = { ...BACKGROUND_REMOVE_DEFAULT_PARAMS, ...input };
  if (!BACKGROUND_REMOVE_SEPARATION_MODES.includes(raw.mode)) {
    errors.push(makeError(
      'INVALID_MODE',
      'mode',
      `mode must be one of: ${BACKGROUND_REMOVE_SEPARATION_MODES.join(', ')}`,
    ));
  }
  for (const key of ['feather', 'shrinkExpand']) {
    const value = raw[key];
    const range = BACKGROUND_REMOVE_PARAM_RANGES[key];
    if (!isFiniteNumber(value)) {
      errors.push(makeError('INVALID_PARAM', key, `${key} must be a finite number`));
    } else if (value < range.min || value > range.max) {
      errors.push(makeError(
        'PARAM_OUT_OF_RANGE',
        key,
        `${key} must be between ${range.min} and ${range.max}`,
      ));
    }
  }
  // 0..1 강도 검증은 chroma-key-plan 의 validateIntensity 를 재사용한다.
  const spill = validateIntensity(raw.spillSuppression, 'spillSuppression');
  for (const error of spill.errors) {
    errors.push(makeError(error.code, error.field, error.message));
  }
  return { ok: errors.length === 0, errors };
}

export function normalizeBackgroundRemoveParams(
  input = {},
  base = BACKGROUND_REMOVE_DEFAULT_PARAMS,
) {
  if (input !== undefined && input !== null && !isPlainObject(input)) {
    throw new TypeError('params must be an object');
  }
  const safeBase = isPlainObject(base) ? base : BACKGROUND_REMOVE_DEFAULT_PARAMS;
  const merged = { ...safeBase, ...(input ?? {}) };
  if (!BACKGROUND_REMOVE_SEPARATION_MODES.includes(merged.mode)) {
    throw new RangeError(`invalid separation mode: ${String(merged.mode)}`);
  }
  const out = { mode: merged.mode };
  for (const key of ['feather', 'shrinkExpand', 'spillSuppression']) {
    const value = merged[key];
    if (!isFiniteNumber(value)) throw new TypeError(`${key} must be a finite number`);
    const range = BACKGROUND_REMOVE_PARAM_RANGES[key];
    out[key] = clampNumber(value, range.min, range.max);
  }
  return deepFreeze(out);
}

export function describeBackgroundRemoveEdgeRefinement(paramsInput, { frame } = {}) {
  const params = normalizeBackgroundRemoveParams(paramsInput);
  const normalizedFrame = normalizeFrame(frame);
  const featherBoundary = computeFeatherBoundary(
    { feather: params.feather },
    normalizedFrame ? { frame: normalizedFrame } : {},
  );
  const shrinkExpandPx = params.shrinkExpand * featherBoundary.minDimensionPx;
  return deepFreeze({
    feather: params.feather,
    featherBoundary,
    shrinkExpand: params.shrinkExpand,
    shrinkExpandDirection:
      params.shrinkExpand < 0 ? 'shrink' : params.shrinkExpand > 0 ? 'expand' : 'none',
    shrinkExpandPx,
    spillSuppression: params.spillSuppression,
  });
}

// ---------------------------------------------------------------------------
// Background replacement
// ---------------------------------------------------------------------------

export function validateBackgroundRemoveBackground(input = {}) {
  const errors = [];
  if (!isPlainObject(input)) {
    return {
      ok: false,
      errors: [makeError('INVALID_BACKGROUND', 'background', 'background must be an object')],
    };
  }
  const merged = { ...BACKGROUND_REMOVE_DEFAULT_BACKGROUND, ...input };
  if (!BACKGROUND_REMOVE_BACKGROUND_TYPES.includes(merged.type)) {
    errors.push(makeError(
      'INVALID_BACKGROUND_TYPE',
      'type',
      `type must be one of: ${BACKGROUND_REMOVE_BACKGROUND_TYPES.join(', ')}`,
    ));
  }
  if (merged.color !== undefined) {
    // hex 파싱은 chroma-key-plan 의 parseHexColor 를 재사용한다.
    const parsed = parseHexColor(merged.color, 'background.color');
    if (!parsed.ok) {
      errors.push(makeError('INVALID_BACKGROUND_COLOR', 'color', parsed.error.message));
    }
  }
  if (merged.type === 'image' && !isNonEmptyString(merged.imagePath)) {
    errors.push(makeError(
      'MISSING_BACKGROUND_IMAGE',
      'imagePath',
      'imagePath is required for image background',
    ));
  }
  if (!isFiniteNumber(merged.blurStrength)) {
    errors.push(makeError(
      'INVALID_BLUR_STRENGTH',
      'blurStrength',
      'blurStrength must be a finite number',
    ));
  } else if (merged.blurStrength < 0 || merged.blurStrength > 1) {
    errors.push(makeError(
      'BLUR_STRENGTH_OUT_OF_RANGE',
      'blurStrength',
      'blurStrength must be between 0 and 1',
    ));
  }
  return { ok: errors.length === 0, errors };
}

export function normalizeBackgroundRemoveBackground(
  input = {},
  base = BACKGROUND_REMOVE_DEFAULT_BACKGROUND,
) {
  if (input !== undefined && input !== null && !isPlainObject(input)) {
    throw new TypeError('background must be an object');
  }
  const safeBase = isPlainObject(base) ? base : BACKGROUND_REMOVE_DEFAULT_BACKGROUND;
  const merged = { ...safeBase, ...(input ?? {}) };
  if (!BACKGROUND_REMOVE_BACKGROUND_TYPES.includes(merged.type)) {
    throw new RangeError(`invalid background type: ${String(merged.type)}`);
  }
  const colorInput = merged.color === undefined || merged.color === null
    ? BACKGROUND_REMOVE_DEFAULT_BACKGROUND.color
    : merged.color;
  const parsed = parseHexColor(colorInput, 'background.color');
  if (!parsed.ok) throw new RangeError(parsed.error.message);

  let imagePath = null;
  if (merged.type === 'image') {
    if (!isNonEmptyString(merged.imagePath)) {
      throw new TypeError('background.imagePath is required for image background');
    }
    imagePath = merged.imagePath.trim();
  } else if (isNonEmptyString(merged.imagePath)) {
    imagePath = merged.imagePath.trim();
  }

  const blurRaw = merged.blurStrength ?? BACKGROUND_REMOVE_DEFAULT_BACKGROUND.blurStrength;
  if (!isFiniteNumber(blurRaw)) {
    throw new TypeError('background.blurStrength must be a finite number');
  }
  return deepFreeze({
    type: merged.type,
    color: parsed.hex,
    imagePath,
    blurStrength: clamp01(blurRaw),
  });
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

export function normalizeBackgroundRemovePreview(
  input = {},
  base = BACKGROUND_REMOVE_DEFAULT_PREVIEW,
) {
  if (input !== undefined && input !== null && !isPlainObject(input)) {
    throw new TypeError('preview must be an object');
  }
  const safeBase = isPlainObject(base) ? base : BACKGROUND_REMOVE_DEFAULT_PREVIEW;
  const merged = { ...safeBase, ...(input ?? {}) };
  if (typeof merged.enabled !== 'boolean') {
    throw new TypeError('preview.enabled must be a boolean');
  }
  if (!BACKGROUND_REMOVE_PREVIEW_MODES.includes(merged.mode)) {
    throw new RangeError(`invalid preview mode: ${String(merged.mode)}`);
  }
  if (typeof merged.showEdges !== 'boolean') {
    throw new TypeError('preview.showEdges must be a boolean');
  }
  if (!isFiniteNumber(merged.comparePosition)) {
    throw new TypeError('preview.comparePosition must be a finite number');
  }
  return deepFreeze({
    enabled: merged.enabled,
    mode: merged.mode,
    showEdges: merged.showEdges,
    comparePosition: clamp01(merged.comparePosition),
  });
}

// ---------------------------------------------------------------------------
// Effect descriptor
// ---------------------------------------------------------------------------

function normalizeBackgroundRemoveEffect(input, clipDuration) {
  if (!isPlainObject(input)) throw new TypeError('effect must be an object');
  if (input.kind !== BACKGROUND_REMOVE_EFFECT_KIND) {
    throw new TypeError(`unsupported effect kind: ${String(input.kind)}`);
  }
  const range = normalizeBackgroundRemoveRange(input.range, clipDuration, { allowNull: false });
  const params = normalizeBackgroundRemoveParams(input.params);
  const background = normalizeBackgroundRemoveBackground(input.background);
  const frame = normalizeFrame(input.frame);
  const edge = describeBackgroundRemoveEdgeRefinement(params, frame ? { frame } : {});
  return deepFreeze({
    version: BACKGROUND_REMOVE_VERSION,
    kind: BACKGROUND_REMOVE_EFFECT_KIND,
    range,
    params,
    background,
    frame,
    edge,
    nonDestructive: true,
  });
}

export function buildBackgroundRemoveEffect({ range, params, background, frame } = {}) {
  const normalizedRange = normalizeBackgroundRemoveRange(range, undefined, { allowNull: false });
  const normalizedParams = normalizeBackgroundRemoveParams(params);
  const normalizedBackground = normalizeBackgroundRemoveBackground(background);
  const normalizedFrame = normalizeFrame(frame);
  const edge = describeBackgroundRemoveEdgeRefinement(
    normalizedParams,
    normalizedFrame ? { frame: normalizedFrame } : {},
  );
  return deepFreeze({
    version: BACKGROUND_REMOVE_VERSION,
    kind: BACKGROUND_REMOVE_EFFECT_KIND,
    range: normalizedRange,
    params: normalizedParams,
    background: normalizedBackground,
    frame: normalizedFrame,
    edge,
    nonDestructive: true,
  });
}

// ---------------------------------------------------------------------------
// Queue jobs
// ---------------------------------------------------------------------------

function clipDurationFromClips(clips, clipId) {
  const clip = clips.find((c) => c.id === clipId);
  return clip ? clip.duration : undefined;
}

export function normalizeBackgroundRemoveQueueJob(input, clipDuration) {
  if (!isPlainObject(input)) throw new TypeError('queue job must be an object');
  if (!isNonEmptyString(input.id)) throw new TypeError('queue job id is required');
  if (!isNonEmptyString(input.clipId)) throw new TypeError('queue job clipId is required');
  const rangeInput = input.range ?? (
    isFiniteNumber(clipDuration) ? { start: 0, end: clipDuration } : null
  );
  const range = normalizeBackgroundRemoveRange(rangeInput, clipDuration, { allowNull: false });
  const params = normalizeBackgroundRemoveParams(input.params);
  const background = normalizeBackgroundRemoveBackground(input.background);
  const status = input.status ?? 'queued';
  if (!BACKGROUND_REMOVE_QUEUE_STATUSES.includes(status)) {
    throw new RangeError(`invalid queue status: ${String(status)}`);
  }
  const attempts = Number.isInteger(input.attempts) && input.attempts >= 0 ? input.attempts : 0;
  const retries = Number.isInteger(input.retries) && input.retries >= 0 ? input.retries : 0;
  const maxAttempts = Number.isInteger(input.maxAttempts) && input.maxAttempts >= 1
    ? input.maxAttempts
    : BACKGROUND_REMOVE_DEFAULT_MAX_ATTEMPTS;
  const createdRevision = Number.isInteger(input.createdRevision) && input.createdRevision >= 0
    ? input.createdRevision
    : 0;
  const updatedRevision = Number.isInteger(input.updatedRevision) && input.updatedRevision >= 0
    ? input.updatedRevision
    : createdRevision;
  return deepFreeze({
    id: input.id,
    clipId: input.clipId,
    range,
    params,
    background,
    status,
    attempts,
    retries,
    maxAttempts,
    error: normalizeError(input.error),
    result: isPlainObject(input.result) ? input.result : null,
    createdRevision,
    updatedRevision,
  });
}

function maxJobSequence(queue) {
  let max = 0;
  for (const job of queue) {
    const match = /^bg-job-(\d+)$/.exec(job.id);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max;
}

function normalizeApplied(input, clips) {
  if (input === null || input === undefined) return null;
  if (!isPlainObject(input)) throw new TypeError('applied must be an object');
  if (!isNonEmptyString(input.clipId)) throw new TypeError('applied.clipId is required');
  const clip = clips.find((c) => c.id === input.clipId) ?? null;
  if (!clip) throw new TypeError(`applied clip not found: ${input.clipId}`);
  const effect = normalizeBackgroundRemoveEffect(input.effect, clip.duration);
  const appliedRevision = Number.isInteger(input.appliedRevision) && input.appliedRevision >= 0
    ? input.appliedRevision
    : 0;
  return deepFreeze({
    clipId: input.clipId,
    effect,
    appliedRevision,
    jobId: isNonEmptyString(input.jobId) ? input.jobId : null,
  });
}

function normalizeUndo(input) {
  if (input === null || input === undefined) return null;
  if (!isPlainObject(input) || !Array.isArray(input.entries)) {
    throw new TypeError('undo snapshot must have entries');
  }
  const entries = input.entries.map((entry, index) => {
    if (!isPlainObject(entry) || !isNonEmptyString(entry.id)) {
      throw new TypeError(`undo.entries[${index}].id is required`);
    }
    return { id: entry.id, clip: normalizeBackgroundRemoveClip(entry.clip) };
  });
  return deepFreeze({
    version: BACKGROUND_REMOVE_VERSION,
    kind: BACKGROUND_REMOVE_UNDO_KIND,
    entries,
    jobId: isNonEmptyString(input.jobId) ? input.jobId : null,
  });
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export function normalizeBackgroundRemoveState(raw) {
  if (!isPlainObject(raw)) throw new TypeError('state must be an object');
  if (raw.version !== BACKGROUND_REMOVE_VERSION) {
    throw new RangeError(`unsupported state version: ${String(raw.version)}`);
  }
  if (raw.kind !== BACKGROUND_REMOVE_KIND) {
    throw new TypeError(`unsupported state kind: ${String(raw.kind)}`);
  }
  const clips = Array.isArray(raw.clips) ? raw.clips.map(normalizeBackgroundRemoveClip) : [];
  const clipIds = new Set(clips.map((c) => c.id));
  const selectedClipId = isNonEmptyString(raw.selectedClipId) && clipIds.has(raw.selectedClipId)
    ? raw.selectedClipId
    : null;
  const selectedClip = clips.find((c) => c.id === selectedClipId) ?? null;
  const selectedRange = selectedClip && raw.selectedRange !== null && raw.selectedRange !== undefined
    ? normalizeBackgroundRemoveRange(raw.selectedRange, selectedClip.duration)
    : null;

  const queue = Array.isArray(raw.queue)
    ? raw.queue.map((job) => normalizeBackgroundRemoveQueueJob(
      job,
      clipDurationFromClips(clips, job?.clipId),
    ))
    : [];
  const seenJobIds = new Set();
  for (const job of queue) {
    if (seenJobIds.has(job.id)) throw new TypeError(`duplicate job id: ${job.id}`);
    seenJobIds.add(job.id);
  }
  const computedSeq = maxJobSequence(queue);
  const queueSeq = Number.isInteger(raw.queueSeq) && raw.queueSeq >= 0
    ? Math.max(raw.queueSeq, computedSeq)
    : computedSeq;
  const revision = Number.isInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;

  return deepFreeze({
    version: BACKGROUND_REMOVE_VERSION,
    kind: BACKGROUND_REMOVE_KIND,
    project: normalizeProject(raw.project),
    clips,
    selectedClipId,
    selectedRange,
    params: normalizeBackgroundRemoveParams(raw.params),
    background: normalizeBackgroundRemoveBackground(raw.background),
    preview: normalizeBackgroundRemovePreview(raw.preview),
    queue,
    queueSeq,
    applied: normalizeApplied(raw.applied, clips),
    undo: normalizeUndo(raw.undo),
    revision,
  });
}

export function createBackgroundRemoveState(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const clips = Array.isArray(opts.clips) ? opts.clips.map(normalizeBackgroundRemoveClip) : [];
  const clipIds = new Set(clips.map((c) => c.id));
  const selectedClipId = isNonEmptyString(opts.selectedClipId) && clipIds.has(opts.selectedClipId)
    ? opts.selectedClipId
    : null;
  const selectedClip = clips.find((c) => c.id === selectedClipId) ?? null;
  const selectedRange = selectedClip && opts.selectedRange !== null && opts.selectedRange !== undefined
    ? normalizeBackgroundRemoveRange(opts.selectedRange, selectedClip.duration)
    : null;
  const queue = Array.isArray(opts.queue)
    ? opts.queue.map((job) => normalizeBackgroundRemoveQueueJob(
      job,
      clipDurationFromClips(clips, job?.clipId),
    ))
    : [];
  const seenJobIds = new Set();
  for (const job of queue) {
    if (seenJobIds.has(job.id)) throw new TypeError(`duplicate job id: ${job.id}`);
    seenJobIds.add(job.id);
  }
  const computedSeq = maxJobSequence(queue);
  const queueSeq = Number.isInteger(opts.queueSeq) && opts.queueSeq >= 0
    ? Math.max(opts.queueSeq, computedSeq)
    : computedSeq;
  const revision = Number.isInteger(opts.revision) && opts.revision >= 0 ? opts.revision : 0;

  return deepFreeze({
    version: BACKGROUND_REMOVE_VERSION,
    kind: BACKGROUND_REMOVE_KIND,
    project: normalizeProject(opts.project),
    clips,
    selectedClipId,
    selectedRange,
    params: normalizeBackgroundRemoveParams(opts.params),
    background: normalizeBackgroundRemoveBackground(opts.background),
    preview: normalizeBackgroundRemovePreview(opts.preview),
    queue,
    queueSeq,
    applied: normalizeApplied(opts.applied, clips),
    undo: normalizeUndo(opts.undo),
    revision,
  });
}

function bump(state, patch) {
  return deepFreeze({
    ...state,
    ...patch,
    revision: state.revision + 1,
  });
}

// ---------------------------------------------------------------------------
// State transitions: selection / params / background / preview
// ---------------------------------------------------------------------------

export function selectBackgroundRemoveClip(state, clipId) {
  if (clipId === null || clipId === undefined || clipId === '') {
    if (state.selectedClipId === null && state.selectedRange === null) return state;
    return bump(state, { selectedClipId: null, selectedRange: null });
  }
  if (!state.clips.some((c) => c.id === clipId)) return state;
  if (state.selectedClipId === clipId) return state;
  return bump(state, { selectedClipId: clipId, selectedRange: null });
}

export function setBackgroundRemoveRange(state, range) {
  if (!state.selectedClipId) {
    throw new RangeError('no clip selected');
  }
  if (range === null || range === undefined) {
    if (state.selectedRange === null) return state;
    return bump(state, { selectedRange: null });
  }
  const clip = state.clips.find((c) => c.id === state.selectedClipId);
  const normalized = normalizeBackgroundRemoveRange(range, clip.duration, { allowNull: false });
  if (
    state.selectedRange
    && state.selectedRange.start === normalized.start
    && state.selectedRange.end === normalized.end
  ) {
    return state;
  }
  return bump(state, { selectedRange: normalized });
}

export function clearBackgroundRemoveRange(state) {
  if (state.selectedRange === null) return state;
  return bump(state, { selectedRange: null });
}

function sameParams(a, b) {
  return a.mode === b.mode
    && a.feather === b.feather
    && a.shrinkExpand === b.shrinkExpand
    && a.spillSuppression === b.spillSuppression;
}

export function setBackgroundRemoveParams(state, patch) {
  if (!isPlainObject(patch)) throw new TypeError('params patch must be an object');
  const next = normalizeBackgroundRemoveParams({ ...state.params, ...patch });
  if (sameParams(state.params, next)) return state;
  return bump(state, { params: next });
}

function sameBackground(a, b) {
  return a.type === b.type
    && a.color === b.color
    && a.imagePath === b.imagePath
    && a.blurStrength === b.blurStrength;
}

export function setBackgroundRemoveBackground(state, patch) {
  if (!isPlainObject(patch)) throw new TypeError('background patch must be an object');
  const next = normalizeBackgroundRemoveBackground({ ...state.background, ...patch });
  if (sameBackground(state.background, next)) return state;
  return bump(state, { background: next });
}

function samePreview(a, b) {
  return a.enabled === b.enabled
    && a.mode === b.mode
    && a.showEdges === b.showEdges
    && a.comparePosition === b.comparePosition;
}

export function setBackgroundRemovePreview(state, patch) {
  if (!isPlainObject(patch)) throw new TypeError('preview patch must be an object');
  const next = normalizeBackgroundRemovePreview({ ...state.preview, ...patch });
  if (samePreview(state.preview, next)) return state;
  return bump(state, { preview: next });
}

// ---------------------------------------------------------------------------
// Queue transitions
// ---------------------------------------------------------------------------

export function findBackgroundRemoveJob(state, jobId) {
  if (!isNonEmptyString(jobId)) return null;
  return state.queue.find((job) => job.id === jobId) ?? null;
}

export function getNextBackgroundRemoveJob(state) {
  return state.queue.find((job) => job.status === 'queued') ?? null;
}

function replaceJob(state, jobId, nextJob) {
  const idx = state.queue.findIndex((job) => job.id === jobId);
  if (idx < 0) throw new RangeError(`job not found: ${jobId}`);
  const clip = state.clips.find((c) => c.id === nextJob.clipId);
  const normalized = normalizeBackgroundRemoveQueueJob(nextJob, clip ? clip.duration : undefined);
  const queue = [...state.queue];
  queue[idx] = normalized;
  return bump(state, { queue });
}

export function enqueueBackgroundRemoveJob(state, options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const clipId = opts.clipId ?? state.selectedClipId;
  if (!isNonEmptyString(clipId)) {
    throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.NO_TARGET);
  }
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip) throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.CLIP_NOT_FOUND);
  const projectBlock = getProjectBlockReason(state.project);
  if (projectBlock) throw new RangeError(projectBlock);
  if (clip.locked || clip.trackLocked) {
    throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.TARGET_LOCKED);
  }
  const range = opts.range !== undefined && opts.range !== null
    ? normalizeBackgroundRemoveRange(opts.range, clip.duration, { allowNull: false })
    : clipId === state.selectedClipId && state.selectedRange
      ? { ...state.selectedRange }
      : { start: 0, end: clip.duration };
  const params = opts.params !== undefined && opts.params !== null
    ? normalizeBackgroundRemoveParams({ ...state.params, ...opts.params })
    : state.params;
  const background = opts.background !== undefined && opts.background !== null
    ? normalizeBackgroundRemoveBackground({ ...state.background, ...opts.background })
    : state.background;
  const maxAttempts = Number.isInteger(opts.maxAttempts) && opts.maxAttempts >= 1
    ? opts.maxAttempts
    : BACKGROUND_REMOVE_DEFAULT_MAX_ATTEMPTS;
  const nextSeq = state.queueSeq + 1;
  const id = isNonEmptyString(opts.id) ? opts.id : `bg-job-${nextSeq}`;
  if (state.queue.some((job) => job.id === id)) {
    throw new RangeError(`duplicate job id: ${id}`);
  }
  const job = normalizeBackgroundRemoveQueueJob({
    id,
    clipId: clip.id,
    range,
    params,
    background,
    status: 'queued',
    attempts: 0,
    retries: 0,
    maxAttempts,
    error: null,
    result: null,
    createdRevision: state.revision + 1,
    updatedRevision: state.revision + 1,
  }, clip.duration);
  return bump(state, { queue: [...state.queue, job], queueSeq: nextSeq });
}

export function startBackgroundRemoveJob(state, jobId) {
  const job = findBackgroundRemoveJob(state, jobId);
  if (!job) throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_FOUND);
  if (job.status !== 'queued') {
    throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_QUEUED);
  }
  if (job.attempts >= job.maxAttempts) {
    throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.RETRY_LIMIT_REACHED);
  }
  return replaceJob(state, jobId, {
    ...job,
    status: 'processing',
    attempts: job.attempts + 1,
    error: null,
    updatedRevision: state.revision + 1,
  });
}

export function completeBackgroundRemoveJob(state, jobId, result = null) {
  const job = findBackgroundRemoveJob(state, jobId);
  if (!job) throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_FOUND);
  if (job.status !== 'processing') {
    throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_PROCESSING);
  }
  return replaceJob(state, jobId, {
    ...job,
    status: 'done',
    result: isPlainObject(result) ? result : null,
    error: null,
    updatedRevision: state.revision + 1,
  });
}

export function failBackgroundRemoveJob(state, jobId, error = null) {
  const job = findBackgroundRemoveJob(state, jobId);
  if (!job) throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_FOUND);
  if (job.status !== 'processing') {
    throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_PROCESSING);
  }
  return replaceJob(state, jobId, {
    ...job,
    status: 'failed',
    error: normalizeError(error) ?? { code: null, message: 'processing failed' },
    updatedRevision: state.revision + 1,
  });
}

export function cancelBackgroundRemoveJob(state, jobId) {
  const job = findBackgroundRemoveJob(state, jobId);
  if (!job) throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_FOUND);
  if (job.status === 'cancelled') return state;
  if (job.status === 'done') {
    throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_CANCELLABLE);
  }
  return replaceJob(state, jobId, {
    ...job,
    status: 'cancelled',
    updatedRevision: state.revision + 1,
  });
}

export function retryBackgroundRemoveJob(state, jobId) {
  const job = findBackgroundRemoveJob(state, jobId);
  if (!job) throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_FOUND);
  if (job.status !== 'failed') {
    throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_FAILED);
  }
  if (job.attempts >= job.maxAttempts) {
    throw new RangeError(BACKGROUND_REMOVE_BLOCK_REASONS.RETRY_LIMIT_REACHED);
  }
  return replaceJob(state, jobId, {
    ...job,
    status: 'queued',
    retries: job.retries + 1,
    error: null,
    updatedRevision: state.revision + 1,
  });
}

// ---------------------------------------------------------------------------
// Apply / undo (non-destructive, original preserved)
// ---------------------------------------------------------------------------

export function applyBackgroundRemove(state, options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const jobId = isNonEmptyString(opts.jobId) ? opts.jobId : null;
  let clipId = opts.clipId ?? state.selectedClipId;
  let rangeInput = opts.range;
  let paramsInput = opts.params;
  let backgroundInput = opts.background;

  if (jobId) {
    const job = findBackgroundRemoveJob(state, jobId);
    if (!job) {
      return {
        ok: false,
        reason: BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_FOUND,
        state,
        effect: null,
        undo: null,
      };
    }
    if (job.status !== 'done') {
      return {
        ok: false,
        reason: BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_DONE,
        state,
        effect: null,
        undo: null,
      };
    }
    clipId = job.clipId;
    rangeInput = job.range;
    paramsInput = job.params;
    backgroundInput = job.background;
  }

  if (!isNonEmptyString(clipId)) {
    return {
      ok: false,
      reason: BACKGROUND_REMOVE_BLOCK_REASONS.NO_TARGET,
      state,
      effect: null,
      undo: null,
    };
  }
  const clip = state.clips.find((c) => c.id === clipId) ?? null;
  if (!clip) {
    return {
      ok: false,
      reason: BACKGROUND_REMOVE_BLOCK_REASONS.CLIP_NOT_FOUND,
      state,
      effect: null,
      undo: null,
    };
  }
  const projectBlock = getProjectBlockReason(state.project);
  if (projectBlock) {
    return { ok: false, reason: projectBlock, state, effect: null, undo: null };
  }
  if (clip.locked || clip.trackLocked) {
    return {
      ok: false,
      reason: BACKGROUND_REMOVE_BLOCK_REASONS.TARGET_LOCKED,
      state,
      effect: null,
      undo: null,
    };
  }

  let range;
  let params;
  let background;
  let effect;
  try {
    if (rangeInput !== undefined && rangeInput !== null) {
      range = normalizeBackgroundRemoveRange(rangeInput, clip.duration, { allowNull: false });
    } else if (clipId === state.selectedClipId && state.selectedRange) {
      range = { ...state.selectedRange };
    } else {
      range = { start: 0, end: clip.duration };
    }
  } catch {
    return {
      ok: false,
      reason: BACKGROUND_REMOVE_BLOCK_REASONS.INVALID_RANGE,
      state,
      effect: null,
      undo: null,
    };
  }
  try {
    params = paramsInput !== undefined && paramsInput !== null
      ? normalizeBackgroundRemoveParams(paramsInput)
      : state.params;
  } catch {
    return {
      ok: false,
      reason: BACKGROUND_REMOVE_BLOCK_REASONS.INVALID_PARAMS,
      state,
      effect: null,
      undo: null,
    };
  }
  try {
    background = backgroundInput !== undefined && backgroundInput !== null
      ? normalizeBackgroundRemoveBackground(backgroundInput)
      : state.background;
  } catch {
    return {
      ok: false,
      reason: BACKGROUND_REMOVE_BLOCK_REASONS.INVALID_BACKGROUND,
      state,
      effect: null,
      undo: null,
    };
  }
  try {
    effect = buildBackgroundRemoveEffect({ range, params, background, frame: opts.frame });
  } catch {
    return {
      ok: false,
      reason: BACKGROUND_REMOVE_BLOCK_REASONS.INVALID_APPLY,
      state,
      effect: null,
      undo: null,
    };
  }

  const originalClip = clip;
  const updatedClip = normalizeBackgroundRemoveClip({ ...clip, backgroundRemove: effect });
  // 재적용 시에도 같은 클립의 최초 원본 스냅샷을 유지해 되돌리기가 원본으로 복귀하게 한다.
  const existingSnapshot = state.undo?.entries?.find((entry) => entry.id === clip.id) ?? null;
  const undo = deepFreeze({
    version: BACKGROUND_REMOVE_VERSION,
    kind: BACKGROUND_REMOVE_UNDO_KIND,
    entries: [{ id: clip.id, clip: existingSnapshot ? existingSnapshot.clip : originalClip }],
    jobId,
  });
  const clips = state.clips.map((c) => (c.id === clip.id ? updatedClip : c));
  const next = deepFreeze({
    ...state,
    clips,
    applied: {
      clipId: clip.id,
      effect,
      appliedRevision: state.revision + 1,
      jobId,
    },
    undo,
    revision: state.revision + 1,
  });
  return { ok: true, reason: null, state: next, effect, undo };
}

export function undoBackgroundRemove(state) {
  if (!state.undo || !Array.isArray(state.undo.entries) || state.undo.entries.length === 0) {
    return {
      ok: false,
      reason: BACKGROUND_REMOVE_BLOCK_REASONS.NOTHING_TO_UNDO,
      state,
      restored: [],
    };
  }
  const snapshotById = new Map(state.undo.entries.map((entry) => [entry.id, entry.clip]));
  const clips = state.clips.map((clip) => snapshotById.get(clip.id) ?? clip);
  for (const entry of state.undo.entries) {
    if (!clips.some((clip) => clip.id === entry.id)) clips.push(entry.clip);
  }
  const next = deepFreeze({
    ...state,
    clips,
    applied: null,
    undo: null,
    revision: state.revision + 1,
  });
  return {
    ok: true,
    reason: null,
    state: next,
    restored: state.undo.entries.map((entry) => entry.clip),
  };
}

// ---------------------------------------------------------------------------
// Preview derivation / icon-centric view
// ---------------------------------------------------------------------------

function sameRange(a, b) {
  return Boolean(a && b) && a.start === b.start && a.end === b.end;
}

function sameEffectContent(a, b) {
  return Boolean(a && b)
    && sameRange(a.range, b.range)
    && sameParams(a.params, b.params)
    && sameBackground(a.background, b.background);
}

function previewStatusIcon(status) {
  switch (status) {
    case 'applied': return 'check';
    case 'queued': return 'clock';
    case 'processing': return 'loader';
    case 'failed': return 'alert';
    case 'stale': return 'pencil';
    default: return 'circle';
  }
}

function queueStatusIcon(status) {
  switch (status) {
    case 'queued': return 'clock';
    case 'processing': return 'loader';
    case 'done': return 'check';
    case 'failed': return 'alert';
    case 'cancelled': return 'ban';
    default: return 'circle';
  }
}

function modeIcon(mode) {
  if (mode === 'person') return 'user';
  if (mode === 'subject') return 'box';
  return 'sparkles';
}

function backgroundIcon(type) {
  if (type === 'solid') return 'palette';
  if (type === 'image') return 'image';
  if (type === 'blur') return 'blur';
  return 'checkerboard';
}

function previewModeIcon(mode) {
  if (mode === 'original') return 'eye';
  if (mode === 'split') return 'columns';
  if (mode === 'matte') return 'contrast';
  return 'layers';
}

export function buildBackgroundRemovePreview(state, options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const clip = state.selectedClipId
    ? state.clips.find((c) => c.id === state.selectedClipId) ?? null
    : null;
  const range = resolveBackgroundRemoveRange(state);
  const frame = opts.frame;
  const edge = describeBackgroundRemoveEdgeRefinement(state.params, frame ? { frame } : {});
  const effect = range
    ? buildBackgroundRemoveEffect({
      range,
      params: state.params,
      background: state.background,
      frame,
    })
    : null;
  const appliedEffect = state.applied && clip && state.applied.clipId === clip.id
    ? state.applied.effect
    : null;
  const dirty = Boolean(effect && !sameEffectContent(appliedEffect, effect));
  const activeJob = [...state.queue].reverse().find(
    (job) => job.clipId === state.selectedClipId
      && (job.status === 'queued' || job.status === 'processing'),
  ) ?? null;
  const failedJob = [...state.queue].reverse().find(
    (job) => job.clipId === state.selectedClipId && job.status === 'failed',
  ) ?? null;

  let status = 'idle';
  if (dirty) status = 'stale';
  if (activeJob) status = activeJob.status;
  if (!dirty && appliedEffect) status = 'applied';

  const mode = state.preview.mode;
  return deepFreeze({
    version: BACKGROUND_REMOVE_VERSION,
    kind: BACKGROUND_REMOVE_PREVIEW_KIND,
    enabled: state.preview.enabled,
    mode,
    clipId: state.selectedClipId,
    range,
    showOriginal: mode === 'original',
    showComposite: mode === 'composite' || mode === 'split',
    showMatte: mode === 'matte',
    split: {
      enabled: mode === 'split',
      position: state.preview.comparePosition,
    },
    showEdges: state.preview.showEdges,
    params: state.params,
    background: state.background,
    backgroundKind: state.background.type,
    edge,
    effect,
    appliedEffect,
    dirty,
    stale: dirty,
    status,
    statusIcon: previewStatusIcon(status),
    activeJobId: activeJob ? activeJob.id : null,
    failedJobId: failedJob ? failedJob.id : null,
    overlay: {
      edges: state.preview.showEdges,
      rangeHighlight: range ? { start: range.start, end: range.end } : null,
    },
  });
}

export function buildBackgroundRemoveView(state) {
  const clip = state.selectedClipId
    ? state.clips.find((c) => c.id === state.selectedClipId) ?? null
    : null;
  const range = resolveBackgroundRemoveRange(state);
  const preview = buildBackgroundRemovePreview(state);
  const projectBlocked = Boolean(getProjectBlockReason(state.project));
  const clipBlocked = Boolean(clip && (clip.locked || clip.trackLocked));

  const clipRows = state.clips.map((item) => ({
    id: item.id,
    trackId: item.trackId,
    sourceId: item.sourceId,
    start: item.start,
    duration: item.duration,
    selected: item.id === state.selectedClipId,
    applied: Boolean(item.backgroundRemove),
    icon: 'film',
    statusIcon: item.backgroundRemove ? 'check' : item.locked || item.trackLocked ? 'lock' : 'circle',
    badgeIcons: item.backgroundRemove ? ['wand'] : [],
  }));

  const modeTabs = BACKGROUND_REMOVE_SEPARATION_MODES.map((mode) => ({
    id: mode,
    icon: modeIcon(mode),
    selected: state.params.mode === mode,
  }));

  const edgeControls = [
    {
      id: 'feather',
      icon: 'feather',
      value: state.params.feather,
      min: BACKGROUND_REMOVE_PARAM_RANGES.feather.min,
      max: BACKGROUND_REMOVE_PARAM_RANGES.feather.max,
    },
    {
      id: 'shrinkExpand',
      icon: state.params.shrinkExpand < 0
        ? 'shrink'
        : state.params.shrinkExpand > 0
          ? 'expand'
          : 'move-horizontal',
      value: state.params.shrinkExpand,
      min: BACKGROUND_REMOVE_PARAM_RANGES.shrinkExpand.min,
      max: BACKGROUND_REMOVE_PARAM_RANGES.shrinkExpand.max,
    },
    {
      id: 'spillSuppression',
      icon: 'droplet',
      value: state.params.spillSuppression,
      min: BACKGROUND_REMOVE_PARAM_RANGES.spillSuppression.min,
      max: BACKGROUND_REMOVE_PARAM_RANGES.spillSuppression.max,
    },
  ];

  const backgroundOptions = BACKGROUND_REMOVE_BACKGROUND_TYPES.map((type) => ({
    id: type,
    icon: backgroundIcon(type),
    selected: state.background.type === type,
  }));

  const previewModes = BACKGROUND_REMOVE_PREVIEW_MODES.map((mode) => ({
    id: mode,
    icon: previewModeIcon(mode),
    selected: state.preview.mode === mode,
  }));

  const queueRows = state.queue.map((job) => ({
    id: job.id,
    clipId: job.clipId,
    status: job.status,
    icon: queueStatusIcon(job.status),
    badgeIcons: job.status === 'failed' ? ['alert'] : job.status === 'done' ? ['check'] : [],
    attempts: job.attempts,
    retries: job.retries,
    maxAttempts: job.maxAttempts,
    canRetry: job.status === 'failed' && job.attempts < job.maxAttempts,
    canCancel: job.status === 'queued' || job.status === 'processing' || job.status === 'failed',
    selected: job.clipId === state.selectedClipId,
  }));

  const queueCounts = {
    queued: 0,
    processing: 0,
    done: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const job of state.queue) queueCounts[job.status] += 1;

  const canEnqueue = Boolean(clip) && !projectBlocked && !clipBlocked;
  const canApply = Boolean(clip) && Boolean(range) && !projectBlocked && !clipBlocked;

  const iconActions = [
    { id: 'enqueue', icon: 'plus', enabled: canEnqueue, badgeCount: queueCounts.queued },
    { id: 'apply', icon: 'wand', enabled: canApply },
    { id: 'undo', icon: 'undo', enabled: Boolean(state.undo) },
    {
      id: 'previewToggle',
      icon: state.preview.enabled ? 'eye' : 'eye-off',
      enabled: true,
    },
    {
      id: 'edgesToggle',
      icon: 'scan',
      enabled: true,
      active: state.preview.showEdges,
    },
  ];

  return deepFreeze({
    version: BACKGROUND_REMOVE_VERSION,
    kind: BACKGROUND_REMOVE_VIEW_KIND,
    selectedClipId: state.selectedClipId,
    range,
    clipRows,
    modeTabs,
    edgeControls,
    backgroundOptions,
    background: state.background,
    previewModes,
    preview,
    queueRows,
    iconActions,
    summary: {
      clipCount: state.clips.length,
      queueCount: state.queue.length,
      queueCounts,
      canEnqueue,
      canApply,
      canUndo: Boolean(state.undo),
      dirty: preview.dirty,
      statusIcon: preview.statusIcon,
      nextJobId: getNextBackgroundRemoveJob(state)?.id ?? null,
    },
  });
}

// ---------------------------------------------------------------------------
// Serialization / AI recipe / MCP boundary
// ---------------------------------------------------------------------------

export function serializeBackgroundRemoveState(state) {
  return JSON.stringify(normalizeBackgroundRemoveState(state));
}

export function deserializeBackgroundRemoveState(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      return null;
    }
  }
  try {
    return normalizeBackgroundRemoveState(data);
  } catch {
    return null;
  }
}

function commandResult(state, overrides = {}) {
  return {
    ok: true,
    status: 'ok',
    state,
    blocked: false,
    reason: null,
    result: null,
    ...overrides,
  };
}

function blockedResult(state, reason, result = null) {
  return {
    ok: false,
    status: 'blocked',
    state,
    blocked: true,
    reason,
    result,
  };
}

function commandErrorReason(error, fallback) {
  if (error instanceof RangeError && Object.values(BACKGROUND_REMOVE_BLOCK_REASONS).includes(error.message)) {
    return error.message;
  }
  return fallback;
}

export function executeBackgroundRemoveCommand(state, command) {
  if (!isPlainObject(command)) return blockedResult(state, 'invalid-command');
  const type = command.type ?? command.op;

  switch (type) {
    case 'selectClip': {
      const clipId = command.clipId ?? command.targetId ?? null;
      if (clipId !== null && !state.clips.some((c) => c.id === clipId)) {
        return blockedResult(state, BACKGROUND_REMOVE_BLOCK_REASONS.CLIP_NOT_FOUND);
      }
      const next = selectBackgroundRemoveClip(state, clipId);
      return commandResult(next, { result: { selectedClipId: next.selectedClipId } });
    }
    case 'setRange': {
      try {
        const next = setBackgroundRemoveRange(state, command.range ?? null);
        return commandResult(next, { result: { range: next.selectedRange } });
      } catch (error) {
        return blockedResult(
          state,
          commandErrorReason(error, BACKGROUND_REMOVE_BLOCK_REASONS.INVALID_RANGE),
        );
      }
    }
    case 'clearRange': {
      const next = clearBackgroundRemoveRange(state);
      return commandResult(next, { result: { range: next.selectedRange } });
    }
    case 'setParams':
    case 'setParam': {
      const patch = isPlainObject(command.patch)
        ? command.patch
        : {
            ...(command.mode !== undefined ? { mode: command.mode } : {}),
            ...(command.feather !== undefined ? { feather: command.feather } : {}),
            ...(command.shrinkExpand !== undefined ? { shrinkExpand: command.shrinkExpand } : {}),
            ...(command.spillSuppression !== undefined
              ? { spillSuppression: command.spillSuppression }
              : {}),
          };
      try {
        const next = setBackgroundRemoveParams(state, patch);
        return commandResult(next, { result: { params: next.params } });
      } catch {
        return blockedResult(state, BACKGROUND_REMOVE_BLOCK_REASONS.INVALID_PARAMS);
      }
    }
    case 'setBackground': {
      const patch = isPlainObject(command.patch)
        ? command.patch
        : {
            ...(command.backgroundType !== undefined ? { type: command.backgroundType } : {}),
            ...(command.background !== undefined && isPlainObject(command.background)
              ? command.background
              : {}),
            ...(command.color !== undefined ? { color: command.color } : {}),
            ...(command.imagePath !== undefined ? { imagePath: command.imagePath } : {}),
            ...(command.blurStrength !== undefined ? { blurStrength: command.blurStrength } : {}),
          };
      try {
        const next = setBackgroundRemoveBackground(state, patch);
        return commandResult(next, { result: { background: next.background } });
      } catch {
        return blockedResult(state, BACKGROUND_REMOVE_BLOCK_REASONS.INVALID_BACKGROUND);
      }
    }
    case 'setPreview': {
      const patch = isPlainObject(command.patch)
        ? command.patch
        : {
            ...(command.enabled !== undefined ? { enabled: command.enabled } : {}),
            ...(command.mode !== undefined ? { mode: command.mode } : {}),
            ...(command.showEdges !== undefined ? { showEdges: command.showEdges } : {}),
            ...(command.comparePosition !== undefined
              ? { comparePosition: command.comparePosition }
              : {}),
          };
      try {
        const next = setBackgroundRemovePreview(state, patch);
        return commandResult(next, { result: { preview: next.preview } });
      } catch {
        return blockedResult(state, BACKGROUND_REMOVE_BLOCK_REASONS.INVALID_PREVIEW);
      }
    }
    case 'enqueue': {
      try {
        const next = enqueueBackgroundRemoveJob(state, {
          clipId: command.clipId,
          range: command.range,
          params: command.params,
          background: command.background,
          maxAttempts: command.maxAttempts,
          id: command.jobId ?? command.id,
        });
        const job = next.queue[next.queue.length - 1];
        return commandResult(next, { result: { job } });
      } catch (error) {
        return blockedResult(
          state,
          commandErrorReason(error, BACKGROUND_REMOVE_BLOCK_REASONS.INVALID_JOB_REQUEST),
        );
      }
    }
    case 'startJob': {
      try {
        const next = startBackgroundRemoveJob(state, command.jobId);
        return commandResult(next, { result: { job: findBackgroundRemoveJob(next, command.jobId) } });
      } catch (error) {
        return blockedResult(
          state,
          commandErrorReason(error, BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_QUEUED),
        );
      }
    }
    case 'completeJob': {
      try {
        const next = completeBackgroundRemoveJob(state, command.jobId, command.result ?? null);
        return commandResult(next, { result: { job: findBackgroundRemoveJob(next, command.jobId) } });
      } catch (error) {
        return blockedResult(
          state,
          commandErrorReason(error, BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_PROCESSING),
        );
      }
    }
    case 'failJob': {
      try {
        const next = failBackgroundRemoveJob(state, command.jobId, command.error ?? null);
        return commandResult(next, { result: { job: findBackgroundRemoveJob(next, command.jobId) } });
      } catch (error) {
        return blockedResult(
          state,
          commandErrorReason(error, BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_PROCESSING),
        );
      }
    }
    case 'cancelJob': {
      try {
        const next = cancelBackgroundRemoveJob(state, command.jobId);
        return commandResult(next, { result: { job: findBackgroundRemoveJob(next, command.jobId) } });
      } catch (error) {
        return blockedResult(
          state,
          commandErrorReason(error, BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_CANCELLABLE),
        );
      }
    }
    case 'retryJob': {
      try {
        const next = retryBackgroundRemoveJob(state, command.jobId);
        return commandResult(next, { result: { job: findBackgroundRemoveJob(next, command.jobId) } });
      } catch (error) {
        return blockedResult(
          state,
          commandErrorReason(error, BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_FAILED),
        );
      }
    }
    case 'nextJob': {
      const job = getNextBackgroundRemoveJob(state);
      if (!job) return blockedResult(state, BACKGROUND_REMOVE_BLOCK_REASONS.JOB_NOT_FOUND);
      return commandResult(state, { result: { job } });
    }
    case 'apply': {
      const applied = applyBackgroundRemove(state, {
        clipId: command.clipId,
        range: command.range,
        params: command.params,
        background: command.background,
        jobId: command.jobId,
        frame: command.frame,
      });
      if (!applied.ok) {
        return blockedResult(state, applied.reason);
      }
      return commandResult(applied.state, {
        result: { effect: applied.effect, undo: applied.undo },
      });
    }
    case 'undo': {
      const undone = undoBackgroundRemove(state);
      if (!undone.ok) return blockedResult(state, undone.reason);
      return commandResult(undone.state, { result: { restored: undone.restored } });
    }
    case 'preview': {
      return commandResult(state, { result: buildBackgroundRemovePreview(state, command.frame ? { frame: command.frame } : {}) });
    }
    case 'view': {
      return commandResult(state, { result: buildBackgroundRemoveView(state) });
    }
    case 'serialize': {
      return commandResult(state, { result: serializeBackgroundRemoveState(state) });
    }
    case 'deserialize': {
      const next = deserializeBackgroundRemoveState(command.json ?? command.state);
      if (!next) return blockedResult(state, BACKGROUND_REMOVE_BLOCK_REASONS.INVALID_STATE);
      return commandResult(next, { result: { revision: next.revision } });
    }
    default:
      return blockedResult(state, 'unknown-command');
  }
}

export function runBackgroundRemoveRecipe(state, recipe) {
  let steps;
  let parsed = recipe;
  if (typeof recipe === 'string') {
    try {
      parsed = JSON.parse(recipe);
    } catch {
      return {
        ok: false,
        status: 'blocked',
        state,
        blocked: true,
        reason: 'invalid-recipe',
        results: [],
        failedStepIndex: null,
      };
    }
  }
  if (Array.isArray(parsed)) steps = parsed;
  else if (isPlainObject(parsed) && Array.isArray(parsed.steps)) steps = parsed.steps;
  else {
    return {
      ok: false,
      status: 'blocked',
      state,
      blocked: true,
      reason: 'invalid-recipe',
      results: [],
      failedStepIndex: null,
    };
  }

  let current = state;
  const results = [];
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const optional = isPlainObject(step) && step.optional === true;
    const command = isPlainObject(step) && isPlainObject(step.command) ? step.command : step;
    if (!isPlainObject(command)) {
      results.push(blockedResult(current, 'invalid-command'));
      if (!optional) {
        return {
          ok: false,
          status: 'blocked',
          state: current,
          blocked: true,
          reason: 'invalid-command',
          results,
          failedStepIndex: i,
        };
      }
      continue;
    }
    const res = executeBackgroundRemoveCommand(current, command);
    results.push(res);
    current = res.state;
    if (!res.ok && !optional) {
      return {
        ok: false,
        status: 'blocked',
        state: current,
        blocked: true,
        reason: res.reason,
        results,
        failedStepIndex: i,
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

export default {
  createBackgroundRemoveState,
  selectBackgroundRemoveClip,
  setBackgroundRemoveRange,
  clearBackgroundRemoveRange,
  resolveBackgroundRemoveRange,
  setBackgroundRemoveParams,
  setBackgroundRemoveBackground,
  setBackgroundRemovePreview,
  describeBackgroundRemoveEdgeRefinement,
  buildBackgroundRemoveEffect,
  buildBackgroundRemovePreview,
  enqueueBackgroundRemoveJob,
  startBackgroundRemoveJob,
  completeBackgroundRemoveJob,
  failBackgroundRemoveJob,
  cancelBackgroundRemoveJob,
  retryBackgroundRemoveJob,
  getNextBackgroundRemoveJob,
  findBackgroundRemoveJob,
  applyBackgroundRemove,
  undoBackgroundRemove,
  buildBackgroundRemoveView,
  executeBackgroundRemoveCommand,
  runBackgroundRemoveRecipe,
  serializeBackgroundRemoveState,
  deserializeBackgroundRemoveState,
};
