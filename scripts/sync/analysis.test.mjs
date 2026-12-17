import test from 'node:test';
import assert from 'node:assert/strict';

import { analyzeSyncPlan, DEFAULT_POLICY } from './index.mjs';

function makeInput({ clipLengthSec = 60, policy = {}, points }) {
  return {
    clipLengthSec,
    policy: { ...DEFAULT_POLICY, ...policy },
    points,
  };
}

function offsetsToPoints(offsets, confidence = 0.9) {
  return offsets.map((offset, index) => ({
    videoSec: index * 10,
    audioSec: index * 10 + offset,
    confidence: typeof confidence === 'function' ? confidence(index) : confidence,
  }));
}

function offsetOnlyInput() {
  const offsets = [0.12, 0.121, 0.119, 0.122, 0.118, 0.12, 0.121];
  return makeInput({
    clipLengthSec: 60,
    policy: { allowedOffsetMs: 40, maxStretchPercent: 0.5, minSegmentLengthSec: 10, pitchPreserve: true },
    points: offsetsToPoints(offsets, (i) => 0.9 + (i % 3) * 0.02),
  });
}

function steadyDriftInput() {
  const points = Array.from({ length: 11 }, (_, i) => {
    const t = i * 30;
    const noise = i % 2 === 0 ? 0.0004 : -0.0004;
    const offset = 0.05 + 0.0002 * t + noise;
    return { videoSec: t, audioSec: t + offset, confidence: 0.92 };
  });
  return makeInput({
    clipLengthSec: 300,
    policy: { allowedOffsetMs: 30, maxStretchPercent: 0.5, minSegmentLengthSec: 30, pitchPreserve: true },
    points,
  });
}

function nonlinearSegmentedInput() {
  const points = Array.from({ length: 13 }, (_, i) => {
    const t = i * 10;
    let offset;
    if (t <= 60) offset = 0.002 * t;
    else offset = 0.12 - 0.002 * (t - 60);
    if (i === 7) offset += 0.8;
    const noise = ((i % 3) - 1) * 0.0003;
    return {
      videoSec: t,
      audioSec: t + offset + noise,
      confidence: i === 7 ? 0.45 : 0.92,
    };
  });
  return makeInput({
    clipLengthSec: 120,
    policy: { allowedOffsetMs: 25, maxStretchPercent: 0.3, minSegmentLengthSec: 30, pitchPreserve: true },
    points,
  });
}

function infeasibleInput() {
  const points = Array.from({ length: 13 }, (_, i) => {
    const t = i * 10;
    const offset = 0.02 + 0.006 * t + (i % 2 ? 0.0004 : -0.0004);
    return { videoSec: t, audioSec: t + offset, confidence: 0.93 };
  });
  return makeInput({
    clipLengthSec: 120,
    policy: { allowedOffsetMs: 10, maxStretchPercent: 0.5, minSegmentLengthSec: 60, pitchPreserve: true },
    points,
  });
}

test('analyzeSyncPlan: 정상 오프셋만 있으면 offset-only로 통과한다', () => {
  const result = analyzeSyncPlan(offsetOnlyInput());
  assert.equal(result.status, 'pass');
  assert.equal(result.mode, 'offset-only');
  assert.deepEqual(result.issues, []);
  assert.equal(result.segments.length, 1);
  assert.equal(result.segments[0].correction, 'offset-only');
  assert.equal(result.segments[0].stretchRatio, 1);
  assert.equal(result.segments[0].stretchPercent, 0);
  assert.ok(result.segments[0].expectedResidualOffsetMs <= 40);
  assert.equal(result.analysis.offsetOnlySufficient, true);
});

test('analyzeSyncPlan: 큰 상수 오프셋도 offset-only로 보정한다', () => {
  const points = offsetsToPoints([0.8, 0.801, 0.799, 0.8, 0.801, 0.799]);
  const input = makeInput({
    clipLengthSec: 50,
    policy: { allowedOffsetMs: 50, maxStretchPercent: 0.5, minSegmentLengthSec: 10, pitchPreserve: true },
    points,
  });
  const result = analyzeSyncPlan(input);
  assert.equal(result.status, 'pass');
  assert.equal(result.mode, 'offset-only');
  assert.ok(Math.abs(result.analysis.initialOffsetMs - 800) < 1);
  assert.ok(result.segments[0].startOffsetMs > 790);
});

