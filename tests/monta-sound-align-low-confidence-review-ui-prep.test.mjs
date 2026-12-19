import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION, DEFAULT_THRESHOLD, acceptAll, acceptClip, chooseCandidate, createReviewQueue,
  deserializeReviewQueue, getReviewSummary, keepOriginal, revertClip, reviewQueue,
  serializeReviewQueue,
} from '../src/modules/monta-sound-align-low-confidence-review-ui-prep.mjs';

const clip = (id, confidence, extra = {}) => ({
  id, confidence, originalOffset: 0,
  candidates: [{ offset: 0.2, score: 0.6 }, { offset: -0.5, score: 0.9 }],
  ...extra,
});
const fresh = (extra = {}) => createReviewQueue(
  [clip('hi', 0.9), clip('mid', 0.7), clip('low', 0.4), clip('lowest', 0.1)],
  { threshold: 0.7, ...extra },
);

test('임계값 분류: 이상은 auto(최고 score, 동점 작은 offset), 미만은 pending', () => {
  const q = createReviewQueue([
    clip('hi', 0.9),
    clip('edge', 0.7, { candidates: [{ offset: 2, score: 0.5 }, { offset: 1, score: 0.5 }] }),
    clip('low', 0.69),
  ], { threshold: 0.7 });
  assert.equal(q.version, SCHEMA_VERSION);
  assert.equal(DEFAULT_THRESHOLD, 0.7);
  assert.ok(Object.isFrozen(q) && Object.isFrozen(q.clips) && Object.isFrozen(q.clips[0].candidates));
  assert.deepEqual(q.clips.map((c) => c.status), ['auto', 'auto', 'pending']);
  assert.equal(q.clips[0].offset, -0.5);
  assert.equal(q.clips[1].offset, 1, 'tie breaks to smaller offset');
  assert.equal(q.clips[2].offset, null);
});

test('검토 큐: pending만 신뢰도 오름차순·동률 id 순으로 노출하고 추천 offset을 제공', () => {
  const q = fresh();
  const items = reviewQueue(q);
  assert.deepEqual(items.map((c) => c.id), ['lowest', 'low']);
  assert.equal(items[0].suggestedOffset, -0.5);
  assert.equal(items[0].originalOffset, 0);
  assert.ok(Object.isFrozen(items) && Object.isFrozen(items[0]));
  assert.equal(getReviewSummary(q).remaining, 2);
  assert.equal(getReviewSummary(q).complete, false);
});

test('수락·후보 위치 전환·원위치 유지와 개별 되돌리기', () => {
  let q = acceptClip(fresh(), 'low');
  assert.equal(q.clips[2].status, 'accepted');
  assert.equal(q.clips[2].offset, -0.5);
  q = chooseCandidate(q, 'lowest', 0.2);
  assert.equal(q.clips[3].status, 'candidate');
  assert.equal(q.clips[3].offset, 0.2);
  q = revertClip(q, 'lowest');
  assert.equal(q.clips[3].status, 'pending');
  assert.equal(q.clips[3].offset, null);
  q = keepOriginal(q, 'lowest');
  assert.equal(q.clips[3].status, 'original');
  assert.equal(q.clips[3].offset, 0);
  const sum = getReviewSummary(q);
  assert.deepEqual([sum.accepted, sum.candidate, sum.original, sum.pending, sum.decided, sum.complete],
    [1, 0, 1, 0, 2, true]);
  assert.throws(() => acceptClip(q, 'low'), (e) => e.code === 'INVALID_STATE');
  assert.throws(() => revertClip(q, 'hi'), (e) => e.code === 'INVALID_STATE');
  assert.throws(() => revertClip(createReviewQueue([clip('x', 0.1)]), 'x'), (e) => e.code === 'INVALID_STATE');
});

