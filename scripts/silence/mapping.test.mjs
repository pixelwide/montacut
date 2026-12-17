import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMapper,
  editedToSource,
  planCut,
  sourceToEdited,
} from './index.mjs';

function makePlan() {
  return planCut({
    duration: 20,
    policy: {
      minSilence: 0.5,
      paddingBefore: 0.1,
      paddingAfter: 0.1,
      minRemaining: 0.5,
      maxCutRatio: 0.5,
    },
    silences: [
      { start: 2, end: 4, db: -40 },
      { start: 10, end: 12, db: -38 },
    ],
  });
}

function approx(actual, expected, epsilon = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

test('첫 컷 이전 원본 시각은 그대로 유지된다', () => {
  const plan = makePlan();
  approx(sourceToEdited(plan, 0), 0);
  approx(sourceToEdited(plan, 1.25), 1.25);
  approx(sourceToEdited(plan, 2.1), 2.1);
});

test('유지 구간 내부는 제거 누적분만큼 앞당겨진다', () => {
  const plan = makePlan();
  approx(sourceToEdited(plan, 5), 5 - 1.8);
  approx(sourceToEdited(plan, 10.1), 10.1 - 1.8);
});

test('제거 시작 시각은 컷 지점으로 매핑된다', () => {
  const plan = makePlan();
  approx(sourceToEdited(plan, 2.1), 2.1);
});

test('제거 구간 내부는 컷 지점으로 축약된다', () => {
  const plan = makePlan();
  approx(sourceToEdited(plan, 3), 2.1);
  approx(sourceToEdited(plan, 3.9), 2.1);
});

test('제거 끝 시각은 다음 유지 구간의 편집 시작점으로 매핑된다', () => {
  const plan = makePlan();
  approx(sourceToEdited(plan, 3.9), 2.1);
  approx(sourceToEdited(plan, 11.9), 10.1 - 1.8);
});

test('원본 끝 시각은 편집 후 전체 길이로 매핑된다', () => {
  const plan = makePlan();
  approx(sourceToEdited(plan, 20), plan.totals.keptDuration);
  approx(plan.totals.keptDuration, 20 - 3.6);
});

test('편집 시각 0은 원본 시각 0으로 매핑된다', () => {
  const plan = makePlan();
  approx(editedToSource(plan, 0), 0);
});

test('유지 구간 내부의 편집 시각은 원본 시각으로 되돌아간다', () => {
  const plan = makePlan();
  approx(editedToSource(plan, 1.25), 1.25);
  approx(editedToSource(plan, 5 - 1.8), 5);
  approx(editedToSource(plan, 10.1 - 1.8), 10.1);
});

test('편집 타임라인 컷 경계는 앞쪽 유지 구간의 끝으로 매핑된다', () => {
  const plan = makePlan();
  approx(editedToSource(plan, 2.1), 2.1);
  approx(editedToSource(plan, 10.1 - 1.8), 10.1);
});

test('편집 끝 시각은 원본 끝 시각으로 매핑된다', () => {
  const plan = makePlan();
  approx(editedToSource(plan, plan.totals.keptDuration), 20);
});

test('유지 구간 표본에서 왕복 매핑이 항등이다', () => {
  const plan = makePlan();
  const samples = [0, 0.5, 1.5, 2.05, 3.95, 4.5, 8.3, 10.05, 11.95, 15.7, 19.99];
  for (const sourceTime of samples) {
    const edited = sourceToEdited(plan, sourceTime);
    const back = editedToSource(plan, edited);
    if (sourceTime >= 2.1 - 1e-9 && sourceTime <= 3.9 + 1e-9) {
      approx(back, 2.1);
    } else if (sourceTime >= 10.1 - 1e-9 && sourceTime <= 11.9 + 1e-9) {
      approx(back, 10.1 - 1.8);
    } else {
      approx(back, sourceTime);
    }
  }
});

test('원본 시각 범위를 벗어나면 RangeError', () => {
  const plan = makePlan();
  assert.throws(() => sourceToEdited(plan, -0.1), RangeError);
  assert.throws(() => sourceToEdited(plan, 20.1), RangeError);
});

test('편집 시각 범위를 벗어나면 RangeError', () => {
  const plan = makePlan();
  assert.throws(() => editedToSource(plan, -0.1), RangeError);
  assert.throws(() => editedToSource(plan, plan.totals.keptDuration + 0.1), RangeError);
});

test('유한하지 않은 시각은 TypeError', () => {
  const plan = makePlan();
  assert.throws(() => sourceToEdited(plan, Number.NaN), TypeError);
  assert.throws(() => editedToSource(plan, Infinity), TypeError);
});

test('createMapper는 계획에 묶인 매핑 함수를 돌려준다', () => {
  const plan = makePlan();
  const mapper = createMapper(plan);
  approx(mapper.sourceToEdited(5), 3.2);
  approx(mapper.editedToSource(3.2), 5);
});

test('잘못된 계획 객체는 TypeError', () => {
  assert.throws(() => sourceToEdited({}, 1), TypeError);
  assert.throws(() => editedToSource(null, 1), TypeError);
  assert.throws(() => createMapper({ keepSegments: [] }), TypeError);
});

test('컷이 없는 계획은 항등 매핑이다', () => {
  const plan = planCut({
    duration: 8,
    policy: {
      minSilence: 0.5,
      paddingBefore: 0.1,
      paddingAfter: 0.1,
      minRemaining: 0.5,
      maxCutRatio: 0.5,
    },
    silences: [],
  });
  approx(sourceToEdited(plan, 3.3), 3.3);
  approx(editedToSource(plan, 3.3), 3.3);
  approx(sourceToEdited(plan, 8), 8);
});
