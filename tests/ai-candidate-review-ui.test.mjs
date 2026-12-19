import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ReviewError,
  createReviewSession,
  normalizeCandidate,
  approveCandidate,
  rejectCandidate,
  holdCandidate,
  focusNext,
  focusPrev,
  focusCandidate,
  replaceCandidate,
  approveByScore,
  rejectAll,
  resetAll,
  getConfirmedList,
  getSessionView,
  getCandidateConflicts,
  confirmSession,
  cancelSession,
  reopenSession,
  serializeSession,
  deserializeSession,
} from '../src/modules/ai-candidate-review-ui.mjs';

function cand(id, overrides = {}) {
  return {
    id,
    sourceStart: 0,
    sourceEnd: 30,
    placementStart: 0,
    placementEnd: 30,
    score: 50,
    reasonTags: ['ai'],
    locked: false,
    ...overrides,
  };
}

function expectError(fn, code) {
  assert.throws(fn, (err) => err instanceof ReviewError && err.code === code);
}

test('empty session has no focus and empty confirmed list', () => {
  const s = createReviewSession();
  assert.equal(s.status, 'reviewing');
  assert.equal(s.focusId, null);
  assert.deepEqual(s.candidates, []);
  assert.deepEqual(getConfirmedList(s), []);
  assert.equal(focusNext(s), s);
  assert.equal(focusPrev(s), s);
  assert.equal(rejectAll(s), s);
  assert.equal(resetAll(s), s);
  assert.equal(confirmSession(s).status, 'confirmed');
});

test('candidate normalization defaults and validation', () => {
  const c = normalizeCandidate({ ...cand('a'), reasonTags: undefined, locked: undefined });
  assert.deepEqual(c.reasonTags, []);
  assert.equal(c.locked, false);
  assert.equal(Object.isFrozen(c), true);

  const bad = [
    null,
    {},
    cand(''),
    cand('a', { sourceStart: -1 }),
    cand('a', { sourceEnd: 0 }),
    cand('a', { sourceStart: 10, sourceEnd: 5 }),
    cand('a', { placementStart: 10, placementEnd: 10 }),
    cand('a', { placementEnd: 5, placementStart: 10 }),
    cand('a', { sourceStart: 1.5 }),
    cand('a', { score: Number.NaN }),
    cand('a', { score: Number.POSITIVE_INFINITY }),
    cand('a', { score: '10' }),
    cand('a', { reasonTags: 'ai' }),
    cand('a', { reasonTags: [''] }),
    cand('a', { locked: 'yes' }),
  ];
  for (const input of bad) expectError(() => normalizeCandidate(input), 'INVALID_CANDIDATE');
});

test('duplicate candidate ids are rejected', () => {
  expectError(() => createReviewSession({ candidates: [cand('a'), cand('a')] }), 'DUPLICATE_ID');
});

test('invalid locks and session options are rejected', () => {
  expectError(() => createReviewSession(null), 'INVALID_SESSION');
  expectError(() => createReviewSession({ candidates: 'nope' }), 'INVALID_CANDIDATE_LIST');
  expectError(() => createReviewSession({ locks: {} }), 'INVALID_LOCK_LIST');
  expectError(() => createReviewSession({ locks: [null] }), 'INVALID_LOCK');
  expectError(() => createReviewSession({ locks: [{ start: 10, end: 5 }] }), 'INVALID_LOCK');
  expectError(() => createReviewSession({ locks: [{ start: 0, end: Number.NaN }] }), 'INVALID_LOCK');
});

test('focus navigation wraps and is a no-op for empty or single candidate', () => {
  const s = createReviewSession({ candidates: [cand('a'), cand('b'), cand('c')] });
  assert.equal(s.focusId, 'a');
  const s1 = focusNext(s);
  assert.equal(s1.focusId, 'b');
  const s2 = focusNext(s1);
  assert.equal(s2.focusId, 'c');
  const s3 = focusNext(s2);
  assert.equal(s3.focusId, 'a');
  const s4 = focusPrev(s);
  assert.equal(s4.focusId, 'c');
  assert.equal(focusCandidate(s, 'a'), s);
  assert.equal(focusCandidate(s, 'b').focusId, 'b');
  expectError(() => focusCandidate(s, 'missing'), 'NOT_FOUND');
  assert.equal(s.focusId, 'a');

  const one = createReviewSession({ candidates: [cand('only')] });
  assert.equal(focusNext(one), one);
  assert.equal(focusPrev(one), one);
});