test('일괄 수락 후 개별 되돌리기: auto는 유지, 되돌린 항목만 pending', () => {
  let q = acceptAll(fresh());
  assert.deepEqual(q.clips.map((c) => c.status), ['auto', 'auto', 'accepted', 'accepted']);
  assert.equal(getReviewSummary(q).complete, true);
  assert.equal(getReviewSummary(q).remaining, 0);
  q = revertClip(q, 'low');
  assert.deepEqual(q.clips.map((c) => c.status), ['auto', 'auto', 'pending', 'accepted']);
  assert.equal(q.clips[2].offset, null);
  assert.equal(q.clips[3].offset, -0.5);
  assert.equal(getReviewSummary(q).complete, false);
  assert.deepEqual(reviewQueue(q).map((c) => c.id), ['low']);
  assert.equal(getReviewSummary(createReviewQueue([])).complete, true);
});

test('원본 불변성: 모든 전이는 새 동결 상태를 반환한다', () => {
  const q = fresh();
  const snapshot = structuredClone(q);
  acceptClip(q, 'low');
  chooseCandidate(q, 'low', 0.2);
  keepOriginal(q, 'low');
  acceptAll(q);
  revertClip(acceptClip(q, 'low'), 'low');
  assert.deepEqual(q, snapshot);
});

test('직렬화 왕복과 손상된 상태 거부', () => {
  let q = chooseCandidate(acceptClip(fresh(), 'low'), 'lowest', 0.2);
  const json = serializeReviewQueue(q);
  const restored = deserializeReviewQueue(json);
  assert.deepEqual(restored, q);
  assert.equal(serializeReviewQueue(restored), json);
  assert.ok(Object.isFrozen(restored) && Object.isFrozen(restored.clips[0]));
  const valid = JSON.parse(json);
  const cases = [
    { ...valid, version: 2 },
    { ...valid, threshold: 1.5 },
    { ...valid, clips: 'nope' },
    { ...valid, clips: [valid.clips[0], valid.clips[0]] },
    { ...valid, clips: [{ ...valid.clips[2], status: 'done' }] },
    { ...valid, clips: [{ ...valid.clips[2], status: 'pending' }] },
    { ...valid, clips: [{ ...valid.clips[2], status: 'candidate', offset: 9.9 }] },
    { ...valid, clips: [{ ...valid.clips[0], offset: 0 }] },
    { ...valid, clips: [{ ...valid.clips[2], status: 'original', offset: 1 }] },
  ];
  for (const x of cases) assert.throws(() => deserializeReviewQueue(JSON.stringify(x)), Error);
  assert.throws(() => deserializeReviewQueue('{bad'), (e) => e.code === 'INVALID_INPUT');
  assert.throws(() => deserializeReviewQueue(123), (e) => e.code === 'INVALID_INPUT');
});

test('잘못된 입력·참조 거부', () => {
  const ok = clip('a', 0.4);
  const bad = [
    [() => createReviewQueue('nope'), 'INVALID_INPUT'],
    [() => createReviewQueue([], { threshold: 2 }), 'OUT_OF_RANGE'],
    [() => createReviewQueue([ok, ok]), 'INVALID_INPUT'],
    [() => createReviewQueue([clip('', 0.4)]), 'INVALID_INPUT'],
    [() => createReviewQueue([clip('a', 1.2)]), 'OUT_OF_RANGE'],
    [() => createReviewQueue([clip('a', 0.4, { originalOffset: NaN })]), 'OUT_OF_RANGE'],
    [() => createReviewQueue([clip('a', 0.4, { candidates: [] })]), 'INVALID_INPUT'],
    [() => createReviewQueue([clip('a', 0.4, { candidates: [{ offset: 0, score: 1 }, { offset: 0, score: 0.5 }] })]), 'INVALID_INPUT'],
    [() => createReviewQueue([clip('a', 0.4, { candidates: [{ offset: 0, score: 2 }] })]), 'OUT_OF_RANGE'],
    [() => acceptClip(fresh(), 'ghost'), 'CLIP_NOT_FOUND'],
    [() => acceptClip(fresh(), ''), 'INVALID_INPUT'],
    [() => chooseCandidate(fresh(), 'low', 9.9), 'OUT_OF_RANGE'],
    [() => chooseCandidate(fresh(), 'low', 'x'), 'OUT_OF_RANGE'],
  ];
  for (const [fn, code] of bad) assert.throws(fn, (e) => e.code === code);
});
