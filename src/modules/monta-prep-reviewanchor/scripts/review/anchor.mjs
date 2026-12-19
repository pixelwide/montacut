// 몬타컷 리뷰 코멘트 구간 앵커 정합 검사기 (본체 통합 준비본)
// 단위: 밀리초(ms), speed: 1 = 원속도, 2 = 2배속.
// 타임라인 좌표 = clip.timelineStartMs + (sourceMs - clip.sourceInMs) / clip.speed

export class AnchorError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'AnchorError';
    this.code = code;
    this.details = details;
  }
}

const EPS = 1e-6;
const round3 = (v) => Math.round(v * 1000) / 1000;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function validateClip(clip) {
  const errors = [];
  const push = (code, message, field) => errors.push({ code, message, field });
  if (!clip || typeof clip !== 'object') {
    push('INVALID_CLIP', 'clip must be an object');
    return errors;
  }
  if (typeof clip.id !== 'string' || clip.id.trim() === '') {
    push('INVALID_CLIP', 'clip.id must be a non-empty string', 'id');
  }
  for (const field of ['sourceLengthMs', 'sourceInMs', 'sourceOutMs', 'speed', 'timelineStartMs']) {
    if (!isNum(clip[field])) push('INVALID_CLIP', `clip.${field} must be a finite number`, field);
  }
  if (isNum(clip.sourceLengthMs) && clip.sourceLengthMs <= 0) {
    push('INVALID_CLIP', 'clip.sourceLengthMs must be > 0', 'sourceLengthMs');
  }
  if (isNum(clip.sourceInMs) && isNum(clip.sourceOutMs)) {
    if (clip.sourceInMs < 0) push('INVALID_CLIP', 'clip.sourceInMs must be >= 0', 'sourceInMs');
    if (clip.sourceInMs >= clip.sourceOutMs) {
      push('INVERTED_RANGE', 'clip source range is inverted or empty', 'sourceInMs');
    }
    if (isNum(clip.sourceLengthMs) && clip.sourceOutMs > clip.sourceLengthMs) {
      push('OUT_OF_SOURCE_BOUNDS', 'clip.sourceOutMs exceeds clip.sourceLengthMs', 'sourceOutMs');
    }
  }
  if (isNum(clip.speed) && clip.speed <= 0) push('INVALID_CLIP', 'clip.speed must be > 0', 'speed');
  if (isNum(clip.timelineStartMs) && clip.timelineStartMs < 0) {
    push('INVALID_CLIP', 'clip.timelineStartMs must be >= 0', 'timelineStartMs');
  }
  return errors;
}