test('approve, reject, hold transitions return new state and no-op returns same object', () => {
  const s = createReviewSession({ candidates: [cand('a'), cand('b')] });
  const approved = approveCandidate(s, 'a');
  assert.notEqual(approved, s);
  assert.equal(approved.decisions.a, 'approved');
  assert.equal(s.decisions.a, 'pending');
  assert.equal(approveCandidate(approved, 'a'), approved);

  const rejected = rejectCandidate(approved, 'b');
  assert.equal(rejected.decisions.b, 'rejected');
  assert.equal(rejectCandidate(rejected, 'b'), rejected);

  const held = holdCandidate(s, 'a');
  assert.equal(held.decisions.a, 'held');
  assert.equal(holdCandidate(held, 'a'), held);

  expectError(() => approveCandidate(s, 'missing'), 'NOT_FOUND');
  expectError(() => rejectCandidate(s, 42), 'INVALID_CANDIDATE');
});

test('locked manual range blocks approval and marks conflicts', () => {
  const s = createReviewSession({
    candidates: [cand('a'), cand('b', { placementStart: 40, placementEnd: 70 })],
    locks: [{ start: 20, end: 40 }],
  });
  assert.equal(getCandidateConflicts(s, 'a').length, 1);
  assert.deepEqual(getCandidateConflicts(s, 'b'), []);
  expectError(() => approveCandidate(s, 'a'), 'LOCK_CONFLICT');
  assert.equal(rejectCandidate(s, 'a').decisions.a, 'rejected');
  assert.equal(holdCandidate(s, 'a').decisions.a, 'held');

  const view = getSessionView(s);
  assert.equal(view.candidates[0].conflicts.length, 1);
  assert.equal(view.candidates[0].lockedForReplace, true);
  assert.equal(view.candidates[1].lockedForReplace, false);
  expectError(() => getCandidateConflicts(s, 'missing'), 'NOT_FOUND');
});

test('replaceCandidate swaps candidate, resets decision, and follows focus', () => {
  const s = createReviewSession({ candidates: [cand('a'), cand('b')] });
  const alt = cand('a2', { sourceStart: 30, sourceEnd: 60, placementStart: 60, placementEnd: 90, score: 90 });
  const replaced = replaceCandidate(s, 'a', alt);
  assert.deepEqual(replaced.candidates.map((c) => c.id), ['a2', 'b']);
  assert.equal(replaced.decisions.a, undefined);
  assert.equal(replaced.decisions.a2, 'pending');
  assert.equal(replaced.focusId, 'a2');
  assert.equal(s.candidates[0].id, 'a');

  const approved = approveCandidate(s, 'a');
  const replacedSameId = replaceCandidate(approved, 'a', cand('a', { score: 80 }));
  assert.equal(replacedSameId.decisions.a, 'pending');
  assert.equal(replacedSameId.focusId, 'a');
  assert.equal(replaceCandidate(s, 'a', cand('a')), s);
  expectError(() => replaceCandidate(s, 'a', cand('b')), 'DUPLICATE_ID');
  expectError(() => replaceCandidate(s, 'a', { id: 'x' }), 'INVALID_CANDIDATE');
  expectError(() => replaceCandidate(s, 'missing', cand('x')), 'NOT_FOUND');
});

test('locked candidates and candidates overlapping locks are excluded from replacement', () => {
  const s = createReviewSession({
    candidates: [
      cand('manual', { locked: true }),
      cand('overlap', { placementStart: 10, placementEnd: 40 }),
      cand('free', { placementStart: 100, placementEnd: 130 }),
    ],
    locks: [{ start: 20, end: 30 }],
  });
  expectError(() => replaceCandidate(s, 'manual', cand('x')), 'LOCKED_TARGET');
  expectError(() => replaceCandidate(s, 'overlap', cand('x')), 'LOCKED_TARGET');
  const next = replaceCandidate(s, 'free', cand('free', { placementStart: 200, placementEnd: 230 }));
  assert.equal(next.candidates[2].placementStart, 200);
});

