// 클립 속도 램프 구간 편집 순수 모듈 (DOM/플랫폼 의존 없음)
export const MIN_SPEED = 0.1;
export const MAX_SPEED = 10;
export const EASINGS = ['linear', 'smooth'];
export const RAMP_VERSION = 1;

export class RampError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RampError';
    this.code = code;
  }
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const round6 = (v) => Math.round(v * 1e6) / 1e6;

function assertSpeed(v, field) {
  if (!isNum(v) || v < MIN_SPEED || v > MAX_SPEED) {
    throw new RampError('SPEED_RANGE', `${field} must be ${MIN_SPEED}..${MAX_SPEED}: ${v}`);
  }
}

function assertEasing(e) {
  if (!EASINGS.includes(e)) throw new RampError('EASING', `invalid easing: ${e}`);
}

function assertSegmentShape(seg, i) {
  if (!seg || typeof seg !== 'object') throw new RampError('SEGMENT', `segment ${i} is not an object`);
  const { startMs, endMs, startSpeed, endSpeed, easing } = seg;
  if (!isNum(startMs) || !isNum(endMs) || startMs < 0 || endMs <= startMs) {
    throw new RampError('RANGE', `segment ${i} has invalid range`);
  }
  assertSpeed(startSpeed, `segment ${i} startSpeed`);
  assertSpeed(endSpeed, `segment ${i} endSpeed`);
  assertEasing(easing);
}

export function validateClip(clip) {
  if (!clip || typeof clip !== 'object') throw new RampError('CLIP', 'clip must be an object');
  const { durationMs, segments } = clip;
  if (!isNum(durationMs) || durationMs <= 0) throw new RampError('DURATION', 'durationMs must be > 0');
  if (!Array.isArray(segments) || segments.length === 0) throw new RampError('SEGMENTS', 'segments must be non-empty');
  let cursor = 0;
  segments.forEach((seg, i) => {
    assertSegmentShape(seg, i);
    if (seg.startMs < cursor) throw new RampError('OVERLAP', `segment ${i} overlaps previous`);
    if (seg.startMs > cursor) throw new RampError('GAP', `segment ${i} starts after previous end`);
    if (seg.endMs > durationMs) throw new RampError('RANGE', `segment ${i} exceeds durationMs`);
    cursor = seg.endMs;
  });
  if (cursor !== durationMs) throw new RampError('GAP', 'segments must end at durationMs');
  return clip;
}

// 구간 내 t(ms) 시점 속도 (linear: 선형, smooth: 코사인 이징)
export function speedAt(seg, tMs) {
  const { startMs, endMs, startSpeed, endSpeed, easing } = seg;
  const u = Math.min(1, Math.max(0, (tMs - startMs) / (endMs - startMs)));
  const k = easing === 'smooth' ? (1 - Math.cos(Math.PI * u)) / 2 : u;
  return startSpeed + (endSpeed - startSpeed) * k;
}

// 구간 재생 길이(ms): ∫ dt / speed(t)
export function segmentPlaybackMs(seg) {
  assertSegmentShape(seg, 0);
  const len = seg.endMs - seg.startMs;
  const { startSpeed: a, endSpeed: b } = seg;
  if (seg.easing === 'smooth') return len / Math.sqrt(a * b);
  if (a === b) return len / a;
  return (len * Math.log(b / a)) / (b - a);
}

export function clipPlaybackMs(clip) {
  validateClip(clip);
  return clip.segments.reduce((sum, s) => sum + segmentPlaybackMs(s), 0);
}

function cloneClip(clip) {
  validateClip(clip);
  return { durationMs: clip.durationMs, segments: clip.segments.map((s) => ({ ...s })) };
}

