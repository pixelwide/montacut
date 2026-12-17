import test from 'node:test';
import assert from 'node:assert/strict';

import {
  OPERATION_TYPES,
  REASON_CODES,
  TimelineValidationError,
  applyOperation,
  applyOperations,
  checkInvariants,
  summarizeTimeline,
  validateTimeline,
} from './trim.mjs';

function clip(id, start, duration, sourceStart = 0, sourceDuration = 100) {
  return { id, start, duration, sourceStart, sourceDuration };
}

function twoClipTrack() {
  return [
    clip('A', 0, 20, 10, 80),
    clip('B', 20, 20, 5, 70),
  ];
}

test('사유 코드는 한국어 문자열이다', () => {
  assert.equal(REASON_CODES.APPLIED, '적용');
  assert.equal(REASON_CODES.NO_CHANGE, '변경없음');
  assert.equal(REASON_CODES.CLIP_NOT_FOUND, '클립없음');
  assert.equal(REASON_CODES.UNKNOWN_OPERATION, '알수없는연산');
  assert.equal(REASON_CODES.INVALID_DELTA, '델타오류');
  assert.equal(REASON_CODES.MIN_DURATION, '최소길이위반');
  assert.equal(REASON_CODES.SOURCE_RANGE, '소스범위초과');
  assert.equal(REASON_CODES.NO_ADJACENT_CLIP, '인접클립없음');
  assert.equal(REASON_CODES.OVERLAP, '겹침위반');
  assert.equal(REASON_CODES.INVARIANT_VIOLATION, '불변식위반');
});

test('지원 연산 종류는 ripple, roll, slip 세 가지다', () => {
  assert.deepEqual([...OPERATION_TYPES], ['ripple', 'roll', 'slip']);
});

test('validateTimeline은 시작 프레임 순으로 정렬된 복사본을 반환한다', () => {
  const input = [clip('B', 30, 10), clip('A', 0, 20)];
  const result = validateTimeline(input);
  assert.deepEqual(result.map((item) => item.id), ['A', 'B']);
  assert.notEqual(result, input);
  assert.notEqual(result[0], input[1]);
});

test('validateTimeline은 { clips } 형태도 받는다', () => {
  const result = validateTimeline({ clips: [clip('A', 0, 20)] });
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'A');
});

test('validateTimeline은 입력 배열과 클립 객체를 변경하지 않는다', () => {
  const input = [clip('B', 30, 10), clip('A', 0, 20)];
  const snapshot = structuredClone(input);
  validateTimeline(input);
  assert.deepEqual(input, snapshot);
});

test('중복 클립 id는 타임라인 오류다', () => {
  assert.throws(
    () => validateTimeline([clip('A', 0, 10), clip('A', 10, 10)]),
    (error) => error instanceof TimelineValidationError && error.code === 'DUPLICATE_CLIP_ID',
  );
});

test('빈 문자열 클립 id는 타임라인 오류다', () => {
  assert.throws(
    () => validateTimeline([clip('  ', 0, 10)]),
    (error) => error instanceof TimelineValidationError && error.code === 'INVALID_CLIP_ID',
  );
});

test('음수 시작 프레임은 타임라인 오류다', () => {
  assert.throws(
    () => validateTimeline([clip('A', -1, 10)]),
    (error) => error instanceof TimelineValidationError && error.code === 'NEGATIVE_START',
  );
});

test('정수가 아닌 길이는 타임라인 오류다', () => {
  assert.throws(
    () => validateTimeline([clip('A', 0, 10.5)]),
    (error) => error instanceof TimelineValidationError && error.code === 'INVALID_FIELD',
  );
});

test('0 이하 길이 클립은 타임라인 오류다', () => {
  assert.throws(
    () => validateTimeline([clip('A', 0, 0)]),
    (error) => error instanceof TimelineValidationError && error.code === 'INVALID_DURATION',
  );
});

test('음수 소스 시작은 타임라인 오류다', () => {
  assert.throws(
    () => validateTimeline([clip('A', 0, 10, -1, 100)]),
    (error) => error instanceof TimelineValidationError && error.code === 'NEGATIVE_SOURCE_START',
  );
});

test('1 미만 소스 길이는 타임라인 오류다', () => {
  assert.throws(
    () => validateTimeline([clip('A', 0, 10, 0, 0)]),
    (error) => error instanceof TimelineValidationError && error.code === 'INVALID_SOURCE_DURATION',
  );
});

