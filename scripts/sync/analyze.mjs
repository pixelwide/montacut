/**
 * 싱크 드리프트 분석 및 보정 계획 생성.
 */

import { fitRobustLine, fitWeightedLine, predictOffset } from './regression.mjs';
import { DEFAULT_ANALYSIS_OPTIONS, validateInput } from './policy.mjs';
import { renderMarkdownReport } from './report.mjs';

const SCHEMA_VERSION = '1.0.0';

function makeIssue(severity, code, message) {
  return { severity, code, message };
}

function statusFromIssues(issues) {
  if (issues.some((issue) => issue.severity === 'error')) return 'error';
  if (issues.some((issue) => issue.severity === 'warning')) return 'warning';
  return 'pass';
}

function methodFor(mode, pitchPreserve, segments) {
  if (mode === 'none') return 'none';
  if (mode === 'offset-only') return 'offset-only';
  if (mode === 'stretch') {
    return pitchPreserve ? 'time-stretch (pitch-preserving)' : 'time-stretch (resample)';
  }
  if (mode === 'segmented') {
    const allOffsetOnly = segments.every((segment) => segment.correction === 'offset-only');
    if (allOffsetOnly) return 'segmented offset-only';
    return pitchPreserve ? 'segmented time-stretch (pitch-preserving)' : 'segmented time-stretch (resample)';
  }
  return mode;
}

function buildInvalidResult(input, validationErrors) {
  const issues = validationErrors.map((error) =>
    makeIssue('error', error.code, error.field ? `${error.field}: ${error.message}` : error.message),
  );

  const rawPolicy = input && typeof input.policy === 'object' && !Array.isArray(input.policy) ? input.policy : null;
  const policy = rawPolicy
    ? {
        allowedOffsetMs: rawPolicy.allowedOffsetMs,
        maxStretchPercent: rawPolicy.maxStretchPercent,
        minSegmentLengthSec: rawPolicy.minSegmentLengthSec ?? rawPolicy.minSegmentLength,
        pitchPreserve: rawPolicy.pitchPreserve,
      }
    : null;
  const rawClip = input ? (input.clipLengthSec ?? input.clipLength) : null;
  const clipLengthSec = typeof rawClip === 'number' && Number.isFinite(rawClip) && rawClip > 0 ? rawClip : null;

  const analysis = {
    clipLengthSec,
    policy,
    driftPpm: null,
    initialOffsetMs: null,
    stretchRatio: null,
    stretchPercent: null,
    offsetOnlyMaxResidualMs: null,
    maxInlierResidualMs: null,
    inlierCount: 0,
    outlierCount: 0,
    pointCount: 0,
    offsetOnlySufficient: null,
    singleStretchSufficient: null,
    segmentationRequired: null,
  };

  const plan = {
    schemaVersion: SCHEMA_VERSION,
    generator: 'cb-montasyncdrift',
    mode: 'none',
    status: 'error',
    method: 'none',
    clipLengthSec,
    policy,
    summary: {},
    segments: [],
    outliers: [],
    issues,
  };

  const result = {
    status: 'error',
    mode: 'none',
    issues,
    analysis,
    points: [],
    outliers: [],
    segments: [],
    plan,
  };
  result.markdown = renderMarkdownReport(result);
  return result;
}

