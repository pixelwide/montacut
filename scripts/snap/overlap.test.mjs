import test from 'node:test';
import assert from 'node:assert/strict';
import { intervalsOverlap, resolvePolicy } from './index.mjs';

function clipsFor(...items) {
  return items.map(([id, startMs, durationMs, locked = false]) => ({
    id,
    trackId: 'v1',
    startMs,
    durationMs,
    locked,
  }));
}

test('intervalsOverlap은 맞닿은 경계를 겹침으로 보지 않는다', () => {
  assert.equal(intervalsOverlap(0, 1000, 1000, 1000), false);
  assert.equal(intervalsOverlap(1000, 1000, 0, 1000), false);
  assert.equal(intervalsOverlap(0, 1000, 999, 1000), true);
});

test('reject: 겹침이 없으면 성공하고 변경은 이동 클립뿐이다', () => {
  const clips = clipsFor(['a', 0, 1000], ['b', 2000, 1000]);
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 500,
    durationMs: 1000,
    policy: 'reject',
  });
  assert.equal(result.ok, true);
  assert.equal(result.reason, null);
  assert.deepEqual(result.changes.map((c) => [c.clipId, c.type]), [['a', 'move']]);
  assert.equal(result.clips.find((c) => c.id === 'a').startMs, 500);
});

test('reject: 겹치면 겹친 클립 id를 정렬해 반환하고 타임라인을 되돌린다', () => {
  const clips = clipsFor(['a', 0, 1000], ['b', 1200, 500], ['c', 800, 200]);
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 700,
    durationMs: 1000,
    policy: 'reject',
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'overlap');
  assert.deepEqual(result.overlappingClipIds, ['c', 'b']);
  assert.deepEqual(result.changes, []);
  assert.equal(result.clips.find((c) => c.id === 'a').startMs, 0);
});

test('reject: 다른 트랙 클립은 겹침으로 보지 않는다', () => {
  const clips = [
    { id: 'a', trackId: 'v1', startMs: 0, durationMs: 1000, locked: false },
    { id: 'audio', trackId: 'a1', startMs: 100, durationMs: 5000, locked: false },
  ];
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 500,
    durationMs: 1000,
    policy: 'reject',
  });
  assert.equal(result.ok, true);
});

test('push: 겹치는 뒤 클립을 최소 이동으로 민다', () => {
  const clips = clipsFor(['a', 0, 1000], ['b', 1000, 1000], ['c', 3000, 1000]);
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 500,
    durationMs: 1000,
    policy: 'push',
  });
  assert.equal(result.ok, true);
  assert.equal(result.clips.find((c) => c.id === 'a').startMs, 500);
  assert.equal(result.clips.find((c) => c.id === 'b').startMs, 1500);
  assert.equal(result.clips.find((c) => c.id === 'c').startMs, 3000);
  assert.equal(result.clips.find((c) => c.id === 'b').durationMs, 1000);
});

test('push: 연쇄 겹침을 순서대로 밀어낸다', () => {
  const clips = clipsFor(
    ['a', 0, 1000],
    ['b', 1000, 1000],
    ['c', 2000, 1000],
    ['d', 3000, 1000],
  );
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 500,
    durationMs: 1000,
    policy: 'push',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.clips.map((c) => [c.id, c.startMs]),
    [
      ['a', 500],
      ['b', 1500],
      ['c', 2500],
      ['d', 3500],
    ],
  );
  assert.deepEqual(
    result.changes.map((c) => [c.clipId, c.type, c.fromStartMs, c.toStartMs]),
    [
      ['a', 'move', 0, 500],
      ['b', 'move', 1000, 1500],
      ['c', 'move', 2000, 2500],
      ['d', 'move', 3000, 3500],
    ],
  );
});

test('push: 밀어낼 클립이 locked이면 거부하고 원본을 유지한다', () => {
  const clips = clipsFor(['a', 0, 1000], ['b', 1000, 1000, true], ['c', 2000, 1000]);
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 500,
    durationMs: 1000,
    policy: 'push',
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'locked-obstacle');
  assert.equal(result.lockedClipId, 'b');
  assert.deepEqual(result.changes, []);
  assert.equal(result.clips.find((c) => c.id === 'a').startMs, 0);
  assert.equal(result.clips.find((c) => c.id === 'b').startMs, 1000);
});

test('push: 연쇄 중 뒤 클립이 locked이면 거부한다', () => {
  const clips = clipsFor(
    ['a', 0, 1000],
    ['b', 1000, 1000],
    ['c', 2000, 1000, true],
  );
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 500,
    durationMs: 1000,
    policy: 'push',
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'locked-obstacle');
  assert.equal(result.lockedClipId, 'c');
});

