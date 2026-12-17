/**
 * 이징 곡선 계산과 cubic-bezier 제어점 검증.
 *
 * 명명 이징 수식 (진행률 t는 0~1):
 * - linear:      t
 * - hold:        0 (구간 시작 값 고정)
 * - ease-in:     t^2
 * - ease-out:    1 - (1 - t)^2
 * - ease-in-out: t < 0.5 ? 2t^2 : 1 - (-2t + 2)^2 / 2
 * - cubic-bezier(x1,y1,x2,y2): x(u)=t를 만족하는 u를 찾아 y(u) 계산
 */

import { KeyframeError, isFiniteNumber } from './errors.mjs';

export const NAMED_EASINGS = Object.freeze([
  'linear',
  'hold',
  'ease-in',
  'ease-out',
  'ease-in-out',
]);

/**
 * @param {string} type
 * @returns {boolean}
 */
function isNamedEasing(type) {
  return typeof type === 'string' && NAMED_EASINGS.includes(type);
}

/**
 * 입력 이징을 정규화한다.
 * cubic-bezier의 x1/x2가 0~1을 벗어나면 선형으로 대체하고 경고를 반환한다.
 * 제어점 자체가 NaN/Infinity이거나 개수가 맞지 않으면 오류를 던진다.
 *
 * @param {unknown} easing
 * @param {Record<string, unknown>} [context]
 * @returns {{ easing: Record<string, unknown>, warning: Record<string, unknown> | null }}
 */
export function normalizeEasing(easing, context = {}) {
  if (easing === undefined) {
    return { easing: { type: 'linear' }, warning: null };
  }

  if (typeof easing === 'string') {
    const type = easing.trim();
    if (isNamedEasing(type)) {
      return { easing: { type }, warning: null };
    }
    throw new KeyframeError(
      'INVALID_EASING',
      `지원하지 않는 이징 방식입니다: ${easing}`,
      { ...context, easing },
    );
  }

  if (!easing || typeof easing !== 'object' || Array.isArray(easing)) {
    throw new KeyframeError(
      'INVALID_EASING',
      '이징은 문자열 또는 cubic-bezier 객체여야 합니다.',
      { ...context, easing: String(easing) },
    );
  }

  let type = easing.type ?? easing.name;
  const hasBezierFields = Array.isArray(easing.points)
    || Array.isArray(easing.controlPoints)
    || 'x1' in easing
    || 'y1' in easing
    || 'x2' in easing
    || 'y2' in easing;

  if (type === undefined && hasBezierFields) {
    type = 'cubic-bezier';
  }

  if (isNamedEasing(type)) {
    return { easing: { type }, warning: null };
  }

  if (type !== 'cubic-bezier') {
    throw new KeyframeError(
      'INVALID_EASING',
      `지원하지 않는 이징 방식입니다: ${String(type)}`,
      { ...context, easing },
    );
  }

  let points;
  if (Array.isArray(easing.points)) {
    points = easing.points;
  } else if (Array.isArray(easing.controlPoints)) {
    points = easing.controlPoints;
  } else {
    points = [easing.x1, easing.y1, easing.x2, easing.y2];
  }

  if (points.length !== 4) {
    throw new KeyframeError(
      'INVALID_EASING',
      'cubic-bezier에는 제어점 4개(x1, y1, x2, y2)가 필요합니다.',
      { ...context, points: points.length },
    );
  }

  const numericPoints = points.map((point, index) => {
    if (!isFiniteNumber(point)) {
      throw new KeyframeError(
        'NAN_INPUT',
        `cubic-bezier 제어점[${index}]이 NaN이거나 유한한 숫자가 아닙니다.`,
        { ...context, pointIndex: index },
      );
    }
    return point;
  });

  const [x1, y1, x2, y2] = numericPoints;

  if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) {
    return {
      easing: {
        type: 'linear',
        requestedType: 'cubic-bezier',
        points: [...numericPoints],
        fallback: true,
        fallbackReason: 'INVALID_BEZIER_CONTROL_POINT',
      },
      warning: {
        code: 'INVALID_BEZIER_CONTROL_POINT',
        message: 'cubic-bezier 제어점 x1, x2는 0~1 범위여야 하므로 선형 보간으로 대체했습니다.',
        points: [...numericPoints],
        ...context,
      },
    };
  }

  return {
    easing: {
      type: 'cubic-bezier',
      points: [...numericPoints],
      x1,
      y1,
      x2,
      y2,
    },
    warning: null,
  };
}

