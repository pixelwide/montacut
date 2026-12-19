import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimecode,
  parseTimecode,
  timecodeDiffFrames,
  timecodeDiffMs,
} from '../../src/modules/monta-prep-proxysync/scripts/proxy-sync/index.mjs';

test('타임코드 파싱: 30fps 유효한 값', () => {
  const parsed = parseTimecode('00:00:01:15', 30);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.hh, 0);
  assert.equal(parsed.mm, 0);
  assert.equal(parsed.ss, 1);
  assert.equal(parsed.ff, 15);
  assert.equal(parsed.dropFrame, false);
  assert.equal(parsed.totalMs, 1500);
  assert.equal(parsed.totalFrames, 45);
});

test('타임코드 파싱: 드롭 표기(;)를 허용하고 dropFrame을 표시한다', () => {
  const parsed = parseTimecode('00:01:00;00', 29.97);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.separator, ';');
  assert.equal(parsed.dropFrame, true);
  assert.equal(parsed.totalMs, 60000);
});

test('타임코드 파싱: 잘못된 형식은 오류를 반환한다', () => {
  const parsed = parseTimecode('00:00:00', 30);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /형식/);
});

test('타임코드 파싱: 프레임 범위 초과는 오류를 반환한다', () => {
  const parsed = parseTimecode('00:00:00:30', 30);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /0\.\.29/);
});

test('타임코드 파싱: 25fps에서 프레임 25는 오류다', () => {
  const parsed = parseTimecode('00:00:00:25', 25);
  assert.equal(parsed.ok, false);
});

test('타임코드 파싱: 분·초 범위 초과는 오류를 반환한다', () => {
  assert.equal(parseTimecode('00:60:00:00', 30).ok, false);
  assert.equal(parseTimecode('00:00:60:00', 30).ok, false);
});

test('타임코드 파싱: 문자열이 아니거나 프레임레이트가 잘못되면 오류다', () => {
  assert.equal(parseTimecode(1234, 30).ok, false);
  assert.equal(parseTimecode('00:00:00:00', 0).ok, false);
  assert.equal(parseTimecode('00:00:00:00', Number.NaN).ok, false);
});

test('formatTimecode는 파싱 결과를 원래 문자열로 되돌린다', () => {
  const parsed = parseTimecode('01:02:03:04', 30);
  assert.equal(formatTimecode(parsed), '01:02:03:04');
});

test('timecodeDiffMs와 timecodeDiffFrames는 차이를 계산한다', () => {
  const a = parseTimecode('00:00:00:00', 30);
  const b = parseTimecode('00:00:01:15', 30);
  assert.equal(timecodeDiffMs(a, b), 1500);
  assert.equal(timecodeDiffFrames(a, b), 45);
});

test('타임코드 파싱: 앞뒤 공백을 무시한다', () => {
  const parsed = parseTimecode(' 00:00:01:15 ', 30);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.totalMs, 1500);
});

test('타임코드 파싱: 29.97fps 드롭 표기에서 프레임 29까지 허용한다', () => {
  const parsed = parseTimecode('00:00:00;29', 29.97);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.ff, 29);
  assert.equal(parsed.dropFrame, true);
});