test('analyzeSyncPlan: 일정 드리프트는 단일 스트레치로 통과한다', () => {
  const result = analyzeSyncPlan(steadyDriftInput());
  assert.equal(result.status, 'pass');
  assert.equal(result.mode, 'stretch');
  assert.equal(result.segments.length, 1);
  assert.equal(result.segments[0].correction, 'stretch');
  assert.ok(Math.abs(result.analysis.driftPpm - 200) < 5);
  assert.ok(Math.abs(result.analysis.stretchPercent - 0.02) < 0.0005);
  assert.ok(result.segments[0].expectedResidualOffsetMs <= 30);
});

test('analyzeSyncPlan: 노이즈 없는 드리프트 ppm과 초기 오프셋을 정확히 추정한다', () => {
  const points = Array.from({ length: 11 }, (_, i) => {
    const t = i * 10;
    const offset = 0.04 + 0.0005 * t;
    return { videoSec: t, audioSec: t + offset, confidence: 1 };
  });
  const input = makeInput({
    clipLengthSec: 100,
    policy: { allowedOffsetMs: 30, maxStretchPercent: 1.0, minSegmentLengthSec: 10, pitchPreserve: true },
    points,
  });
  const result = analyzeSyncPlan(input);
  assert.equal(result.mode, 'stretch');
  assert.ok(Math.abs(result.analysis.driftPpm - 500) < 1e-4);
  assert.ok(Math.abs(result.analysis.initialOffsetMs - 40) < 1e-4);
  assert.ok(Math.abs(result.analysis.stretchRatio - 1.0005) < 1e-9);
});

test('analyzeSyncPlan: offset-only 불가·단일 스트레치 가능 플래그가 맞다', () => {
  const result = analyzeSyncPlan(steadyDriftInput());
  assert.equal(result.analysis.offsetOnlySufficient, false);
  assert.equal(result.analysis.singleStretchSufficient, true);
  assert.equal(result.analysis.segmentationRequired, false);
  assert.ok(result.analysis.offsetOnlyMaxResidualMs > 30);
});

test('analyzeSyncPlan: 비선형 드리프트와 아웃라이어는 구간 분할 경고로 분류한다', () => {
  const result = analyzeSyncPlan(nonlinearSegmentedInput());
  assert.equal(result.status, 'warning');
  assert.equal(result.mode, 'segmented');
  assert.equal(result.analysis.outlierCount, 1);
  assert.deepEqual(result.outliers.map((outlier) => outlier.index), [7]);
  const codes = result.issues.map((issue) => issue.code);
  assert.ok(codes.includes('OUTLIERS_DETECTED'));
  assert.ok(codes.includes('RESIDUAL_LIMIT_EXCEEDED'));
  assert.ok(codes.includes('SEGMENTATION_REQUIRED'));
  assert.ok(result.segments.length >= 2);
  assert.ok(result.segments.every((segment) => segment.correction === 'stretch'));
});

test('analyzeSyncPlan: 구간 분할 결과가 클립을 빈틈없이 덮는다', () => {
  const input = nonlinearSegmentedInput();
  const result = analyzeSyncPlan(input);
  assert.equal(result.segments[0].startSec, 0);
  assert.equal(result.segments[result.segments.length - 1].endSec, input.clipLengthSec);
  for (let i = 0; i < result.segments.length; i += 1) {
    const segment = result.segments[i];
    assert.ok(segment.endSec > segment.startSec);
    assert.ok(Math.abs(segment.lengthSec - (segment.endSec - segment.startSec)) < 1e-9);
    if (i > 0) {
      assert.ok(Math.abs(segment.startSec - result.segments[i - 1].endSec) < 1e-9);
    }
  }
});

test('analyzeSyncPlan: 모든 구간이 최소 구간 길이를 만족한다', () => {
  const input = nonlinearSegmentedInput();
  const result = analyzeSyncPlan(input);
  for (const segment of result.segments) {
    assert.ok(segment.lengthSec >= input.policy.minSegmentLengthSec - 1e-9);
  }
});

test('analyzeSyncPlan: 유효한 구간 분할의 스트레치와 잔여 오프셋이 정책 안에 든다', () => {
  const input = nonlinearSegmentedInput();
  const result = analyzeSyncPlan(input);
  for (const segment of result.segments) {
    assert.ok(Math.abs(segment.stretchPercent) <= input.policy.maxStretchPercent + 1e-9);
    assert.ok(segment.expectedResidualOffsetMs <= input.policy.allowedOffsetMs + 1e-9);
  }
});

