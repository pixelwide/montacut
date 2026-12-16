import test from 'node:test';
import assert from 'node:assert/strict';
import { moveClip } from './index.mjs';
import { baseInput, expectValidationError } from './helpers.mjs';

test('스냅 성공 시 스냅 정보와 최종 타임라인을 반환한다', () => {
  const input = baseInput();
  input.clips = [
    { id: 'c1', trackId: 'v1', startMs: 0, durationMs: 1000, locked: false },
    { id: 'c2', trackId: 'v1', startMs: 3000, durationMs: 1000, locked: false },
  ];
  input.request = {
    clipId: 'c2',
    proposedStartMs: 1950,
    snapThresholdMs: 100,
    playheadMs: 2000,
    markers: [1985],
  };
  const result = moveClip(input);
  assert.equal(result.ok, true);
  assert.equal(result.snap.snapped, true);
  assert.equal(result.snap.reason, 'marker');
  assert.equal(result.snap.distanceMs, 35);
  assert.equal(result.targetStartMs, 1985);
  assert.equal(result.finalStartMs, 1985);
  assert.equal(result.clips.find((c) => c.id === 'c2').startMs, 1985);
  assert.match(result.message, /이동했습니다/);
});

test('잠긴 클립 이동은 모든 정책에서 locked-clip으로 거부한다', () => {
  for (const policy of ['reject', 'push', 'trim-neighbor']) {
    const input = baseInput();
    input.clips[0].locked = true;
    input.request = {
      clipId: 'c1',
      proposedStartMs: 500,
      snapThresholdMs: 0,
      playheadMs: null,
      markers: [],
      policy,
    };
    const result = moveClip(input);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'locked-clip');
    assert.equal(result.policy, policy);
    assert.equal(result.snap, null);
    assert.equal(result.finalStartMs, 0);
    assert.match(result.message, /잠긴 클립/);
  }
});

test('음수 제안 시작은 negative-start로 거부한다', () => {
  const input = baseInput();
  input.request.proposedStartMs = -10;
  const result = moveClip(input);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'negative-start');
  assert.match(result.message, /음수/);
  assert.equal(result.finalStartMs, 0);
  assert.deepEqual(result.clips, input.clips);
});

test('duration 0 이하 클립은 스키마 검증에서 한국어 오류로 거부한다', () => {
  const input = baseInput();
  input.clips[0].durationMs = 0;
  expectValidationError(() => moveClip(input), 'INVALID_CLIP_DURATION', /0보다 큰/);
});

test('reject 정책은 겹침 시 겹친 클립 id를 반환한다', () => {
  const input = baseInput();
  input.request.proposedStartMs = 500;
  const result = moveClip(input);
  assert.equal(result.ok, false);
  assert.equal(result.policy, 'reject');
  assert.equal(result.reason, 'overlap');
  assert.deepEqual(result.overlappingClipIds, ['c2']);
  assert.equal(result.clips.find((c) => c.id === 'c1').startMs, 0);
});

test('push 정책은 연쇄 밀어내기를 수행한다', () => {
  const input = baseInput();
  input.clips = [
    { id: 'c1', trackId: 'v1', startMs: 0, durationMs: 1000, locked: false },
    { id: 'c2', trackId: 'v1', startMs: 1000, durationMs: 1000, locked: false },
    { id: 'c3', trackId: 'v1', startMs: 2000, durationMs: 1000, locked: false },
    { id: 'c4', trackId: 'v1', startMs: 3000, durationMs: 1000, locked: false },
  ];
  input.request = {
    clipId: 'c1',
    proposedStartMs: 500,
    snapThresholdMs: 0,
    playheadMs: 0,
    markers: [],
    policy: 'push',
  };
  const result = moveClip(input);
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.clips.map((c) => c.startMs),
    [500, 1500, 2500, 3500],
  );
  assert.equal(result.changes.length, 4);
});

test('trim-neighbor 정책은 이웃을 잘라 맞춘다', () => {
  const input = baseInput();
  input.request = {
    clipId: 'c1',
    proposedStartMs: 500,
    snapThresholdMs: 0,
    playheadMs: null,
    markers: [],
    policy: 'trim-neighbor',
  };
  const result = moveClip(input);
  assert.equal(result.ok, true);
  const c2 = result.clips.find((c) => c.id === 'c2');
  assert.equal(c2.startMs, 1500);
  assert.equal(c2.durationMs, 500);
});

test('정책을 생략하면 기본값 reject가 적용된다', () => {
  const input = baseInput();
  input.request = {
    clipId: 'c1',
    proposedStartMs: 500,
    snapThresholdMs: 0,
    playheadMs: null,
    markers: [],
  };
  const result = moveClip(input);
  assert.equal(result.policy, 'reject');
  assert.equal(result.reason, 'overlap');
});

test('options.policy로 요청 정책을 덮어쓸 수 있다', () => {
  const input = baseInput();
  input.request = {
    clipId: 'c1',
    proposedStartMs: 500,
    snapThresholdMs: 0,
    playheadMs: null,
    markers: [],
    policy: 'reject',
  };
  const result = moveClip(input, { policy: 'push' });
  assert.equal(result.ok, true);
  assert.equal(result.policy, 'push');
  assert.equal(result.clips.find((c) => c.id === 'c2').startMs, 1500);
});

test('잘못된 options.policy는 한국어 오류를 던진다', () => {
  expectValidationError(
    () => moveClip(baseInput(), { policy: 'unknown' }),
    'INVALID_POLICY',
    /reject, push, trim-neighbor/,
  );
});

test('스냅이 먼저 적용되고 그 결과로 겹침을 판정한다', () => {
  const input = baseInput();
  input.clips = [
    { id: 'c1', trackId: 'v1', startMs: 0, durationMs: 1000, locked: false },
    { id: 'c2', trackId: 'v1', startMs: 1900, durationMs: 1000, locked: false },
  ];
  input.request = {
    clipId: 'c1',
    proposedStartMs: 880,
    snapThresholdMs: 100,
    playheadMs: null,
    markers: [950],
  };
  const result = moveClip(input);
  assert.equal(result.snap.snapped, true);
  assert.equal(result.targetStartMs, 950);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'overlap');
  assert.deepEqual(result.overlappingClipIds, ['c2']);
});

test('거부된 결과의 clips는 원본과 동일하다', () => {
  const input = baseInput();
  input.request.proposedStartMs = 500;
  const result = moveClip(input);
  assert.deepEqual(result.clips, input.clips);
});

test('성공한 결과는 원본 입력 배열을 변경하지 않는다', () => {
  const input = baseInput();
  input.request = {
    clipId: 'c1',
    proposedStartMs: 500,
    snapThresholdMs: 0,
    playheadMs: null,
    markers: [],
    policy: 'push',
  };
  const snapshot = JSON.stringify(input);
  moveClip(input);
  assert.equal(JSON.stringify(input), snapshot);
});