test('입력 클립의 소스 범위 초과는 타임라인 오류다', () => {
  assert.throws(
    () => validateTimeline([clip('A', 0, 20, 90, 100)]),
    (error) => error instanceof TimelineValidationError && error.code === 'SOURCE_RANGE',
  );
});

test('입력 타임라인의 클립 겹침은 타임라인 오류다', () => {
  assert.throws(
    () => validateTimeline([clip('A', 0, 20), clip('B', 15, 20)]),
    (error) => error instanceof TimelineValidationError && error.code === 'OVERLAP',
  );
});

test('입력 클립이 minDuration보다 짧으면 타임라인 오류다', () => {
  assert.throws(
    () => validateTimeline([clip('A', 0, 4)], { minDuration: 5 }),
    (error) => error instanceof TimelineValidationError && error.code === 'MIN_DURATION',
  );
});

test('minDuration이 1 미만이거나 정수가 아니면 옵션 오류다', () => {
  assert.throws(
    () => validateTimeline([clip('A', 0, 10)], { minDuration: 0 }),
    (error) => error instanceof TimelineValidationError && error.code === 'INVALID_OPTIONS',
  );
  assert.throws(
    () => validateTimeline([clip('A', 0, 10)], { minDuration: 2.5 }),
    (error) => error instanceof TimelineValidationError && error.code === 'INVALID_OPTIONS',
  );
});

test('summarizeTimeline은 총 길이·빈틈·소스 끝을 계산한다', () => {
  const summary = summarizeTimeline([
    clip('A', 0, 20, 10, 80),
    clip('B', 30, 25, 5, 90),
  ]);
  assert.equal(summary.clipCount, 2);
  assert.equal(summary.start, 0);
  assert.equal(summary.end, 55);
  assert.equal(summary.totalLength, 55);
  assert.equal(summary.span, 55);
  assert.deepEqual(summary.gapFrames, [10]);
  assert.equal(summary.totalGapFrames, 10);
  assert.equal(summary.hasOverlap, false);
  assert.equal(summary.clips[0].end, 20);
  assert.equal(summary.clips[0].sourceEnd, 30);
  assert.equal(summary.clips[1].sourceEnd, 30);
  assert.deepEqual(summary.gapDetails, [
    { afterClipId: 'A', beforeClipId: 'B', frames: 10 },
  ]);
});

test('summarizeTimeline은 빈 타임라인을 0으로 요약한다', () => {
  const summary = summarizeTimeline([]);
  assert.equal(summary.clipCount, 0);
  assert.equal(summary.start, 0);
  assert.equal(summary.end, 0);
  assert.equal(summary.totalLength, 0);
  assert.deepEqual(summary.gapFrames, []);
});

test('summarizeTimeline은 클립 1개일 때 빈틈이 없다', () => {
  const summary = summarizeTimeline([clip('A', 5, 20)]);
  assert.equal(summary.start, 5);
  assert.equal(summary.end, 25);
  assert.equal(summary.totalLength, 25);
  assert.equal(summary.span, 20);
  assert.deepEqual(summary.gapFrames, []);
  assert.equal(summary.totalGapFrames, 0);
});

test('checkInvariants는 정상 리플 결과를 통과시킨다', () => {
  const before = [clip('A', 0, 20), clip('B', 20, 20)];
  const after = [clip('A', 0, 25), clip('B', 25, 20)];
  const result = checkInvariants(before, after, { type: 'ripple', delta: 5 });
  assert.equal(result.ok, true);
  assert.equal(result.expectedTotalLengthDelta, 5);
  assert.equal(result.actualTotalLengthDelta, 5);
  assert.deepEqual(result.checks, {
    noOverlap: true,
    gapsPreserved: true,
    totalLengthDeltaMatches: true,
    sourceRangesValid: true,
    minDurationSatisfied: true,
    clipCountPreserved: true,
  });
});

test('checkInvariants는 겹침을 검출한다', () => {
  const before = [clip('A', 0, 30), clip('B', 30, 20)];
  const after = [clip('A', 0, 30), clip('B', 25, 20)];
  const result = checkInvariants(before, after, { type: 'slip', delta: 0 });
  assert.equal(result.ok, false);
  assert.equal(result.checks.noOverlap, false);
  assert.equal(result.after.hasOverlap, true);
});

