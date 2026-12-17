export const CUT_WEIGHTS = Object.freeze({
  hist: 0.38,
  motion: 0.24,
  audio: 0.18,
  presence: 0.2,
});

export function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function round3(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1000) / 1000;
}

function toMetricNumber(value, name, index) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`frames[${index}].${name}는 유한한 숫자여야 합니다.`);
  }
  return clamp01(value);
}

function toPresence(value, name, index) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value >= 0.5;
  throw new TypeError(`frames[${index}].${name}는 불리언 또는 숫자여야 합니다.`);
}

/**
 * 합성 프레임 지표를 정규화하고 시각 오름차순으로 정렬한다.
 */
export function normalizeFrames(frames) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new TypeError('frames는 최소 1개 이상의 배열이어야 합니다.');
  }
  const normalized = frames.map((frame, index) => {
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
      throw new TypeError(`frames[${index}]는 객체여야 합니다.`);
    }
    if (typeof frame.t !== 'number' || !Number.isFinite(frame.t) || frame.t < 0) {
      throw new TypeError(`frames[${index}].t는 0 이상의 유한한 숫자여야 합니다.`);
    }
    return {
      t: frame.t,
      hist: toMetricNumber(frame.hist, 'hist', index),
      audio: toMetricNumber(frame.audio, 'audio', index),
      motion: toMetricNumber(frame.motion, 'motion', index),
      face: toPresence(frame.face, 'face', index),
      object: toPresence(frame.object, 'object', index),
    };
  });

  normalized.sort((a, b) => a.t - b.t);
  for (let i = 1; i < normalized.length; i += 1) {
    if (normalized[i].t === normalized[i - 1].t) {
      throw new RangeError(`중복된 시각이 있습니다: t=${normalized[i].t}`);
    }
  }
  return normalized;
}

/**
 * 프레임별 컷 점수와 구성 신호를 계산한다.
 * hist/motion 은 해당 프레임의 값, audio/presence 는 직전 프레임 대비 변화량이다.
 */
export function computeSignals(frames) {
  const n = frames.length;
  const score = new Array(n).fill(0);
  const audioStep = new Array(n).fill(0);
  const presenceChange = new Array(n).fill(0);
  const faceFlip = new Array(n).fill(false);
  const objectFlip = new Array(n).fill(false);
  const components = new Array(n).fill(null);

  for (let i = 1; i < n; i += 1) {
    const cur = frames[i];
    const prev = frames[i - 1];
    const aStep = Math.abs(cur.audio - prev.audio);
    const fFlip = cur.face !== prev.face;
    const oFlip = cur.object !== prev.object;
    const pChange = (fFlip ? 0.5 : 0) + (oFlip ? 0.5 : 0);

    audioStep[i] = aStep;
    faceFlip[i] = fFlip;
    objectFlip[i] = oFlip;
    presenceChange[i] = pChange;

    const comp = {
      hist: CUT_WEIGHTS.hist * cur.hist,
      motion: CUT_WEIGHTS.motion * cur.motion,
      audio: CUT_WEIGHTS.audio * aStep,
      presence: CUT_WEIGHTS.presence * pChange,
    };
    components[i] = comp;
    score[i] = comp.hist + comp.motion + comp.audio + comp.presence;
  }

  return {
    score,
    audioStep,
    presenceChange,
    faceFlip,
    objectFlip,
    components,
  };
}

export function medianFrameStep(frames) {
  if (frames.length < 2) return 0;
  const deltas = [];
  for (let i = 1; i < frames.length; i += 1) {
    deltas.push(frames[i].t - frames[i - 1].t);
  }
  deltas.sort((a, b) => a - b);
  return deltas[Math.floor(deltas.length / 2)];
}