export function validateAnchor(anchor, clip, existingIds = new Set()) {
  const errors = [];
  const push = (code, message, field) => errors.push({ code, message, field });
  if (!anchor || typeof anchor !== 'object') {
    push('INVALID_ANCHOR', 'anchor must be an object');
    return errors;
  }
  if (typeof anchor.commentId !== 'string' || anchor.commentId.trim() === '') {
    push('INVALID_ANCHOR', 'commentId must be a non-empty string', 'commentId');
  } else if (existingIds.has(anchor.commentId)) {
    push('DUPLICATE_COMMENT_ID', `duplicate commentId: ${anchor.commentId}`, 'commentId');
  }
  if (typeof anchor.clipId !== 'string' || anchor.clipId.trim() === '') {
    push('INVALID_ANCHOR', 'clipId must be a non-empty string', 'clipId');
  }
  if (typeof anchor.author !== 'string' || anchor.author.trim() === '') {
    push('INVALID_ANCHOR', 'author must be a non-empty display name', 'author');
  }
  if (typeof anchor.resolved !== 'boolean') {
    push('INVALID_ANCHOR', 'resolved must be a boolean', 'resolved');
  }

  const { sourceInMs, sourceOutMs, timelineInMs, timelineOutMs } = anchor;
  if (!isNum(sourceInMs) || !isNum(sourceOutMs)) {
    push('INVALID_ANCHOR', 'sourceInMs/sourceOutMs must be finite numbers', 'sourceInMs');
  } else if (sourceInMs >= sourceOutMs) {
    push('INVERTED_RANGE', `anchor source range inverted: ${sourceInMs} >= ${sourceOutMs}`, 'sourceInMs');
  }
  if (!isNum(timelineInMs) || !isNum(timelineOutMs)) {
    push('INVALID_ANCHOR', 'timelineInMs/timelineOutMs must be finite numbers', 'timelineInMs');
  } else if (timelineInMs > timelineOutMs) {
    push('INVERTED_RANGE', `anchor timeline range inverted: ${timelineInMs} > ${timelineOutMs}`, 'timelineInMs');
  } else if (timelineInMs < 0) {
    push('INVALID_ANCHOR', 'timelineInMs must be >= 0', 'timelineInMs');
  }

  if (clip) {
    if (isNum(sourceInMs) && sourceInMs < 0) {
      push('OUT_OF_SOURCE_BOUNDS', `anchor.sourceInMs (${sourceInMs}) < 0`, 'sourceInMs');
    }
    if (isNum(sourceOutMs) && sourceOutMs > clip.sourceLengthMs) {
      push(
        'OUT_OF_SOURCE_BOUNDS',
        `anchor.sourceOutMs (${sourceOutMs}) exceeds clip source length (${clip.sourceLengthMs})`,
        'sourceOutMs',
      );
    }
    if (isNum(sourceInMs) && isNum(sourceOutMs) && sourceInMs < sourceOutMs) {
      if (sourceOutMs <= clip.sourceInMs || sourceInMs >= clip.sourceOutMs) {
        push('OUT_OF_CLIP_RANGE', `anchor range does not overlap clip ${clip.id} source range`, 'sourceInMs');
      }
    }
  }
  return errors;
}

function fail(errors, context) {
  const first = errors[0];
  throw new AnchorError(first.code, `${context}: ${first.message}`, { errors });
}

export function createState(clips = [], anchors = []) {
  const state = { clips: new Map(), anchors: new Map() };
  for (const clip of clips ?? []) addClip(state, clip);
  for (const anchor of anchors ?? []) addAnchor(state, anchor);
  return state;
}

export function addClip(state, clip) {
  const errors = validateClip(clip);
  if (errors.length > 0) fail(errors, 'invalid clip');
  if (state.clips.has(clip.id)) {
    throw new AnchorError('DUPLICATE_CLIP_ID', `duplicate clip id: ${clip.id}`);
  }
  state.clips.set(clip.id, { ...clip });
  return state.clips.get(clip.id);
}

function requireClip(state, clipId) {
  const clip = state.clips.get(clipId);
  if (!clip) throw new AnchorError('UNKNOWN_CLIP', `unknown clipId: ${clipId}`);
  return clip;
}

function timelineFor(clip, sourceMs) {
  return round3(clip.timelineStartMs + (sourceMs - clip.sourceInMs) / clip.speed);
}

function recomputeTimeline(anchor, clip) {
  anchor.timelineInMs = timelineFor(clip, anchor.sourceInMs);
  anchor.timelineOutMs = timelineFor(clip, anchor.sourceOutMs);
}

export function addAnchor(state, anchor) {
  const existingIds = new Set(state.anchors.keys());
  if (!anchor || typeof anchor !== 'object') {
    throw new AnchorError('INVALID_ANCHOR', 'invalid anchor: anchor must be an object', {
      errors: [{ code: 'INVALID_ANCHOR', message: 'anchor must be an object' }],
    });
  }
  // clip 존재 여부보다 앵커 자체 형식 오류(특히 clipId 누락)를 먼저 INVALID_ANCHOR로 보고한다.
  if (typeof anchor.clipId !== 'string' || anchor.clipId.trim() === '') {
    fail(validateAnchor(anchor, null, existingIds), 'invalid anchor');
  }
  const clip = requireClip(state, anchor.clipId);
  const errors = validateAnchor(anchor, clip, existingIds);
  if (errors.length > 0) fail(errors, 'invalid anchor');
  const stored = {
    commentId: anchor.commentId,
    clipId: anchor.clipId,
    sourceInMs: anchor.sourceInMs,
    sourceOutMs: anchor.sourceOutMs,
    timelineInMs: anchor.timelineInMs,
    timelineOutMs: anchor.timelineOutMs,
    author: anchor.author,
    resolved: anchor.resolved,
    status: 'ok',
    reason: null,
    warnings: [],
  };
  // 타임라인 위치는 클립 매핑에서 파생된 값을 정본으로 삼는다.
  recomputeTimeline(stored, clip);
  state.anchors.set(stored.commentId, stored);
  return stored;
}

