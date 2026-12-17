// Pure state/logic module for reviewing AI montage cut candidates.
// No DOM, no timers, no I/O. All operations are immutable: unchanged input => same reference.

export class ReviewError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ReviewError';
    this.code = code;
  }
}

const DECISIONS = new Set(['pending', 'approved', 'rejected', 'held']);
const STATUSES = new Set(['reviewing', 'confirmed', 'cancelled']);
const SESSION_VERSION = 1;

function fail(code, message) {
  throw new ReviewError(code, message);
}

function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepFreeze(obj) {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const value of Object.values(obj)) deepFreeze(value);
  }
  return obj;
}

function freezeSession(s) {
  return deepFreeze({ ...s, decisions: { ...s.decisions } });
}

function validateRange(start, end, label) {
  if (!Number.isInteger(start) || start < 0) fail('INVALID_CANDIDATE', `${label} start must be a non-negative integer`);
  if (!Number.isInteger(end) || end < 0) fail('INVALID_CANDIDATE', `${label} end must be a non-negative integer`);
  if (end <= start) fail('INVALID_CANDIDATE', `${label} range must satisfy start < end`);
}

export function normalizeCandidate(input) {
  if (!isPlainObject(input)) fail('INVALID_CANDIDATE', 'candidate must be an object');
  const { id, sourceStart, sourceEnd, placementStart, placementEnd, score } = input;
  if (typeof id !== 'string' || id.trim() === '') fail('INVALID_CANDIDATE', 'candidate id must be a non-empty string');
  validateRange(sourceStart, sourceEnd, 'source');
  validateRange(placementStart, placementEnd, 'placement');
  if (typeof score !== 'number' || !Number.isFinite(score)) fail('INVALID_CANDIDATE', 'score must be a finite number');

  const reasonTags = input.reasonTags === undefined ? [] : input.reasonTags;
  if (!Array.isArray(reasonTags) || reasonTags.some((t) => typeof t !== 'string' || t.trim() === '')) {
    fail('INVALID_CANDIDATE', 'reasonTags must be an array of non-empty strings');
  }
  const locked = input.locked === undefined ? false : input.locked;
  if (typeof locked !== 'boolean') fail('INVALID_CANDIDATE', 'locked must be a boolean');

  return deepFreeze({
    id,
    sourceStart,
    sourceEnd,
    placementStart,
    placementEnd,
    score,
    reasonTags: [...reasonTags],
    locked,
  });
}

function normalizeCandidates(input) {
  if (!Array.isArray(input)) fail('INVALID_CANDIDATE_LIST', 'candidates must be an array');
  const seen = new Set();
  const list = input.map((c) => {
    const candidate = normalizeCandidate(c);
    if (seen.has(candidate.id)) fail('DUPLICATE_ID', `duplicate candidate id: ${candidate.id}`);
    seen.add(candidate.id);
    return candidate;
  });
  return Object.freeze(list);
}

function normalizeLocks(input) {
  if (!Array.isArray(input)) fail('INVALID_LOCK_LIST', 'locks must be an array');
  const locks = input.map((lock) => {
    if (!isPlainObject(lock)) fail('INVALID_LOCK', 'lock must be an object');
    const { start, end } = lock;
    if (!Number.isInteger(start) || start < 0) fail('INVALID_LOCK', 'lock start must be a non-negative integer');
    if (!Number.isInteger(end) || end < 0) fail('INVALID_LOCK', 'lock end must be a non-negative integer');
    if (end <= start) fail('INVALID_LOCK', 'lock range must satisfy start < end');
    return { start, end };
  });
  return Object.freeze(locks);
}

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function candidateConflicts(locks, candidate) {
  return locks.filter((lock) =>
    rangesOverlap(candidate.placementStart, candidate.placementEnd, lock.start, lock.end),
  );
}

function sameCandidate(a, b) {
  return (
    a.id === b.id &&
    a.sourceStart === b.sourceStart &&
    a.sourceEnd === b.sourceEnd &&
    a.placementStart === b.placementStart &&
    a.placementEnd === b.placementEnd &&
    a.score === b.score &&
    a.locked === b.locked &&
    a.reasonTags.length === b.reasonTags.length &&
    a.reasonTags.every((tag, i) => tag === b.reasonTags[i])
  );
}

function initialDecisions(candidates) {
  return Object.fromEntries(candidates.map((c) => [c.id, 'pending']));
}

function firstFocus(candidates) {
  return candidates.length > 0 ? candidates[0].id : null;
}

export function createReviewSession(options = {}) {
  if (!isPlainObject(options)) fail('INVALID_SESSION', 'session options must be an object');
  const { candidates = [], locks = [] } = options;
  const list = normalizeCandidates(candidates);
  const lockList = normalizeLocks(locks);
  return freezeSession({
    status: 'reviewing',
    candidates: list,
    initialCandidates: list,
    decisions: initialDecisions(list),
    focusId: firstFocus(list),
    locks: lockList,
  });
}

