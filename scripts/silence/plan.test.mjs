import test from 'node:test';
import assert from 'node:assert/strict';
import { planCut } from './index.mjs';

function policy(overrides = {}) {
  return {
    minSilence: 0.5,
    paddingBefore: 0.1,
    paddingAfter: 0.1,
    minRemaining: 0.5,
    maxCutRatio: 0.5,
    ...overrides,
  };
}

function approx(actual, expected, epsilon = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

test('정상 입력에서 컷·유지 구간·합계를 계산한다', () => {
  const plan = planCut({
    duration: 20,
    policy: policy({ minRemaining: 0.5, maxCutRatio: 0.5 }),
    silences: [
      { start: 2, end: 4, db: -40 },
      { start: 10, end: 12, db: -38 },
    ],
  });
  assert.equal(plan.cuts.length, 2);
  assert.equal(plan.skipped.length, 0);
  approx(plan.totals.removedDuration, 3.6);
  approx(plan.totals.keptDuration, 16.4);
  approx(plan.totals.savedRatio, 0.18);
  assert.equal(plan.totals.cutCount, 2);
  assert.equal(plan.totals.keepCount, 3);
  assert.equal(plan.validation.errors.length, 0);
  assert.equal(plan.validation.warnings.length, 0);
});

test('앞뒤 여백을 적용해 실제 제거 구간을 계산한다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ paddingBefore: 0.25, paddingAfter: 0.35, minRemaining: 0.5 }),
    silences: [{ start: 2, end: 5, db: -40 }],
  });
  assert.equal(plan.cuts.length, 1);
  const cut = plan.cuts[0];
  approx(cut.removedStart, 2.25);
  approx(cut.removedEnd, 4.65);
  approx(cut.removedDuration, 2.4);
});

test('유지 구간은 원본을 빈틈없이 덮고 편집 타임라인에서 연속이다', () => {
  const plan = planCut({
    duration: 20,
    policy: policy({ minRemaining: 0.5 }),
    silences: [
      { start: 2, end: 4, db: -40 },
      { start: 10, end: 12, db: -38 },
    ],
  });
  assert.equal(plan.keepSegments.length, 3);
  approx(plan.keepSegments[0].start, 0);
  approx(plan.keepSegments[plan.keepSegments.length - 1].end, 20);
  for (let i = 1; i < plan.keepSegments.length; i += 1) {
    approx(plan.keepSegments[i - 1].editedEnd, plan.keepSegments[i].editedStart);
  }
  const kept = plan.keepSegments.reduce((sum, segment) => sum + segment.duration, 0);
  approx(kept, plan.totals.keptDuration);
  approx(plan.keepSegments[plan.keepSegments.length - 1].editedEnd, plan.totals.keptDuration);
});

test('컷 지점은 제거 시작/끝에서 같은 편집 시각을 가리킨다', () => {
  const plan = planCut({
    duration: 20,
    policy: policy(),
    silences: [{ start: 2, end: 4, db: -40 }],
  });
  assert.equal(plan.cutPoints.length, 2);
  const [outPoint, inPoint] = plan.cutPoints;
  assert.equal(outPoint.kind, 'cut-out');
  assert.equal(inPoint.kind, 'cut-in');
  approx(outPoint.sourceTime, 2.1);
  approx(inPoint.sourceTime, 3.9);
  approx(outPoint.editedTime, 2.1);
  approx(inPoint.editedTime, 2.1);
});

test('편집 후 컷 시각은 누적 제거 시간을 반영한다', () => {
  const plan = planCut({
    duration: 30,
    policy: policy(),
    silences: [
      { start: 2, end: 4, db: -40 },
      { start: 10, end: 12, db: -38 },
    ],
  });
  const [first, second] = plan.cuts;
  approx(first.editedStart, 2.1);
  approx(second.editedStart, 10.1 - 1.8);
  approx(second.editedEnd, second.editedStart);
});

test('겹치는 무음은 경고와 함께 하나로 병합된다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ paddingBefore: 0, paddingAfter: 0 }),
    silences: [
      { start: 1, end: 3, db: -40 },
      { start: 2, end: 4, db: -50 },
    ],
  });
  assert.equal(plan.cuts.length, 1);
  approx(plan.cuts[0].silenceStart, 1);
  approx(plan.cuts[0].silenceEnd, 4);
  approx(plan.cuts[0].db, -45);
  assert.deepEqual(plan.cuts[0].sourceIndices, [0, 1]);
  assert.equal(plan.validation.warnings.filter((w) => w.code === 'overlap').length, 1);
});