function evaluateSegment({
  bounds,
  i,
  j,
  inlierPoints,
  allPoints,
  outlierIndices,
  globalFit,
  policy,
  opts,
}) {
  const s = bounds[i];
  const e = bounds[j];
  const length = e - s;
  const eps = opts.eps;
  const allowedSec = policy.allowedOffsetMs / 1000;
  const maxStretchPercent = policy.maxStretchPercent;
  const isLast = j === bounds.length - 1;

  if (length < policy.minSegmentLengthSec - eps) return null;

  const segPoints = inlierPoints.filter(
    (point) => point.t >= s - eps && (isLast ? point.t <= e + eps : point.t < e - eps),
  );
  if (segPoints.length === 0) return null;

  const segOutliers = allPoints.filter(
    (point, index) =>
      outlierIndices.includes(index) &&
      point.videoSec >= s - eps &&
      (isLast ? point.videoSec <= e + eps : point.videoSec < e - eps),
  );

  let localFit;
  if (segPoints.length >= 2) {
    const distinctTimes = new Set(segPoints.map((point) => point.t));
    if (distinctTimes.size >= 2) {
      localFit = fitWeightedLine(segPoints);
    } else {
      let weightSum = 0;
      let weightedT = 0;
      let weightedY = 0;
      for (const point of segPoints) {
        weightSum += point.weight;
        weightedT += point.weight * point.t;
        weightedY += point.weight * point.y;
      }
      const meanT = weightedT / weightSum;
      const meanY = weightedY / weightSum;
      const slope = globalFit.slope;
      localFit = { slope, intercept: meanY - slope * meanT, weightSum, degenerate: true };
    }
  } else {
    const point = segPoints[0];
    const slope = globalFit.slope;
    localFit = {
      slope,
      intercept: point.y - slope * point.t,
      weightSum: point.weight,
      degenerate: true,
      singlePoint: true,
    };
  }

  const { slope, intercept } = localFit;
  const stretchPercent = slope * 100;
  const stretchRatio = 1 + slope;
  const startOffsetStretch = intercept + slope * s;
  const endOffsetStretch = intercept + slope * e;

  const pointResiduals = segPoints.map((point) => point.y - (intercept + slope * point.t));
  const maxPointResidual = Math.max(...pointResiduals.map((residual) => Math.abs(residual)));

  let weightSum = 0;
  let weightedY = 0;
  for (const point of segPoints) {
    weightSum += point.weight;
    weightedY += point.weight * point.y;
  }
  const constantOffset = weightedY / weightSum;
  const pointOffsetOnlyResidual = Math.max(
    ...segPoints.map((point) => Math.abs(point.y - constantOffset)),
  );
  const endpointOffsetOnlyResidual = Math.max(
    Math.abs(startOffsetStretch - constantOffset),
    Math.abs(endOffsetStretch - constantOffset),
  );
  const offsetOnlyResidual = Math.max(pointOffsetOnlyResidual, endpointOffsetOnlyResidual);

  const stretchOption = {
    kind: 'stretch',
    stretchRatio,
    stretchPercent,
    driftPpm: stretchPercent * 10000,
    startOffsetSec: startOffsetStretch,
    endOffsetSec: endOffsetStretch,
    residualSec: maxPointResidual,
  };
  const offsetOnlyOption = {
    kind: 'offset-only',
    stretchRatio: 1,
    stretchPercent: 0,
    driftPpm: 0,
    startOffsetSec: constantOffset,
    endOffsetSec: constantOffset,
    residualSec: offsetOnlyResidual,
  };

  const stretchValid =
    Math.abs(stretchPercent) <= maxStretchPercent + eps && maxPointResidual <= allowedSec + eps;
  const offsetOnlyValid = offsetOnlyResidual <= allowedSec + eps;

  const stretchViolation =
    maxStretchPercent > 0
      ? Math.max(0, Math.abs(stretchPercent) - maxStretchPercent) / maxStretchPercent
      : Math.abs(stretchPercent) > eps
        ? Math.abs(stretchPercent)
        : 0;
  const residualViolation = (residualSec) => {
    const over = Math.max(0, residualSec - allowedSec);
    if (over <= 0) return 0;
    return allowedSec > 0 ? over / allowedSec : over / 0.001;
  };

  const stretchPenalty = stretchViolation + residualViolation(maxPointResidual);
  const offsetOnlyPenalty = residualViolation(offsetOnlyResidual);

  let option;
  if (stretchValid && Math.abs(stretchPercent) > 1e-9) {
    option = stretchOption;
  } else if (offsetOnlyValid) {
    option = offsetOnlyOption;
  } else if (stretchValid) {
    option = stretchOption;
  } else if (stretchPenalty < offsetOnlyPenalty) {
    option = stretchOption;
  } else {
    option = offsetOnlyOption;
  }

  const valid = stretchValid || offsetOnlyValid;
  const penalty = option.kind === 'stretch' ? stretchPenalty : offsetOnlyPenalty;

  return {
    s,
    e,
    length,
    pointCount: segPoints.length,
    outlierCount: segOutliers.length,
    localFit,
    option,
    valid,
    penalty,
    stretchValid,
    offsetOnlyValid,
    maxPointResidual,
    offsetOnlyResidual,
  };
}

function compareCost(a, b) {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] < b[i] - 1e-15) return -1;
    if (a[i] > b[i] + 1e-15) return 1;
  }
  return 0;
}