test('push: 겹치지 않는 locked 클립은 그대로 둔다', () => {
  const clips = clipsFor(
    ['a', 0, 1000],
    ['locked', 0, 300, true],
    ['b', 1000, 1000],
  );
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 500,
    durationMs: 1000,
    policy: 'push',
  });
  assert.equal(result.ok, true);
  assert.equal(result.clips.find((c) => c.id === 'locked').startMs, 0);
  assert.equal(result.clips.find((c) => c.id === 'b').startMs, 1500);
});

test('push: 이동 클립 시작보다 앞에서 겹치는 클립도 뒤로 밀어낸다', () => {
  const clips = clipsFor(['a', 0, 1000], ['b', 2000, 1000]);
  const result = resolvePolicy({
    clips,
    movingClipId: 'b',
    startMs: 500,
    durationMs: 1000,
    policy: 'push',
  });
  assert.equal(result.ok, true);
  assert.equal(result.clips.find((c) => c.id === 'b').startMs, 500);
  assert.equal(result.clips.find((c) => c.id === 'a').startMs, 1500);
});

test('trim-neighbor: 왼쪽 이웃의 끝을 이동 클립 시작에 맞춰 자른다', () => {
  const clips = clipsFor(['a', 0, 1000], ['b', 1000, 1000]);
  const result = resolvePolicy({
    clips,
    movingClipId: 'b',
    startMs: 600,
    durationMs: 1000,
    policy: 'trim-neighbor',
  });
  assert.equal(result.ok, true);
  const a = result.clips.find((c) => c.id === 'a');
  assert.equal(a.startMs, 0);
  assert.equal(a.durationMs, 600);
  assert.equal(result.changes[0].type, 'trim-end');
});

test('trim-neighbor: 오른쪽 이웃의 시작을 이동 클립 끝에 맞춰 자른다', () => {
  const clips = clipsFor(['a', 0, 1000], ['b', 1000, 1000]);
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 500,
    durationMs: 1000,
    policy: 'trim-neighbor',
  });
  assert.equal(result.ok, true);
  const b = result.clips.find((c) => c.id === 'b');
  assert.equal(b.startMs, 1500);
  assert.equal(b.durationMs, 500);
  const trimChange = result.changes.find((c) => c.clipId === 'b');
  assert.equal(trimChange.type, 'trim-start');
});

test('trim-neighbor: 남는 길이가 정확히 100ms이면 성공한다', () => {
  const clips = clipsFor(['a', 0, 1000], ['b', 1000, 600]);
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 500,
    durationMs: 1000,
    policy: 'trim-neighbor',
  });
  assert.equal(result.ok, true);
  const b = result.clips.find((c) => c.id === 'b');
  assert.equal(b.startMs, 1500);
  assert.equal(b.durationMs, 100);
});

test('trim-neighbor: 남는 길이가 100ms 미만이면 거부한다', () => {
  const clips = clipsFor(['a', 0, 1000], ['b', 1000, 599]);
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 500,
    durationMs: 1000,
    policy: 'trim-neighbor',
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'min-duration');
  assert.match(result.message, /최소 길이 100ms 미만/);
  assert.equal(result.clips.find((c) => c.id === 'b').startMs, 1000);
});

test('trim-neighbor: 왼쪽 이웃을 자른 결과가 100ms 미만이면 거부한다', () => {
  const clips = clipsFor(['a', 0, 1000], ['b', 1000, 1000]);
  const result = resolvePolicy({
    clips,
    movingClipId: 'b',
    startMs: 99,
    durationMs: 1000,
    policy: 'trim-neighbor',
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'min-duration');
  assert.match(result.message, /a \(99ms\)/);
});

test('trim-neighbor: 이웃이 locked이면 거부한다', () => {
  const clips = clipsFor(['a', 0, 1000], ['b', 1000, 1000, true]);
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 500,
    durationMs: 1000,
    policy: 'trim-neighbor',
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'locked-obstacle');
  assert.equal(result.lockedClipId, 'b');
});

test('trim-neighbor: 겹침이 없으면 아무것도 자르지 않는다', () => {
  const clips = clipsFor(['a', 0, 1000], ['b', 2000, 1000]);
  const result = resolvePolicy({
    clips,
    movingClipId: 'a',
    startMs: 500,
    durationMs: 1000,
    policy: 'trim-neighbor',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.changes.map((c) => c.clipId), ['a']);
  assert.equal(result.clips.find((c) => c.id === 'b').durationMs, 1000);
});
