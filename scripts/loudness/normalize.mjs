/**
 * 몬타컷 라우드니스 정규화 계획 계산기 (의존성 없는 순수 Node ESM)
 *
 * 입력은 실제 미디어 파일이 아닌 합성 측정 메타데이터만 사용한다.
 */

export const DEFAULT_POLICY = Object.freeze({
  maxGainAdjustmentDb: 12,
  limiterAllowed: true,
  minLraWarn: 4,
  maxLraWarn: 20,
  silenceRatioWarn: 0.3,
  jumpThresholdDb: 6,
  noiseFloorRiseWarnDb: 6,
});

const EPS = 1e-9;

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function round(value, digits = 6) {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function assertFiniteNumber(value, field) {
  if (!isFiniteNumber(value)) {
    throw new TypeError(`${field}는 유한한 숫자여야 합니다.`);
  }
}

function validateMeasurement(measurement) {
  if (!measurement || typeof measurement !== 'object' || Array.isArray(measurement)) {
    throw new TypeError('measurement는 객체여야 합니다.');
  }

  const numericFields = [
    'integratedLufs',
    'shortTermMaxLufs',
    'momentaryMaxLufs',
    'truePeakDbtp',
    'lra',
    'silenceRatio',
  ];

  for (const field of numericFields) {
    assertFiniteNumber(measurement[field], `measurement.${field}`);
  }

  if (measurement.lra < 0) {
    throw new RangeError('measurement.lra는 0 이상이어야 합니다.');
  }
  if (measurement.silenceRatio < 0 || measurement.silenceRatio > 1) {
    throw new RangeError('measurement.silenceRatio는 0과 1 사이여야 합니다.');
  }
  if (!Array.isArray(measurement.shortTermLufs)) {
    throw new TypeError('measurement.shortTermLufs는 배열이어야 합니다.');
  }
  for (let i = 0; i < measurement.shortTermLufs.length; i += 1) {
    const value = measurement.shortTermLufs[i];
    if (value !== null && !isFiniteNumber(value)) {
      throw new TypeError(
        `measurement.shortTermLufs[${i}]는 유한한 숫자 또는 null이어야 합니다.`,
      );
    }
  }
}

function validateProfile(profile, index) {
  const label = `profiles[${index}]`;
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new TypeError(`${label}는 객체여야 합니다.`);
  }
  if (typeof profile.name !== 'string' || profile.name.trim() === '') {
    throw new TypeError(`${label}.name은 비어 있지 않은 문자열이어야 합니다.`);
  }
  assertFiniteNumber(profile.targetLufs, `${label}.targetLufs`);
  assertFiniteNumber(profile.toleranceLufs, `${label}.toleranceLufs`);
  assertFiniteNumber(profile.truePeakLimitDbtp, `${label}.truePeakLimitDbtp`);

  if (profile.toleranceLufs < 0) {
    throw new RangeError(`${label}.toleranceLufs는 0 이상이어야 합니다.`);
  }
}

function validateProfiles(profiles) {
  if (!Array.isArray(profiles) || profiles.length === 0) {
    throw new TypeError('profiles는 하나 이상의 프로필을 가진 배열이어야 합니다.');
  }
  const seen = new Set();
  profiles.forEach((profile, index) => {
    validateProfile(profile, index);
    const key = profile.name.trim();
    if (seen.has(key)) {
      throw new RangeError(`중복된 플랫폼 프로필 이름입니다: ${key}`);
    }
    seen.add(key);
  });
}