function assertSession(session) {
  if (!isPlainObject(session) || !STATUSES.has(session.status)) fail('INVALID_SESSION', 'invalid session');
}

function assertReviewing(session) {
  assertSession(session);
  if (session.status !== 'reviewing') {
    fail('SESSION_NOT_REVIEWING', `session is ${session.status}; edits are rejected`);
  }
}

function findCandidate(session, id) {
  if (typeof id !== 'string') fail('INVALID_CANDIDATE', 'candidate id must be a string');
  const index = session.candidates.findIndex((c) => c.id === id);
  if (index === -1) fail('NOT_FOUND', `candidate not found: ${id}`);
  return { index, candidate: session.candidates[index] };
}

export function getCandidateConflicts(session, id) {
  if (!isPlainObject(session) || !Array.isArray(session.candidates)) fail('INVALID_SESSION', 'invalid session');
  const { candidate } = findCandidate(session, id);
  return candidateConflicts(session.locks, candidate);
}

function setDecision(session, id, decision) {
  assertReviewing(session);
  const { candidate } = findCandidate(session, id);
  if (decision === 'approved' && candidateConflicts(session.locks, candidate).length > 0) {
    fail('LOCK_CONFLICT', `candidate overlaps a locked manual range: ${id}`);
  }
  if (session.decisions[id] === decision) return session;
  return freezeSession({ ...session, decisions: { ...session.decisions, [id]: decision } });
}

export function approveCandidate(session, id) {
  return setDecision(session, id, 'approved');
}

export function rejectCandidate(session, id) {
  return setDecision(session, id, 'rejected');
}

export function holdCandidate(session, id) {
  return setDecision(session, id, 'held');
}

function moveFocus(session, step) {
  assertReviewing(session);
  const { candidates, focusId } = session;
  if (candidates.length <= 1) return session;
  const index = candidates.findIndex((c) => c.id === focusId);
  const nextIndex = (index + step + candidates.length) % candidates.length;
  const nextId = candidates[nextIndex].id;
  if (nextId === focusId) return session;
  return freezeSession({ ...session, focusId: nextId });
}

export function focusNext(session) {
  return moveFocus(session, 1);
}

export function focusPrev(session) {
  return moveFocus(session, -1);
}

export function focusCandidate(session, id) {
  assertReviewing(session);
  findCandidate(session, id);
  if (session.focusId === id) return session;
  return freezeSession({ ...session, focusId: id });
}

export function replaceCandidate(session, id, replacement) {
  assertReviewing(session);
  const { index, candidate: target } = findCandidate(session, id);
  const conflicts = candidateConflicts(session.locks, target);
  if (target.locked || conflicts.length > 0) {
    fail('LOCKED_TARGET', `candidate is locked against replacement: ${id}`);
  }
  const alt = normalizeCandidate(replacement);
  if (session.candidates.some((c, i) => i !== index && c.id === alt.id)) {
    fail('DUPLICATE_ID', `duplicate candidate id: ${alt.id}`);
  }
  const decision = session.decisions[target.id];
  if (sameCandidate(target, alt) && decision === 'pending') return session;

  const candidates = session.candidates.slice();
  candidates[index] = alt;
  const decisions = { ...session.decisions };
  if (alt.id !== target.id) delete decisions[target.id];
  decisions[alt.id] = 'pending';
  const focusId = session.focusId === target.id ? alt.id : session.focusId;
  return freezeSession({ ...session, candidates, decisions, focusId });
}

export function approveByScore(session, threshold) {
  assertReviewing(session);
  if (typeof threshold !== 'number' || !Number.isFinite(threshold)) {
    fail('INVALID_THRESHOLD', 'threshold must be a finite number');
  }
  let changed = false;
  const decisions = { ...session.decisions };
  for (const candidate of session.candidates) {
    const current = decisions[candidate.id];
    if (current === 'approved' || current === 'rejected') continue;
    if (candidate.score < threshold) continue;
    if (candidateConflicts(session.locks, candidate).length > 0) continue;
    decisions[candidate.id] = 'approved';
    changed = true;
  }
  if (!changed) return session;
  return freezeSession({ ...session, decisions });
}

export function rejectAll(session) {
  assertReviewing(session);
  if (session.candidates.every((c) => session.decisions[c.id] === 'rejected')) return session;
  const decisions = Object.fromEntries(session.candidates.map((c) => [c.id, 'rejected']));
  return freezeSession({ ...session, decisions });
}

export function resetAll(session) {
  assertReviewing(session);
  const decisions = initialDecisions(session.candidates);
  const focusId = firstFocus(session.candidates);
  const unchanged =
    session.focusId === focusId &&
    session.candidates.every((c) => session.decisions[c.id] === 'pending');
  if (unchanged) return session;
  return freezeSession({ ...session, decisions, focusId });
}

