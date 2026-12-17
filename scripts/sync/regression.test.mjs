import test from 'node:test';
import assert from 'node:assert/strict';

import {
  median,
  fitWeightedLine,
  theilSenLine,
  predictOffset,
  residualAt,
  fitRobustLine,
} from './index.mjs';

function pointsFromOffsets(offsets, confidence = 0.9) {
  return offsets.map((offset, index) => ({
    videoSec: index * 10,
    audioSec: index * 10 + offset,
    confidence: typeof confidence === 'function' ? confidence(index) : confidence,
  }));
}

test('median: 홀수/짝수/빈 배열 처리', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.ok(Number.isNaN(median([])));
});

test('fitWeightedLine: 정확한 직선의 기울기와 절편을 복원한다', () => {
  const samples = [0, 1, 2, 3, 4].map((i) => ({ t: i * 10, y: 0.1 + 0.002 * i * 10, weight: 1 }));
  const fit = fitWeightedLine(samples);
  assert.equal(fit.degenerate, false);
  assert.ok(Math.abs(fit.slope - 0.002) < 1e-12);
  assert.ok(Math.abs(fit.intercept - 0.1) < 1e-12);
  assert.equal(fit.weightSum, 5);
});

test('fitWeightedLine: 신뢰도 가중치가 적합을 높은 가중치 쪽으로 당긴다', () => {
  const unweighted = fitWeightedLine([
    { t: 0, y: 0, weight: 1 },
    { t: 10, y: 0.02, weight: 1 },
    { t: 20, y: 0.01, weight: 1 },
  ]);
  const weighted = fitWeightedLine([
    { t: 0, y: 0, weight: 1 },
    { t: 10, y: 0.02, weight: 1 },
    { t: 20, y: 0.01, weight: 50 },
  ]);
  assert.ok(weighted.slope < unweighted.slope);
  assert.ok(Math.abs(unweighted.slope - 0.0005) < 1e-12);
});

test('fitWeightedLine: 두 점을 정확히 통과한다', () => {
  const fit = fitWeightedLine([
    { t: 0, y: 0.05, weight: 0.2 },
    { t: 100, y: 0.15, weight: 0.9 },
  ]);
  assert.ok(Math.abs(fit.slope - 0.001) < 1e-12);
  assert.ok(Math.abs(fit.intercept - 0.05) < 1e-12);
});

test('fitWeightedLine: 모든 시각이 같으면 degenerate로 표시한다', () => {
  const fit = fitWeightedLine([
    { t: 5, y: 0.1, weight: 1 },
    { t: 5, y: 0.3, weight: 3 },
  ]);
  assert.equal(fit.degenerate, true);
  assert.equal(fit.slope, 0);
  assert.ok(Math.abs(fit.intercept - 0.25) < 1e-12);
});

test('fitWeightedLine: 빈 입력은 degenerate를 반환한다', () => {
  const fit = fitWeightedLine([]);
  assert.equal(fit.degenerate, true);
  assert.equal(fit.weightSum, 0);
});

test('theilSenLine: 단일 아웃라이어에도 기울기가 오염되지 않는다', () => {
  const samples = [
    { t: 0, y: 0 },
    { t: 10, y: 0.01 },
    { t: 20, y: 0.82 },
    { t: 30, y: 0.03 },
    { t: 40, y: 0.04 },
  ];
  const fit = theilSenLine(samples);
  assert.ok(Math.abs(fit.slope - 0.001) < 1e-9);
  assert.ok(Math.abs(fit.intercept) < 1e-9);
});

test('predictOffset/residualAt: 선형 모델 예측과 잔차를 계산한다', () => {
  const fit = { slope: 0.002, intercept: 0.1 };
  assert.ok(Math.abs(predictOffset(fit, 50) - 0.2) < 1e-12);
  assert.ok(Math.abs(residualAt(fit, 50, 0.23) - 0.03) < 1e-12);
});

test('fitRobustLine: 명확한 아웃라이어를 검출하고 목록에 넣는다', () => {
  const points = pointsFromOffsets([0.1, 0.101, 0.099, 0.9, 0.102, 0.1]);
  const robust = fitRobustLine(points);
  assert.deepEqual(robust.outlierIndices, [3]);
  assert.equal(robust.inlierIndices.length, 5);
});

test('fitRobustLine: 아웃라이어를 제외한 기울기를 추정한다', () => {
  const points = pointsFromOffsets([0.05, 0.07, 0.09, 0.5, 0.13, 0.15]);
  // 실제 기울기 0.002, 3번째 점만 +0.33s 오염
  const robust = fitRobustLine(points);
  assert.ok(robust.outlierIndices.includes(3));
  assert.ok(Math.abs(robust.fit.slope - 0.002) < 0.0005);
});

test('fitRobustLine: 깨끗한 상수 오프셋 데이터에는 아웃라이어가 없다', () => {
  const points = pointsFromOffsets([0.12, 0.121, 0.119, 0.12, 0.121, 0.119, 0.12]);
  const robust = fitRobustLine(points);
  assert.deepEqual(robust.outlierIndices, []);
  assert.ok(Math.abs(robust.fit.intercept - 0.12) < 0.001);
  assert.ok(Math.abs(robust.fit.slope) < 1e-5);
});

test('fitRobustLine: 깨끗한 일정 드리프트 데이터에는 아웃라이어가 없다', () => {
  const points = Array.from({ length: 9 }, (_, i) => {
    const t = i * 20;
    const offset = 0.05 + 0.0003 * t + (i % 2 ? 0.0004 : -0.0004);
    return { videoSec: t, audioSec: t + offset, confidence: 0.9 };
  });
  const robust = fitRobustLine(points);
  assert.deepEqual(robust.outlierIndices, []);
  assert.ok(Math.abs(robust.fit.slope - 0.0003) < 2e-5);
});

test('fitRobustLine: 두 점만 있으면 아웃라이어 없이 적합한다', () => {
  const points = [
    { videoSec: 0, audioSec: 0.05, confidence: 0.8 },
    { videoSec: 10, audioSec: 10.07, confidence: 0.8 },
  ];
  const robust = fitRobustLine(points);
  assert.deepEqual(robust.outlierIndices, []);
  assert.ok(Math.abs(robust.fit.slope - 0.002) < 1e-12);
});

test('fitRobustLine: 신뢰도 0인 포인트도 최소 가중치로 적합에 참여한다', () => {
  const points = [
    { videoSec: 0, audioSec: 0.1, confidence: 1 },
    { videoSec: 10, audioSec: 10.1, confidence: 1 },
    { videoSec: 20, audioSec: 20.1, confidence: 0 },
  ];
  const robust = fitRobustLine(points);
  assert.equal(robust.inlierIndices.length, 3);
  assert.ok(Math.abs(robust.fit.intercept - 0.1) < 1e-6);
});
