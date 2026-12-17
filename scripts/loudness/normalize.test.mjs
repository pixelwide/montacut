import test from 'node:test';
import assert from 'node:assert/strict';
import { createNormalizationPlan } from './index.mjs';

function makeMeasurement(overrides = {}) {
  return {
    integratedLufs: -14,
    shortTermMaxLufs: -11,
    momentaryMaxLufs: -10,
    truePeakDbtp: -2,
    lra: 8,
    silenceRatio: 0.05,
    shortTermLufs: [-15, -14.5, -14, -14.2, -14.1],
    ...overrides,
  };
}

function makeProfiles(overrides = []) {
  if (overrides.length > 0) return overrides;
  return [{ name: 'YouTube', targetLufs: -14, toleranceLufs: 1, truePeakLimitDbtp: -1 }];
}

function plan(measurementOverrides = {}, profileOverrides = [], policy = {}) {
  return createNormalizationPlan({
    measurement: makeMeasurement(measurementOverrides),
    profiles: makeProfiles(profileOverrides),
    policy,
  });
}

function codes(platformPlan) {
  return platformPlan.findings.map((item) => item.code);
}

function findingOf(platformPlan, code) {
  return platformPlan.findings.find((item) => item.code === code);
}

test('허용 오차 안이면 권장 게인은 0이고 통과한다', () => {
  const result = plan({ integratedLufs: -14.2, truePeakDbtp: -2 });
  const p = result.plans[0];
  assert.equal(p.deviationDb, 0.2);
  assert.equal(p.withinTolerance, true);
  assert.equal(p.recommendedGainDb, 0);
  assert.equal(p.status, 'pass');
  assert.ok(codes(p).includes('TARGET_WITHIN_TOLERANCE'));
});

test('허용 오차 경계값(정확히 ±tolerance)은 허용 오차 안으로 본다', () => {
  const p = plan({ integratedLufs: -15, truePeakDbtp: -2 }).plans[0];
  assert.equal(p.deviationDb, 1);
  assert.equal(p.withinTolerance, true);
  assert.equal(p.recommendedGainDb, 0);
});

test('조용한 입력은 목표까지 양의 게인을 계획한다', () => {
  const p = plan({ integratedLufs: -20, truePeakDbtp: -10 }).plans[0];
  assert.equal(p.deviationDb, 6);
  assert.equal(p.recommendedGainDb, 6);
  assert.equal(p.projected.integratedLufs, -14);
  assert.equal(p.residualDeviationDb, 0);
  assert.equal(p.status, 'pass');
  assert.ok(codes(p).includes('GAIN_PLANNED'));
});

test('시끄러운 입력은 목표까지 음의 게인을 계획한다', () => {
  const p = plan({ integratedLufs: -10, truePeakDbtp: -1 }).plans[0];
  assert.equal(p.deviationDb, -4);
  assert.equal(p.recommendedGainDb, -4);
  assert.equal(p.projected.integratedLufs, -14);
  assert.equal(p.gainLimited, false);
  assert.ok(codes(p).includes('GAIN_PLANNED'));
});

test('필요 게인이 최대 조정량을 넘으면 제한하고 GAIN_LIMITED 경고를 낸다', () => {
  const p = plan({ integratedLufs: -30, truePeakDbtp: -20 }).plans[0];
  assert.equal(p.deviationDb, 16);
  assert.equal(p.recommendedGainDb, 12);
  assert.equal(p.gainLimited, true);
  assert.equal(p.residualDeviationDb, 4);
  assert.equal(p.projected.integratedLufs, -18);
  const f = findingOf(p, 'GAIN_LIMITED');
  assert.equal(f.severity, 'warning');
  assert.equal(f.details.requestedGainDb, 16);
  assert.equal(f.details.appliedGainDb, 12);
});

test('음의 방향으로도 최대 조정량을 넘으면 제한한다', () => {
  const p = plan(
    { integratedLufs: -5, truePeakDbtp: -2 },
    [],
    { maxGainAdjustmentDb: 6 },
  ).plans[0];
  assert.equal(p.deviationDb, -9);
  assert.equal(p.recommendedGainDb, -6);
  assert.equal(p.gainLimited, true);
  assert.equal(p.residualDeviationDb, -3);
  assert.equal(findingOf(p, 'GAIN_LIMITED').severity, 'warning');
});