test('approveByScore approves eligible candidates and skips rejected and conflicting ones', () => {
  const s = createReviewSession({
    candidates: [
      cand('a', { score: 80 }),
      cand('b', { score: 95 }),
      cand('c', { score: 70 }),
      cand('d', { score: 90, placementStart: 10, placementEnd: 40 }),
      cand('e', { score: 60 }),
    ],
    locks: [{ start: 31, end: 35 }],
  });
  const base = rejectCandidate(s, 'c');
  const next = approveByScore(base, 75);
  assert.equal(next.decisions.a, 'approved');
  assert.equal(next.decisions.b, 'approved');
  assert.equal(next.decisions.c, 'rejected');
  assert.equal(next.decisions.d, 'pending');
  assert.equal(next.decisions.e, 'pending');
  assert.equal(approveByScore(next, 75), next);
  assert.equal(approveByScore(s, 1000), s);
  expectError(() => approveByScore(s, Number.NaN), 'INVALID_THRESHOLD');
  expectError(() => approveByScore(s, '75'), 'INVALID_THRESHOLD');
});

test('rejectAll and resetAll are idempotent and restore initial focus', () => {
  const s = createReviewSession({ candidates: [cand('a'), cand('b'), cand('c')] });
  const moved = focusNext(s);
  const approved = approveCandidate(moved, 'b');
  const rejected = rejectAll(approved);
  assert.deepEqual(rejected.decisions, { a: 'rejected', b: 'rejected', c: 'rejected' });
  assert.equal(rejected.focusId, 'b');
  assert.equal(rejectAll(rejected), rejected);

  const reset = resetAll(rejected);
  assert.deepEqual(reset.decisions, { a: 'pending', b: 'pending', c: 'pending' });
  assert.equal(reset.focusId, 'a');
  assert.equal(resetAll(reset), reset);
});

test('confirmed list only includes approved candidates sorted by time', () => {
  let s = createReviewSession({
    candidates: [
      cand('late', { placementStart: 100, placementEnd: 130 }),
      cand('early-b', { placementStart: 10, placementEnd: 50 }),
      cand('early-a', { placementStart: 10, placementEnd: 40 }),
      cand('early-c', { placementStart: 10, placementEnd: 40 }),
      cand('rejected', { placementStart: 0, placementEnd: 10 }),
    ],
  });
  for (const id of ['late', 'early-b', 'early-a', 'early-c']) s = approveCandidate(s, id);
  s = rejectCandidate(s, 'rejected');
  assert.deepEqual(getConfirmedList(s).map((c) => c.id), ['early-a', 'early-c', 'early-b', 'late']);
  assert.deepEqual(getSessionView(s).confirmed.map((c) => c.id), ['early-a', 'early-c', 'early-b', 'late']);
});

test('confirm freezes edits and is idempotent', () => {
  const s = createReviewSession({ candidates: [cand('a'), cand('b')] });
  const confirmed = confirmSession(approveCandidate(s, 'a'));
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmSession(confirmed), confirmed);
  assert.deepEqual(getConfirmedList(confirmed).map((c) => c.id), ['a']);
  for (const fn of [
    () => approveCandidate(confirmed, 'b'),
    () => rejectCandidate(confirmed, 'a'),
    () => holdCandidate(confirmed, 'a'),
    () => focusNext(confirmed),
    () => focusCandidate(confirmed, 'b'),
    () => replaceCandidate(confirmed, 'b', cand('b', { score: 1 })),
    () => approveByScore(confirmed, 0),
    () => rejectAll(confirmed),
    () => resetAll(confirmed),
  ]) {
    expectError(fn, 'SESSION_NOT_REVIEWING');
  }
  expectError(() => cancelSession(confirmed), 'INVALID_TRANSITION');
  expectError(() => reopenSession(confirmed), 'INVALID_TRANSITION');
});

