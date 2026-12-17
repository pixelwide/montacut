import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_POLICY,
  autoAssign,
  compareScored,
  fitScore,
  scoreClip,
  sentenceTagScore,
  tagMatchScore,
} from './index.mjs';
import { makeClip, makeSentence, mapToObject } from './helpers.mjs';

function policy(overrides = {}) {
  return { ...DEFAULT_POLICY, ...overrides };
}

test('tagMatchScore: 부분/전체 일치와 태그 없는 문장', () => {
  const sentence = makeSentence('s1', 4, ['a', 'b']);
  assert.equal(tagMatchScore(makeClip('c1', 4, ['a']), sentence), 0.5);
  assert.equal(tagMatchScore(makeClip('c2', 4, ['a', 'b', 'c']), sentence), 1);
  assert.equal(tagMatchScore(makeClip('c3', 4, ['z']), sentence), 0);
  const noTags = makeSentence('s2', 4, []);
  assert.equal(tagMatchScore(makeClip('c1', 4, []), noTags), 1);
});

test('sentenceTagScore: 여러 클립의 태그 합집합으로 커버율 계산', () => {
  const sentence = makeSentence('s1', 4, ['a', 'b', 'c']);
  const clips = [makeClip('c1', 2, ['a']), makeClip('c2', 2, ['b'])];
  assert.equal(sentenceTagScore(sentence, clips), 2 / 3);
  assert.equal(sentenceTagScore(makeSentence('s2', 4, []), []), 1);
});

test('fitScore: 정확히 맞으면 1, 너무 길면 0', () => {
  const sentence = makeSentence('s1', 4, ['a']);
  assert.equal(fitScore(makeClip('c1', 4, ['a']), sentence, 4), 1);
  assert.equal(fitScore(makeClip('c1', 4, ['a']), sentence, 8), 0);
  assert.equal(fitScore(makeClip('c1', 2, ['a']), sentence, 4), 0.5);
});

test('scoreClip: 같은 입력은 항상 같은 점수를 낸다', () => {
  const sentence = makeSentence('s1', 4, ['a']);
  const clip = makeClip('c1', 4, ['a'], { quality: 0.9 });
  const first = scoreClip(clip, sentence, 4);
  const second = scoreClip(clip, sentence, 4);
  assert.deepEqual(first, second);
  assert.ok(first.score > 0 && first.score <= 1);
});

test('compareScored: 점수 내림차순, 동점이면 id 오름차순', () => {
  const items = [
    { clipId: 'c-b', score: 0.8 },
    { clipId: 'c-a', score: 0.8 },
    { clipId: 'c-z', score: 0.9 },
  ];
  items.sort(compareScored);
  assert.deepEqual(
    items.map((i) => i.clipId),
    ['c-z', 'c-a', 'c-b'],
  );
});

test('autoAssign: 태그·품질·길이 점수가 가장 높은 클립을 고른다', () => {
  const sentence = makeSentence('s1', 4, ['a']);
  const clips = [
    makeClip('c-low', 4, ['a'], { quality: 0.3 }),
    makeClip('c-high', 4, ['a'], { quality: 0.95 }),
  ];
  const { assignments } = autoAssign([sentence], clips, policy());
  assert.deepEqual(assignments.get('s1'), ['c-high']);
});

test('autoAssign: 동점이면 id 오름차순으로 결정적으로 고른다', () => {
  const sentence = makeSentence('s1', 4, ['tie']);
  const clips = [
    makeClip('c-b', 4, ['tie'], { quality: 0.8 }),
    makeClip('c-a', 4, ['tie'], { quality: 0.8 }),
  ];
  const { assignments, unassignedClipIds } = autoAssign([sentence], clips, policy());
  assert.deepEqual(assignments.get('s1'), ['c-a']);
  assert.deepEqual(unassignedClipIds, ['c-b']);
});

test('autoAssign: 입력 배열 순서가 달라도 같은 결과를 낸다', () => {
  const sentences = [
    makeSentence('s2', 4, ['b'], { startSec: 4 }),
    makeSentence('s1', 4, ['a'], { startSec: 0 }),
  ];
  const clips = [
    makeClip('c-b', 4, ['b'], { quality: 0.7 }),
    makeClip('c-a', 4, ['a'], { quality: 0.8 }),
  ];
  const first = autoAssign(sentences, clips, policy());
  const second = autoAssign([...sentences].reverse(), [...clips].reverse(), policy());
  assert.deepEqual(mapToObject(first.assignments), mapToObject(second.assignments));
  assert.deepEqual(first.unassignedClipIds, second.unassignedClipIds);
});