export function normalizePolicy(policy = {}) {
  if (policy === null || typeof policy !== 'object' || Array.isArray(policy)) {
    throw new TypeError('policy는 객체여야 합니다.');
  }

  const merged = { ...DEFAULT_POLICY, ...policy };

  assertFiniteNumber(merged.maxGainAdjustmentDb, 'policy.maxGainAdjustmentDb');
  assertFiniteNumber(merged.minLraWarn, 'policy.minLraWarn');
  assertFiniteNumber(merged.maxLraWarn, 'policy.maxLraWarn');
  assertFiniteNumber(merged.silenceRatioWarn, 'policy.silenceRatioWarn');
  assertFiniteNumber(merged.jumpThresholdDb, 'policy.jumpThresholdDb');
  assertFiniteNumber(merged.noiseFloorRiseWarnDb, 'policy.noiseFloorRiseWarnDb');

  if (typeof merged.limiterAllowed !== 'boolean') {
    throw new TypeError('policy.limiterAllowed는 불리언이어야 합니다.');
  }
  if (merged.maxGainAdjustmentDb < 0) {
    throw new RangeError('policy.maxGainAdjustmentDb는 0 이상이어야 합니다.');
  }
  if (merged.minLraWarn < 0) {
    throw new RangeError('policy.minLraWarn은 0 이상이어야 합니다.');
  }
  if (merged.maxLraWarn < merged.minLraWarn) {
    throw new RangeError('policy.maxLraWarn은 policy.minLraWarn 이상이어야 합니다.');
  }
  if (merged.silenceRatioWarn < 0 || merged.silenceRatioWarn > 1) {
    throw new RangeError('policy.silenceRatioWarn은 0과 1 사이여야 합니다.');
  }
  if (merged.jumpThresholdDb <= 0) {
    throw new RangeError('policy.jumpThresholdDb는 0보다 커야 합니다.');
  }
  if (merged.noiseFloorRiseWarnDb < 0) {
    throw new RangeError('policy.noiseFloorRiseWarnDb는 0 이상이어야 합니다.');
  }

  return {
    maxGainAdjustmentDb: merged.maxGainAdjustmentDb,
    limiterAllowed: merged.limiterAllowed,
    minLraWarn: merged.minLraWarn,
    maxLraWarn: merged.maxLraWarn,
    silenceRatioWarn: merged.silenceRatioWarn,
    jumpThresholdDb: merged.jumpThresholdDb,
    noiseFloorRiseWarnDb: merged.noiseFloorRiseWarnDb,
  };
}

function finding(severity, code, message, details = undefined) {
  const result = { severity, code, message };
  if (details !== undefined) result.details = details;
  return result;
}

function detectJumps(segments, thresholdDb) {
  const jumps = [];
  for (let i = 0; i < segments.length - 1; i += 1) {
    const from = segments[i];
    const to = segments[i + 1];
    if (!isFiniteNumber(from) || !isFiniteNumber(to)) continue;
    const deltaDb = round(to - from, 6);
    if (Math.abs(deltaDb) > thresholdDb + EPS) {
      jumps.push({
        index: i,
        fromIndex: i,
        toIndex: i + 1,
        fromLufs: from,
        toLufs: to,
        deltaDb,
        absoluteDeltaDb: round(Math.abs(deltaDb), 6),
      });
    }
  }
  return jumps;
}