function anchorsOfClip(state, clipId) {
  return [...state.anchors.values()].filter((a) => a.clipId === clipId);
}

function applyTrim(state, clip) {
  for (const anchor of anchorsOfClip(state, clip.id)) {
    if (anchor.reason === 'clip_deleted') continue;
    const overlapIn = Math.max(anchor.sourceInMs, clip.sourceInMs);
    const overlapOut = Math.min(anchor.sourceOutMs, clip.sourceOutMs);
    if (overlapIn >= overlapOut) {
      anchor.status = 'orphan';
      anchor.reason = 'trimmed_out';
      anchor.warnings = [
        `anchor source ${anchor.sourceInMs}–${anchor.sourceOutMs}ms no longer overlaps clip ${clip.id}`,
      ];
      // 마지막으로 유효했던 타임라인 위치를 보존한다.
      continue;
    }
    const partial =
      overlapIn > anchor.sourceInMs + EPS || overlapOut < anchor.sourceOutMs - EPS;
    anchor.sourceInMs = overlapIn;
    anchor.sourceOutMs = overlapOut;
    if (partial) {
      anchor.status = 'partial_loss';
      anchor.reason = 'trimmed';
      anchor.warnings = [
        `anchor partially trimmed by clip ${clip.id}; remaining source ${overlapIn}–${overlapOut}ms`,
      ];
    } else {
      anchor.status = 'ok';
      anchor.reason = null;
      anchor.warnings = [];
    }
    recomputeTimeline(anchor, clip);
  }
}

export function trimClip(state, clipId, { sourceInMs, sourceOutMs } = {}) {
  const clip = requireClip(state, clipId);
  const nextIn = sourceInMs ?? clip.sourceInMs;
  const nextOut = sourceOutMs ?? clip.sourceOutMs;
  if (!isNum(nextIn) || !isNum(nextOut)) {
    throw new AnchorError('INVALID_CLIP', 'trim values must be finite numbers');
  }
  if (nextIn < 0 || nextOut > clip.sourceLengthMs) {
    throw new AnchorError('OUT_OF_SOURCE_BOUNDS', `trim ${nextIn}–${nextOut}ms exceeds source 0–${clip.sourceLengthMs}ms`);
  }
  if (nextIn >= nextOut) {
    throw new AnchorError('INVERTED_RANGE', `trim range inverted: ${nextIn} >= ${nextOut}`);
  }
  clip.sourceInMs = nextIn;
  clip.sourceOutMs = nextOut;
  applyTrim(state, clip);
  return clip;
}

export function moveClip(state, clipId, { timelineStartMs } = {}) {
  const clip = requireClip(state, clipId);
  if (!isNum(timelineStartMs) || timelineStartMs < 0) {
    throw new AnchorError('INVALID_CLIP', 'timelineStartMs must be a finite number >= 0');
  }
  clip.timelineStartMs = timelineStartMs;
  for (const anchor of anchorsOfClip(state, clipId)) {
    if (anchor.status === 'orphan') continue;
    recomputeTimeline(anchor, clip);
  }
  return clip;
}

export function changeClipSpeed(state, clipId, { speed } = {}) {
  const clip = requireClip(state, clipId);
  if (!isNum(speed) || speed <= 0) {
    throw new AnchorError('INVALID_CLIP', 'speed must be a finite number > 0');
  }
  clip.speed = speed;
  for (const anchor of anchorsOfClip(state, clipId)) {
    if (anchor.status === 'orphan') continue;
    recomputeTimeline(anchor, clip);
  }
  return clip;
}

