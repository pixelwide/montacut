// 몬타컷 정지 프레임·역재생 UI 순수 모듈 (DOM·I/O 의존 없음, JSON 직렬화 가능)
// 좌표는 모두 클립 기준 0-based 정수 프레임. 구간은 반열림 [start,end).
export const DIRECTIONS = Object.freeze(['forward', 'reverse']);
export const MODES = Object.freeze(['ripple', 'overwrite']);

export class FreezeReverseError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FreezeReverseError';
    this.code = code;
  }
}

const fail = (code, message) => { throw new FreezeReverseError(code, message); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v) => Number.isInteger(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

export function validateClip(input) {
  if (!isObj(input)) fail('INVALID_CLIP', '클립 객체가 필요합니다');
  const { id, sourceIn, sourceOut, direction = 'forward', segments } = input;
  if (typeof id !== 'string' || !id.trim()) fail('INVALID_CLIP_ID', '클립 id가 필요합니다');
  if (!isInt(sourceIn) || sourceIn < 0) fail('INVALID_SOURCE_RANGE', 'sourceIn은 0 이상 정수여야 합니다');
  if (!isInt(sourceOut) || sourceOut <= sourceIn) fail('INVALID_SOURCE_RANGE', 'sourceOut은 sourceIn보다 커야 합니다');
  if (!DIRECTIONS.includes(direction)) fail('INVALID_DIRECTION', 'direction은 forward 또는 reverse여야 합니다');
  if (!Array.isArray(segments) || segments.length === 0) fail('INVALID_SEGMENTS', 'segments가 비어 있습니다');
  const ids = new Set();
  const out = segments.map((s, i) => {
    if (!isObj(s)) fail('INVALID_SEGMENT', `segment[${i}]가 객체가 아닙니다`);
    if (s.kind === 'source') {
      if (!isInt(s.sourceIn) || !isInt(s.sourceOut) || s.sourceIn >= s.sourceOut) {
        fail('INVALID_SEGMENT', `segment[${i}] 소스 범위가 잘못되었습니다`);
      }
      if (s.sourceIn < sourceIn || s.sourceOut > sourceOut) fail('OUT_OF_SOURCE_RANGE', `segment[${i}]가 원본 범위를 벗어났습니다`);
      return { kind: 'source', sourceIn: s.sourceIn, sourceOut: s.sourceOut };
    }
    if (s.kind === 'freeze') {
      if (typeof s.id !== 'string' || !s.id || ids.has(s.id)) fail('INVALID_FREEZE_ID', `segment[${i}] 정지 id가 없거나 중복입니다`);
      ids.add(s.id);
      if (!isInt(s.frame) || s.frame < sourceIn || s.frame >= sourceOut) fail('OUT_OF_SOURCE_RANGE', `segment[${i}] 정지 프레임이 원본 범위 밖입니다`);
      if (!isInt(s.duration) || s.duration < 1) fail('INVALID_DURATION', '정지 지속 길이는 1 이상 정수여야 합니다');
      return { kind: 'freeze', id: s.id, frame: s.frame, duration: s.duration };
    }
    fail('INVALID_SEGMENT', `segment[${i}] kind가 잘못되었습니다`);
  });
  return { id: id.trim(), sourceIn, sourceOut, direction, segments: out };
}

export function createClip({ id, sourceIn = 0, sourceOut }) {
  if (!isInt(sourceOut)) fail('INVALID_SOURCE_RANGE', 'sourceOut이 필요합니다');
  return validateClip({ id, sourceIn, sourceOut, direction: 'forward', segments: [{ kind: 'source', sourceIn, sourceOut }] });
}

const segLen = (s) => (s.kind === 'freeze' ? s.duration : s.sourceOut - s.sourceIn);

export function getTimelineLength(clip) {
  return validateClip(clip).segments.reduce((n, s) => n + segLen(s), 0);
}

export function mapTimelineToSource(clip, t) {
  const c = validateClip(clip);
  const total = c.segments.reduce((n, s) => n + segLen(s), 0);
  if (!isInt(t) || t < 0 || t >= total) fail('OUT_OF_RANGE', `타임라인 프레임 ${t}이(가) 클립 밖입니다`);
  let acc = 0;
  for (const s of c.segments) {
    const len = segLen(s);
    if (t < acc + len) {
      const off = t - acc;
      if (s.kind === 'freeze') return s.frame;
      return c.direction === 'forward' ? s.sourceIn + off : s.sourceOut - 1 - off;
    }
    acc += len;
  }
  fail('OUT_OF_RANGE', '타임라인 프레임을 찾지 못했습니다');
}

// 원본 프레임이 재생되는 첫 타임라인 위치. 실제 소스 구간을 정지 구간보다 우선한다.
export function mapSourceToTimeline(clip, sourceFrame) {
  const c = validateClip(clip);
  if (!isInt(sourceFrame) || sourceFrame < c.sourceIn || sourceFrame >= c.sourceOut) {
    fail('OUT_OF_RANGE', `원본 프레임 ${sourceFrame}이(가) 클립 밖입니다`);
  }
  let acc = 0, freezeHit = -1;
  for (const s of c.segments) {
    if (s.kind === 'source' && sourceFrame >= s.sourceIn && sourceFrame < s.sourceOut) {
      const off = c.direction === 'forward' ? sourceFrame - s.sourceIn : s.sourceOut - 1 - sourceFrame;
      return acc + off;
    }
    if (s.kind === 'freeze' && s.frame === sourceFrame && freezeHit < 0) freezeHit = acc;
    acc += segLen(s);
  }
  if (freezeHit >= 0) return freezeHit;
  return -1;
}

export function getSourceRange(clip) {
  const c = validateClip(clip);
  const len = c.segments.reduce((n, s) => n + segLen(s), 0);
  const startFrame = mapTimelineToSource(c, 0);
  const endFrame = mapTimelineToSource(c, len - 1);
  return { sourceIn: c.sourceIn, sourceOut: c.sourceOut, direction: c.direction, timelineSourceStart: startFrame, timelineSourceEnd: endFrame };
}

function splitSegments(segments, direction, at, makeId) {
  if (at <= 0) return { before: [], after: segments.map(clone) };
  const before = [], after = [];
  let acc = 0;
  for (const s of segments) {
    const len = segLen(s), end = acc + len;
    if (end <= at) { before.push(clone(s)); acc = end; continue; }
    if (acc >= at) { after.push(clone(s)); acc = end; continue; }
    const off = at - acc;
    if (s.kind === 'freeze') {
      before.push({ ...s, duration: off });
      after.push({ ...s, id: makeId(), duration: len - off });
    } else if (direction === 'forward') {
      before.push({ kind: 'source', sourceIn: s.sourceIn, sourceOut: s.sourceIn + off });
      after.push({ kind: 'source', sourceIn: s.sourceIn + off, sourceOut: s.sourceOut });
    } else {
      before.push({ kind: 'source', sourceIn: s.sourceOut - off, sourceOut: s.sourceOut });
      after.push({ kind: 'source', sourceIn: s.sourceIn, sourceOut: s.sourceOut - off });
    }
    acc = end;
  }
  return { before, after };
}

function consumeFront(segments, direction, frames) {
  let left = frames;
  const out = [];
  for (const s of segments) {
    if (left <= 0) { out.push(clone(s)); continue; }
    const len = segLen(s);
    if (left >= len) { left -= len; continue; }
    if (s.kind === 'freeze') out.push({ ...s, duration: len - left });
    else if (direction === 'forward') out.push({ kind: 'source', sourceIn: s.sourceIn + left, sourceOut: s.sourceOut });
    else out.push({ kind: 'source', sourceIn: s.sourceIn, sourceOut: s.sourceOut - left });
    left = 0;
  }
  return out;
}

const nextFreezeId = (clip) => {
  const n = clip.segments.filter((s) => s.kind === 'freeze').length + 1;
  let id = `freeze-${n}`, i = n;
  const ids = new Set(clip.segments.filter((s) => s.kind === 'freeze').map((s) => s.id));
  while (ids.has(id)) id = `freeze-${++i}`;
  return id;
};

export function insertFreeze(clip, { at, duration, mode = 'ripple', freezeId } = {}) {
  const c = validateClip(clip);
  if (!isInt(duration) || duration < 1) fail('INVALID_DURATION', '정지 지속 길이는 1 이상 정수여야 합니다');
  if (!MODES.includes(mode)) fail('INVALID_MODE', 'mode는 ripple 또는 overwrite여야 합니다');
  const total = c.segments.reduce((n, s) => n + segLen(s), 0);
  if (!isInt(at) || at < 0 || at >= total) fail('OUT_OF_RANGE', '기준 프레임이 클립 밖입니다');
  const frame = mapTimelineToSource(c, at);
  const usedIds = new Set(c.segments.filter((s) => s.kind === 'freeze').map((s) => s.id));
  const makeId = () => { let n = usedIds.size + 1, id = `freeze-${n}`; while (usedIds.has(id)) id = `freeze-${++n}`; usedIds.add(id); return id; };
  const explicitId = typeof freezeId === 'string' && freezeId.trim() ? freezeId.trim() : null;
  if (explicitId && usedIds.has(explicitId)) fail('INVALID_FREEZE_ID', '정지 id가 중복입니다');
  const id = explicitId ?? makeId();
  usedIds.add(id);
  const { before, after } = splitSegments(c.segments, c.direction, at, makeId);
  const freeze = { kind: 'freeze', id, frame, duration };
  const tail = mode === 'overwrite' ? consumeFront(after, c.direction, duration) : after;
  const next = validateClip({ ...c, segments: [...before, freeze, ...tail] });
  return {
    clip: next,
    inverse: { type: 'restore-clip', operation: 'insert-freeze', freezeId: id, mode, previous: clone(c) },
  };
}

export function freezeWholeClip(clip, { duration, frame } = {}) {
  const c = validateClip(clip);
  const total = c.segments.reduce((n, s) => n + segLen(s), 0);
  const d = duration ?? total;
  if (!isInt(d) || d < 1) fail('INVALID_DURATION', '정지 지속 길이는 1 이상 정수여야 합니다');
  const f = frame ?? mapTimelineToSource(c, 0);
  if (!isInt(f) || f < c.sourceIn || f >= c.sourceOut) fail('OUT_OF_SOURCE_RANGE', '정지 프레임이 원본 범위 밖입니다');
  const next = validateClip({ ...c, segments: [{ kind: 'freeze', id: nextFreezeId(c), frame: f, duration: d }] });
  return { clip: next, inverse: { type: 'restore-clip', operation: 'freeze-whole', previous: clone(c) } };
}

export function toggleReverse(clip) {
  const c = validateClip(clip);
  const next = validateClip({ ...c, direction: c.direction === 'forward' ? 'reverse' : 'forward', segments: c.segments.slice().reverse() });
  return { clip: next, inverse: { type: 'toggle-reverse' } };
}

export function setDirection(clip, direction) {
  const c = validateClip(clip);
  if (!DIRECTIONS.includes(direction)) fail('INVALID_DIRECTION', 'direction은 forward 또는 reverse여야 합니다');
  if (c.direction === direction) return { clip: c, inverse: { type: 'noop' } };
  return toggleReverse(c);
}

export function applyInverse(clip, inverse) {
  if (!isObj(inverse) || typeof inverse.type !== 'string') fail('INVALID_INVERSE', '역연산 정보가 필요합니다');
  if (inverse.type === 'restore-clip') return validateClip(clone(inverse.previous));
  if (inverse.type === 'toggle-reverse') return toggleReverse(clip).clip;
  if (inverse.type === 'noop') return validateClip(clone(clip));
  fail('INVALID_INVERSE', `알 수 없는 역연산 ${inverse.type}입니다`);
}

export function getAudioPolicy(clip, { linked = true } = {}) {
  const c = validateClip(clip);
  const rules = [];
  let acc = 0;
  for (const s of c.segments) {
    const len = segLen(s);
    if (s.kind === 'freeze') {
      rules.push({ type: 'freeze', start: acc, end: acc + len, action: linked ? 'mute' : 'none', label: linked ? '정지 구간 무음' : '연결 오디오 없음' });
    }
    acc += len;
  }
  if (c.direction === 'reverse') {
    rules.push({ type: 'reverse', start: 0, end: acc, action: linked ? 'reverse' : 'none', label: linked ? '오디오 역재생' : '연결 오디오 없음' });
  }
  return { linked: Boolean(linked), muteFreeze: rules.some((r) => r.type === 'freeze' && r.action === 'mute'), reverseAudio: rules.some((r) => r.type === 'reverse' && r.action === 'reverse'), rules };
}

export function serializeClip(clip) {
  return JSON.stringify(validateClip(clip));
}

export function deserializeClip(text) {
  let parsed;
  try { parsed = JSON.parse(text); } catch { fail('INVALID_JSON', '직렬화 문자열을 해석할 수 없습니다'); }
  return validateClip(parsed);
}

export function applyRecipe(clip, recipe) {
  if (!isObj(recipe) || typeof recipe.type !== 'string') fail('INVALID_RECIPE', '레시피 type이 필요합니다');
  let result;
  if (recipe.type === 'insert-freeze' || recipe.type === 'freeze') result = insertFreeze(clip, recipe);
  else if (recipe.type === 'toggle-reverse' || recipe.type === 'reverse') result = toggleReverse(clip);
  else if (recipe.type === 'set-direction') result = setDirection(clip, recipe.direction);
  else if (recipe.type === 'freeze-whole' || recipe.type === 'freeze-all') result = freezeWholeClip(clip, recipe);
  else fail('INVALID_RECIPE', `알 수 없는 레시피 ${recipe.type}입니다`);
  return { ...result, audioPolicy: getAudioPolicy(result.clip, { linked: recipe.linkedAudio ?? true }) };
}