test('autoAssign: 같은 클립을 여러 문장에 중복 배정하지 않는다', () => {
  const sentences = [
    makeSentence('s1', 4, ['a']),
    makeSentence('s2', 4, ['a'], { startSec: 4 }),
  ];
  const clips = [
    makeClip('c1', 4, ['a']),
    makeClip('c2', 4, ['a'], { quality: 0.5 }),
  ];
  const { assignments } = autoAssign(sentences, clips, policy());
  const all = [...assignments.values()].flat();
  assert.equal(new Set(all).size, all.length);
  assert.equal(all.length, 2);
});

test('autoAssign: maxClipsPerSentence 를 넘기지 않는다', () => {
  const sentence = makeSentence('s1', 10, ['x']);
  const clips = [
    makeClip('c1', 2, ['x']),
    makeClip('c2', 2, ['x']),
    makeClip('c3', 2, ['x']),
    makeClip('c4', 2, ['x']),
  ];
  const { assignments } = autoAssign([sentence], clips, policy({ maxClipsPerSentence: 2 }));
  assert.equal(assignments.get('s1').length, 2);
});

test('autoAssign: 길이가 이미 맞아도 minClipsPerSentence 를 채운다', () => {
  const sentence = makeSentence('s1', 4, ['x']);
  const clips = [
    makeClip('c1', 4, ['x']),
    makeClip('c2', 0.5, ['x']),
  ];
  const { assignments } = autoAssign(
    [sentence],
    clips,
    policy({ minClipsPerSentence: 2, maxClipsPerSentence: 3 }),
  );
  assert.equal(assignments.get('s1').length, 2);
  assert.deepEqual(assignments.get('s1'), ['c1', 'c2']);
});

test('autoAssign: 잠금 클립을 품질이 더 높은 비잠금 클립보다 우선 보존한다', () => {
  const sentence = makeSentence('s1', 4, ['hero']);
  const clips = [
    makeClip('c-locked', 4, ['hero'], { quality: 0.55, locked: true }),
    makeClip('c-best', 4, ['hero'], { quality: 0.99, locked: false }),
  ];
  const { assignments, unassignedClipIds } = autoAssign([sentence], clips, policy());
  assert.deepEqual(assignments.get('s1'), ['c-locked']);
  assert.deepEqual(unassignedClipIds, ['c-best']);
});

test('autoAssign: preferLocked=false 이면 잠금 클립을 우선하지 않는다', () => {
  const sentence = makeSentence('s1', 4, ['hero']);
  const clips = [
    makeClip('c-locked', 4, ['hero'], { quality: 0.55, locked: true }),
    makeClip('c-best', 4, ['hero'], { quality: 0.99, locked: false }),
  ];
  const { assignments, unassignedClipIds } = autoAssign(
    [sentence],
    clips,
    policy({ preferLocked: false }),
  );
  assert.deepEqual(assignments.get('s1'), ['c-best']);
  assert.deepEqual(unassignedClipIds, ['c-locked']);
});

test('autoAssign: 허용 하한에 도달하면 불필요하게 클립을 더 넣지 않는다', () => {
  const sentence = makeSentence('s1', 10, ['x']);
  const clips = [
    makeClip('c1', 9, ['x'], { quality: 0.9 }),
    makeClip('c2', 5, ['x'], { quality: 0.9 }),
  ];
  const { assignments, unassignedClipIds } = autoAssign([sentence], clips, policy());
  assert.deepEqual(assignments.get('s1'), ['c1']);
  assert.deepEqual(unassignedClipIds, ['c2']);
});

test('autoAssign: 한 클립으로 부족하면 두 번째 클립으로 커버한다', () => {
  const sentence = makeSentence('s1', 6, ['x']);
  const clips = [
    makeClip('c1', 3.5, ['x'], { quality: 0.9 }),
    makeClip('c2', 2.7, ['x'], { quality: 0.8 }),
  ];
  const { assignments } = autoAssign([sentence], clips, policy());
  assert.deepEqual(assignments.get('s1'), ['c1', 'c2']);
});

test('autoAssign: 반복 실행해도 완전히 동일한 결과를 낸다', () => {
  const sentences = [
    makeSentence('s1', 4, ['a']),
    makeSentence('s2', 4, ['b'], { startSec: 4 }),
  ];
  const clips = [
    makeClip('c-b', 4, ['b'], { quality: 0.8 }),
    makeClip('c-a', 4, ['a'], { quality: 0.8 }),
  ];
  const baseline = JSON.stringify(mapToObject(autoAssign(sentences, clips, policy()).assignments));
  for (let i = 0; i < 5; i += 1) {
    const result = autoAssign(sentences, clips, policy());
    assert.equal(JSON.stringify(mapToObject(result.assignments)), baseline);
  }
});
