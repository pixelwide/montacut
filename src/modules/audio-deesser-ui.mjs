/**
 * audio-deesser-ui.mjs
 * DOM 의존 없는 순수 모듈: 디에서 파라미터 정규화/프리셋/검증/직렬화,
 * 대역 레벨 기반 목표 게인 리덕션 및 어택·릴리스 스무딩 계산.
 */

export const PARAM_LIMITS = Object.freeze({
  centerFrequencyHz: Object.freeze({ min: 4000, max: 10000, default: 6500 }),
  thresholdDb: Object.freeze({ min: -40, max: 0, default: -22 }),
  reductionDb: Object.freeze({ min: 0, max: 20, default: 6 }),
  attackMs: Object.freeze({ min: 0.1, max: 100, default: 5 }),
  releaseMs: Object.freeze({ min: 1, max: 1000, default: 80 }),
});

export const SAMPLE_RATE_LIMITS = Object.freeze({ min: 8000, max: 192000, default: 48000 });
export const FULL_REDUCTION_OVER_DB = 20;

export const PRESETS = Object.freeze({
  vocal: Object.freeze({ centerFrequencyHz: 6500, thresholdDb: -22, reductionDb: 6, attackMs: 5, releaseMs: 80 }),
  podcast: Object.freeze({ centerFrequencyHz: 7000, thresholdDb: -18, reductionDb: 4, attackMs: 8, releaseMs: 120 }),
  hard: Object.freeze({ centerFrequencyHz: 8000, thresholdDb: -30, reductionDb: 12, attackMs: 2, releaseMs: 60 }),
});

export const PARAM_KEYS = Object.freeze(Object.keys(PARAM_LIMITS));

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function finiteOr(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** 범위 밖 값은 클램프하고, 비숫자/누락 값은 기본값 또는 현재 값으로 채운다. */
export function normalizeParams(input = {}, base = null) {
  const src = input && typeof input === "object" ? input : {};
  const fallback = base && typeof base === "object" ? base : {};
  const out = {};
  for (const key of PARAM_KEYS) {
    const limit = PARAM_LIMITS[key];
    const initial = finiteOr(fallback[key], limit.default);
    const raw = finiteOr(src[key], initial);
    out[key] = clamp(raw, limit.min, limit.max);
  }
  return out;
}

/** 정규화 없이 원본 값의 유효성을 검사한다. */
export function validateParams(input) {
  const errors = [];
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["params must be an object"] };
  }
  for (const key of PARAM_KEYS) {
    const limit = PARAM_LIMITS[key];
    const value = input[key];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      errors.push(`${key}: must be a finite number`);
    } else if (value < limit.min || value > limit.max) {
      errors.push(`${key}: must be between ${limit.min} and ${limit.max}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function listPresets() {
  return Object.keys(PRESETS);
}

/** 잘못된 프리셋 이름은 RangeError를 던진다. */
export function applyPreset(name, base = null) {
  if (typeof name !== "string" || !Object.hasOwn(PRESETS, name)) {
    throw new RangeError(`unknown deesser preset: ${String(name)} (expected one of ${listPresets().join(", ")})`);
  }
  return normalizeParams(PRESETS[name], base ? normalizeParams(base) : null);
}

export function serializeParams(input) {
  return JSON.stringify(normalizeParams(input));
}

/** 잘못된 JSON/형식이면 TypeError를 던진다. */
export function deserializeParams(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new TypeError("invalid deesser params JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("deesser params JSON must be an object");
  }
  return normalizeParams(parsed);
}

/** 대역 레벨(dBFS)이 임계값을 초과한 비율로 목표 게인 리덕션(dB)을 계산한다. */
export function computeTargetReductionDb(levelDb, params) {
  const p = normalizeParams(params);
  const level = finiteOr(levelDb, -Infinity);
  if (level <= p.thresholdDb) return 0;
  const over = level - p.thresholdDb;
  const ratio = clamp(over / FULL_REDUCTION_OVER_DB, 0, 1);
  return clamp(p.reductionDb * ratio, 0, p.reductionDb);
}

/** 원폴 스무딩 계수(0..1). timeMs<=0이면 즉시 반영(0). */
export function smoothingCoefficient(timeMs, sampleRate) {
  const sr = clamp(finiteOr(sampleRate, SAMPLE_RATE_LIMITS.default), SAMPLE_RATE_LIMITS.min, SAMPLE_RATE_LIMITS.max);
  const ms = finiteOr(timeMs, 0);
  if (ms <= 0) return 0;
  return Math.exp(-1 / ((ms / 1000) * sr));
}

export function normalizeSampleRate(value) {
  const sr = clamp(finiteOr(value, SAMPLE_RATE_LIMITS.default), SAMPLE_RATE_LIMITS.min, SAMPLE_RATE_LIMITS.max);
  return sr;
}

export function createDeesserState(params, sampleRate = SAMPLE_RATE_LIMITS.default) {
  return Object.freeze({
    params: normalizeParams(params),
    sampleRate: normalizeSampleRate(sampleRate),
    reductionDb: 0,
  });
}

/** 한 레벨 샘플을 처리해 새 상태와 적용할 게인 리덕션을 반환한다(불변). */
export function processLevel(state, levelDb) {
  const base = state && state.params ? state : createDeesserState(state);
  const params = base.params;
  const targetDb = computeTargetReductionDb(levelDb, params);
  const prev = clamp(finiteOr(base.reductionDb, 0), 0, params.reductionDb);
  const timeMs = targetDb > prev ? params.attackMs : params.releaseMs;
  const coef = smoothingCoefficient(timeMs, base.sampleRate);
  const next = clamp(targetDb + (prev - targetDb) * coef, 0, params.reductionDb);
  return {
    reductionDb: next,
    targetDb,
    state: Object.freeze({ params, sampleRate: base.sampleRate, reductionDb: next }),
  };
}

/** 레벨 배열을 순차 처리한다. */
export function processBlock(state, levels) {
  const base = state && state.params ? state : createDeesserState(state);
  const input = Array.isArray(levels) || ArrayBuffer.isView(levels) ? levels : [];
  const reductionDb = new Float64Array(input.length);
  let current = base;
  for (let i = 0; i < input.length; i += 1) {
    const result = processLevel(current, input[i]);
    reductionDb[i] = result.reductionDb;
    current = result.state;
  }
  return { reductionDb, state: current };
}