test('최대 조정량과 정확히 같으면 제한하지 않는다', () => {
  const p = plan(
    { integratedLufs: -26, truePeakDbtp: -20 },
    [],
    { maxGainAdjustmentDb: 12, noiseFloorRiseWarnDb: 20 },
  ).plans[0];
  assert.equal(p.deviationDb, 12);
  assert.equal(p.recommendedGainDb, 12);
  assert.equal(p.gainLimited, false);
  assert.ok(codes(p).includes('GAIN_PLANNED'));
});

test('양의 게인이 노이즈 플로어 기준을 넘으면 경고한다', () => {
  const p = plan({ integratedLufs: -21, truePeakDbtp: -12 }).plans[0];
  assert.equal(p.recommendedGainDb, 7);
  assert.equal(p.noiseFloorRiseDb, 7);
  const f = findingOf(p, 'NOISE_FLOOR_RISE');
  assert.equal(f.severity, 'warning');
  assert.equal(f.details.noiseFloorRiseDb, 7);
});

test('양의 게인이 노이즈 플로어 기준과 같으면 경고하지 않는다', () => {
  const p = plan({ integratedLufs: -20, truePeakDbtp: -12 }).plans[0];
  assert.equal(p.recommendedGainDb, 6);
  assert.ok(!codes(p).includes('NOISE_FLOOR_RISE'));
});

test('정책의 노이즈 플로어 기준을 조정할 수 있다', () => {
  const p = plan(
    { integratedLufs: -21, truePeakDbtp: -12 },
    [],
    { noiseFloorRiseWarnDb: 10 },
  ).plans[0];
  assert.ok(!codes(p).includes('NOISE_FLOOR_RISE'));
});

test('음의 게인은 노이즈 플로어 상승으로 경고하지 않는다', () => {
  const p = plan({ integratedLufs: -8, truePeakDbtp: -2 }).plans[0];
  assert.equal(p.noiseFloorRiseDb, 0);
  assert.ok(!codes(p).includes('NOISE_FLOOR_RISE'));
});

test('게인 적용 후 예상 측정값을 계산한다', () => {
  const p = plan({
    integratedLufs: -20,
    shortTermMaxLufs: -18,
    momentaryMaxLufs: -17,
    truePeakDbtp: -10,
    lra: 7,
  }).plans[0];
  assert.equal(p.recommendedGainDb, 6);
  assert.equal(p.projected.integratedLufs, -14);
  assert.equal(p.projected.truePeakDbtp, -4);
  assert.equal(p.projected.shortTermMaxLufs, -12);
  assert.equal(p.projected.momentaryMaxLufs, -11);
  assert.equal(p.projected.lra, 7);
  assert.equal(p.projected.truePeakAfterLimiterDbtp, -4);
});

test('예상 트루피크가 상한 이내면 리미터가 불필요하다', () => {
  const p = plan({ integratedLufs: -14, truePeakDbtp: -3 }).plans[0];
  assert.equal(p.peakExceedsLimit, false);
  assert.equal(p.limiter.required, false);
  assert.equal(p.limiter.reductionDb, 0);
  assert.equal(p.projected.truePeakAfterLimiterDbtp, -3);
  assert.ok(codes(p).includes('NO_LIMITER_NEEDED'));
});

test('예상 트루피크가 상한과 정확히 같으면 리미터가 불필요하다', () => {
  const p = plan({ integratedLufs: -14, truePeakDbtp: -1 }).plans[0];
  assert.equal(p.limiter.required, false);
  assert.ok(codes(p).includes('NO_LIMITER_NEEDED'));
});

test('예상 트루피크가 상한을 넘고 리미터가 허용되면 경고와 감쇠량을 계산한다', () => {
  const p = plan({ integratedLufs: -14, truePeakDbtp: 0 }).plans[0];
  assert.equal(p.projected.truePeakDbtp, 0);
  assert.equal(p.peakExceedsLimit, true);
  assert.equal(p.limiter.required, true);
  assert.equal(p.limiter.allowed, true);
  assert.equal(p.limiter.reductionDb, 1);
  assert.equal(p.projected.truePeakAfterLimiterDbtp, -1);
  assert.equal(findingOf(p, 'LIMITER_REQUIRED').severity, 'warning');
});