test('맞닿은 무음은 경고 없이 병합된다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ paddingBefore: 0, paddingAfter: 0 }),
    silences: [
      { start: 1, end: 2, db: -40 },
      { start: 2, end: 3, db: -40 },
    ],
  });
  assert.equal(plan.cuts.length, 1);
  approx(plan.cuts[0].removedStart, 1);
  approx(plan.cuts[0].removedEnd, 3);
  assert.equal(plan.validation.warnings.filter((w) => w.code === 'overlap').length, 0);
});

test('너무 짧은 무음은 too_short 사유로 건너뛴다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ minSilence: 0.8 }),
    silences: [
      { start: 2, end: 2.5, db: -40 },
      { start: 5, end: 7, db: -40 },
    ],
  });
  assert.equal(plan.cuts.length, 1);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].reason, 'too_short');
  assert.equal(plan.skipped[0].message.includes('짧습니다'), true);
  assert.ok(plan.validation.warnings.some((w) => w.code === 'too_short'));
});

test('여백으로 사라지는 컷은 vanished_after_padding 사유로 건너뛴다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ minSilence: 0.5, paddingBefore: 0.3, paddingAfter: 0.3 }),
    silences: [{ start: 2, end: 2.6, db: -40 }],
  });
  assert.equal(plan.cuts.length, 0);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].reason, 'vanished_after_padding');
  approx(plan.totals.removedDuration, 0);
});

test('컷 앞 유지 구간이 너무 짧으면 residual_too_short로 건너뛴다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ paddingBefore: 0, paddingAfter: 0, minRemaining: 1 }),
    silences: [{ start: 0.5, end: 2, db: -40 }],
  });
  assert.equal(plan.cuts.length, 0);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].reason, 'residual_too_short');
});

test('연속된 컷 사이 유지 구간이 너무 짧으면 뒤 컷을 건너뛴다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ paddingBefore: 0, paddingAfter: 0, minRemaining: 1 }),
    silences: [
      { start: 1, end: 2, db: -40 },
      { start: 2.5, end: 3.5, db: -40 },
      { start: 6, end: 7, db: -40 },
    ],
  });
  assert.equal(plan.cuts.length, 2);
  approx(plan.cuts[0].removedStart, 1);
  approx(plan.cuts[1].removedStart, 6);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].reason, 'residual_too_short');
  approx(plan.skipped[0].start, 2.5);
});

test('마지막 컷 뒤 유지 구간이 너무 짧으면 마지막 컷을 취소한다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ paddingBefore: 0, paddingAfter: 0, minRemaining: 1 }),
    silences: [
      { start: 1, end: 2, db: -40 },
      { start: 8.5, end: 9.5, db: -40 },
    ],
  });
  assert.equal(plan.cuts.length, 1);
  approx(plan.cuts[0].removedStart, 1);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].reason, 'residual_too_short');
  assert.ok(plan.skipped[0].message.includes('마지막 컷'));
  approx(plan.totals.removedDuration, 1);
});

test('최대 컷 비율을 넘는 컷은 max_cut_ratio_exceeded로 건너뛴다', () => {
  const plan = planCut({
    duration: 20,
    policy: policy({
      paddingBefore: 0.1,
      paddingAfter: 0.1,
      minRemaining: 0.5,
      maxCutRatio: 0.2,
    }),
    silences: [
      { start: 1, end: 2.8, db: -35 },
      { start: 4, end: 5.8, db: -37 },
      { start: 7, end: 8.8, db: -36 },
    ],
  });
  assert.equal(plan.cuts.length, 2);
  approx(plan.totals.removedDuration, 3.2);
  approx(plan.totals.savedRatio, 0.16);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].reason, 'max_cut_ratio_exceeded');
});

test('비율 예산이 남으면 뒤의 작은 컷은 수락된다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({
      paddingBefore: 0,
      paddingAfter: 0,
      minRemaining: 0.5,
      maxCutRatio: 0.3,
    }),
    silences: [
      { start: 1, end: 3, db: -40 },
      { start: 4, end: 6, db: -40 },
      { start: 7, end: 7.8, db: -40 },
    ],
  });
  assert.equal(plan.cuts.length, 2);
  approx(plan.totals.removedDuration, 2.8);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].reason, 'max_cut_ratio_exceeded');
  approx(plan.skipped[0].start, 4);
});

test('정확히 최대 컷 비율과 같은 제거는 수락된다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({
      paddingBefore: 0,
      paddingAfter: 0,
      minRemaining: 0.5,
      maxCutRatio: 0.2,
    }),
    silences: [{ start: 1, end: 3, db: -40 }],
  });
  assert.equal(plan.cuts.length, 1);
  approx(plan.totals.savedRatio, 0.2);
  assert.equal(plan.skipped.length, 0);
});

test('최대 컷 비율이 0이면 모든 컷을 비율 초과로 건너뛴다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ paddingBefore: 0, paddingAfter: 0, maxCutRatio: 0 }),
    silences: [{ start: 2, end: 4, db: -40 }],
  });
  assert.equal(plan.cuts.length, 0);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].reason, 'max_cut_ratio_exceeded');
});

