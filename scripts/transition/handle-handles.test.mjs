import test from 'node:test';
import assert from 'node:assert/strict';
import {
  consumptionForAlignment,
  transitionInterval,
  suggestMaxDuration,
} from './handle-handles.mjs';

const policy = { minHandleMargin: 0.05, maxTransitionDuration: 2, fps: 30 };

test('consumptionForAlignment: center는 양쪽 D/2', () => {
  assert.deepEqual(consumptionForAlignment('center', 0.6), { left: 0.3, right: 0.3 });
});

test('consumptionForAlignment: start는 왼쪽 D, 오른쪽 0', () => {
  assert.deepEqual(consumptionForAlignment('start', 0.6), { left: 0.6, right: 0 });
});

test('consumptionForAlignment: end는 왼쪽 0, 오른쪽 D', () => {
  assert.deepEqual(consumptionForAlignment('end', 0.6), { left: 0, right: 0.6 });
});

test('consumptionForAlignment: 음수 길이는 0으로 취급', () => {
  assert.deepEqual(consumptionForAlignment('center', -1), { left: 0, right: 0 });
});

test('transitionInterval: center/start/end 구간 계산', () => {
  assert.deepEqual(transitionInterval(10, 'center', 2), { start: 9, end: 11 });
  assert.deepEqual(transitionInterval(10, 'start', 2), { start: 10, end: 12 });
  assert.deepEqual(transitionInterval(10, 'end', 2), { start: 8, end: 10 });
});

test('suggestMaxDuration: center는 양쪽 핸들 중 작은 쪽 기준 2배', () => {
  const left = { handleAfter: 0.5, duration: 4 };
  const right = { handleBefore: 0.3, duration: 4 };
  const result = suggestMaxDuration({ leftClip: left, rightClip: right, alignment: 'center', policy });
  // 2 * (0.3 - 0.05) = 0.5
  assert.equal(result, 0.5);
});

test('suggestMaxDuration: start는 왼쪽 뒤 핸들만 사용', () => {
  const left = { handleAfter: 0.55, duration: 4 };
  const right = { handleBefore: 0, duration: 4 };
  const result = suggestMaxDuration({ leftClip: left, rightClip: right, alignment: 'start', policy });
  assert.equal(result, 0.5);
});

test('suggestMaxDuration: end는 오른쪽 앞 핸들만 사용', () => {
  const left = { handleAfter: 0, duration: 4 };
  const right = { handleBefore: 0.55, duration: 4 };
  const result = suggestMaxDuration({ leftClip: left, rightClip: right, alignment: 'end', policy });
  assert.equal(result, 0.5);
});

test('suggestMaxDuration: 클립 길이로 상한 제한', () => {
  const left = { handleAfter: 5, duration: 1.2 };
  const right = { handleBefore: 5, duration: 5 };
  const result = suggestMaxDuration({ leftClip: left, rightClip: right, alignment: 'start', policy });
  assert.equal(result, 1.2);
});

test('suggestMaxDuration: 정책 최대 길이로 상한 제한', () => {
  const left = { handleAfter: 5, duration: 5 };
  const right = { handleBefore: 5, duration: 5 };
  const result = suggestMaxDuration({ leftClip: left, rightClip: right, alignment: 'center', policy });
  assert.equal(result, 2);
});

test('suggestMaxDuration: 프레임 그리드 아래로 내림', () => {
  const left = { handleAfter: 0.3, duration: 4 };
  const right = { handleBefore: 0.5, duration: 4 };
  const result = suggestMaxDuration({ leftClip: left, rightClip: right, alignment: 'start', policy });
  // 0.25 * 30 = 7.5 -> 7프레임
  assert.ok(Math.abs(result - 7 / 30) < 1e-9);
});

test('suggestMaxDuration: 핸들이 여유보다 작으면 0', () => {
  const left = { handleAfter: 0.03, duration: 4 };
  const right = { handleBefore: 0.5, duration: 4 };
  const result = suggestMaxDuration({ leftClip: left, rightClip: right, alignment: 'start', policy });
  assert.equal(result, 0);
});
