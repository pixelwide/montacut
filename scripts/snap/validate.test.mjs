import test from 'node:test';
import assert from 'node:assert/strict';
import { validateInput } from './index.mjs';
import { baseInput, baseClips, expectValidationError } from './helpers.mjs';

test('유효한 입력은 기본값(locked=false, markers=[], policy=reject)으로 정규화된다', () => {
  const input = baseInput();
  input.clips = baseClips().map(({ locked, ...clip }) => clip);
  delete input.request.markers;
  delete input.request.playheadMs;
  delete input.request.policy;
  const normalized = validateInput(input);
  assert.equal(normalized.clips.length, 2);
  assert.equal(normalized.clips[0].locked, false);
  assert.deepEqual(normalized.request.markers, []);
  assert.equal(normalized.request.playheadMs, null);
  assert.equal(normalized.request.policy, 'reject');
});

test('입력이 객체가 아니면 한국어 오류를 던진다', () => {
  expectValidationError(() => validateInput(null), 'INVALID_INPUT', /입력은 객체/);
});

test('tracks가 배열이 아니면 한국어 오류를 던진다', () => {
  expectValidationError(
    () => validateInput(baseInput({ tracks: 'v1' })),
    'INVALID_TRACKS',
    /tracks는 배열/,
  );
});

test('트랙 종류가 video/audio/subtitle이 아니면 한국어 오류를 던진다', () => {
  const input = baseInput({ tracks: [{ id: 'v1', kind: 'image' }] });
  expectValidationError(() => validateInput(input), 'INVALID_TRACK_KIND', /video, audio, subtitle/);
});

test('트랙 id가 중복되면 한국어 오류를 던진다', () => {
  const input = baseInput({
    tracks: [
      { id: 'v1', kind: 'video' },
      { id: 'v1', kind: 'audio' },
    ],
  });
  expectValidationError(() => validateInput(input), 'DUPLICATE_TRACK_ID', /트랙 id가 중복/);
});

test('트랙 id가 비어 있으면 한국어 오류를 던진다', () => {
  const input = baseInput({ tracks: [{ id: '  ', kind: 'video' }] });
  expectValidationError(() => validateInput(input), 'INVALID_TRACK_ID', /트랙 id/);
});

test('클립이 존재하지 않는 트랙을 참조하면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.clips[0].trackId = 'missing';
  expectValidationError(() => validateInput(input), 'UNKNOWN_CLIP_TRACK', /트랙을 찾을 수 없습니다/);
});

test('클립 시작 시각이 음수이면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.clips[0].startMs = -1;
  expectValidationError(() => validateInput(input), 'INVALID_CLIP_START', /0 이상/);
});

test('클립 duration이 0이면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.clips[0].durationMs = 0;
  expectValidationError(() => validateInput(input), 'INVALID_CLIP_DURATION', /0보다 큰/);
});

test('클립 duration이 음수이면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.clips[0].durationMs = -100;
  expectValidationError(() => validateInput(input), 'INVALID_CLIP_DURATION', /0보다 큰/);
});

test('클립 id가 중복되면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.clips[1].id = 'c1';
  expectValidationError(() => validateInput(input), 'DUPLICATE_CLIP_ID', /클립 id가 중복/);
});

test('클립 locked가 불리언이 아니면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.clips[0].locked = 'yes';
  expectValidationError(() => validateInput(input), 'INVALID_CLIP_LOCKED', /불리언/);
});

test('request가 객체가 아니면 한국어 오류를 던진다', () => {
  expectValidationError(
    () => validateInput(baseInput({ request: null })),
    'INVALID_REQUEST',
    /request는 객체/,
  );
});

test('request.clipId가 존재하지 않으면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.request.clipId = 'nope';
  expectValidationError(() => validateInput(input), 'UNKNOWN_REQUEST_CLIP', /이동할 클립을 찾을 수 없습니다/);
});

test('proposedStartMs가 유한한 숫자가 아니면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.request.proposedStartMs = Number.NaN;
  expectValidationError(() => validateInput(input), 'INVALID_PROPOSED_START', /유한한 숫자/);
});

test('snapThresholdMs가 음수이면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.request.snapThresholdMs = -1;
  expectValidationError(() => validateInput(input), 'INVALID_SNAP_THRESHOLD', /0 이상/);
});

test('markers가 배열이 아니면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.request.markers = 1000;
  expectValidationError(() => validateInput(input), 'INVALID_MARKERS', /markers는 배열/);
});

test('marker 원소가 음수이면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.request.markers = [100, -5];
  expectValidationError(() => validateInput(input), 'INVALID_MARKER', /markers\[1\]/);
});

test('playheadMs가 음수이면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.request.playheadMs = -10;
  expectValidationError(() => validateInput(input), 'INVALID_PLAYHEAD', /playheadMs/);
});

test('정책 이름이 잘못되면 한국어 오류를 던진다', () => {
  const input = baseInput();
  input.request.policy = 'shrink';
  expectValidationError(() => validateInput(input), 'INVALID_POLICY', /reject, push, trim-neighbor/);
});