export function deleteClip(state, clipId) {
  const clip = requireClip(state, clipId);
  for (const anchor of anchorsOfClip(state, clipId)) {
    anchor.status = 'orphan';
    anchor.reason = 'clip_deleted';
    anchor.warnings = [`clip ${clip.id} was deleted; timeline position is last known`];
  }
  state.clips.delete(clipId);
  return clip;
}

export function setResolved(state, commentId, resolved = true) {
  const anchor = state.anchors.get(commentId);
  if (!anchor) throw new AnchorError('UNKNOWN_COMMENT', `unknown commentId: ${commentId}`);
  anchor.resolved = Boolean(resolved);
  return anchor;
}

export function buildReviewChecklist(state) {
  return [...state.anchors.values()]
    .filter((a) => !a.resolved)
    .map((a) => ({
      commentId: a.commentId,
      clipId: a.clipId,
      author: a.author,
      sourceInMs: a.sourceInMs,
      sourceOutMs: a.sourceOutMs,
      timelineInMs: a.timelineInMs,
      timelineOutMs: a.timelineOutMs,
      status: a.status,
      reason: a.reason,
      warnings: [...a.warnings],
    }))
    .sort((a, b) => {
      const ao = a.status === 'orphan' ? 1 : 0;
      const bo = b.status === 'orphan' ? 1 : 0;
      if (ao !== bo) return ao - bo;
      if (a.timelineInMs !== b.timelineInMs) return a.timelineInMs - b.timelineInMs;
      if (a.timelineOutMs !== b.timelineOutMs) return a.timelineOutMs - b.timelineOutMs;
      return a.commentId.localeCompare(b.commentId);
    });
}

export function formatTime(ms) {
  const sign = ms < 0 ? '-' : '';
  const total = Math.round(Math.abs(ms));
  const mmm = String(total % 1000).padStart(3, '0');
  const totalSec = Math.floor(total / 1000);
  const ss = String(totalSec % 60).padStart(2, '0');
  const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
  return `${sign}${mm}:${ss}.${mmm}`;
}

export function formatChecklist(state) {
  const items = buildReviewChecklist(state);
  if (items.length === 0) return '## 리뷰 체크리스트 (미해결 0건)\n\n- 미해결 코멘트 없음';
  const lines = [`## 리뷰 체크리스트 (미해결 ${items.length}건)`, ''];
  for (const item of items) {
    const range = `${formatTime(item.timelineInMs)}–${formatTime(item.timelineOutMs)}`;
    const orphanTag = item.status === 'orphan' ? '[고아] ' : '';
    let note = '';
    if (item.status === 'partial_loss') note = ` ⚠ 부분 소실: ${item.warnings.join('; ')}`;
    else if (item.status === 'orphan') {
      const label = item.reason === 'clip_deleted' ? '클립 삭제' : '트리밍으로 전체 소실';
      note = ` ⚠ 고아(${label}): ${item.warnings.join('; ')}`;
    }
    lines.push(
      `- [ ] ${orphanTag}${range} · ${item.clipId} · ${item.commentId} · ${item.author}${note}`,
    );
  }
  return lines.join('\n');
}

export function applyOps(state, ops = []) {
  if (!Array.isArray(ops)) {
    throw new AnchorError('UNKNOWN_OP', 'ops must be an array');
  }
  for (const op of ops) {
    if (!op || typeof op !== 'object') {
      throw new AnchorError('UNKNOWN_OP', `unknown op: ${op}`);
    }
    switch (op.op) {
      case 'trimClip':
        trimClip(state, op.clipId, { sourceInMs: op.sourceInMs, sourceOutMs: op.sourceOutMs });
        break;
      case 'moveClip':
        moveClip(state, op.clipId, { timelineStartMs: op.timelineStartMs });
        break;
      case 'changeClipSpeed':
        changeClipSpeed(state, op.clipId, { speed: op.speed });
        break;
      case 'deleteClip':
        deleteClip(state, op.clipId);
        break;
      case 'resolve':
        setResolved(state, op.commentId, op.resolved ?? true);
        break;
      default:
        throw new AnchorError('UNKNOWN_OP', `unknown op: ${op.op}`);
    }
  }
  return state;
}
