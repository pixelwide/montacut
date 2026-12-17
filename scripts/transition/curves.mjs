/**
 * 오디오 페이드/크로스페이드 곡선 유틸리티 (의존성 없음)
 */

export const BUILTIN_CURVES = Object.freeze([
  "linear",
  "equal-power",
  "equal-gain",
  "s-curve",
]);

export const CROSSFADE_CURVES = Object.freeze([
  "equal-power",
  "equal-gain",
  "linear",
  "s-curve",
]);

export const FADE_CURVES = Object.freeze([...BUILTIN_CURVES, "custom"]);

export function clamp01(value) {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function smoothstep(t) {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

export function normalizePoints(points) {
  if (!Array.isArray(points)) return null;
  return points.map((point) => {
    if (Array.isArray(point)) {
      return { t: Number(point[0]), gain: Number(point[1]) };
    }
    if (point && typeof point === "object") {
      return { t: Number(point.t), gain: Number(point.gain) };
    }
    return { t: Number.NaN, gain: Number.NaN };
  });
}

export function interpolatePoints(points, x) {
  const pts = normalizePoints(points);
  if (!pts || pts.length === 0) {
    throw new Error("곡선 점이 비어 있습니다.");
  }
  const t = clamp01(x);
  if (t <= pts[0].t) return pts[0].gain;
  if (t >= pts[pts.length - 1].t) return pts[pts.length - 1].gain;
  for (let i = 1; i < pts.length; i += 1) {
    if (t <= pts[i].t) {
      const prev = pts[i - 1];
      const next = pts[i];
      const span = next.t - prev.t;
      if (span <= 0) return next.gain;
      const ratio = (t - prev.t) / span;
      return prev.gain + (next.gain - prev.gain) * ratio;
    }
  }
  return pts[pts.length - 1].gain;
}

/**
 * 페이드 곡선 값.
 * direction: "in"이면 0 -> 1, "out"이면 1 -> 0.
 * points가 주어지면(커스텀 곡선) 점 사이를 선형 보간한다.
 */
export function curveValue(curve, t, direction = "in", points = null) {
  const x = clamp01(t);
  if (points) {
    return interpolatePoints(points, x);
  }
  switch (curve) {
    case "linear":
    case "equal-gain":
      return direction === "in" ? x : 1 - x;
    case "equal-power":
      return direction === "in"
        ? Math.sin((x * Math.PI) / 2)
        : Math.cos((x * Math.PI) / 2);
    case "s-curve": {
      const s = smoothstep(x);
      return direction === "in" ? s : 1 - s;
    }
    default:
      throw new Error(`알 수 없는 페이드 곡선: ${String(curve)}`);
  }
}

/**
 * 크로스페이드 기본 쌍 (나가는 곡선, 들어오는 곡선).
 */
export function defaultCrossfadePair(curve, t) {
  const x = clamp01(t);
  switch (curve) {
    case "equal-power":
      return {
        out: Math.cos((x * Math.PI) / 2),
        in: Math.sin((x * Math.PI) / 2),
      };
    case "equal-gain":
    case "linear":
      return { out: 1 - x, in: x };
    case "s-curve": {
      const s = smoothstep(x);
      return { out: 1 - s, in: s };
    }
    default:
      throw new Error(`알 수 없는 크로스페이드 곡선: ${String(curve)}`);
  }
}

/**
 * 크로스페이드 시점 t의 두 게인 값.
 * outPoints/inPoints가 있으면 기본 곡선 대신 해당 점을 보간해 사용한다.
 */
export function crossfadeGains(curve, t, overrides = {}) {
  const x = clamp01(t);
  const base = defaultCrossfadePair(curve, x);
  return {
    out: overrides.outPoints
      ? interpolatePoints(overrides.outPoints, x)
      : base.out,
    in: overrides.inPoints
      ? interpolatePoints(overrides.inPoints, x)
      : base.in,
  };
}

/**
 * 곡선 단조성/범위/끝점을 샘플 격자로 검사한다.
 * 반환: { monotonic, rangeOk, endpointsOk, min, max, sampleCount }
 */
export function analyzeCurveShape(
  curve,
  direction,
  points = null,
  steps = 256,
  epsilon = 1e-9,
) {
  const count = Number.isInteger(steps) && steps >= 1 ? steps : 256;
  let previous = null;
  let monotonic = true;
  let rangeOk = true;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;

  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    const gain = curveValue(curve, t, direction, points);
    if (!Number.isFinite(gain) || gain < -epsilon || gain > 1 + epsilon) {
      rangeOk = false;
    }
    if (Number.isFinite(gain)) {
      min = Math.min(min, gain);
      max = Math.max(max, gain);
    }
    if (previous !== null) {
      if (direction === "in" && gain < previous - epsilon) monotonic = false;
      if (direction === "out" && gain > previous + epsilon) monotonic = false;
    }
    previous = gain;
  }

  const startGain = curveValue(curve, 0, direction, points);
  const endGain = curveValue(curve, 1, direction, points);
  const expectedStart = direction === "in" ? 0 : 1;
  const expectedEnd = direction === "in" ? 1 : 0;
  const endpointsOk =
    Math.abs(startGain - expectedStart) <= 1e-6 &&
    Math.abs(endGain - expectedEnd) <= 1e-6;

  return {
    monotonic,
    rangeOk,
    endpointsOk,
    min,
    max,
    startGain,
    endGain,
    sampleCount: count + 1,
  };
}

/**
 * 크로스페이드 합 정합 검사.
 * equal-power: out^2 + in^2 ≈ 1
 * equal-gain/linear/s-curve: out + in ≈ 1
 */
export function evaluateCrossfadeSum(
  curve,
  outPoints,
  inPoints,
  samples = 512,
  tolerance = 0.01,
) {
  const count = Number.isInteger(samples) && samples >= 2 ? samples : 512;
  const rule = curve === "equal-power" ? "equal-power" : "equal-gain";
  let maxDeviation = 0;
  let at = 0;

  for (let i = 0; i < count; i += 1) {
    const t = i / (count - 1);
    const gains = crossfadeGains(curve, t, { outPoints, inPoints });
    const deviation =
      rule === "equal-power"
        ? Math.abs(gains.out * gains.out + gains.in * gains.in - 1)
        : Math.abs(gains.out + gains.in - 1);
    if (deviation > maxDeviation) {
      maxDeviation = deviation;
      at = t;
    }
  }

  return {
    rule,
    maxDeviation,
    at,
    tolerance,
    ok: maxDeviation <= tolerance,
    samples: count,
  };
}