function buildSegmentedPlan({
  points,
  inlierIndices,
  outlierIndices,
  globalFit,
  clipLengthSec,
  policy,
  opts,
}) {
  const eps = opts.eps;
  const inlierPoints = inlierIndices
    .map((index) => {
      const point = points[index];
      return {
        index,
        t: point.videoSec,
        y: point.audioSec - point.videoSec,
        weight: Math.max(point.confidence, 0.001),
      };
    })
    .sort((a, b) => a.t - b.t || a.index - b.index);

  const boundarySet = new Set([0, clipLengthSec]);
  for (let i = 0; i < inlierPoints.length - 1; i += 1) {
    const mid = (inlierPoints[i].t + inlierPoints[i + 1].t) / 2;
    if (mid > eps && mid < clipLengthSec - eps) boundarySet.add(mid);
  }
  const bounds = [...boundarySet]
    .sort((a, b) => a - b)
    .filter((value, index, array) => index === 0 || Math.abs(value - array[index - 1]) > 1e-9);

  const m = bounds.length;
  const cache = new Map();

  function getSegment(i, j) {
    const key = `${i}:${j}`;
    if (cache.has(key)) return cache.get(key);
    const evaluated = evaluateSegment({
      bounds,
      i,
      j,
      inlierPoints,
      allPoints: points,
      outlierIndices,
      globalFit,
      policy,
      opts,
    });
    cache.set(key, evaluated);
    return evaluated;
  }

  function runDp(requireValid) {
    const dp = new Array(m).fill(null);
    dp[0] = { cost: [0, 0, 0], picks: [] };

    for (let j = 1; j < m; j += 1) {
      for (let i = 0; i < j; i += 1) {
        if (!dp[i]) continue;
        const evaluated = getSegment(i, j);
        if (!evaluated) continue;
        if (requireValid && !evaluated.valid) continue;

        const stepCost = requireValid
          ? [1, evaluated.option.residualSec, Math.abs(evaluated.option.stretchPercent)]
          : [evaluated.penalty, 1, evaluated.option.residualSec];

        const cost = [
          dp[i].cost[0] + stepCost[0],
          dp[i].cost[1] + stepCost[1],
          dp[i].cost[2] + stepCost[2],
        ];

        if (!dp[j] || compareCost(cost, dp[j].cost) < 0) {
          dp[j] = { cost, picks: [...dp[i].picks, { i, j, evaluated }] };
        }
      }
    }

    return dp[m - 1];
  }

  let dpResult = runDp(true);
  let valid = Boolean(dpResult);
  if (!dpResult) {
    dpResult = runDp(false);
    valid = false;
  }

  if (!dpResult) {
    // 이론상 도달 불가(최소 구간 길이 <= 클립 길이, 인라이어 >= 2).
    const segment = {
      index: 1,
      startSec: 0,
      endSec: clipLengthSec,
      lengthSec: clipLengthSec,
      correction: 'stretch',
      stretchRatio: 1 + globalFit.slope,
      stretchPercent: globalFit.slope * 100,
      driftPpm: globalFit.slope * 1e6,
      startOffsetMs: globalFit.intercept * 1000,
      endOffsetMs: (globalFit.intercept + globalFit.slope * clipLengthSec) * 1000,
      expectedResidualOffsetMs: 0,
      estimatedLocalDriftPpm: globalFit.slope * 1e6,
      pointCount: inlierIndices.length,
      outlierCount: outlierIndices.length,
    };
    return { valid: false, segments: [segment] };
  }

  const segments = dpResult.picks.map(({ evaluated }, index) => ({
    index: index + 1,
    startSec: evaluated.s,
    endSec: evaluated.e,
    lengthSec: evaluated.length,
    correction: evaluated.option.kind,
    stretchRatio: evaluated.option.stretchRatio,
    stretchPercent: evaluated.option.stretchPercent,
    driftPpm: evaluated.option.driftPpm,
    startOffsetMs: evaluated.option.startOffsetSec * 1000,
    endOffsetMs: evaluated.option.endOffsetSec * 1000,
    expectedResidualOffsetMs: evaluated.option.residualSec * 1000,
    estimatedLocalDriftPpm: evaluated.localFit.slope * 1e6,
    pointCount: evaluated.pointCount,
    outlierCount: evaluated.outlierCount,
  }));

  return { valid, segments };
}

/**
 * 싱크 포인트/클립 길이/정책을 분석해 보정 계획과 마크다운 요약을 반환한다.
 *
 * @param {object} input
 * @param {Array<{videoSec:number,audioSec:number,confidence:number}>} input.points
 * @param {number} input.clipLengthSec
 * @param {{allowedOffsetMs:number,maxStretchPercent:number,minSegmentLengthSec:number,pitchPreserve:boolean}} input.policy
 * @param {object} [options]
 */