function planForProfile(measurement, profile, policy) {
  const findings = [];

  const deviationDb = round(profile.targetLufs - measurement.integratedLufs, 6);
  const withinTolerance = Math.abs(deviationDb) <= profile.toleranceLufs + EPS;
  const exceedsMaxGain = Math.abs(deviationDb) > policy.maxGainAdjustmentDb + EPS;

  let recommendedGainDb;
  if (withinTolerance) {
    recommendedGainDb = 0;
  } else {
    recommendedGainDb = round(
      Math.max(
        -policy.maxGainAdjustmentDb,
        Math.min(policy.maxGainAdjustmentDb, deviationDb),
      ),
      6,
    );
  }

  if (withinTolerance) {
    findings.push(
      finding(
        'pass',
        'TARGET_WITHIN_TOLERANCE',
        `통합 라우드니스가 목표 허용 오차 안에 있습니다(편차 ${deviationDb.toFixed(2)} dB).`,
        { deviationDb, toleranceLufs: profile.toleranceLufs },
      ),
    );
  } else if (exceedsMaxGain) {
    findings.push(
      finding(
        'warning',
        'GAIN_LIMITED',
        `필요 게인 ${deviationDb.toFixed(2)} dB가 최대 조정량 ±${policy.maxGainAdjustmentDb.toFixed(2)} dB를 초과해 ${recommendedGainDb.toFixed(2)} dB로 제한했습니다.`,
        {
          requestedGainDb: deviationDb,
          appliedGainDb: recommendedGainDb,
          maxGainAdjustmentDb: policy.maxGainAdjustmentDb,
        },
      ),
    );
  } else {
    findings.push(
      finding(
        'pass',
        'GAIN_PLANNED',
        `목표 정렬을 위해 ${recommendedGainDb >= 0 ? '+' : ''}${recommendedGainDb.toFixed(2)} dB 게인을 적용합니다.`,
        { requestedGainDb: deviationDb, appliedGainDb: recommendedGainDb },
      ),
    );
  }

  const projectedIntegratedLufs = round(
    measurement.integratedLufs + recommendedGainDb,
    6,
  );
  const residualDeviationDb = round(
    profile.targetLufs - projectedIntegratedLufs,
    6,
  );
  const projectedTruePeakDbtp = round(
    measurement.truePeakDbtp + recommendedGainDb,
    6,
  );
  const projectedShortTermMaxLufs = round(
    measurement.shortTermMaxLufs + recommendedGainDb,
    6,
  );
  const projectedMomentaryMaxLufs = round(
    measurement.momentaryMaxLufs + recommendedGainDb,
    6,
  );

  const noiseFloorRiseDb =
    recommendedGainDb > 0 ? round(recommendedGainDb, 6) : 0;
  if (noiseFloorRiseDb > policy.noiseFloorRiseWarnDb + EPS) {
    findings.push(
      finding(
        'warning',
        'NOISE_FLOOR_RISE',
        `게인 ${noiseFloorRiseDb.toFixed(2)} dB 상승으로 노이즈 플로어가 함께 올라갈 수 있습니다(기준 ${policy.noiseFloorRiseWarnDb.toFixed(2)} dB).`,
        {
          noiseFloorRiseDb,
          thresholdDb: policy.noiseFloorRiseWarnDb,
        },
      ),
    );
  }

  const peakExceedsLimit =
    projectedTruePeakDbtp > profile.truePeakLimitDbtp + EPS;
  const limiterRequired = peakExceedsLimit;
  const limiterReductionDb = limiterRequired
    ? round(projectedTruePeakDbtp - profile.truePeakLimitDbtp, 6)
    : 0;

  if (limiterRequired) {
    if (policy.limiterAllowed) {
      findings.push(
        finding(
          'warning',
          'LIMITER_REQUIRED',
          `예상 트루피크 ${projectedTruePeakDbtp.toFixed(2)} dBTP가 상한 ${profile.truePeakLimitDbtp.toFixed(2)} dBTP를 초과해 리미터가 필요합니다(약 ${limiterReductionDb.toFixed(2)} dB 감쇠).`,
          {
            projectedTruePeakDbtp,
            truePeakLimitDbtp: profile.truePeakLimitDbtp,
            limiterReductionDb,
          },
        ),
      );
    } else {
      findings.push(
        finding(
          'error',
          'LIMITER_NOT_ALLOWED',
          `예상 트루피크 ${projectedTruePeakDbtp.toFixed(2)} dBTP가 상한 ${profile.truePeakLimitDbtp.toFixed(2)} dBTP를 초과하지만 정책상 리미터가 허용되지 않습니다.`,
          {
            projectedTruePeakDbtp,
            truePeakLimitDbtp: profile.truePeakLimitDbtp,
            limiterReductionDb,
          },
        ),
      );
    }
  } else {
    findings.push(
      finding(
        'pass',
        'NO_LIMITER_NEEDED',
        `예상 트루피크 ${projectedTruePeakDbtp.toFixed(2)} dBTP가 상한 ${profile.truePeakLimitDbtp.toFixed(2)} dBTP 이내입니다.`,
        {
          projectedTruePeakDbtp,
          truePeakLimitDbtp: profile.truePeakLimitDbtp,
        },
      ),
    );
  }

  const clippingRisk = projectedTruePeakDbtp > EPS;
  if (clippingRisk) {
    findings.push(
      finding(
        'warning',
        'CLIPPING_RISK',
        `예상 트루피크 ${projectedTruePeakDbtp.toFixed(2)} dBTP가 0 dBTP를 넘어 디지털 클리핑 위험이 있습니다.`,
        { projectedTruePeakDbtp },
      ),
    );
  }

  if (measurement.lra < policy.minLraWarn - EPS) {
    findings.push(
      finding(
        'warning',
        'LRA_TOO_LOW',
        `LRA ${measurement.lra.toFixed(2)} LU가 최소 기준 ${policy.minLraWarn.toFixed(2)} LU보다 낮아 과도한 압축이 의심됩니다.`,
        { lra: measurement.lra, minLraWarn: policy.minLraWarn },
      ),
    );
  } else if (measurement.lra > policy.maxLraWarn + EPS) {
    findings.push(
      finding(
        'warning',
        'LRA_TOO_HIGH',
        `LRA ${measurement.lra.toFixed(2)} LU가 최대 기준 ${policy.maxLraWarn.toFixed(2)} LU보다 높아 구간별 음량 편차가 큽니다.`,
        { lra: measurement.lra, maxLraWarn: policy.maxLraWarn },
      ),
    );
  } else {
    findings.push(
      finding(
        'pass',
        'LRA_OK',
        `LRA ${measurement.lra.toFixed(2)} LU가 권장 범위(${policy.minLraWarn.toFixed(2)}~${policy.maxLraWarn.toFixed(2)} LU) 안에 있습니다.`,
        { lra: measurement.lra },
      ),
    );
  }

  if (measurement.silenceRatio > policy.silenceRatioWarn + EPS) {
    findings.push(
      finding(
        'warning',
        'SILENCE_TOO_HIGH',
        `무음 비율 ${(measurement.silenceRatio * 100).toFixed(1)}%가 기준 ${(policy.silenceRatioWarn * 100).toFixed(1)}%를 초과합니다.`,
        {
          silenceRatio: measurement.silenceRatio,
          threshold: policy.silenceRatioWarn,
        },
      ),
    );
  } else {
    findings.push(
      finding(
        'pass',
        'SILENCE_OK',
        `무음 비율 ${(measurement.silenceRatio * 100).toFixed(1)}%가 기준 이내입니다.`,
        { silenceRatio: measurement.silenceRatio },
      ),
    );
  }

  const jumps = detectJumps(measurement.shortTermLufs, policy.jumpThresholdDb);
  if (jumps.length > 0) {
    findings.push(
      finding(
        'warning',
        'LOUDNESS_JUMP',
        `인접 구간에서 ${policy.jumpThresholdDb.toFixed(2)} dB를 넘는 라우드니스 점프가 ${jumps.length}건 발견되었습니다.`,
        { thresholdDb: policy.jumpThresholdDb, jumps },
      ),
    );
  } else {
    findings.push(
      finding(
        'pass',
        'NO_LOUDNESS_JUMP',
        `인접 구간 라우드니스 차이가 모두 ${policy.jumpThresholdDb.toFixed(2)} dB 이내입니다.`,
        { thresholdDb: policy.jumpThresholdDb },
      ),
    );
  }

  const counts = { error: 0, warning: 0, pass: 0 };
  for (const item of findings) {
    counts[item.severity] += 1;
  }
  const status = counts.error > 0 ? 'error' : counts.warning > 0 ? 'warning' : 'pass';

  const truePeakAfterLimiterDbtp =
    limiterRequired && policy.limiterAllowed
      ? round(profile.truePeakLimitDbtp, 6)
      : projectedTruePeakDbtp;

  return {
    platform: {
      name: profile.name.trim(),
      targetLufs: profile.targetLufs,
      toleranceLufs: profile.toleranceLufs,
      truePeakLimitDbtp: profile.truePeakLimitDbtp,
    },
    status,
    counts,
    deviationDb,
    withinTolerance,
    recommendedGainDb,
    gainLimited: exceedsMaxGain && !withinTolerance,
    residualDeviationDb,
    noiseFloorRiseDb,
    projected: {
      integratedLufs: projectedIntegratedLufs,
      truePeakDbtp: projectedTruePeakDbtp,
      truePeakAfterLimiterDbtp,
      shortTermMaxLufs: projectedShortTermMaxLufs,
      momentaryMaxLufs: projectedMomentaryMaxLufs,
      lra: measurement.lra,
    },
    limiter: {
      required: limiterRequired,
      allowed: policy.limiterAllowed,
      reductionDb: limiterReductionDb,
    },
    peakExceedsLimit,
    clippingRisk,
    findings,
  };
}

