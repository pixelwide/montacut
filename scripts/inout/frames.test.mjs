import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampRange,
  containsFrame,
  expandRange,
  intersectRanges,
  isValidFrame,
  mergeRanges,
  rangeLength,
  rangesOverlap,
  subtractRanges,
  totalCoveredLength,
} from './frames.mjs';

test('rangeLength: 기본 길이와 0 이하 방어', () => {
  assert.equal(rangeLength({ start: 100, end: 200 }), 100);
  assert.equal(rangeLength({ start: 200, end: 200 }), 0);
  assert.equal(rangeLength({ start: 200, end: 100 }), 0);
  assert.equal(rangeLength(null), 0);
});

test('containsFrame: 시작 포함·끝 제외 [start, end)', () => {
  const range = { start: 100, end: 200 };
  assert.equal(containsFrame(range, 99), false);
  assert.equal(containsFrame(range, 100), true);
  assert.equal(containsFrame(range, 199), true);
  assert.equal(containsFrame(range, 200), false);
  assert.equal(containsFrame(range, 201), false);
});

test('isValidFrame: 0 이상 정수만 허용', () => {
  assert.equal(isValidFrame(0), true);
  assert.equal(isValidFrame(120), true);
  assert.equal(isValidFrame(-1), false);
  assert.equal(isValidFrame(1.5), false);
  assert.equal(isValidFrame('10'), false);
  assert.equal(isValidFrame(null), false);
});

test('rangesOverlap: 반개구간 겹침 판정', () => {
  assert.equal(rangesOverlap({ start: 0, end: 100 }, { start: 100, end: 200 }), false);
  assert.equal(rangesOverlap({ start: 0, end: 101 }, { start: 100, end: 200 }), true);
  assert.equal(rangesOverlap({ start: 100, end: 200 }, { start: 100, end: 200 }), true);
  assert.equal(rangesOverlap({ start: 300, end: 400 }, { start: 0, end: 100 }), false);
});

test('intersectRanges: 겹침 구간과 접촉(0길이) 구분', () => {
  assert.deepEqual(intersectRanges({ start: 0, end: 100 }, { start: 50, end: 150 }), { start: 50, end: 100 });
  assert.equal(intersectRanges({ start: 0, end: 100 }, { start: 100, end: 200 }), null);
  assert.equal(intersectRanges({ start: 0, end: 100 }, { start: 200, end: 300 }), null);
  assert.deepEqual(intersectRanges({ start: 10, end: 20 }, { start: 0, end: 100 }), { start: 10, end: 20 });
});

test('clampRange: 타임라인 경계로 제한', () => {
  assert.deepEqual(clampRange({ start: -10, end: 130 }, 0, 600), { start: 0, end: 130 });
  assert.deepEqual(clampRange({ start: 550, end: 700 }, 0, 600), { start: 550, end: 600 });
  assert.deepEqual(clampRange({ start: 100, end: 200 }, 0, 600), { start: 100, end: 200 });
  assert.equal(clampRange(null, 0, 600), null);
});

test('expandRange: 경계 안에서는 그대로 확장', () => {
  const result = expandRange({ start: 100, end: 200 }, 30, 0, 600);
  assert.deepEqual(result.range, { start: 70, end: 230 });
  assert.deepEqual(result.rawRange, { start: 70, end: 230 });
  assert.equal(result.clampedStart, false);
  assert.equal(result.clampedEnd, false);
});

test('expandRange: 앞 경계 초과 시 클램프', () => {
  const result = expandRange({ start: 20, end: 100 }, 30, 0, 600);
  assert.deepEqual(result.range, { start: 0, end: 130 });
  assert.deepEqual(result.rawRange, { start: -10, end: 130 });
  assert.equal(result.clampedStart, true);
  assert.equal(result.clampedEnd, false);
});

test('expandRange: 뒤 경계 초과 시 클램프', () => {
  const result = expandRange({ start: 500, end: 580 }, 30, 0, 600);
  assert.deepEqual(result.range, { start: 470, end: 600 });
  assert.deepEqual(result.rawRange, { start: 470, end: 610 });
  assert.equal(result.clampedStart, false);
  assert.equal(result.clampedEnd, true);
});

test('mergeRanges: 인접 구간은 빈틈 없이 병합', () => {
  assert.deepEqual(
    mergeRanges([
      { start: 100, end: 200 },
      { start: 0, end: 100 },
    ]),
    [{ start: 0, end: 200 }],
  );
});

test('mergeRanges: 겹침 병합 및 떨어진 구간 유지', () => {
  assert.deepEqual(
    mergeRanges([
      { start: 0, end: 120 },
      { start: 100, end: 200 },
      { start: 300, end: 400 },
    ]),
    [
      { start: 0, end: 200 },
      { start: 300, end: 400 },
    ],
  );
});

test('subtractRanges: 완전 커버 시 빈틈 없음', () => {
  const gaps = subtractRanges(
    { start: 100, end: 300 },
    [
      { start: 100, end: 200 },
      { start: 200, end: 300 },
    ],
  );
  assert.deepEqual(gaps, []);
});

test('subtractRanges: 앞뒤 빈틈 계산', () => {
  const gaps = subtractRanges({ start: 100, end: 300 }, [{ start: 150, end: 260 }]);
  assert.deepEqual(gaps, [
    { start: 100, end: 150 },
    { start: 260, end: 300 },
  ]);
});

test('subtractRanges: 커버 구간 밖은 무시하고 중간 빈틈 계산', () => {
  const gaps = subtractRanges(
    { start: 0, end: 300 },
    [
      { start: -50, end: 100 },
      { start: 150, end: 200 },
      { start: 250, end: 400 },
    ],
  );
  assert.deepEqual(gaps, [
    { start: 100, end: 150 },
    { start: 200, end: 250 },
  ]);
});

test('subtractRanges: 커버가 없으면 전체가 빈틈', () => {
  assert.deepEqual(subtractRanges({ start: 10, end: 20 }, []), [{ start: 10, end: 20 }]);
});

test('totalCoveredLength: 병합 기준 총 커버 길이', () => {
  assert.equal(
    totalCoveredLength([
      { start: 0, end: 100 },
      { start: 50, end: 150 },
      { start: 200, end: 250 },
    ]),
    200,
  );
  assert.equal(totalCoveredLength([]), 0);
});
