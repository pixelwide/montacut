// 몬타컷 프레임 추출 UI 순수 모듈 (DOM·디코딩 의존 없음, JSON 직렬화 가능)

export const FORMATS = Object.freeze(['png', 'jpg', 'webp']);
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 8;
export const DEFAULT_MAX_FRAMES = 120;
export const DEFAULT_INTERVAL_FRAMES = 1;
export const JOB_STATES = Object.freeze(['idle', 'planned', 'running', 'done', 'failed', 'cancelled']);

export class ExtractError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ExtractError';
    this.code = code;
  }
}

const fail = (code, message) => { throw new ExtractError(code, message); };
const errInfo = (code, message) => ({ code, message });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isInt = (v) => Number.isInteger(v);

export function sanitizeProjectName(name) {
  const raw = typeof name === 'string' ? name : '';
  let out = raw
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  if (!out) out = 'project';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(out)) out += '_';
  return out;
}

export function formatTimecode(frame, timelineFps) {
  const fps = Math.max(1, Math.round(isFiniteNumber(timelineFps) && timelineFps > 0 ? timelineFps : 1));
  const f = Math.max(0, Math.trunc(isFiniteNumber(frame) ? frame : 0));
  const secTotal = Math.floor(f / fps);
  const ff = f % fps;
  const ss = secTotal % 60;
  const mm = Math.floor(secTotal / 60) % 60;
  const hh = Math.floor(secTotal / 3600);
  return [hh, mm, ss, ff].map((n) => String(n).padStart(2, '0')).join('-');
}

function validateConversion(conversion) {
  if (!isObject(conversion)) fail('INVALID_CONVERSION', 'conversion 객체가 필요합니다');
  const { timelineFps, sourceFps, sourceOffsetFrames = 0 } = conversion;
  if (!isFiniteNumber(timelineFps) || timelineFps <= 0) fail('INVALID_FPS', 'timelineFps는 양수여야 합니다');
  if (!isFiniteNumber(sourceFps) || sourceFps <= 0) fail('INVALID_FPS', 'sourceFps는 양수여야 합니다');
  if (!isInt(sourceOffsetFrames)) fail('INVALID_OFFSET', 'sourceOffsetFrames는 정수여야 합니다');
  return { timelineFps, sourceFps, sourceOffsetFrames };
}

export function timelineToSourceFrame(timelineFrame, conversion) {
  const { timelineFps, sourceFps, sourceOffsetFrames } = validateConversion(conversion);
  if (!isInt(timelineFrame) || timelineFrame < 0) fail('NEGATIVE_FRAME', '타임라인 프레임은 0 이상 정수여야 합니다');
  const raw = Math.round((timelineFrame * sourceFps) / timelineFps) + sourceOffsetFrames;
  return Math.max(0, raw);
}

export function createExtractRequest(input) {
  if (!isObject(input)) fail('INVALID_REQUEST', '요청 객체가 필요합니다');
  const mode = input.mode ?? (input.range ? 'range' : 'single');
  if (mode !== 'single' && mode !== 'range') fail('INVALID_MODE', 'mode는 single 또는 range여야 합니다');

  const clipId = typeof input.clipId === 'string' ? input.clipId.trim() : '';
  if (!clipId) fail('MISSING_CLIP_ID', '소스 클립 식별자가 필요합니다');

  const conversion = validateConversion(input.conversion);

  const format = typeof input.format === 'string' ? input.format.toLowerCase() : '';
  if (!FORMATS.includes(format)) fail('INVALID_FORMAT', 'format은 png, jpg, webp 중 하나여야 합니다');

  const scale = input.scale ?? 1;
  if (!isFiniteNumber(scale) || scale < MIN_SCALE || scale > MAX_SCALE) {
    fail('INVALID_SCALE', `scale은 ${MIN_SCALE}~${MAX_SCALE} 범위여야 합니다`);
  }

  const transparent = input.transparent ?? false;
  if (typeof transparent !== 'boolean') fail('INVALID_TRANSPARENT', 'transparent는 불리언이어야 합니다');
  if (format === 'jpg' && transparent) fail('TRANSPARENT_NOT_SUPPORTED', 'jpg는 투명 배경을 지원하지 않습니다');

  const maxFrames = input.maxFrames ?? DEFAULT_MAX_FRAMES;
  if (!isInt(maxFrames) || maxFrames < 1) fail('INVALID_MAX_FRAMES', 'maxFrames는 1 이상 정수여야 합니다');

  const projectName = sanitizeProjectName(input.projectName);

  const base = {
    clipId,
    mode,
    conversion,
    format,
    scale,
    transparent,
    maxFrames,
    projectName,
  };

  if (mode === 'single') {
    const timelineFrame = input.timelineFrame;
    if (!isInt(timelineFrame)) fail('INVALID_FRAME', 'timelineFrame은 정수여야 합니다');
    if (timelineFrame < 0) fail('NEGATIVE_FRAME', 'timelineFrame은 0 이상이어야 합니다');
    return Object.freeze({ ...base, timelineFrame });
  }

  const range = input.range;
  if (!isObject(range)) fail('INVALID_RANGE', 'range 객체가 필요합니다');
  let { startFrame, endFrame } = range;
  if (!isInt(startFrame) || !isInt(endFrame)) fail('INVALID_FRAME', 'range 프레임은 정수여야 합니다');
  if (endFrame < 0) fail('EMPTY_RANGE', '빈 구간입니다');
  startFrame = Math.max(0, startFrame);
  if (endFrame < startFrame) fail('EMPTY_RANGE', '빈 구간입니다');

  const intervalFrames = input.intervalFrames ?? range.intervalFrames ?? DEFAULT_INTERVAL_FRAMES;
  if (!isInt(intervalFrames) || intervalFrames < 1) fail('INVALID_INTERVAL', '간격 프레임은 1 이상 정수여야 합니다');

  return Object.freeze({
    ...base,
    range: Object.freeze({ startFrame, endFrame }),
    intervalFrames,
  });
}