test('예상 트루피크가 상한을 넘지만 리미터가 불허면 오류를 낸다', () => {
  const p = plan(
    { integratedLufs: -14, truePeakDbtp: 0 },
    [],
    { limiterAllowed: false },
  ).plans[0];
  assert.equal(p.limiter.required, true);
  assert.equal(p.limiter.allowed, false);
  assert.equal(p.projected.truePeakAfterLimiterDbtp, 0);
  assert.equal(p.status, 'error');
  assert.equal(findingOf(p, 'LIMITER_NOT_ALLOWED').severity, 'error');
});

test('리미터가 불허여도 상한 이내면 통과한다', () => {
  const p = plan(
    { integratedLufs: -14, truePeakDbtp: -5 },
    [],
    { limiterAllowed: false },
  ).plans[0];
  assert.equal(p.limiter.required, false);
  assert.equal(p.status, 'pass');
  assert.ok(codes(p).includes('NO_LIMITER_NEEDED'));
});

test('예상 트루피크가 0 dBTP를 넘으면 클리핑 위험을 표시한다', () => {
  const p = plan({ integratedLufs: -14, truePeakDbtp: 0.5 }).plans[0];
  assert.equal(p.clippingRisk, true);
  assert.equal(p.projected.truePeakDbtp, 0.5);
  assert.equal(findingOf(p, 'CLIPPING_RISK').severity, 'warning');
});

test('예상 트루피크가 정확히 0 dBTP이면 클리핑 위험으로 보지 않는다', () => {
  const p = plan({ integratedLufs: -14, truePeakDbtp: 0 }).plans[0];
  assert.equal(p.clippingRisk, false);
  assert.ok(!codes(p).includes('CLIPPING_RISK'));
});

test('LRA가 최소 기준보다 낮으면 경고한다', () => {
  const p = plan({ lra: 2 }).plans[0];
  assert.equal(findingOf(p, 'LRA_TOO_LOW').severity, 'warning');
  assert.equal(p.status, 'warning');
});

test('LRA가 최대 기준보다 높으면 경고한다', () => {
  const p = plan({ lra: 25 }).plans[0];
  assert.equal(findingOf(p, 'LRA_TOO_HIGH').severity, 'warning');
});

test('LRA가 경고 범위 경계값이면 통과한다', () => {
  assert.ok(codes(plan({ lra: 4 }).plans[0]).includes('LRA_OK'));
  assert.ok(codes(plan({ lra: 20 }).plans[0]).includes('LRA_OK'));
});

test('무음 비율이 기준을 넘으면 경고한다', () => {
  const p = plan({ silenceRatio: 0.45 }).plans[0];
  assert.equal(findingOf(p, 'SILENCE_TOO_HIGH').severity, 'warning');
});

test('무음 비율이 기준과 정확히 같으면 통과한다', () => {
  const p = plan({ silenceRatio: 0.3 }).plans[0];
  assert.ok(codes(p).includes('SILENCE_OK'));
  assert.ok(!codes(p).includes('SILENCE_TOO_HIGH'));
});

test('인접 구간 라우드니스 점프를 모두 검출한다', () => {
  const p = plan({ shortTermLufs: [-15, -8, -8.2, -14.5] }).plans[0];
  const f = findingOf(p, 'LOUDNESS_JUMP');
  assert.equal(f.severity, 'warning');
  assert.equal(f.details.jumps.length, 2);
  assert.equal(f.details.jumps[0].fromIndex, 0);
  assert.equal(f.details.jumps[0].toIndex, 1);
  assert.equal(f.details.jumps[0].deltaDb, 7);
  assert.equal(f.details.jumps[1].deltaDb, -6.3);
});

test('인접 구간 차이가 기준과 정확히 같으면 점프로 보지 않는다', () => {
  const p = plan({ shortTermLufs: [-15, -9, -9, -15] }).plans[0];
  assert.ok(codes(p).includes('NO_LOUDNESS_JUMP'));
});