export function analyzeSyncPlan(input, options = {}) {
  const opts = { ...DEFAULT_ANALYSIS_OPTIONS, ...options };
  const validation = validateInput(input);
  if (validation.errors.length > 0) {
    return buildInvalidResult(input, validation.errors);
  }

  const { points, clipLengthSec: clipLength, policy } = validation.normalized;
  const allowedSec = policy.allowedOffsetMs / 1000;
  const maxStretchPercent = policy.maxStretchPercent;
  const eps = opts.eps;

  const robust = fitRobustLine(points, opts);
  const fit = robust.fit;
  const { inlierIndices, outlierIndices } = robust;

  const driftPpm = fit.slope * 1e6;
  const stretchPercent = fit.slope * 100;
  const stretchRatio = 1 + fit.slope;
  const initialOffsetMs = fit.intercept * 1000;

  const pointResults = points.map((point, index) => {
    const offsetSec = point.audioSec - point.videoSec;
    const predictedOffsetSec = predictOffset(fit, point.videoSec);
    const residualSec = offsetSec - predictedOffsetSec;
    return {
      index,
      videoSec: point.videoSec,
      audioSec: point.audioSec,
      confidence: point.confidence,
      offsetMs: offsetSec * 1000,
      predictedOffsetMs: predictedOffsetSec * 1000,
      residualMs: residualSec * 1000,
      isOutlier: outlierIndices.includes(index),
    };
  });

  const outliers = pointResults
    .filter((point) => point.isOutlier)
    .map((point) => ({
      index: point.index,
      videoSec: point.videoSec,
      audioSec: point.audioSec,
      confidence: point.confidence,
      offsetMs: point.offsetMs,
      predictedOffsetMs: point.predictedOffsetMs,
      residualMs: point.residualMs,
    }));

  const inlierResiduals = inlierIndices.map((index) => {
    const point = points[index];
    const offsetSec = point.audioSec - point.videoSec;
    return offsetSec - predictOffset(fit, point.videoSec);
  });
  const maxInlierResidualSec = inlierResiduals.length
    ? Math.max(...inlierResiduals.map((residual) => Math.abs(residual)))
    : 0;

  const offsetOnlyResidualCandidates = inlierIndices.map((index) => {
    const point = points[index];
    const offsetSec = point.audioSec - point.videoSec;
    return Math.abs(offsetSec - fit.intercept);
  });
  offsetOnlyResidualCandidates.push(Math.abs(fit.slope * clipLength));
  const offsetOnlyMaxResidualSec = Math.max(...offsetOnlyResidualCandidates, 0);

  const offsetOnlySufficient = offsetOnlyMaxResidualSec <= allowedSec + eps;
  const stretchWithinPolicy = Math.abs(stretchPercent) <= maxStretchPercent + eps;
  const stretchResidualWithinPolicy = maxInlierResidualSec <= allowedSec + eps;
  const singleStretchSufficient = stretchWithinPolicy && stretchResidualWithinPolicy;

  const issues = [];

  if (outlierIndices.length > 0) {
    issues.push(
      makeIssue(
        'warning',
        'OUTLIERS_DETECTED',
        `아웃라이어 ${outlierIndices.length}개를 검출해 적합에서 제외했습니다: [${outlierIndices.join(', ')}]`,
      ),
    );
  }

  let mode;
  let segments;

  if (offsetOnlySufficient) {
    mode = 'offset-only';
    segments = [
      {
        index: 1,
        startSec: 0,
        endSec: clipLength,
        lengthSec: clipLength,
        correction: 'offset-only',
        stretchRatio: 1,
        stretchPercent: 0,
        driftPpm: 0,
        startOffsetMs: initialOffsetMs,
        endOffsetMs: initialOffsetMs,
        expectedResidualOffsetMs: offsetOnlyMaxResidualSec * 1000,
        estimatedLocalDriftPpm: driftPpm,
        pointCount: inlierIndices.length,
        outlierCount: outlierIndices.length,
      },
    ];
  } else if (singleStretchSufficient) {
    mode = 'stretch';
    segments = [
      {
        index: 1,
        startSec: 0,
        endSec: clipLength,
        lengthSec: clipLength,
        correction: 'stretch',
        stretchRatio,
        stretchPercent,
        driftPpm,
        startOffsetMs: initialOffsetMs,
        endOffsetMs: (fit.intercept + fit.slope * clipLength) * 1000,
        expectedResidualOffsetMs: maxInlierResidualSec * 1000,
        estimatedLocalDriftPpm: driftPpm,
        pointCount: inlierIndices.length,
        outlierCount: outlierIndices.length,
      },
    ];

    if (
      maxStretchPercent > 0 &&
      Math.abs(stretchPercent) > opts.nearLimitRatio * maxStretchPercent + eps
    ) {
      issues.push(
        makeIssue(
          'warning',
          'STRETCH_NEAR_LIMIT',
          `스트레치 비율 ${stretchPercent.toFixed(4)}%가 정책 상한 ${maxStretchPercent}%의 ${Math.round(
            opts.nearLimitRatio * 100,
          )}%를 넘습니다.`,
        ),
      );
    }
  } else {
    mode = 'segmented';

    if (!stretchWithinPolicy) {
      issues.push(
        makeIssue(
          'warning',
          'STRETCH_LIMIT_EXCEEDED',
          `단일 스트레치 비율 ${stretchPercent.toFixed(4)}%가 정책 상한 ${maxStretchPercent}%를 초과합니다.`,
        ),
      );
    }
    if (!stretchResidualWithinPolicy) {
      issues.push(
        makeIssue(
          'warning',
          'RESIDUAL_LIMIT_EXCEEDED',
          `단일 스트레치 후 최대 잔차 ${(maxInlierResidualSec * 1000).toFixed(2)}ms가 허용 오프셋 ${policy.allowedOffsetMs}ms를 초과합니다.`,
        ),
      );
    }
    issues.push(
      makeIssue(
        'warning',
        'SEGMENTATION_REQUIRED',
        `단일 보정으로 정책을 만족하지 못해 구간 분할 보정이 필요합니다 (최소 구간 ${policy.minSegmentLengthSec}s).`,
      ),
    );

    const segmented = buildSegmentedPlan({
      points,
      inlierIndices,
      outlierIndices,
      globalFit: fit,
      clipLengthSec: clipLength,
      policy,
      opts,
    });
    segments = segmented.segments;

    if (!segmented.valid) {
      issues.push(
        makeIssue(
          'error',
          'SEGMENTATION_INFEASIBLE',
          '최소 구간 길이와 정책 상한을 만족하는 유효한 구간 분할을 찾지 못했습니다.',
        ),
      );
    } else if (
      maxStretchPercent > 0 &&
      segments.some(
        (segment) =>
          Math.abs(segment.stretchPercent) > opts.nearLimitRatio * maxStretchPercent + eps,
      )
    ) {
      issues.push(
        makeIssue(
          'warning',
          'SEGMENT_STRETCH_NEAR_LIMIT',
          '일부 구간의 스트레치 비율이 정책 상한에 근접했습니다.',
        ),
      );
    }
  }

  const status = statusFromIssues(issues);
  const method = methodFor(mode, policy.pitchPreserve, segments);

  const analysis = {
    clipLengthSec: clipLength,
    policy: { ...policy },
    driftPpm,
    initialOffsetMs,
    stretchRatio,
    stretchPercent,
    offsetOnlyMaxResidualMs: offsetOnlyMaxResidualSec * 1000,
    maxInlierResidualMs: maxInlierResidualSec * 1000,
    inlierCount: inlierIndices.length,
    outlierCount: outlierIndices.length,
    pointCount: points.length,
    offsetOnlySufficient,
    singleStretchSufficient,
    segmentationRequired: mode === 'segmented',
    regression: {
      slope: fit.slope,
      interceptSec: fit.intercept,
      weightSum: fit.weightSum,
    },
  };

  const plan = {
    schemaVersion: SCHEMA_VERSION,
    generator: 'cb-montasyncdrift',
    mode,
    status,
    method,
    clipLengthSec: clipLength,
    policy: { ...policy },
    summary: {
      driftPpm,
      initialOffsetMs,
      stretchRatio,
      stretchPercent,
      inlierCount: inlierIndices.length,
      outlierCount: outlierIndices.length,
      maxInlierResidualMs: maxInlierResidualSec * 1000,
      offsetOnlyMaxResidualMs: offsetOnlyMaxResidualSec * 1000,
      offsetOnlySufficient,
      singleStretchSufficient,
      segmentationRequired: mode === 'segmented',
    },
    segments,
    outliers,
    issues,
  };

  const result = {
    status,
    mode,
    issues,
    analysis,
    points: pointResults,
    outliers,
    segments,
    plan,
  };
  result.markdown = renderMarkdownReport(result);
  return result;
}