export function splitSegment(clip, atMs) {
  const next = cloneClip(clip);
  if (!isNum(atMs) || atMs <= 0 || atMs >= next.durationMs) throw new RampError('RANGE', 'split point out of range');
  const i = next.segments.findIndex((s) => s.startMs < atMs && atMs < s.endMs);
  if (i === -1) throw new RampError('BOUNDARY', 'split point must be inside a segment');
  const seg = next.segments[i];
  const mid = round6(speedAt(seg, atMs));
  assertSpeed(mid, 'split speed');
  const left = { ...seg, endMs: atMs, endSpeed: mid };
  const right = { ...seg, startMs: atMs, startSpeed: mid };
  next.segments.splice(i, 1, left, right);
  return validateClip(next);
}

export function addSegment(clip, seg) {
  const next = cloneClip(clip);
  assertSegmentShape(seg, 0);
  const { startMs, endMs } = seg;
  if (endMs > next.durationMs) throw new RampError('RANGE', 'segment exceeds durationMs');
  for (const edge of [startMs, endMs]) {
    if (edge > 0 && edge < next.durationMs && !next.segments.some((s) => s.startMs === edge)) {
      next.segments = splitSegment(next, edge).segments;
    }
  }
  const inside = next.segments.filter((s) => s.startMs >= startMs && s.endMs <= endMs);
  next.segments = next.segments.filter((s) => !inside.includes(s));
  next.segments.push({ ...seg });
  next.segments.sort((a, b) => a.startMs - b.startMs);
  return validateClip(next);
}

// 구간 삭제: 이전 구간(없으면 다음 구간)이 삭제된 시간을 흡수해 빈틈 유지
export function removeSegment(clip, index) {
  const next = cloneClip(clip);
  if (!Number.isInteger(index) || index < 0 || index >= next.segments.length) {
    throw new RampError('INDEX', `segment index out of range: ${index}`);
  }
  if (next.segments.length === 1) throw new RampError('LAST_SEGMENT', 'cannot remove the only segment');
  const gone = next.segments[index];
  next.segments.splice(index, 1);
  const prev = next.segments[index - 1];
  if (prev) prev.endMs = gone.endMs;
  else next.segments[0].startMs = 0;
  return validateClip(next);
}

export function setSegmentSpeeds(clip, index, startSpeed, endSpeed) {
  const next = cloneClip(clip);
  const seg = next.segments[index];
  if (!seg) throw new RampError('INDEX', `segment index out of range: ${index}`);
  assertSpeed(startSpeed, 'startSpeed');
  assertSpeed(endSpeed, 'endSpeed');
  seg.startSpeed = startSpeed;
  seg.endSpeed = endSpeed;
  return validateClip(next);
}

export function serializeClip(clip) {
  validateClip(clip);
  return JSON.stringify({ version: RAMP_VERSION, durationMs: clip.durationMs, segments: clip.segments });
}

export function deserializeClip(json) {
  if (typeof json !== 'string') throw new RampError('INPUT', 'serialized clip must be a string');
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    throw new RampError('JSON', 'invalid JSON');
  }
  if (!data || data.version !== RAMP_VERSION) throw new RampError('VERSION', 'unsupported ramp version');
  return cloneClip({ durationMs: data.durationMs, segments: data.segments });
}

// AI API/레시피용 선언적 연산. 모두 새 클립을 반환(원본 불변)
export function applyRampOperation(clip, op) {
  if (!op || typeof op !== 'object') throw new RampError('OP', 'operation must be an object');
  switch (op.type) {
    case 'add': return addSegment(clip, op.segment);
    case 'remove': return removeSegment(clip, op.index);
    case 'split': return splitSegment(clip, op.atMs);
    case 'speeds': return setSegmentSpeeds(clip, op.index, op.startSpeed, op.endSpeed);
    default: throw new RampError('OP', `unknown operation type: ${op.type}`);
  }
}

export function applyRampRecipe(clip, recipe) {
  if (!recipe || typeof recipe !== 'object' || recipe.version !== RAMP_VERSION || !Array.isArray(recipe.operations)) {
    throw new RampError('RECIPE', 'recipe must be {version:1, operations:[...]}');
  }
  return recipe.operations.reduce((acc, op) => applyRampOperation(acc, op), cloneClip(clip));
}