test('checkInvariants는 빈틈 변화를 검출한다', () => {
  const before = [clip('A', 0, 20), clip('B', 30, 20)];
  const after = [clip('A', 0, 20), clip('B', 35, 20)];
  const result = checkInvariants(before, after, { type: 'roll', delta: 0 });
  assert.equal(result.ok, false);
  assert.equal(result.checks.gapsPreserved, false);
});

test('checkInvariants는 총 길이 변화 불일치를 검출한다', () => {
  const before = [clip('A', 0, 20)];
  const after = [clip('A', 0, 25)];
  const result = checkInvariants(before, after, { type: 'slip', delta: 0 });
  assert.equal(result.ok, false);
  assert.equal(result.checks.totalLengthDeltaMatches, false);
  assert.equal(result.actualTotalLengthDelta, 5);
});

test('checkInvariants는 소스 범위 위반을 검출한다', () => {
  const before = [clip('A', 0, 20, 0, 100)];
  const after = [clip('A', 0, 20, 90, 100)];
  const result = checkInvariants(before, after, { type: 'slip', delta: 0 });
  assert.equal(result.ok, false);
  assert.equal(result.checks.sourceRangesValid, false);
});

test('checkInvariants는 최소 길이 위반을 검출한다', () => {
  const before = [clip('A', 0, 10)];
  const after = [clip('A', 0, 2)];
  const result = checkInvariants(before, after, { type: 'ripple', delta: -8 }, { minDuration: 5 });
  assert.equal(result.ok, false);
  assert.equal(result.checks.minDurationSatisfied, false);
});

test('checkInvariants는 명시적 기대 총 길이 변화를 사용한다', () => {
  const track = [clip('A', 0, 20)];
  const result = checkInvariants(
    track,
    track,
    { type: 'ripple', delta: 5 },
    { expectedTotalLengthDelta: 0 },
  );
  assert.equal(result.ok, true);
  assert.equal(result.expectedTotalLengthDelta, 0);
});

test('리플 확장은 뒤 클립 전체를 이동하고 빈틈을 보존한다', () => {
  const before = [
    clip('A', 0, 30, 0, 100),
    clip('B', 40, 20, 5, 80),
    clip('C', 70, 25, 10, 100),
  ];
  const result = applyOperation(before, { type: 'ripple', clipId: 'A', delta: 10 }, { minDuration: 10 });
  assert.equal(result.status, 'applied');
  assert.equal(result.applied, true);
  assert.equal(result.reasonCode, '적용');
  assert.deepEqual(result.timeline.map((item) => [item.id, item.start, item.duration]), [
    ['A', 0, 40],
    ['B', 50, 20],
    ['C', 80, 25],
  ]);
  assert.deepEqual(result.after.gapFrames, [10, 10]);
  assert.equal(result.before.totalLength, 95);
  assert.equal(result.after.totalLength, 105);
  assert.equal(result.invariant.ok, true);
});

test('리플 축소는 뒤 클립 전체를 당기고 총 길이를 줄인다', () => {
  const before = [
    clip('A', 0, 40, 0, 100),
    clip('B', 50, 20, 0, 60),
    clip('C', 80, 20, 0, 40),
  ];
  const result = applyOperation(before, { type: 'ripple', clipId: 'A', delta: -10 }, { minDuration: 5 });
  assert.equal(result.applied, true);
  assert.deepEqual(result.timeline.map((item) => [item.start, item.duration]), [
    [0, 30],
    [40, 20],
    [70, 20],
  ]);
  assert.equal(result.after.totalLength, 90);
  assert.equal(result.invariant.actualTotalLengthDelta, -10);
  assert.equal(result.invariant.ok, true);
});

test('리플 확장은 마지막 클립에도 적용된다', () => {
  const before = [clip('A', 0, 20), clip('B', 20, 15), clip('C', 45, 20, 0, 70)];
  const result = applyOperation(before, { type: 'ripple', clipId: 'C', delta: 10 }, { minDuration: 5 });
  assert.equal(result.applied, true);
  assert.equal(result.timeline[2].duration, 30);
  assert.equal(result.timeline[2].start, 45);
  assert.equal(result.after.totalLength, 75);
  assert.equal(result.invariant.ok, true);
});