test('analyzeSyncPlan: 구간별 아웃라이어 수가 전체 검출 수와 일치한다', () => {
  const input = nonlinearSegmentedInput();
  const result = analyzeSyncPlan(input);
  const segmentOutlierSum = result.segments.reduce((sum, segment) => sum + segment.outlierCount, 0);
  assert.equal(segmentOutlierSum, result.outliers.length);
});

test('analyzeSyncPlan: 스트레치 상한 초과는 구간 분할 경고로 처리한다', () => {
  const points = Array.from({ length: 9 }, (_, i) => {
    const t = i * 10;
    const offset = 0.01 + 0.006 * t;
    return { videoSec: t, audioSec: t + offset, confidence: 0.95 };
  });
  const input = makeInput({
    clipLengthSec: 80,
    policy: { allowedOffsetMs: 200, maxStretchPercent: 0.5, minSegmentLengthSec: 10, pitchPreserve: true },
    points,
  });
  const result = analyzeSyncPlan(input);
  assert.equal(result.mode, 'segmented');
  assert.equal(result.status, 'warning');
  assert.ok(result.issues.some((issue) => issue.code === 'STRETCH_LIMIT_EXCEEDED'));
  assert.ok(result.segments.length >= 2);
  assert.ok(result.segments.every((segment) => segment.correction === 'offset-only'));
  assert.ok(result.segments.every((segment) => segment.expectedResidualOffsetMs <= 200 + 1e-6));
});

test('analyzeSyncPlan: 정책을 만족하는 분할이 없으면 오류로 분류한다', () => {
  const result = analyzeSyncPlan(infeasibleInput());
  assert.equal(result.status, 'error');
  assert.equal(result.mode, 'segmented');
  assert.ok(result.issues.some((issue) => issue.severity === 'error' && issue.code === 'SEGMENTATION_INFEASIBLE'));
  assert.equal(result.plan.status, 'error');
});

test('analyzeSyncPlan: 스트레치가 상한에 근접하면 경고한다', () => {
  const points = Array.from({ length: 11 }, (_, i) => {
    const t = i * 10;
    const offset = 0.02 + 0.0045 * t;
    return { videoSec: t, audioSec: t + offset, confidence: 0.95 };
  });
  const input = makeInput({
    clipLengthSec: 100,
    policy: { allowedOffsetMs: 10, maxStretchPercent: 0.5, minSegmentLengthSec: 10, pitchPreserve: true },
    points,
  });
  const result = analyzeSyncPlan(input);
  assert.equal(result.mode, 'stretch');
  assert.equal(result.status, 'warning');
  assert.ok(result.issues.some((issue) => issue.code === 'STRETCH_NEAR_LIMIT'));
});

test('analyzeSyncPlan: 피치 보존 정책이 보정 방식 표기에 반영된다', () => {
  const input = steadyDriftInput();
  const preserve = analyzeSyncPlan(input);
  assert.match(preserve.plan.method, /pitch-preserving/);

  const resampleInput = steadyDriftInput();
  resampleInput.policy.pitchPreserve = false;
  const resample = analyzeSyncPlan(resampleInput);
  assert.match(resample.plan.method, /resample/);
  assert.doesNotMatch(resample.plan.method, /pitch-preserving/);
});

test('analyzeSyncPlan: 아웃라이어를 제외하고 드리프트를 추정한다', () => {
  const points = Array.from({ length: 11 }, (_, i) => {
    const t = i * 10;
    let offset = 0.05 + 0.0004 * t;
    if (i === 5) offset += 0.5;
    return { videoSec: t, audioSec: t + offset, confidence: 0.9 };
  });
  const input = makeInput({
    clipLengthSec: 100,
    policy: { allowedOffsetMs: 20, maxStretchPercent: 0.5, minSegmentLengthSec: 10, pitchPreserve: true },
    points,
  });
  const result = analyzeSyncPlan(input);
  assert.equal(result.analysis.outlierCount, 1);
  assert.deepEqual(result.outliers.map((outlier) => outlier.index), [5]);
  assert.ok(Math.abs(result.analysis.driftPpm - 400) < 5);
  assert.equal(result.status, 'warning');
  assert.equal(result.mode, 'stretch');
});

