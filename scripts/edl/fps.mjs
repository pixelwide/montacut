/**
 * 지원 프레임레이트 카탈로그와 정규화 유틸리티.
 * 모든 비율은 정확한 유리수(num/den)로 보관한다.
 */

export class FpsError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'FpsError';
    this.code = code;
    this.details = details;
  }
}

const RAW_CATALOG = [
  { id: '23.976', label: '23.976', num: 24000, den: 1001, nominal: 24, supportsDropFrame: false },
  { id: '24', label: '24', num: 24, den: 1, nominal: 24, supportsDropFrame: false },
  { id: '25', label: '25', num: 25, den: 1, nominal: 25, supportsDropFrame: false },
  { id: '29.97', label: '29.97', num: 30000, den: 1001, nominal: 30, supportsDropFrame: true },
  { id: '30', label: '30', num: 30, den: 1, nominal: 30, supportsDropFrame: false },
  { id: '59.94', label: '59.94', num: 60000, den: 1001, nominal: 60, supportsDropFrame: true },
  { id: '60', label: '60', num: 60, den: 1, nominal: 60, supportsDropFrame: false },
];

function freezeDescriptor(entry) {
  return Object.freeze({
    ...entry,
    actual: entry.num / entry.den,
  });
}

export const FPS_CATALOG = Object.freeze(
  Object.fromEntries(RAW_CATALOG.map((entry) => [entry.id, freezeDescriptor(entry)])),
);

export const SUPPORTED_FPS_LABELS = Object.freeze(Object.keys(FPS_CATALOG));

function findCatalogByRational(num, den) {
  for (const entry of Object.values(FPS_CATALOG)) {
    if (entry.num * den === num * entry.den) return entry;
  }
  return null;
}

function parseRationalString(input) {
  const match = /^\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/.exec(input);
  if (!match) return null;
  const num = Number(match[1]);
  const den = Number(match[2]);
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) return null;
  return { num, den };
}

/**
 * 숫자, 라벨 문자열, 유리수 문자열("24000/1001"), 객체({num,den} 또는 {fps})를
 * 표준 fps 디스크립터로 정규화한다.
 */
export function normalizeFps(input) {
  if (input && typeof input === 'object') {
    if (input.num !== undefined && input.den !== undefined) {
      return normalizeFps(`${input.num}/${input.den}`);
    }
    if (input.fps !== undefined) {
      return normalizeFps(input.fps);
    }
    throw new FpsError('UNSUPPORTED_FPS', `지원하지 않는 fps 객체입니다: ${JSON.stringify(input)}`);
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (Object.prototype.hasOwnProperty.call(FPS_CATALOG, trimmed)) {
      return FPS_CATALOG[trimmed];
    }
    const rational = parseRationalString(trimmed);
    if (rational) {
      const found = findCatalogByRational(rational.num, rational.den);
      if (found) return found;
    }
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) return normalizeFps(numeric);
    throw new FpsError('UNSUPPORTED_FPS', `지원하지 않는 fps 문자열입니다: "${input}"`, { input });
  }

  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) {
      throw new FpsError('UNSUPPORTED_FPS', `fps는 양의 유한수여야 합니다: ${input}`, { input });
    }
    // 표기 오차(예: 23.976 vs 23.976023...)를 흡수하기 위해 0.001 이내로 매칭한다.
    let best = null;
    let bestDiff = Infinity;
    for (const entry of Object.values(FPS_CATALOG)) {
      const diff = Math.abs(entry.actual - input);
      if (diff < bestDiff) {
        best = entry;
        bestDiff = diff;
      }
    }
    if (best && bestDiff <= 0.001) return best;
    throw new FpsError(
      'UNSUPPORTED_FPS',
      `지원하지 않는 fps입니다: ${input} (지원: ${SUPPORTED_FPS_LABELS.join(', ')})`,
      { input, supported: SUPPORTED_FPS_LABELS },
    );
  }

  throw new FpsError('UNSUPPORTED_FPS', `fps 값이 필요합니다: ${String(input)}`, { input });
}

export function fpsToNumber(fps) {
  const d = normalizeFps(fps);
  return d.num / d.den;
}

export function fpsEquals(a, b) {
  const da = normalizeFps(a);
  const db = normalizeFps(b);
  return da.num * db.den === db.num * da.den;
}

export function supportsDropFrame(fps) {
  return normalizeFps(fps).supportsDropFrame;
}

/**
 * 드롭프레임 프레임 수를 반환한다.
 * - 숫자(명목 fps 30/60)는 기존 `scripts/edl/timecode.mjs` EDL API 호환 모드
 * - 문자열/디스크립터는 카탈로그 fps 기준 모드 (29.97=2, 59.94=4, 나머지=0)
 */
export function dropFramesPerMinute(fps) {
  if (typeof fps === 'number') {
    if (fps === 30) return 2;
    if (fps === 60) return 4;
    return 0;
  }
  const d = normalizeFps(fps);
  if (!d.supportsDropFrame) return 0;
  // 29.97 DF: 분당 2프레임, 59.94 DF: 분당 4프레임 (10분마다 제외)
  return d.nominal === 60 ? 4 : 2;
}

export function describeFps(fps) {
  const d = normalizeFps(fps);
  return {
    id: d.id,
    label: d.label,
    num: d.num,
    den: d.den,
    actual: d.actual,
    nominal: d.nominal,
    supportsDropFrame: d.supportsDropFrame,
  };
}
