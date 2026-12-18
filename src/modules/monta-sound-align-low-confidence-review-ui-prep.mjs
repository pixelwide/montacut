// Pure, DOM/platform-independent low-confidence sound-align review queue.
// Immutable state; no IO, no platform APIs, no external dependencies.
export const SCHEMA_VERSION = 1;
export const DEFAULT_THRESHOLD = 0.7;
export const STATUSES = Object.freeze(['auto', 'pending', 'accepted', 'candidate', 'original']);
const fz = Object.freeze;
const fail = (code, message) => Object.assign(new Error(message), { code });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isConf = (v) => isNum(v) && v >= 0 && v <= 1;
const isId = (v) => typeof v === 'string' && v.trim().length > 0;
const isStatus = (v) => STATUSES.includes(v);

function best(candidates) {
  return candidates.reduce((a, b) =>
    (b.score > a.score || (b.score === a.score && b.offset < a.offset) ? b : a));
}

function normClip(raw, i, seen) {
  if (!raw || typeof raw !== 'object') throw fail('INVALID_INPUT', `clips[${i}] must be an object`);
  if (!isId(raw.id)) throw fail('INVALID_INPUT', `clips[${i}].id required`);
  if (seen.has(raw.id)) throw fail('INVALID_INPUT', `duplicate clip id: ${raw.id}`);
  seen.add(raw.id);
  if (!isConf(raw.confidence)) throw fail('OUT_OF_RANGE', `clip ${raw.id} confidence must be in [0,1]`);
  if (!isNum(raw.originalOffset)) throw fail('OUT_OF_RANGE', `clip ${raw.id} originalOffset must be finite`);
  if (!Array.isArray(raw.candidates) || raw.candidates.length === 0) {
    throw fail('INVALID_INPUT', `clip ${raw.id} candidates required`);
  }
  const offsets = new Set();
  const candidates = raw.candidates.map((c, j) => {
    if (!c || typeof c !== 'object') throw fail('INVALID_INPUT', `clip ${raw.id} candidates[${j}] must be an object`);
    if (!isNum(c.offset)) throw fail('OUT_OF_RANGE', `clip ${raw.id} candidate offset must be finite`);
    if (!isConf(c.score)) throw fail('OUT_OF_RANGE', `clip ${raw.id} candidate score must be in [0,1]`);
    if (offsets.has(c.offset)) throw fail('INVALID_INPUT', `clip ${raw.id} duplicate candidate offset`);
    offsets.add(c.offset);
    return fz({ offset: c.offset, score: c.score });
  });
  return { id: raw.id, confidence: raw.confidence, originalOffset: raw.originalOffset, candidates: fz(candidates) };
}
function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== SCHEMA_VERSION) {
    throw fail('INVALID_INPUT', 'unsupported review queue state');
  }
  if (!isConf(raw.threshold)) throw fail('OUT_OF_RANGE', 'threshold must be in [0,1]');
  if (!Array.isArray(raw.clips)) throw fail('INVALID_INPUT', 'clips must be an array');
  const seen = new Set();
  const clips = raw.clips.map((c, i) => {
    const base = normClip(c, i, seen);
    if (!isStatus(c.status)) throw fail('INVALID_INPUT', `clip ${base.id} invalid status`);
    const { status, offset } = c;
    const bestOffset = best(base.candidates).offset;
    const isCand = (v) => isNum(v) && base.candidates.some((x) => x.offset === v);
    if (status !== 'auto' && base.confidence >= raw.threshold) {
      throw fail('INVALID_STATE', `clip ${base.id} is not low confidence`);
    }
    if (status === 'auto') {
      if (base.confidence < raw.threshold) throw fail('INVALID_STATE', `clip ${base.id} auto below threshold`);
      if (offset !== bestOffset) throw fail('INVALID_STATE', `clip ${base.id} auto offset mismatch`);
    } else if (status === 'pending') {
      if (offset !== null) throw fail('INVALID_STATE', `clip ${base.id} pending offset must be null`);
    } else if (status === 'original') {
      if (offset !== base.originalOffset) throw fail('INVALID_STATE', `clip ${base.id} original offset mismatch`);
    } else if (!isCand(offset)) {
      throw fail('INVALID_STATE', `clip ${base.id} offset is not a candidate`);
    }
    return fz({ ...base, status, offset });
  });
  return fz({ version: SCHEMA_VERSION, threshold: raw.threshold, clips: fz(clips) });
}
export function createReviewQueue(clips, { threshold = DEFAULT_THRESHOLD } = {}) {
  if (!isConf(threshold)) throw fail('OUT_OF_RANGE', 'threshold must be in [0,1]');
  if (!Array.isArray(clips)) throw fail('INVALID_INPUT', 'clips must be an array');
  const seen = new Set();
  const items = clips.map((raw, i) => {
    const base = normClip(raw, i, seen);
    const auto = base.confidence >= threshold;
    return fz({ ...base, status: auto ? 'auto' : 'pending', offset: auto ? best(base.candidates).offset : null });
  });
  return fz({ version: SCHEMA_VERSION, threshold, clips: fz(items) });
}