function bezierAxis(u, p1, p2) {
  const inv = 1 - u;
  return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u;
}

function bezierDerivative(u, p1, p2) {
  const inv = 1 - u;
  return 3 * inv * inv * p1 + 6 * inv * u * (p2 - p1) + 3 * u * u * (1 - p2);
}

/**
 * cubic-bezier(x1,y1,x2,y2)에서 진행률 x=t에 대한 y를 계산한다.
 * x1/x2가 0~1이면 x(u)는 단조 증가하므로 Newton법 후 이분법으로 안정적으로 푼다.
 *
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @param {number} t
 * @returns {number}
 */
export function solveCubicBezier(x1, y1, x2, y2, t) {
  if (!isFiniteNumber(t)) {
    throw new KeyframeError('NAN_INPUT', '이징 진행률이 NaN이거나 유한한 숫자가 아닙니다.');
  }
  if (t <= 0) return 0;
  if (t >= 1) return 1;

  let u = t;
  for (let iteration = 0; iteration < 8; iteration += 1) {
    const x = bezierAxis(u, x1, x2) - t;
    if (Math.abs(x) < 1e-9) break;
    const derivative = bezierDerivative(u, x1, x2);
    if (Math.abs(derivative) < 1e-12) break;
    const next = u - x / derivative;
    if (next < 0 || next > 1) {
      break;
    }
    u = next;
  }

  let residual = bezierAxis(u, x1, x2) - t;
  if (Math.abs(residual) > 1e-7) {
    let low = 0;
    let high = 1;
    for (let iteration = 0; iteration < 64; iteration += 1) {
      const middle = (low + high) / 2;
      const value = bezierAxis(middle, x1, x2) - t;
      if (Math.abs(value) < 1e-12) {
        low = middle;
        high = middle;
        break;
      }
      if (value < 0) {
        low = middle;
      } else {
        high = middle;
      }
    }
    u = (low + high) / 2;
  }

  return bezierAxis(u, y1, y2);
}

/**
 * 정규화된 이징 또는 문자열 이징에 대해 진행률 t의 곡선값을 반환한다.
 * t는 0~1로 클램프한다.
 *
 * @param {string | Record<string, unknown>} easing
 * @param {number} t
 * @returns {number}
 */
export function easeProgress(easing, t) {
  if (!isFiniteNumber(t)) {
    throw new KeyframeError('NAN_INPUT', '이징 진행률이 NaN이거나 유한한 숫자가 아닙니다.');
  }
  const clampedT = Math.min(1, Math.max(0, t));
  const normalized = typeof easing === 'string' ? { type: easing } : easing;

  if (!normalized || typeof normalized !== 'object') {
    throw new KeyframeError('INVALID_EASING', '이징 객체가 올바르지 않습니다.');
  }

  switch (normalized.type) {
    case 'linear':
      return clampedT;
    case 'hold':
      return 0;
    case 'ease-in':
      return clampedT * clampedT;
    case 'ease-out': {
      const inv = 1 - clampedT;
      return 1 - inv * inv;
    }
    case 'ease-in-out':
      return clampedT < 0.5
        ? 2 * clampedT * clampedT
        : 1 - ((-2 * clampedT + 2) ** 2) / 2;
    case 'cubic-bezier': {
      let points;
      if (Array.isArray(normalized.points)) {
        points = normalized.points;
      } else if (Array.isArray(normalized.controlPoints)) {
        points = normalized.controlPoints;
      } else {
        points = [normalized.x1, normalized.y1, normalized.x2, normalized.y2];
      }
      if (points.length !== 4 || !points.every(isFiniteNumber)) {
        throw new KeyframeError('INVALID_EASING', 'cubic-bezier 제어점 4개가 유효한 숫자가 아닙니다.');
      }
      const [x1, y1, x2, y2] = points;
      if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) {
        // 직접 호출된 비정규화 객체도 안전하게 선형으로 대체한다.
        return clampedT;
      }
      return solveCubicBezier(x1, y1, x2, y2, clampedT);
    }
    default:
      throw new KeyframeError(
        'INVALID_EASING',
        `지원하지 않는 이징 방식입니다: ${String(normalized.type)}`,
      );
  }
}

/**
 * 결과에 싣기 좋은 이징 사본을 만든다.
 * @param {Record<string, unknown>} easing
 * @returns {Record<string, unknown>}
 */
export function describeEasing(easing) {
  const copy = { ...easing };
  if (Array.isArray(easing.points)) {
    copy.points = [...easing.points];
  }
  return copy;
}
