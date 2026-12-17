import test from 'node:test';
import assert from 'node:assert/strict';

import { validateInput, DEFAULT_POLICY } from './index.mjs';

function validInput(overrides = {}) {
  return {
    clipLengthSec: 60,
    policy: { ...DEFAULT_POLICY },
    points: [
      { videoSec: 0, audioSec: 0.12, confidence: 0.9 },
      { videoSec: 30, audioSec: 30.12, confidence: 0.9 },
      { videoSec: 60, audioSec: 60.12, confidence: 0.9 },
    ],
    ...overrides,
  };
}

function codes(input) {
  return validateInput(input).errors.map((error) => error.code);
}

test('validateInput: 정상 입력은 오류 없이 정규화된다', () => {
  const result = validateInput(validInput());
  assert.deepEqual(result.errors, []);
  assert.equal(result.normalized.clipLengthSec, 60);
  assert.equal(result.normalized.points.length, 3);
  assert.deepEqual(result.normalized.policy, DEFAULT_POLICY);
});

test('validateInput: clipLength 별칭과 minSegmentLength 별칭을 허용한다', () => {
  const input = validInput();
  input.clipLength = input.clipLengthSec;
  delete input.clipLengthSec;
  input.policy.minSegmentLength = input.policy.minSegmentLengthSec;
  delete input.policy.minSegmentLengthSec;
  const result = validateInput(input);
  assert.deepEqual(result.errors, []);
  assert.equal(result.normalized.clipLengthSec, 60);
  assert.equal(result.normalized.policy.minSegmentLengthSec, DEFAULT_POLICY.minSegmentLengthSec);
});

test('validateInput: null/비객체 입력은 INVALID_INPUT', () => {
  assert.ok(codes(null).includes('INVALID_INPUT'));
  assert.ok(codes([]).includes('INVALID_INPUT'));
  assert.ok(codes('x').includes('INVALID_INPUT'));
});

test('validateInput: points가 배열이 아니면 INVALID_POINTS', () => {
  assert.ok(codes(validInput({ points: null })).includes('INVALID_POINTS'));
});

test('validateInput: 포인트가 2개 미만이면 INSUFFICIENT_POINTS', () => {
  assert.ok(
    codes(validInput({ points: [{ videoSec: 0, audioSec: 0.1, confidence: 1 }] })).includes(
      'INSUFFICIENT_POINTS',
    ),
  );
  assert.ok(codes(validInput({ points: [] })).includes('INSUFFICIENT_POINTS'));
});

test('validateInput: videoSec이 유한하지 않으면 INVALID_VIDEO_SEC', () => {
  const input = validInput();
  input.points[1].videoSec = Number.NaN;
  assert.ok(codes(input).includes('INVALID_VIDEO_SEC'));
});

test('validateInput: videoSec이 음수면 NEGATIVE_VIDEO_SEC', () => {
  const input = validInput();
  input.points[0].videoSec = -1;
  assert.ok(codes(input).includes('NEGATIVE_VIDEO_SEC'));
});

test('validateInput: videoSec이 클립 범위를 넘으면 POINT_OUT_OF_RANGE', () => {
  const input = validInput();
  input.points[2].videoSec = 61;
  assert.ok(codes(input).includes('POINT_OUT_OF_RANGE'));
});

test('validateInput: audioSec이 유한하지 않으면 INVALID_AUDIO_SEC', () => {
  const input = validInput();
  input.points[1].audioSec = Number.POSITIVE_INFINITY;
  assert.ok(codes(input).includes('INVALID_AUDIO_SEC'));
});

test('validateInput: confidence가 범위 밖이면 CONFIDENCE_OUT_OF_RANGE', () => {
  const input1 = validInput();
  input1.points[0].confidence = 1.2;
  assert.ok(codes(input1).includes('CONFIDENCE_OUT_OF_RANGE'));

  const input2 = validInput();
  input2.points[0].confidence = -0.1;
  assert.ok(codes(input2).includes('CONFIDENCE_OUT_OF_RANGE'));
});

test('validateInput: confidence가 숫자가 아니면 INVALID_CONFIDENCE', () => {
  const input = validInput();
  input.points[0].confidence = '0.9';
  assert.ok(codes(input).includes('INVALID_CONFIDENCE'));
});

test('validateInput: clipLength가 0 이하이면 INVALID_CLIP_LENGTH', () => {
  assert.ok(codes(validInput({ clipLengthSec: 0 })).includes('INVALID_CLIP_LENGTH'));
  assert.ok(codes(validInput({ clipLengthSec: -5 })).includes('INVALID_CLIP_LENGTH'));
});

test('validateInput: policy 누락/비객체는 INVALID_POLICY', () => {
  assert.ok(codes(validInput({ policy: null })).includes('INVALID_POLICY'));
  assert.ok(codes(validInput({ policy: [] })).includes('INVALID_POLICY'));
});

test('validateInput: policy 필드가 잘못되면 각 코드를 낸다', () => {
  const input = validInput();
  input.policy.allowedOffsetMs = -1;
  input.policy.maxStretchPercent = -0.1;
  input.policy.minSegmentLengthSec = 0;
  input.policy.pitchPreserve = 'yes';
  const result = codes(input);
  assert.ok(result.includes('INVALID_ALLOWED_OFFSET'));
  assert.ok(result.includes('INVALID_MAX_STRETCH'));
  assert.ok(result.includes('INVALID_MIN_SEGMENT_LENGTH'));
  assert.ok(result.includes('INVALID_PITCH_PRESERVE'));
});

test('validateInput: 최소 구간 길이가 클립 길이보다 크면 MIN_SEGMENT_LENGTH_EXCEEDS_CLIP', () => {
  const input = validInput();
  input.policy.minSegmentLengthSec = 61;
  assert.ok(codes(input).includes('MIN_SEGMENT_LENGTH_EXCEEDS_CLIP'));
});

test('validateInput: 모든 videoSec이 같으면 DEGENERATE_POINTS', () => {
  const input = validInput({
    points: [
      { videoSec: 5, audioSec: 5.1, confidence: 0.9 },
      { videoSec: 5, audioSec: 5.2, confidence: 0.9 },
    ],
  });
  assert.ok(codes(input).includes('DEGENERATE_POINTS'));
});

test('validateInput: 포인트 항목이 객체가 아니면 INVALID_POINT', () => {
  const input = validInput();
  input.points[1] = 42;
  assert.ok(codes(input).includes('INVALID_POINT'));
});

test('validateInput: 오류가 있으면 normalized는 null이다', () => {
  const input = validInput({ clipLengthSec: -1 });
  const result = validateInput(input);
  assert.ok(result.errors.length > 0);
  assert.equal(result.normalized, null);
});