test('무음이 없으면 전체가 하나의 유지 구간이다', () => {
  const plan = planCut({ duration: 12, policy: policy(), silences: [] });
  assert.equal(plan.cuts.length, 0);
  assert.equal(plan.keepSegments.length, 1);
  approx(plan.keepSegments[0].start, 0);
  approx(plan.keepSegments[0].end, 12);
  approx(plan.totals.keptDuration, 12);
  assert.equal(plan.totals.savedRatio, 0);
  assert.equal(plan.cutPoints.length, 0);
});

test('minRemaining이 0이고 시작 지점 컷이면 0길이 유지 구간을 만들지 않는다', () => {
  const plan = planCut({
    duration: 5,
    policy: policy({
      paddingBefore: 0,
      paddingAfter: 0,
      minRemaining: 0,
      maxCutRatio: 1,
    }),
    silences: [{ start: 0, end: 2, db: -40 }],
  });
  assert.equal(plan.cuts.length, 1);
  assert.equal(plan.keepSegments.length, 1);
  approx(plan.keepSegments[0].start, 2);
  approx(plan.keepSegments[0].editedStart, 0);
});

test('컷 ID는 시간순으로 연속 부여된다', () => {
  const plan = planCut({
    duration: 20,
    policy: policy(),
    silences: [
      { start: 10, end: 12, db: -40 },
      { start: 2, end: 4, db: -40 },
    ],
  });
  assert.deepEqual(
    plan.cuts.map((cut) => cut.id),
    ['cut-1', 'cut-2'],
  );
  assert.ok(plan.cuts[0].removedStart < plan.cuts[1].removedStart);
});

test('오류 구간은 validation.errors에 남고 나머지로 계획을 만든다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy(),
    silences: [
      { start: 5, end: 2, db: -40 },
      { start: 2, end: 4, db: -40 },
      { start: 9, end: 12, db: -40 },
    ],
  });
  assert.equal(plan.validation.errors.length, 2);
  assert.equal(plan.totals.errorCount, 2);
  assert.equal(plan.cuts.length, 1);
  approx(plan.cuts[0].removedStart, 2.1);
});

test('건너뜀 항목에는 원본 인덱스와 사유 메시지가 들어간다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ minSilence: 1 }),
    silences: [{ start: 2, end: 2.4, db: -33 }],
  });
  assert.equal(plan.skipped.length, 1);
  const skipped = plan.skipped[0];
  assert.deepEqual(skipped.sourceIndices, [0]);
  assert.equal(skipped.start, 2);
  assert.equal(skipped.end, 2.4);
  assert.equal(skipped.db, -33);
  assert.equal(typeof skipped.message, 'string');
  assert.ok(skipped.message.length > 0);
});

test('입력 객체를 변경하지 않는다', () => {
  const input = {
    name: '불변성',
    duration: 10,
    policy: policy(),
    silences: [
      { start: 4, end: 6, db: -40 },
      { start: 1, end: 3, db: -38 },
    ],
  };
  const snapshot = structuredClone(input);
  planCut(input);
  assert.deepEqual(input, snapshot);
});

test('정책을 생략하면 기본 정책으로 계산한다', () => {
  const plan = planCut({
    duration: 10,
    silences: [{ start: 2, end: 4, db: -40 }],
  });
  assert.equal(plan.policy.minSilence, 0.5);
  assert.equal(plan.policy.paddingBefore, 0.1);
  assert.equal(plan.policy.paddingAfter, 0.1);
  assert.equal(plan.policy.minRemaining, 0.5);
  assert.equal(plan.policy.maxCutRatio, 0.5);
});

test('이름이 있으면 계획에 보존된다', () => {
  const plan = planCut({
    name: '샘플 A',
    duration: 10,
    policy: policy(),
    silences: [],
  });
  assert.equal(plan.name, '샘플 A');
  assert.equal(plan.version, 1);
});

test('경고 수는 검증 경고·병합 경고·건너뜀 경고를 모두 합산한다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ minSilence: 0.5 }),
    silences: [
      { start: 2, end: 3, db: -40 },
      { start: 2.5, end: 3.5, db: -40 },
      { start: 5, end: 5.2, db: -40 },
      { start: 7, end: 7, db: -40 },
    ],
  });
  assert.equal(plan.validation.warnings.filter((w) => w.code === 'overlap').length, 1);
  assert.equal(plan.validation.warnings.filter((w) => w.code === 'too_short').length, 1);
  assert.equal(plan.validation.warnings.filter((w) => w.code === 'zero_length').length, 1);
  assert.equal(plan.totals.warningCount, plan.validation.warnings.length);
});