function makeFilename(projectName, timelineFrame, timelineFps, format, sequence) {
  const tc = formatTimecode(timelineFrame, timelineFps);
  const seq = String(sequence).padStart(3, '0');
  return `${sanitizeProjectName(projectName)}-${tc}-${seq}.${format}`;
}

export function buildFilename({ projectName, timelineFrame, timelineFps, format, sequence = 1, existing = [] }) {
  if (!FORMATS.includes(format)) fail('INVALID_FORMAT', '지원하지 않는 형식입니다');
  if (!isInt(timelineFrame) || timelineFrame < 0) fail('NEGATIVE_FRAME', 'timelineFrame은 0 이상 정수여야 합니다');
  if (!isInt(sequence) || sequence < 1) fail('INVALID_SEQUENCE', 'sequence는 1 이상 정수여야 합니다');
  const used = new Set();
  for (const name of existing ?? []) used.add(String(name).toLowerCase());
  const stem = makeFilename(projectName, timelineFrame, timelineFps, format, sequence).slice(0, -format.length - 1);
  let candidate = `${stem}.${format}`;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${stem}-${suffix}.${format}`;
    suffix += 1;
  }
  return candidate;
}

export function planExtraction(request, options = {}) {
  if (!isObject(request)) fail('INVALID_REQUEST', '정규화된 요청이 필요합니다');
  const { conversion, projectName, format, maxFrames, mode } = request;

  let candidates;
  let totalCandidateFrames;
  if (mode === 'single') {
    candidates = [request.timelineFrame];
    totalCandidateFrames = 1;
  } else {
    const { startFrame, endFrame } = request.range;
    if (endFrame < startFrame) fail('EMPTY_RANGE', '빈 구간입니다');
    totalCandidateFrames = Math.floor((endFrame - startFrame) / request.intervalFrames) + 1;
    const take = Math.min(totalCandidateFrames, maxFrames);
    candidates = [];
    for (let i = 0; i < take; i += 1) candidates.push(startFrame + i * request.intervalFrames);
  }

  const uniqueSorted = [...new Set(candidates)].sort((a, b) => a - b);
  const truncated = totalCandidateFrames > maxFrames;
  const chosen = uniqueSorted.slice(0, maxFrames);

  const used = new Set();
  for (const name of options.existingNames ?? []) used.add(String(name).toLowerCase());

  const frames = chosen.map((timelineFrame, i) => {
    const sourceFrame = timelineToSourceFrame(timelineFrame, conversion);
    const stem = makeFilename(projectName, timelineFrame, conversion.timelineFps, format, i + 1).slice(0, -format.length - 1);
    let filename = `${stem}.${format}`;
    let suffix = 2;
    while (used.has(filename.toLowerCase())) {
      filename = `${stem}-${suffix}.${format}`;
      suffix += 1;
    }
    used.add(filename.toLowerCase());
    return { timelineFrame, sourceFrame, filename };
  });

  return {
    mode,
    clipId: request.clipId,
    format,
    scale: request.scale,
    transparent: request.transparent,
    projectName,
    maxFrames,
    truncated,
    totalCandidateFrames,
    count: frames.length,
    frames,
  };
}

export function runExtractRecipe(recipe, options = {}) {
  if (!isObject(recipe)) fail('INVALID_RECIPE', '레시피 객체가 필요합니다');
  if (recipe.type !== undefined && recipe.type !== 'frame-extract') {
    fail('INVALID_RECIPE', 'type은 frame-extract여야 합니다');
  }
  const requestInput = isObject(recipe.request) ? recipe.request : recipe;
  const request = createExtractRequest(requestInput);
  return { request, plan: planExtraction(request, options) };
}

const ALLOWED = Object.freeze({
  idle: ['planned', 'cancelled'],
  planned: ['running', 'cancelled'],
  running: ['running', 'done', 'failed', 'cancelled'],
  done: [],
  failed: [],
  cancelled: [],
});

export function createJob(request = null) {
  return { status: 'idle', request, plan: null, results: [], error: null };
}

const invalid = (job, code, message) => ({ ok: false, error: errInfo(code, message), job });

export function transitionJob(job, action) {
  if (!isObject(job) || !JOB_STATES.includes(job.status)) return invalid(job, 'INVALID_JOB', '알 수 없는 작업 상태입니다');
  if (!isObject(action) || typeof action.type !== 'string') return invalid(job, 'INVALID_ACTION', 'action.type이 필요합니다');

  const type = action.type;
  const targetFor = { plan: 'planned', start: 'running', item: 'running', finish: null, fail: 'failed', cancel: 'cancelled' };
  if (!(type in targetFor)) return invalid(job, 'UNKNOWN_ACTION', `알 수 없는 action: ${type}`);
  const fromFor = {
    plan: ['idle'], start: ['planned'], item: ['running'],
    finish: ['running'], fail: ['running'], cancel: ['idle', 'planned', 'running'],
  };
  if (!fromFor[type].includes(job.status)) {
    return invalid(job, 'INVALID_TRANSITION', `${job.status}에서 ${type} 전이는 허용되지 않습니다`);
  }

  let nextStatus = targetFor[type];
  if (type === 'finish') nextStatus = job.results.some((r) => r.status === 'failed') ? 'failed' : 'done';
  if (!ALLOWED[job.status].includes(nextStatus)) {
    return invalid(job, 'INVALID_TRANSITION', `${job.status}에서 ${type} 전이는 허용되지 않습니다`);
  }

  if (type === 'plan') {
    const plan = action.plan;
    if (!isObject(plan) || !Array.isArray(plan.frames) || plan.frames.length === 0) {
      return invalid(job, 'INVALID_PLAN', '비어 있지 않은 계획이 필요합니다');
    }
    const results = plan.frames.map((f) => ({
      timelineFrame: f.timelineFrame,
      sourceFrame: f.sourceFrame,
      filename: f.filename,
      status: 'pending',
      error: null,
    }));
    return {
      ok: true,
      job: { ...job, status: 'planned', plan, results, error: null },
    };
  }

  if (type === 'start') {
    if (job.results.length === 0) return invalid(job, 'EMPTY_PLAN', '실행할 프레임이 없습니다');
    return { ok: true, job: { ...job, status: 'running', error: null } };
  }

  if (type === 'item') {
    const { index, ok } = action;
    if (!isInt(index) || index < 0 || index >= job.results.length) {
      return invalid(job, 'INVALID_ITEM', '항목 인덱스가 범위를 벗어났습니다');
    }
    const current = job.results[index];
    if (current.status !== 'pending') return invalid(job, 'ITEM_ALREADY_SETTLED', '이미 처리된 항목입니다');
    if (typeof ok !== 'boolean') return invalid(job, 'INVALID_ITEM', 'ok는 불리언이어야 합니다');
    let error = null;
    if (!ok) {
      const raw = action.error;
      const message = typeof raw === 'string' ? raw : (isObject(raw) && raw.message) || '추출 실패';
      error = errInfo(isObject(raw) && raw.code ? raw.code : 'ITEM_FAILED', message);
    }
    const results = job.results.slice();
    results[index] = { ...current, status: ok ? 'success' : 'failed', error };
    return { ok: true, job: { ...job, results } };
  }

  if (type === 'finish') {
    if (job.results.some((r) => r.status === 'pending')) {
      return invalid(job, 'INCOMPLETE_ITEMS', '미처리 항목이 남아 있습니다');
    }
    const failedCount = job.results.filter((r) => r.status === 'failed').length;
    const error = failedCount === 0
      ? null
      : errInfo(
        failedCount === job.results.length ? 'ALL_FAILED' : 'PARTIAL_FAILURE',
        `${failedCount}/${job.results.length}개 프레임 추출 실패`,
      );
    return { ok: true, job: { ...job, status: failedCount === 0 ? 'done' : 'failed', error } };
  }

  if (type === 'fail') {
    const raw = action.error;
    const message = typeof raw === 'string' ? raw : (isObject(raw) && raw.message) || '작업 실패';
    const error = errInfo(isObject(raw) && raw.code ? raw.code : 'JOB_FAILED', message);
    return { ok: true, job: { ...job, status: 'failed', error } };
  }

  // cancel
  return { ok: true, job: { ...job, status: 'cancelled', error: null } };
}

export function summarizeJob(job) {
  const results = Array.isArray(job?.results) ? job.results : [];
  const succeeded = results.filter((r) => r.status === 'success');
  const failed = results.filter((r) => r.status === 'failed');
  const pending = results.filter((r) => r.status === 'pending');
  return {
    status: job?.status ?? 'idle',
    total: results.length,
    succeeded: succeeded.length,
    failed: failed.length,
    pending: pending.length,
    succeededFiles: succeeded.map((r) => r.filename),
    failedItems: failed.map((r) => ({ filename: r.filename, error: r.error })),
  };
}
