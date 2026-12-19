import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS, createQueue, pendingQueue, confirmPending, skipPending, undoAll,
  placementInstructions, serializeQueue, deserializeQueue,
} from '../src/modules/monta-sound-align-low-confidence-queue.mjs';

const clip = (id, confidence, extra = {}) => ({
  id, confidence, start: 0, duration: 10, track: 0,
  candidates: [{ offset: 0.2, score: 0.6 }, { offset: -0.5, score: 0.9 }],
  ...extra,
});

test('createQueue splits auto/pending at threshold and picks best candidate', () => {
  const q = createQueue([clip('a', 0.8), clip('b', 0.79), clip('c', 0.95, { candidates: [{ offset: 1, score: 0.5 }, { offset: 2, score: 0.5 }] })], { threshold: 0.8 });
  assert.equal(q.clips[0].status, STATUS.AUTO);
  assert.equal(q.clips[0].offset, -0.5);
  assert.equal(q.clips[1].status, STATUS.PENDING);
  assert.equal(q.clips[1].offset, null);
  assert.equal(q.clips[2].offset, 1, 'tie breaks to smaller offset');
  assert.deepEqual(q.changes, []);
});

test('pendingQueue sorts low confidence first', () => {
  const q = createQueue([clip('z', 0.5), clip('a', 0.2), clip('m', 0.5)]);
  assert.deepEqual(pendingQueue(q).map((c) => c.id), ['a', 'm', 'z']);
});

test('confirmPending selects a candidate offset and records change', () => {
  const q = createQueue([clip('a', 0.4)]);
  const q2 = confirmPending(q, 'a', 0.2);
  assert.equal(q.clips[0].status, STATUS.PENDING, 'input not mutated');
  assert.equal(q2.clips[0].status, STATUS.CONFIRMED);
  assert.equal(q2.clips[0].offset, 0.2);
  assert.equal(q2.changes.length, 1);
  assert.deepEqual(q2.changes[0].prev, { status: STATUS.PENDING, offset: null });
  assert.equal(pendingQueue(q2).length, 0);
});

test('skipPending moves to skipped and rejects later confirm', () => {
  const q = skipPending(createQueue([clip('a', 0.4)]), 'a');
  assert.equal(q.clips[0].status, STATUS.SKIPPED);
  assert.throws(() => confirmPending(q, 'a', 0.2), /is skipped/);
  assert.throws(() => skipPending(q, 'a'), /is skipped/);
});

test('rejects invalid selections and inputs', () => {
  const q = createQueue([clip('a', 0.4)]);
  assert.throws(() => confirmPending(q, 'nope', 0.2), /unknown clip/);
  assert.throws(() => confirmPending(q, 'a', 0.99), /not a candidate/);
  assert.throws(() => createQueue([clip('a', 0.4), clip('a', 0.5)]), /duplicate clip id/);
  assert.throws(() => createQueue([clip('a', 1.2)]), /confidence/);
  assert.throws(() => createQueue([clip('a', 0.4, { candidates: [] })]), /candidates/);
  assert.throws(() => createQueue([clip('a', 0.4, { track: -1 })]), /track/);
  assert.throws(() => createQueue([clip('a', 0.4)], { threshold: 2 }), /threshold/);
  assert.throws(() => createQueue('bad'), /clips/);
});

test('undoAll reverts manual confirm/skip but keeps auto placements', () => {
  let q = createQueue([clip('auto', 0.9), clip('c', 0.4), clip('s', 0.3)]);
  q = confirmPending(q, 'c', 0.2);
  q = skipPending(q, 's');
  const undone = undoAll(q);
  assert.equal(undone.clips[0].status, STATUS.AUTO);
  assert.equal(undone.clips[0].offset, -0.5);
  assert.equal(undone.clips[1].status, STATUS.PENDING);
  assert.equal(undone.clips[1].offset, null);
  assert.equal(undone.clips[2].status, STATUS.PENDING);
  assert.deepEqual(undone.changes, []);
});

test('placementInstructions moves overlapping clips to new tracks only', () => {
  const q = createQueue([
    clip('a', 0.9, { start: 10, duration: 5, track: 0, candidates: [{ offset: 0, score: 1 }] }),
    clip('b', 0.9, { start: 12, duration: 5, track: 0, candidates: [{ offset: 0, score: 1 }] }),
    clip('c', 0.4, { start: 0, duration: 5, track: 0 }),
  ]);
  const out = placementInstructions(q, [{ clipId: 'existing', track: 0, start: 0, duration: 3 }]);
  assert.deepEqual(out, [
    { clipId: 'a', track: 0, start: 10, movedToNewTrack: false },
    { clipId: 'b', track: 1, start: 12, movedToNewTrack: true },
  ]);
  assert.throws(() => placementInstructions(q, [{ track: 0 }]), /occupied/);
});

test('serialize/deserialize round-trips state and rejects malformed data', () => {
  let q = createQueue([clip('a', 0.9), clip('b', 0.4)]);
  q = confirmPending(q, 'b', 0.2);
  const json = serializeQueue(q);
  assert.deepEqual(deserializeQueue(json), q);
  assert.throws(() => deserializeQueue('{bad'), /json parse/);
  assert.throws(() => deserializeQueue(123), /json/);
  const tampered = JSON.parse(json);
  tampered.clips[1].offset = 9.9;
  assert.throws(() => deserializeQueue(JSON.stringify(tampered)), /offset not candidate/);
  const badChange = JSON.parse(json);
  badChange.changes[0].clipId = 'ghost';
  assert.throws(() => deserializeQueue(JSON.stringify(badChange)), /change/);
  const badVersion = JSON.parse(json);
  badVersion.version = 2;
  assert.throws(() => deserializeQueue(JSON.stringify(badVersion)), /version/);
});