/**
 * 합성 측정값과 플랫폼 프로필/정책으로 플랫폼별 정규화 계획을 만든다.
 *
 * @param {object} input
 * @param {object} input.measurement 합성 측정값
 * @param {Array<object>} input.profiles 플랫폼 프로필 목록
 * @param {object} [input.policy] 정책
 * @returns {object} 정규화 계획 JSON 구조
 */
export function createNormalizationPlan({ measurement, profiles, policy = {} } = {}) {
  validateMeasurement(measurement);
  validateProfiles(profiles);
  const normalizedPolicy = normalizePolicy(policy);

  const plans = profiles.map((profile) =>
    planForProfile(measurement, profile, normalizedPolicy),
  );

  const counts = { error: 0, warning: 0, pass: 0 };
  for (const plan of plans) {
    counts.error += plan.counts.error;
    counts.warning += plan.counts.warning;
    counts.pass += plan.counts.pass;
  }
  const overallStatus = counts.error > 0 ? 'error' : counts.warning > 0 ? 'warning' : 'pass';

  return {
    version: 1,
    measurement: {
      integratedLufs: measurement.integratedLufs,
      shortTermMaxLufs: measurement.shortTermMaxLufs,
      momentaryMaxLufs: measurement.momentaryMaxLufs,
      truePeakDbtp: measurement.truePeakDbtp,
      lra: measurement.lra,
      silenceRatio: measurement.silenceRatio,
      shortTermLufs: [...measurement.shortTermLufs],
    },
    policy: normalizedPolicy,
    plans,
    summary: {
      platformCount: plans.length,
      overallStatus,
      counts,
    },
  };
}

export { validateMeasurement, validateProfiles };