function findIndex(s, clipId) {
  if (!isId(clipId)) throw fail('INVALID_INPUT', 'clipId required');
  const i = s.clips.findIndex((c) => c.id === clipId);
  if (i < 0) throw fail('CLIP_NOT_FOUND', `unknown clip id: ${clipId}`);
  return i;
}

function update(state, clipId, fn) {
  const s = normalizeState(state);
  const i = findIndex(s, clipId);
  const clips = s.clips.slice();
  clips[i] = fz({ ...s.clips[i], ...fn(s.clips[i]) });
  return fz({ ...s, clips: fz(clips) });
}

function requirePending(clip, action) {
  if (clip.status !== 'pending') throw fail('INVALID_STATE', `cannot ${action} clip ${clip.id} in status ${clip.status}`);
}

export function acceptClip(state, clipId) {
  return update(state, clipId, (c) => {
    requirePending(c, 'accept');
    return { status: 'accepted', offset: best(c.candidates).offset };
  });
}

export function chooseCandidate(state, clipId, offset) {
  if (!isNum(offset)) throw fail('OUT_OF_RANGE', 'offset must be finite');
  return update(state, clipId, (c) => {
    requirePending(c, 'choose candidate for');
    if (!c.candidates.some((x) => x.offset === offset)) {
      throw fail('OUT_OF_RANGE', `offset ${offset} is not a candidate for clip ${c.id}`);
    }
    return { status: 'candidate', offset };
  });
}

export function keepOriginal(state, clipId) {
  return update(state, clipId, (c) => {
    requirePending(c, 'keep original for');
    return { status: 'original', offset: c.originalOffset };
  });
}

export function acceptAll(state) {
  const s = normalizeState(state);
  const clips = s.clips.map((c) => (
    c.status === 'pending' ? fz({ ...c, status: 'accepted', offset: best(c.candidates).offset }) : c
  ));
  return fz({ ...s, clips: fz(clips) });
}

export function revertClip(state, clipId) {
  return update(state, clipId, (c) => {
    if (!['accepted', 'candidate', 'original'].includes(c.status)) {
      throw fail('INVALID_STATE', `cannot revert clip ${c.id} in status ${c.status}`);
    }
    return { status: 'pending', offset: null };
  });
}

export function reviewQueue(state) {
  const s = normalizeState(state);
  const items = s.clips
    .filter((c) => c.status === 'pending')
    .sort((a, b) => a.confidence - b.confidence || a.id.localeCompare(b.id))
    .map((c) => fz({
      id: c.id, confidence: c.confidence, originalOffset: c.originalOffset,
      suggestedOffset: best(c.candidates).offset, candidates: c.candidates,
    }));
  return fz(items);
}

export function getReviewSummary(state) {
  const s = normalizeState(state);
  const counts = { auto: 0, pending: 0, accepted: 0, candidate: 0, original: 0 };
  for (const c of s.clips) counts[c.status] += 1;
  const decided = counts.accepted + counts.candidate + counts.original;
  return fz({
    total: s.clips.length, ...counts, decided,
    complete: counts.pending === 0,
    remaining: counts.pending,
  });
}

export function serializeReviewQueue(state) {
  return JSON.stringify(normalizeState(state));
}

export function deserializeReviewQueue(json) {
  if (typeof json !== 'string') throw fail('INVALID_INPUT', 'json string required');
  let raw;
  try {
    raw = JSON.parse(json);
  } catch {
    throw fail('INVALID_INPUT', 'invalid JSON');
  }
  return normalizeState(raw);
}