test('analyzeSyncPlan: 포인트별 잔차는 아웃라이어에서 크게 나타난다', () => {
  const result = analyzeSyncPlan(nonlinearSegmentedInput());
  const outlier = result.points.find((point) => point.index === 7);
  assert.equal(outlier.isOutlier, true);
  assert.ok(Math.abs(outlier.residualMs) > 500);
  const inliers = result.points.filter((point) => !point.isOutlier);
  assert.ok(inliers.every((point) => Number.isFinite(point.residualMs)));
});

test('analyzeSyncPlan: 신뢰도 0 포인트도 처리한다', () => {
  const points = offsetsToPoints([0.1, 0.1, 0.1], (i) => (i === 1 ? 0 : 0.9));
  const input = makeInput({
    clipLengthSec: 20,
    policy: { allowedOffsetMs: 30, maxStretchPercent: 0.5, minSegmentLengthSec: 5, pitchPreserve: true },
    points,
  });
  const result = analyzeSyncPlan(input);
  assert.equal(result.analysis.pointCount, 3);
  assert.equal(result.analysis.inlierCount, 3);
  assert.equal(result.mode, 'offset-only');
});

test('analyzeSyncPlan: 허용 오프셋이 0이어도 정확한 상수 오프셋은 통과한다', () => {
  const points = offsetsToPoints([0.05, 0.05, 0.05, 0.05]);
  const input = makeInput({
    clipLengthSec: 30,
    policy: { allowedOffsetMs: 0, maxStretchPercent: 0.5, minSegmentLengthSec: 5, pitchPreserve: true },
    points,
  });
  const result = analyzeSyncPlan(input);
  assert.equal(result.mode, 'offset-only');
  assert.equal(result.status, 'pass');
});

test('analyzeSyncPlan: 동일 입력에 대해 결정적으로 같은 결과를 낸다', () => {
  const input = nonlinearSegmentedInput();
  const first = analyzeSyncPlan(input);
  const second = analyzeSyncPlan(input);
  assert.deepEqual(first, second);
});

test('analyzeSyncPlan: 입력 객체를 변경하지 않는다', () => {
  const input = nonlinearSegmentedInput();
  const snapshot = JSON.stringify(input);
  analyzeSyncPlan(input);
  assert.equal(JSON.stringify(input), snapshot);
});

test('analyzeSyncPlan: 보정 계획 JSON 구조가 완전하고 직렬화 가능하다', () => {
  const result = analyzeSyncPlan(nonlinearSegmentedInput());
  const plan = result.plan;
  assert.equal(plan.schemaVersion, '1.0.0');
  assert.equal(plan.generator, 'cb-montasyncdrift');
  assert.ok(['offset-only', 'stretch', 'segmented', 'none'].includes(plan.mode));
  assert.ok(['pass', 'warning', 'error'].includes(plan.status));
  assert.equal(typeof plan.method, 'string');
  assert.equal(typeof plan.clipLengthSec, 'number');
  assert.ok(plan.policy && typeof plan.policy === 'object');
  assert.ok(Array.isArray(plan.segments));
  assert.ok(Array.isArray(plan.outliers));
  assert.ok(Array.isArray(plan.issues));
  assert.ok(plan.summary && typeof plan.summary === 'object');
  const serialized = JSON.parse(JSON.stringify(plan));
  assert.deepEqual(serialized, plan);
});

test('analyzeSyncPlan: 각 구간에 시작·끝·스트레치 비율·잔여 오프셋 필드가 있다', () => {
  const result = analyzeSyncPlan(nonlinearSegmentedInput());
  for (const segment of result.segments) {
    for (const key of [
      'startSec',
      'endSec',
      'lengthSec',
      'stretchRatio',
      'stretchPercent',
      'startOffsetMs',
      'endOffsetMs',
      'expectedResidualOffsetMs',
      'pointCount',
    ]) {
      assert.equal(typeof segment[key], 'number', `${key}는 숫자여야 한다`);
      assert.ok(Number.isFinite(segment[key]), `${key}는 유한해야 한다`);
    }
  }
});

test('analyzeSyncPlan: 잘못된 입력은 오류 상태 결과와 마크다운을 반환한다', () => {
  const result = analyzeSyncPlan({ clipLengthSec: -1, policy: DEFAULT_POLICY, points: [] });
  assert.equal(result.status, 'error');
  assert.equal(result.mode, 'none');
  assert.ok(result.issues.length > 0);
  assert.ok(result.issues.every((issue) => issue.severity === 'error'));
  assert.equal(result.plan.status, 'error');
  assert.deepEqual(result.segments, []);
  assert.match(result.markdown, /오류/);
});