test('null 구간은 인접 비교를 끊어 점프로 오인하지 않는다', () => {
  const p = plan({ shortTermLufs: [-15, null, -8] }).plans[0];
  assert.ok(codes(p).includes('NO_LOUDNESS_JUMP'));
});

test('구간이 2개 미만이면 점프 없음으로 통과한다', () => {
  const p = plan({ shortTermLufs: [-14] }).plans[0];
  assert.ok(codes(p).includes('NO_LOUDNESS_JUMP'));
});

test('정책의 점프 기준을 조정할 수 있다', () => {
  const p = plan(
    { shortTermLufs: [-15, -11] },
    [],
    { jumpThresholdDb: 3 },
  ).plans[0];
  assert.equal(findingOf(p, 'LOUDNESS_JUMP').details.jumps.length, 1);
});

test('오류가 있으면 경고가 있어도 상태는 error이다', () => {
  const p = plan(
    { truePeakDbtp: 0, lra: 1, shortTermLufs: [-15, -5] },
    [],
    { limiterAllowed: false },
  ).plans[0];
  assert.equal(p.status, 'error');
  assert.equal(p.counts.error, 1);
  assert.ok(p.counts.warning >= 2);
  assert.equal(p.counts.error + p.counts.warning + p.counts.pass, p.findings.length);
});

test('플랫폼별 계획은 서로 독립적으로 계산된다', () => {
  const result = plan(
    { integratedLufs: -20, truePeakDbtp: -12 },
    [
      { name: 'YouTube', targetLufs: -14, toleranceLufs: 1, truePeakLimitDbtp: -1 },
      { name: 'Broadcast', targetLufs: -23, toleranceLufs: 1, truePeakLimitDbtp: -1 },
    ],
  );
  assert.equal(result.plans.length, 2);
  assert.equal(result.plans[0].recommendedGainDb, 6);
  assert.equal(result.plans[0].projected.integratedLufs, -14);
  assert.equal(result.plans[1].recommendedGainDb, -3);
  assert.equal(result.plans[1].projected.integratedLufs, -23);
  assert.equal(result.summary.platformCount, 2);
});

test('전체 요약은 플랫폼별 오류/경고/통과 건수를 합산한다', () => {
  const result = plan(
    { integratedLufs: -24, truePeakDbtp: -12 },
    [
      { name: 'YouTube', targetLufs: -14, toleranceLufs: 1, truePeakLimitDbtp: -1 },
      { name: 'Broadcast', targetLufs: -23, toleranceLufs: 1, truePeakLimitDbtp: -1 },
    ],
  );
  const expected = result.plans.reduce(
    (acc, p) => ({
      error: acc.error + p.counts.error,
      warning: acc.warning + p.counts.warning,
      pass: acc.pass + p.counts.pass,
    }),
    { error: 0, warning: 0, pass: 0 },
  );
  assert.deepEqual(result.summary.counts, expected);
  assert.equal(result.summary.overallStatus, 'warning');
});

test('입력 measurement와 profiles를 변경하지 않는다', () => {
  const measurement = makeMeasurement({ shortTermLufs: [-15, -14.5, -14] });
  const profiles = makeProfiles();
  const snapshot = JSON.stringify({ measurement, profiles });
  const result = createNormalizationPlan({ measurement, profiles });
  assert.equal(JSON.stringify({ measurement, profiles }), snapshot);
  result.measurement.shortTermLufs.push(-99);
  assert.equal(measurement.shortTermLufs.length, 3);
});

test('정책 기본값이 결과에 반영된다', () => {
  const result = plan();
  assert.equal(result.version, 1);
  assert.equal(result.policy.maxGainAdjustmentDb, 12);
  assert.equal(result.policy.limiterAllowed, true);
  assert.equal(result.policy.minLraWarn, 4);
  assert.equal(result.policy.maxLraWarn, 20);
  assert.equal(result.policy.silenceRatioWarn, 0.3);
  assert.equal(result.policy.jumpThresholdDb, 6);
  assert.equal(result.policy.noiseFloorRiseWarnDb, 6);
});
