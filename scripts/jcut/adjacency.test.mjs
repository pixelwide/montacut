import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAdjacency } from './adjacency.mjs';
import { normalizePolicy } from './policy.mjs';

function c(id, videoStartMs, videoEndMs, audioStartMs, audioEndMs, extra = {}) {
  return {
    id,
    track: 'V1',
    locked: false,
    videoStartMs,
    videoEndMs,
    audioStartMs,
    audioEndMs,
    ...extra,
  };
}

test('오디오 경계가 연속이면 통과한다', () => {
  const records = analyzeAdjacency(
    [c('a', 0, 4000, 0, 4000), c('b', 4000, 8000, 4000, 8000)],
    normalizePolicy({}),
  );
  assert.equal(records.length, 1);
  assert.equal(records[0].kind, 'contiguous');
  assert.equal(records[0].status, 'pass');
  assert.equal(records[0].issues.length, 0);
});

test('오디오 빈틈을 경고하고 다음 클립 시작을 당기는 제안을 만든다', () => {
  const records = analyzeAdjacency(
    [c('a', 0, 4000, 0, 4000), c('b', 4500, 8500, 4500, 8500)],
    normalizePolicy({}),
  );
  const r = records[0];
  assert.equal(r.kind, 'gap');
  assert.equal(r.gapMs, 500);
  assert.equal(r.status, 'warning');
  assert.equal(r.issues[0].code, 'WARN_AUDIO_GAP');
  assert.equal(r.suggestion.adjustedClipId, 'b');
  assert.deepEqual(r.suggestion.after, { audioStartMs: 4000, audioEndMs: 8500 });
  assert.equal(r.suggestion.resultingDurationMs, 4500);
});

test('오디오 겹침을 경고하고 다음 클립 시작을 늦추는 제안을 만든다', () => {
  const records = analyzeAdjacency(
    [c('a', 0, 4000, 0, 4200), c('b', 4000, 8000, 3900, 8000)],
    normalizePolicy({}),
  );
  const r = records[0];
  assert.equal(r.kind, 'overlap');
  assert.equal(r.overlapMs, 300);
  assert.equal(r.issues[0].code, 'WARN_AUDIO_OVERLAP');
  assert.deepEqual(r.suggestion.after, { audioStartMs: 4200, audioEndMs: 8000 });
});

test('allowAudioOverlap=true이면 겹침을 경고하지 않는다', () => {
  const records = analyzeAdjacency(
    [c('a', 0, 4000, 0, 4200), c('b', 4000, 8000, 3900, 8000)],
    normalizePolicy({ allowAudioOverlap: true }),
  );
  const r = records[0];
  assert.equal(r.kind, 'overlap');
  assert.equal(r.allowedOverlap, true);
  assert.equal(r.status, 'pass');
  assert.equal(r.issues.length, 0);
  assert.equal(r.suggestion.required, false);
});

test('다음 클립이 잠겨 있으면 이전 클립 끝을 늘리는 제안을 한다', () => {
  const records = analyzeAdjacency(
    [c('a', 0, 4000, 0, 4000), c('b', 4500, 8500, 4500, 8500, { locked: true })],
    normalizePolicy({}),
  );
  const r = records[0];
  assert.equal(r.suggestion.blocked, false);
  assert.equal(r.suggestion.adjustedClipId, 'a');
  assert.deepEqual(r.suggestion.after, { audioStartMs: 0, audioEndMs: 4500 });
  assert.equal(r.suggestion.resultingDurationMs, 4500);
});

test('이전 클립이 잠겨 있으면 다음 클립 시작을 당기는 제안을 한다', () => {
  const records = analyzeAdjacency(
    [c('a', 0, 4000, 0, 4000, { locked: true }), c('b', 4500, 8500, 4500, 8500)],
    normalizePolicy({}),
  );
  const r = records[0];
  assert.equal(r.suggestion.blocked, false);
  assert.equal(r.suggestion.adjustedClipId, 'b');
  assert.deepEqual(r.suggestion.after, { audioStartMs: 4000, audioEndMs: 8500 });
});

test('양쪽 클립이 모두 잠겨 있으면 경계 정렬 제안을 차단한다', () => {
  const records = analyzeAdjacency(
    [
      c('a', 0, 4000, 0, 4000, { locked: true }),
      c('b', 4500, 8500, 4500, 8500, { locked: true }),
    ],
    normalizePolicy({}),
  );
  const r = records[0];
  assert.equal(r.suggestion.blocked, true);
  assert.equal(r.suggestion.adjustedClipId, null);
  assert.deepEqual(
    r.issues.map((i) => i.code),
    ['WARN_AUDIO_GAP', 'WARN_LOCKED_ALIGNMENT_BLOCKED'],
  );
});

test('겹침 해소 제안이 최소 길이를 위반하면 경고를 추가한다', () => {
  const records = analyzeAdjacency(
    [
      c('a', 0, 1000, 0, 2500),
      c('b', 1000, 3000, 1000, 3000),
    ],
    normalizePolicy({ minClipLengthMs: 1000 }),
  );
  const r = records[0];
  assert.equal(r.kind, 'overlap');
  assert.equal(r.suggestion.resultingDurationMs, 500);
  assert.equal(r.suggestion.minLengthViolation, true);
  assert.deepEqual(
    r.issues.map((i) => i.code),
    ['WARN_AUDIO_OVERLAP', 'WARN_SUGGESTION_MIN_LENGTH_VIOLATION'],
  );
  assert.equal(r.issues[1].clipId, 'b');
});

test('입력 순서와 무관하게 비디오 시작 시각으로 정렬해 검사한다', () => {
  const records = analyzeAdjacency(
    [c('b', 4000, 8000, 4000, 8000), c('a', 0, 4000, 0, 4000)],
    normalizePolicy({}),
  );
  assert.equal(records[0].prevClipId, 'a');
  assert.equal(records[0].nextClipId, 'b');
  assert.equal(records[0].kind, 'contiguous');
});

test('서로 다른 트랙은 인접 검사 대상이 아니다', () => {
  const records = analyzeAdjacency(
    [
      c('a', 0, 4000, 0, 4000, { track: 'V1' }),
      c('b', 4000, 8000, 4000, 8000, { track: 'V2' }),
    ],
    normalizePolicy({}),
  );
  assert.equal(records.length, 0);
});

test('시간값이 유효하지 않은 클립은 인접 검사에서 제외한다', () => {
  const records = analyzeAdjacency(
    [
      c('a', 0, 4000, 0, 4000),
      c('bad', 4000, 8000, 4000, Number.NaN),
    ],
    normalizePolicy({}),
  );
  assert.equal(records.length, 0);
});