test('리플은 소스 범위 초과 시 차단하고 타임라인을 유지한다', () => {
  const before = [clip('A', 0, 30, 70, 100), clip('B', 40, 20, 0, 50)];
  const result = applyOperation(before, { type: 'ripple', clipId: 'A', delta: 5 }, { minDuration: 5 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.applied, false);
  assert.equal(result.reasonCode, '소스범위초과');
  assert.match(result.reason, /소스 범위/);
  assert.deepEqual(result.timeline, before);
  assert.deepEqual(result.before.clips, result.after.clips);
  assert.equal(result.invariant.ok, true);
});

test('리플은 최소 길이 위반 시 차단한다', () => {
  const before = [clip('A', 0, 12), clip('B', 20, 20)];
  const result = applyOperation(before, { type: 'ripple', clipId: 'A', delta: -5 }, { minDuration: 10 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reasonCode, '최소길이위반');
  assert.match(result.reason, /최소 길이 10/);
  assert.deepEqual(result.timeline, before);
});

test('리플 델타 0은 적용된 변경없음으로 처리된다', () => {
  const before = twoClipTrack();
  const result = applyOperation(before, { type: 'ripple', clipId: 'A', delta: 0 });
  assert.equal(result.status, 'applied');
  assert.equal(result.applied, true);
  assert.equal(result.reasonCode, '변경없음');
  assert.deepEqual(result.timeline, before);
  assert.equal(result.invariant.ok, true);
});

test('롤 오른쪽 이동은 대상과 인접 클립 길이를 상호 조정한다', () => {
  const before = [
    clip('A', 0, 30, 0, 100),
    clip('B', 30, 25, 10, 80),
    clip('C', 70, 20, 0, 40),
  ];
  const result = applyOperation(before, { type: 'roll', clipId: 'A', delta: 5 }, { minDuration: 5 });
  assert.equal(result.applied, true);
  assert.equal(result.reasonCode, '적용');
  assert.deepEqual(result.timeline[0], clip('A', 0, 35, 0, 100));
  assert.deepEqual(result.timeline[1], clip('B', 35, 20, 15, 80));
  assert.deepEqual(result.timeline[2], clip('C', 70, 20, 0, 40));
  assert.equal(result.after.totalLength, 90);
  assert.deepEqual(result.after.gapFrames, [0, 15]);
  assert.equal(result.invariant.ok, true);
});

test('롤 왼쪽 이동은 인접 클립을 확장하고 소스 시작을 줄인다', () => {
  const before = [
    clip('A', 0, 30, 0, 100),
    clip('B', 30, 25, 10, 80),
    clip('C', 70, 20, 0, 40),
  ];
  const result = applyOperation(before, { type: 'roll', clipId: 'A', delta: -5 }, { minDuration: 5 });
  assert.equal(result.applied, true);
  assert.deepEqual(result.timeline[0], clip('A', 0, 25, 0, 100));
  assert.deepEqual(result.timeline[1], clip('B', 25, 30, 5, 80));
  assert.equal(result.after.totalLength, 90);
  assert.deepEqual(result.after.gapFrames, [0, 15]);
  assert.equal(result.invariant.ok, true);
});

test('롤은 총 길이를 바꾸지 않는다', () => {
  const before = twoClipTrack();
  const result = applyOperation(before, { type: 'roll', clipId: 'A', delta: 4 }, { minDuration: 5 });
  assert.equal(result.before.totalLength, result.after.totalLength);
  assert.equal(result.invariant.actualTotalLengthDelta, 0);
  assert.equal(result.invariant.expectedTotalLengthDelta, 0);
});

test('롤은 빈틈이 있으면 인접 클립 없음으로 차단한다', () => {
  const before = [clip('A', 0, 20), clip('B', 30, 20)];
  const result = applyOperation(before, { type: 'roll', clipId: 'A', delta: 5 }, { minDuration: 5 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reasonCode, '인접클립없음');
  assert.match(result.reason, /10프레임 빈틈/);
  assert.deepEqual(result.timeline, before);
});

test('롤은 마지막 클립이면 인접 클립 없음으로 차단한다', () => {
  const before = [clip('A', 0, 20), clip('B', 20, 20)];
  const result = applyOperation(before, { type: 'roll', clipId: 'B', delta: 5 }, { minDuration: 5 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reasonCode, '인접클립없음');
  assert.match(result.reason, /인접 클립이 없습니다/);
});

test('롤은 대상 클립 최소 길이 위반 시 차단한다', () => {
  const before = [clip('A', 0, 12), clip('B', 12, 30)];
  const result = applyOperation(before, { type: 'roll', clipId: 'A', delta: -5 }, { minDuration: 10 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reasonCode, '최소길이위반');
  assert.match(result.reason, /'A' 7프레임/);
});

test('롤은 인접 클립 최소 길이 위반 시 차단한다', () => {
  const before = [clip('A', 0, 30), clip('B', 30, 12)];
  const result = applyOperation(before, { type: 'roll', clipId: 'A', delta: 5 }, { minDuration: 10 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reasonCode, '최소길이위반');
  assert.match(result.reason, /'B' 7프레임/);
});

test('롤은 대상 소스 범위 초과 시 차단한다', () => {
  const before = [clip('A', 0, 30, 80, 110), clip('B', 30, 20, 10, 80)];
  const result = applyOperation(before, { type: 'roll', clipId: 'A', delta: 5 }, { minDuration: 5 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reasonCode, '소스범위초과');
  assert.match(result.reason, /대상 'A'/);
});

test('롤은 인접 클립 소스 시작이 음수가 되면 차단한다', () => {
  const before = [clip('A', 0, 30, 0, 100), clip('B', 30, 20, 3, 50)];
  const result = applyOperation(before, { type: 'roll', clipId: 'A', delta: -5 }, { minDuration: 5 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reasonCode, '소스범위초과');
  assert.match(result.reason, /인접 'B'/);
  assert.match(result.reason, /-2\.\./);
});

test('롤 델타 0은 적용된 변경없음으로 처리된다', () => {
  const before = twoClipTrack();
  const result = applyOperation(before, { type: 'roll', clipId: 'A', delta: 0 });
  assert.equal(result.applied, true);
  assert.equal(result.reasonCode, '변경없음');
  assert.deepEqual(result.timeline, before);
});

test('슬립 양수 이동은 타임라인 위치를 고정하고 소스 시작을 이동한다', () => {
  const before = twoClipTrack();
  const result = applyOperation(before, { type: 'slip', clipId: 'A', delta: 15 }, { minDuration: 5 });
  assert.equal(result.applied, true);
  assert.equal(result.reasonCode, '적용');
  assert.deepEqual(result.timeline[0], clip('A', 0, 20, 25, 80));
  assert.deepEqual(result.timeline[1], before[1]);
  assert.equal(result.after.totalLength, result.before.totalLength);
  assert.deepEqual(result.after.gapFrames, [0]);
  assert.equal(result.invariant.ok, true);
});

test('슬립 음수 이동은 소스 시작을 앞으로 이동한다', () => {
  const before = twoClipTrack();
  const result = applyOperation(before, { type: 'slip', clipId: 'A', delta: -10 }, { minDuration: 5 });
  assert.equal(result.applied, true);
  assert.deepEqual(result.timeline[0], clip('A', 0, 20, 0, 80));
  assert.equal(result.after.totalLength, result.before.totalLength);
  assert.equal(result.invariant.ok, true);
});

test('슬립은 소스 시작이 음수가 되면 차단한다', () => {
  const before = [clip('A', 0, 20, 5, 80), clip('B', 20, 20, 0, 60)];
  const result = applyOperation(before, { type: 'slip', clipId: 'A', delta: -10 }, { minDuration: 5 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reasonCode, '소스범위초과');
  assert.match(result.reason, /-5\.\.15/);
  assert.deepEqual(result.timeline, before);
});

test('슬립은 소스 끝이 소스 길이를 넘으면 차단한다', () => {
  const before = [clip('A', 0, 20, 60, 80), clip('B', 20, 20, 0, 60)];
  const result = applyOperation(before, { type: 'slip', clipId: 'A', delta: 5 }, { minDuration: 5 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reasonCode, '소스범위초과');
  assert.match(result.reason, /65\.\.85/);
  assert.deepEqual(result.timeline, before);
});

test('슬립 델타 0은 적용된 변경없음으로 처리된다', () => {
  const before = twoClipTrack();
  const result = applyOperation(before, { type: 'slip', clipId: 'A', delta: 0 });
  assert.equal(result.applied, true);
  assert.equal(result.reasonCode, '변경없음');
  assert.deepEqual(result.timeline, before);
});

test('존재하지 않는 클립은 클립없음으로 차단한다', () => {
  const before = twoClipTrack();
  const result = applyOperation(before, { type: 'slip', clipId: 'Z', delta: 5 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reasonCode, '클립없음');
  assert.match(result.reason, /'Z'/);
  assert.deepEqual(result.timeline, before);
});

test('알 수 없는 연산 종류는 알수없는연산으로 차단한다', () => {
  const before = twoClipTrack();
  const result = applyOperation(before, { type: 'extend', clipId: 'A', delta: 5 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reasonCode, '알수없는연산');
  assert.match(result.reason, /extend/);
});

test('정수가 아닌 델타는 델타오류로 차단한다', () => {
  const before = twoClipTrack();
  for (const delta of [1.5, '5', NaN, Infinity, undefined]) {
    const result = applyOperation(before, { type: 'slip', clipId: 'A', delta });
    assert.equal(result.status, 'blocked');
    assert.equal(result.reasonCode, '델타오류');
  }
});

test('null 연산은 알수없는연산으로 차단한다', () => {
  const before = twoClipTrack();
  const result = applyOperation(before, null);
  assert.equal(result.status, 'blocked');
  assert.equal(result.reasonCode, '알수없는연산');
});

test('applyOperation은 입력 타임라인과 클립을 변경하지 않는다', () => {
  const before = twoClipTrack();
  const snapshot = structuredClone(before);
  const result = applyOperation(before, { type: 'ripple', clipId: 'A', delta: 5 }, { minDuration: 5 });
  assert.equal(result.applied, true);
  assert.deepEqual(before, snapshot);
  assert.notEqual(result.timeline, before);
  assert.notEqual(result.timeline[0], before[0]);
});

test('applyOperations는 차단된 연산에서 상태를 유지하고 다음 연산을 계속한다', () => {
  const before = [
    clip('A', 0, 30, 0, 100),
    clip('B', 30, 20, 10, 70),
    clip('C', 60, 20, 0, 50),
  ];
  const result = applyOperations(
    before,
    [
      { type: 'ripple', clipId: 'A', delta: 5 },
      { type: 'roll', clipId: 'A', delta: -3 },
      { type: 'slip', clipId: 'B', delta: 5 },
      { type: 'ripple', clipId: 'A', delta: -30 },
      { type: 'ripple', clipId: 'C', delta: 5 },
    ],
    { minDuration: 5 },
  );

  assert.equal(result.results.length, 5);
  assert.deepEqual(result.results.map((item) => item.status), [
    'applied',
    'applied',
    'applied',
    'blocked',
    'applied',
  ]);
  assert.equal(result.results[3].reasonCode, '최소길이위반');
  assert.equal(result.summary.totalOperations, 5);
  assert.equal(result.summary.appliedCount, 4);
  assert.equal(result.summary.blockedCount, 1);
  assert.equal(result.summary.invariantOk, true);
  assert.equal(result.initial.totalLength, 80);
  assert.equal(result.final.totalLength, 90);
  assert.deepEqual(result.final.gapFrames, [0, 10]);
  assert.equal(result.results[0].index, 0);
  assert.equal(result.results[4].index, 4);
  assert.equal(result.results[3].before.totalLength, 85);
  assert.equal(result.results[3].after.totalLength, 85);
});

test('applyOperations는 연산 목록이 배열이 아니면 TypeError를 던진다', () => {
  assert.throws(() => applyOperations(twoClipTrack(), null), TypeError);
  assert.throws(() => applyOperations(twoClipTrack(), {}), TypeError);
});

test('applyOperations는 사유 코드별 횟수를 집계한다', () => {
  const before = [clip('A', 0, 20, 10, 80)];
  const result = applyOperations(before, [
    { type: 'slip', clipId: 'A', delta: 5 },
    { type: 'slip', clipId: 'Z', delta: 5 },
    { type: 'slip', clipId: 'A', delta: 0 },
  ]);
  assert.equal(result.summary.appliedCount, 2);
  assert.equal(result.summary.blockedCount, 1);
  assert.deepEqual(result.summary.byReasonCode, {
    적용: 1,
    클립없음: 1,
    변경없음: 1,
  });
});
