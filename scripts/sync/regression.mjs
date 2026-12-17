/**
 * 순수 회귀/통계 유틸리티.
 * 모든 시각/오프셋 단위는 초(sec)다.
 */

export const MAD_SCALE = 1.4826;
export const EPSILON = 1e-12;

export function median(values) {
  if (!Array.isArray(values) || values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * 가중 최소제곱 직선 적합.
 * samples: [{ t, y, weight? }]
 * 반환: { slope, intercept, weightSum, degenerate }
 */
export function fitWeightedLine(samples) {
  if (!Array.isArray(samples) || samples.length === 0) {
    return { slope: 0, intercept: 0, weightSum: 0, degenerate: true };
  }

  let weightSum = 0;
  let weightedT = 0;
  let weightedY = 0;

  for (const sample of samples) {
    const weight = Number.isFinite(sample.weight) && sample.weight > 0 ? sample.weight : 1;
    weightSum += weight;
    weightedT += weight * sample.t;
    weightedY += weight * sample.y;
  }

  if (weightSum <= 0) {
    return { slope: 0, intercept: 0, weightSum: 0, degenerate: true };
  }

  const meanT = weightedT / weightSum;
  const meanY = weightedY / weightSum;

  let numerator = 0;
  let denominator = 0;
  for (const sample of samples) {
    const weight = Number.isFinite(sample.weight) && sample.weight > 0 ? sample.weight : 1;
    const dt = sample.t - meanT;
    numerator += weight * dt * (sample.y - meanY);
    denominator += weight * dt * dt;
  }

  if (denominator <= 1e-15) {
    return { slope: 0, intercept: meanY, weightSum, degenerate: true };
  }

  const slope = numerator / denominator;
  const intercept = meanY - slope * meanT;
  return { slope, intercept, weightSum, degenerate: false };
}

/**
 * Theil-Sen 중앙값 기반 기울기 추정 (아웃라이어에 강건한 초기 시드).
 * 신뢰도 가중은 사용하지 않는다. 최종 적합은 fitWeightedLine으로 수행한다.
 */
export function theilSenLine(samples) {
  if (!Array.isArray(samples) || samples.length < 2) {
    return fitWeightedLine(samples);
  }

  const slopes = [];
  for (let i = 0; i < samples.length; i += 1) {
    for (let j = i + 1; j < samples.length; j += 1) {
      const dt = samples[j].t - samples[i].t;
      if (Math.abs(dt) <= EPSILON) continue;
      slopes.push((samples[j].y - samples[i].y) / dt);
    }
  }

  if (slopes.length === 0) {
    return fitWeightedLine(samples);
  }

  const slope = median(slopes);
  const intercepts = samples.map((sample) => sample.y - slope * sample.t);
  const intercept = median(intercepts);
  return { slope, intercept };
}

export function predictOffset(fit, videoSec) {
  return fit.intercept + fit.slope * videoSec;
}

export function residualAt(fit, videoSec, offsetSec) {
  return offsetSec - predictOffset(fit, videoSec);
}

/**
 * 강건 선형 적합:
 * 1) Theil-Sen 시드(또는 2점 WLS)
 * 2) 잔차 중앙값/MAD 기반 아웃라이어 검출 및 반복 제거
 * 3) 인라이어에 대한 신뢰도 가중 최소제곱 최종 적합
 *
 * points: [{ videoSec, audioSec, confidence }]
 */
export function fitRobustLine(points, options = {}) {
  const sigmaThreshold = options.sigmaThreshold ?? 3.5;
  const minOutlierResidualSec = options.minOutlierResidualSec ?? 0.005;
  const maxIterations = options.maxOutlierIterations ?? 3;

  const samples = points.map((point, index) => ({
    index,
    t: point.videoSec,
    y: point.audioSec - point.videoSec,
    weight: Math.max(point.confidence ?? 1, 0.001),
  }));

  let inlierIndices = samples.map((sample) => sample.index);
  const removed = new Set();

  let fit = samples.length >= 3 ? theilSenLine(samples) : fitWeightedLine(samples);

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    const residuals = inlierIndices.map((index) => {
      const sample = samples[index];
      return residualAt(fit, sample.t, sample.y);
    });

    const med = median(residuals);
    const absDeviations = residuals.map((residual) => Math.abs(residual - med));
    const mad = median(absDeviations);
    const sigma = MAD_SCALE * mad;
    const threshold = Math.max(sigmaThreshold * sigma, minOutlierResidualSec);

    const newlyDetected = [];
    for (let i = 0; i < inlierIndices.length; i += 1) {
      if (Math.abs(residuals[i] - med) > threshold) {
        newlyDetected.push(inlierIndices[i]);
      }
    }

    if (newlyDetected.length === 0) break;

    const newlyDetectedSet = new Set(newlyDetected);
    const remaining = inlierIndices.filter((index) => !newlyDetectedSet.has(index));
    if (remaining.length < 2) break;

    for (const index of newlyDetected) removed.add(index);
    inlierIndices = remaining;

    const remainingSamples = samples.filter((sample) => inlierIndices.includes(sample.index));
    fit = fitWeightedLine(remainingSamples);
  }

  const inlierSamples = samples.filter((sample) => inlierIndices.includes(sample.index));
  const finalFit = fitWeightedLine(inlierSamples);

  return {
    fit: finalFit,
    inlierIndices: [...inlierIndices].sort((a, b) => a - b),
    outlierIndices: [...removed].sort((a, b) => a - b),
    samples,
  };
}
