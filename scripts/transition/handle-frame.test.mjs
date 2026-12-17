import test from 'node:test';
import assert from 'node:assert/strict';
import {
  frameAlignmentError,
  isFrameAligned,
  floorToFrame,
  summarizeFrameAlignment,
  roundTo,
} from './handle-frame.mjs';

test('frameAlignmentError: 프레임 경계 위의 시간은 오차 0', () => {
  const err = frameAlignmentError(0.5, 30);
  assert.equal(err.frame, 15);
  assert.equal(err.offset, 0);
  assert.equal(err.absOffset, 0);
});

test('frameAlignmentError: 프레임 사이 시간은 부호 있는 오차를 반환', () => {
  const err = frameAlignmentError(0.51, 30);
  assert.equal(err.frame, 15);
  assert.ok(Math.abs(err.offset - 0.01) < 1e-12);
  assert.ok(Math.abs(err.absOffset - 0.01) < 1e-12);
});

test('isFrameAligned: 0.3초는 30fps에서 정렬됨', () => {
  assert.equal(isFrameAligned(0.3, 30), true);
});

test('isFrameAligned: 0.25초는 30fps에서 정렬되지 않음', () => {
  assert.equal(isFrameAligned(0.25, 30), false);
});

test('floorToFrame: 프레임 그리드 아래로 내림', () => {
  assert.ok(Math.abs(floorToFrame(0.25, 30) - 7 / 30) < 1e-12);
  assert.ok(Math.abs(floorToFrame(0.6, 30) - 0.6) < 1e-12);
});

test('summarizeFrameAlignment: 정렬된 구간 요약', () => {
  const result = summarizeFrameAlignment({ start: 3.7, end: 4.3, duration: 0.6, fps: 30 });
  assert.equal(result.aligned, true);
  assert.equal(result.maxAbsOffset, 0);
});

test('summarizeFrameAlignment: 비정렬 구간은 최대 오차를 기록', () => {
  const result = summarizeFrameAlignment({ start: 3.75, end: 4.25, duration: 0.5, fps: 30 });
  assert.equal(result.aligned, false);
  assert.ok(result.maxAbsOffset > 0);
  assert.ok(result.startOffset !== 0);
});

test('roundTo: 부동소수점 잡음을 정리하고 -0을 0으로 만든다', () => {
  assert.equal(roundTo(0.30000000000000004), 0.3);
  assert.equal(Object.is(roundTo(-0), 0), true);
});
