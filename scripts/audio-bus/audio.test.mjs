import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPan,
  channelCompatibility,
  clamp,
  convertChannels,
  dbToLinear,
  headroomDb,
  isClipping,
  linearToDb,
  peakOf,
  round,
  scaleSignal,
} from './audio.mjs';

test('dbToLinear: 0 dB는 1.0, -6 dB는 약 0.501', () => {
  assert.equal(dbToLinear(0), 1);
  assert.ok(Math.abs(dbToLinear(-6) - 0.501187) < 1e-5);
  assert.ok(Math.abs(dbToLinear(6) - 1.995262) < 1e-5);
});

test('linearToDb: dbToLinear의 역변환', () => {
  assert.ok(Math.abs(linearToDb(dbToLinear(-12)) - -12) < 1e-9);
  assert.equal(linearToDb(0), -Infinity);
  assert.equal(linearToDb(-1), -Infinity);
});

test('clamp와 round 경계 처리', () => {
  assert.equal(clamp(5, -1, 1), 1);
  assert.equal(clamp(-5, -1, 1), -1);
  assert.equal(clamp(0.2, -1, 1), 0.2);
  assert.equal(round(1.23456789, 3), 1.235);
  assert.equal(round(-0.0000001, 6), 0);
});

test('channelCompatibility: 동일 채널은 match', () => {
  assert.deepEqual(channelCompatibility(1, 1), { kind: 'match' });
  assert.deepEqual(channelCompatibility(2, 2), { kind: 'match' });
});

test('channelCompatibility: 모노→스테레오는 upmix', () => {
  assert.deepEqual(channelCompatibility(1, 2), { kind: 'upmix' });
});

test('channelCompatibility: 스테레오→모노 등은 mismatch', () => {
  assert.deepEqual(channelCompatibility(2, 1), { kind: 'mismatch' });
  assert.deepEqual(channelCompatibility(1, 4), { kind: 'mismatch' });
  assert.deepEqual(channelCompatibility(4, 4), { kind: 'match' });
});

test('channelCompatibility: 잘못된 채널 수는 invalid', () => {
  assert.deepEqual(channelCompatibility(0, 2), { kind: 'invalid' });
  assert.deepEqual(channelCompatibility(1.5, 2), { kind: 'invalid' });
  assert.deepEqual(channelCompatibility(2, -1), { kind: 'invalid' });
});

test('convertChannels: 동일 채널은 복사본 반환', () => {
  const input = [0.1, 0.2];
  const out = convertChannels(input, 2, 2);
  assert.deepEqual(out, [0.1, 0.2]);
  assert.notEqual(out, input);
});

test('convertChannels: 모노→스테레오는 L/R 동일 레벨 복제', () => {
  assert.deepEqual(convertChannels([0.5], 1, 2), [0.5, 0.5]);
});

test('convertChannels: 미지원 조합과 길이 불일치는 null', () => {
  assert.equal(convertChannels([0.1, 0.2], 2, 1), null);
  assert.equal(convertChannels([0.1], 2, 2), null);
  assert.equal(convertChannels('bad', 1, 1), null);
});

test('applyPan: 모노 신호는 팬을 무시한다', () => {
  assert.deepEqual(applyPan([0.8], -1), [0.8]);
});

test('applyPan: 스테레오 밸런스 법(중앙/좌/우)', () => {
  assert.deepEqual(applyPan([1, 1], 0), [1, 1]);
  assert.deepEqual(applyPan([1, 1], -1), [1, 0]);
  assert.deepEqual(applyPan([1, 1], 1), [0, 1]);
  assert.deepEqual(applyPan([1, 1], -0.5), [1, 0.5]);
  assert.deepEqual(applyPan([1, 1], 0.5), [0.5, 1]);
});

test('applyPan: 범위를 벗어난 팬은 클램프한다', () => {
  assert.deepEqual(applyPan([1, 1], -9), [1, 0]);
  assert.deepEqual(applyPan([1, 1], 9), [0, 1]);
});

test('scaleSignal과 peakOf', () => {
  assert.deepEqual(scaleSignal([0.5, -0.25], 2), [1, -0.5]);
  assert.equal(peakOf([0.2, -0.9, 0.4]), 0.9);
  assert.equal(peakOf([]), 0);
});

test('isClipping: 1.0 초과만 클리핑', () => {
  assert.equal(isClipping(1), false);
  assert.equal(isClipping(1.0001), true);
  assert.equal(isClipping(0.5), false);
});

test('headroomDb: 0 dBFS 기준 헤드룸 계산', () => {
  assert.equal(headroomDb(1), 0);
  assert.ok(Math.abs(headroomDb(2) - -6.0206) < 1e-3);
  assert.equal(headroomDb(0), null);
});