export function getConfirmedList(session) {
  if (!isPlainObject(session) || !Array.isArray(session.candidates) || !isPlainObject(session.decisions)) {
    fail('INVALID_SESSION', 'invalid session');
  }
  return session.candidates
    .filter((c) => session.decisions[c.id] === 'approved')
    .slice()
    .sort((a, b) =>
      a.placementStart - b.placementStart ||
      a.placementEnd - b.placementEnd ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
}

export function getSessionView(session) {
  if (!isPlainObject(session) || !Array.isArray(session.candidates)) fail('INVALID_SESSION', 'invalid session');
  return {
    status: session.status,
    focusId: session.focusId,
    candidates: session.candidates.map((c) => {
      const conflicts = candidateConflicts(session.locks, c);
      return {
        ...c,
        decision: session.decisions[c.id],
        conflicts,
        lockedForReplace: c.locked || conflicts.length > 0,
      };
    }),
    confirmed: getConfirmedList(session),
  };
}

export function confirmSession(session) {
  assertSession(session);
  if (session.status === 'confirmed') return session;
  if (session.status !== 'reviewing') fail('INVALID_TRANSITION', 'cancelled session cannot be confirmed');
  return freezeSession({ ...session, status: 'confirmed' });
}

export function cancelSession(session) {
  assertSession(session);
  if (session.status === 'cancelled') return session;
  if (session.status !== 'reviewing') fail('INVALID_TRANSITION', 'confirmed session cannot be cancelled');
  const candidates = session.initialCandidates;
  return freezeSession({
    status: 'cancelled',
    candidates,
    initialCandidates: candidates,
    decisions: initialDecisions(candidates),
    focusId: firstFocus(candidates),
    locks: session.locks,
  });
}

export function reopenSession(session) {
  if (!isPlainObject(session) || !STATUSES.has(session.status)) fail('INVALID_SESSION', 'invalid session');
  if (session.status === 'reviewing') return session;
  if (session.status === 'confirmed') fail('INVALID_TRANSITION', 'confirmed session cannot be reopened');
  const candidates = session.initialCandidates;
  return freezeSession({
    status: 'reviewing',
    candidates,
    initialCandidates: candidates,
    decisions: initialDecisions(candidates),
    focusId: firstFocus(candidates),
    locks: session.locks,
  });
}

function validateStatus(status) {
  if (!STATUSES.has(status)) fail('INVALID_STATUS', `invalid session status: ${status}`);
  return status;
}

function normalizeDecisions(input, candidates) {
  if (!isPlainObject(input)) fail('INVALID_DECISIONS', 'decisions must be an object');
  const keys = Object.keys(input);
  if (keys.length !== candidates.length) fail('INVALID_DECISIONS', 'decisions keys must match candidate ids');
  const decisions = {};
  for (const candidate of candidates) {
    if (!Object.prototype.hasOwnProperty.call(input, candidate.id)) {
      fail('INVALID_DECISIONS', `missing decision for: ${candidate.id}`);
    }
    const decision = input[candidate.id];
    if (!DECISIONS.has(decision)) fail('INVALID_DECISIONS', `invalid decision: ${decision}`);
    decisions[candidate.id] = decision;
  }
  return decisions;
}

function normalizeFocus(input, candidates) {
  if (input === null) {
    if (candidates.length > 0) fail('INVALID_FOCUS', 'focusId must reference a candidate');
    return null;
  }
  if (typeof input !== 'string' || !candidates.some((c) => c.id === input)) {
    fail('INVALID_FOCUS', 'focusId must reference a candidate');
  }
  return input;
}

function normalizeSnapshot(data) {
  if (!isPlainObject(data)) fail('INVALID_SESSION', 'session snapshot must be an object');
  if (data.version !== SESSION_VERSION) fail('UNSUPPORTED_VERSION', `unsupported session version: ${data.version}`);
  const status = validateStatus(data.status);
  const candidates = normalizeCandidates(data.candidates);
  const initialCandidates = normalizeCandidates(data.initialCandidates);
  const locks = normalizeLocks(data.locks);
  const decisions = normalizeDecisions(data.decisions, candidates);
  const focusId = normalizeFocus(data.focusId, candidates);
  return { status, candidates, initialCandidates, decisions, focusId, locks };
}

export function serializeSession(session) {
  if (!isPlainObject(session)) fail('INVALID_SESSION', 'invalid session');
  const snapshot = normalizeSnapshot({ version: SESSION_VERSION, ...session });
  return JSON.stringify({ version: SESSION_VERSION, ...snapshot });
}

export function deserializeSession(json) {
  if (typeof json !== 'string') fail('INVALID_JSON', 'serialized session must be a string');
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    fail('INVALID_JSON', 'invalid JSON');
  }
  const snapshot = normalizeSnapshot(data);
  return freezeSession(snapshot);
}
