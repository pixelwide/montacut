// Pure, platform-independent module: holds low-confidence sound-alignment clips
// in a manual confirmation queue. No IO, no platform APIs, no external deps.
export const STATUS = Object.freeze({
  AUTO: 'auto',
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
  SKIPPED: 'skipped',
});
const ACTIVE = new Set([STATUS.AUTO, STATUS.CONFIRMED]);
const ALL_STATUS = new Set(Object.values(STATUS));

const fail = (msg) => { throw new Error(`invalid: ${msg}`); };
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

function validateClip(c, index) {
  if (!c || typeof c !== 'object') fail(`clip[${index}] not object`);
  if (typeof c.id !== 'string' || !c.id) fail(`clip[${index}].id`);
  if (!isNum(c.confidence) || c.confidence < 0 || c.confidence > 1) fail(`clip ${c.id} confidence`);
  if (!isNum(c.start)) fail(`clip ${c.id} start`);
  if (!isNum(c.duration) || c.duration < 0) fail(`clip ${c.id} duration`);
  if (!Number.isInteger(c.track) || c.track < 0) fail(`clip ${c.id} track`);
  if (!Array.isArray(c.candidates) || c.candidates.length === 0) fail(`clip ${c.id} candidates`);
  const offsets = new Set();
  for (const cand of c.candidates) {
    if (!cand || !isNum(cand.offset) || !isNum(cand.score) || cand.score < 0 || cand.score > 1) fail(`clip ${c.id} candidate`);
    if (offsets.has(cand.offset)) fail(`clip ${c.id} duplicate offset`);
    offsets.add(cand.offset);
  }
}

function bestCandidate(clip) {
  return clip.candidates.reduce((a, b) =>
    b.score > a.score || (b.score === a.score && b.offset < a.offset) ? b : a);
}

export function createQueue(clips, { threshold = 0.8 } = {}) {
  if (!isNum(threshold) || threshold < 0 || threshold > 1) fail('threshold');
  if (!Array.isArray(clips)) fail('clips');
  const ids = new Set();
  const state = { version: 1, threshold, clips: [], changes: [] };
  clips.forEach((input, i) => {
    validateClip(input, i);
    if (ids.has(input.id)) fail(`duplicate clip id ${input.id}`);
    ids.add(input.id);
    const c = clone(input);
    const auto = c.confidence >= threshold;
    state.clips.push({
      id: c.id, confidence: c.confidence, start: c.start, duration: c.duration,
      track: c.track, candidates: c.candidates,
      status: auto ? STATUS.AUTO : STATUS.PENDING,
      offset: auto ? bestCandidate(c).offset : null,
    });
  });
  return state;
}

export function pendingQueue(state) {
  return state.clips
    .filter((c) => c.status === STATUS.PENDING)
    .sort((a, b) => a.confidence - b.confidence || a.id.localeCompare(b.id))
    .map((c) => ({ id: c.id, confidence: c.confidence, candidates: clone(c.candidates) }));
}

function getClip(state, clipId) {
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip) fail(`unknown clip ${clipId}`);
  return clip;
}

export function confirmPending(state, clipId, offset) {
  const next = clone(state);
  const clip = getClip(next, clipId);
  if (clip.status !== STATUS.PENDING) fail(`clip ${clipId} is ${clip.status}`);
  if (!isNum(offset) || !clip.candidates.some((c) => c.offset === offset)) fail(`offset ${offset} not a candidate for ${clipId}`);
  next.changes.push({
    clipId, action: 'confirm',
    prev: { status: clip.status, offset: clip.offset },
    next: { status: STATUS.CONFIRMED, offset },
  });
  clip.status = STATUS.CONFIRMED;
  clip.offset = offset;
  return next;
}

export function skipPending(state, clipId) {
  const next = clone(state);
  const clip = getClip(next, clipId);
  if (clip.status !== STATUS.PENDING) fail(`clip ${clipId} is ${clip.status}`);
  next.changes.push({
    clipId, action: 'skip',
    prev: { status: clip.status, offset: clip.offset },
    next: { status: STATUS.SKIPPED, offset: null },
  });
  clip.status = STATUS.SKIPPED;
  clip.offset = null;
  return next;
}

export function undoAll(state) {
  const next = clone(state);
  for (const ch of [...next.changes].reverse()) {
    const clip = getClip(next, ch.clipId);
    clip.status = ch.prev.status;
    clip.offset = ch.prev.offset;
  }
  next.changes = [];
  return next;
}

export function placementInstructions(state, occupied = []) {
  if (!Array.isArray(occupied)) fail('occupied');
  const slots = occupied.map((o, i) => {
    if (!o || typeof o !== 'object' || !isNum(o.start) || !isNum(o.duration) || o.duration < 0 ||
        !Number.isInteger(o.track) || o.track < 0) fail(`occupied[${i}]`);
    return { clipId: o.clipId ?? null, track: o.track, start: o.start, duration: o.duration };
  });
  let maxTrack = slots.reduce((m, s) => Math.max(m, s.track), -1);
  const out = [];
  for (const clip of state.clips) {
    if (!ACTIVE.has(clip.status)) continue;
    const start = clip.start + clip.offset;
    const clash = (track) => slots.some((s) =>
      s.clipId !== clip.id && s.track === track &&
      start < s.start + s.duration && s.start < start + clip.duration);
    let track = clip.track;
    let movedToNewTrack = false;
    if (clash(track)) {
      track = ++maxTrack;
      movedToNewTrack = true;
    } else {
      maxTrack = Math.max(maxTrack, track);
    }
    slots.push({ clipId: clip.id, track, start, duration: clip.duration });
    out.push({ clipId: clip.id, track, start, movedToNewTrack });
  }
  return out;
}

function validateState(state) {
  if (!state || typeof state !== 'object') fail('state');
  if (state.version !== 1) fail('version');
  if (!isNum(state.threshold) || state.threshold < 0 || state.threshold > 1) fail('threshold');
  if (!Array.isArray(state.clips) || !Array.isArray(state.changes)) fail('state shape');
  const ids = new Set();
  state.clips.forEach((c, i) => {
    validateClip(c, i);
    if (ids.has(c.id)) fail(`duplicate clip id ${c.id}`);
    ids.add(c.id);
    if (!ALL_STATUS.has(c.status)) fail(`clip ${c.id} status`);
    if (c.status === STATUS.PENDING || c.status === STATUS.SKIPPED) {
      if (c.offset !== null) fail(`clip ${c.id} offset`);
    } else if (!c.candidates.some((cand) => cand.offset === c.offset)) {
      fail(`clip ${c.id} offset not candidate`);
    }
  });
  for (const ch of state.changes) {
    if (!ch || typeof ch !== 'object' || !ids.has(ch.clipId) || !['confirm', 'skip'].includes(ch.action)) fail('change');
    if (!ch.prev || !ch.next || !ALL_STATUS.has(ch.prev.status) || !ALL_STATUS.has(ch.next.status)) fail('change status');
  }
  return state;
}

export function serializeQueue(state) {
  return JSON.stringify(validateState(state));
}

export function deserializeQueue(json) {
  if (typeof json !== 'string') fail('json');
  let parsed;
  try { parsed = JSON.parse(json); } catch { fail('json parse'); }
  return validateState(parsed);
}
