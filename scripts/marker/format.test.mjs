import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TIME_EPSILON,
  codePointLength,
  collapseWhitespace,
  formatTimestamp,
  trimTitle,
  truncateCodePoints,
} from './index.mjs';

test('formatTimestamp: 0초는 0:00', () => {
  assert.equal(formatTimestamp(0), '0:00');
});

test('formatTimestamp: 1분 미만은 M:SS', () => {
  assert.equal(formatTimestamp(59), '0:59');
  assert.equal(formatTimestamp(5), '0:05');
});

test('formatTimestamp: 1분 이상 1시간 미만은 M:SS', () => {
  assert.equal(formatTimestamp(60), '1:00');
  assert.equal(formatTimestamp(3599), '59:59');
});

test('formatTimestamp: 1시간 이상은 H:MM:SS', () => {
  assert.equal(formatTimestamp(3600), '1:00:00');
  assert.equal(formatTimestamp(3661), '1:01:01');
  assert.equal(formatTimestamp(360000), '100:00:00');
});

test('formatTimestamp: 소수점 이하 초는 버린다', () => {
  assert.equal(formatTimestamp(0.9), '0:00');
  assert.equal(formatTimestamp(125.9), '2:05');
  assert.equal(formatTimestamp(59.999), '0:59');
});

test('formatTimestamp: forceHours는 1시간 미만도 H:MM:SS로 표기', () => {
  assert.equal(formatTimestamp(65, { forceHours: true }), '0:01:05');
  assert.equal(formatTimestamp(0, { forceHours: true }), '0:00:00');
});

test('formatTimestamp: 음수는 RangeError', () => {
  assert.throws(() => formatTimestamp(-1), RangeError);
});

test('formatTimestamp: NaN/Infinity/문자열은 RangeError', () => {
  assert.throws(() => formatTimestamp(Number.NaN), RangeError);
  assert.throws(() => formatTimestamp(Number.POSITIVE_INFINITY), RangeError);
  assert.throws(() => formatTimestamp('10'), RangeError);
});

test('trimTitle / collapseWhitespace: 문자열 정규화', () => {
  assert.equal(trimTitle('  제목  '), '제목');
  assert.equal(trimTitle(null), '');
  assert.equal(collapseWhitespace('  첫 줄\n둘째   줄  '), '첫 줄 둘째 줄');
});

test('codePointLength / truncateCodePoints: 유니코드 코드 포인트 기준', () => {
  assert.equal(codePointLength('가나다'), 3);
  assert.equal(codePointLength('😀😀'), 2);
  assert.equal(truncateCodePoints('가나다라마', 3), '가나다');
  assert.equal(truncateCodePoints('😀😀😀', 2), '😀😀');
  assert.equal(truncateCodePoints('짧음', 10), '짧음');
});

test('TIME_EPSILON 상수는 양수', () => {
  assert.equal(typeof TIME_EPSILON, 'number');
  assert.ok(TIME_EPSILON > 0);
});