test('cancel restores session start state and rejects edits until reopened', () => {
  const s = createReviewSession({
    candidates: [cand('a'), cand('b')],
    locks: [{ start: 200, end: 220 }],
  });
  let changed = focusNext(s);
  changed = approveCandidate(changed, 'b');
  changed = rejectCandidate(changed, 'a');
  changed = replaceCandidate(changed, 'a', cand('alt', { placementStart: 300, placementEnd: 330 }));

  const cancelled = cancelSession(changed);
  assert.equal(cancelled.status, 'cancelled');
  assert.deepEqual(cancelled.candidates.map((c) => c.id), ['a', 'b']);
  assert.deepEqual(cancelled.decisions, { a: 'pending', b: 'pending' });
  assert.equal(cancelled.focusId, 'a');
  assert.deepEqual(cancelled.locks, s.locks);
  assert.equal(cancelSession(cancelled), cancelled);
  expectError(() => approveCandidate(cancelled, 'a'), 'SESSION_NOT_REVIEWING');
  expectError(() => confirmSession(cancelled), 'INVALID_TRANSITION');

  const reopened = reopenSession(cancelled);
  assert.equal(reopened.status, 'reviewing');
  assert.deepEqual(reopened.candidates.map((c) => c.id), ['a', 'b']);
  assert.deepEqual(reopened.decisions, { a: 'pending', b: 'pending' });
  assert.equal(reopenSession(s), s);
});

test('operations do not mutate the original session', () => {
  const s = createReviewSession({ candidates: [cand('a'), cand('b')], locks: [{ start: 100, end: 110 }] });
  const snapshot = JSON.parse(JSON.stringify(s));
  approveCandidate(s, 'a');
  rejectAll(s);
  replaceCandidate(s, 'a', cand('x'));
  focusNext(s);
  confirmSession(s);
  cancelSession(s);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), snapshot);
  assert.equal(Object.isFrozen(s), true);
  assert.equal(Object.isFrozen(s.decisions), true);
  assert.equal(Object.isFrozen(s.candidates[0]), true);
});

test('serialization round-trips reviewing, confirmed, and cancelled sessions', () => {
  const base = createReviewSession({
    candidates: [cand('a', { reasonTags: ['motion', 'face'] }), cand('b', { placementStart: 30, placementEnd: 60 })],
    locks: [{ start: 100, end: 120 }],
  });
  const reviewing = replaceCandidate(holdCandidate(approveCandidate(base, 'b'), 'a'), 'a', cand('a2'));
  const confirmed = confirmSession(reviewing);
  const cancelled = cancelSession(reviewing);
  for (const session of [base, reviewing, confirmed, cancelled]) {
    const json = serializeSession(session);
    assert.equal(typeof json, 'string');
    assert.deepEqual(deserializeSession(json), session);
  }
});

test('deserialization rejects malformed snapshots', () => {
  const s = createReviewSession({ candidates: [cand('a')] });
  const good = JSON.parse(serializeSession(s));
  expectError(() => deserializeSession(null), 'INVALID_JSON');
  expectError(() => deserializeSession('{bad json'), 'INVALID_JSON');
  expectError(() => deserializeSession(JSON.stringify({ ...good, version: 2 })), 'UNSUPPORTED_VERSION');
  expectError(() => deserializeSession(JSON.stringify({ ...good, status: 'weird' })), 'INVALID_STATUS');
  expectError(
    () => deserializeSession(JSON.stringify({ ...good, candidates: [cand('a'), cand('a')] })),
    'DUPLICATE_ID',
  );
  expectError(
    () => deserializeSession(JSON.stringify({ ...good, candidates: [cand('a', { score: Number.NaN })] })),
    'INVALID_CANDIDATE',
  );
  expectError(() => deserializeSession(JSON.stringify({ ...good, decisions: {} })), 'INVALID_DECISIONS');
  expectError(
    () => deserializeSession(JSON.stringify({ ...good, decisions: { a: 'maybe' } })),
    'INVALID_DECISIONS',
  );
  expectError(() => deserializeSession(JSON.stringify({ ...good, focusId: 'nope' })), 'INVALID_FOCUS');
  expectError(() => deserializeSession(JSON.stringify({ ...good, locks: [{ start: 5, end: 5 }] })), 'INVALID_LOCK');
  expectError(() => serializeSession(null), 'INVALID_SESSION');
});
