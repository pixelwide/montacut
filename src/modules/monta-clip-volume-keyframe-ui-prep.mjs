// 몬타컷 클립 볼륨 키프레임 곡선 편집 순수 모듈 (DOM/플랫폼 의존 없음)
export const DB_MIN = -60;
export const DB_MAX = 12;
export const EASINGS = Object.freeze(['linear', 'smooth']);
export const SCHEMA_VERSION = 1;

const assertFinite = (v, name) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${name} must be a finite number`);
};
const assertDuration = (d) => {
  assertFinite(d, 'durationMs');
  if (d < 0) throw new RangeError('durationMs must be >= 0');
};
const assertTime = (t, duration, name = 'timeMs') => {
  assertFinite(t, name);
  if (t < 0 || t > duration) throw new RangeError(`${name} out of range 0..${duration}`);
};
const assertEasing = (e) => {
  if (!EASINGS.includes(e)) throw new RangeError(`unknown easing: ${e}`);
};

export const clampDb = (db) => {
  assertFinite(db, 'db');
  return Math.min(DB_MAX, Math.max(DB_MIN, db));
};

const copy = (k) => ({ timeMs: k.timeMs, db: k.db, easing: k.easing });

// 시점 오름차순 정렬 + 같은 시점은 뒤 항목 우선(마지막 쓰기 승)
const normalize = (list) => {
  const byTime = new Map();
  for (const k of list) byTime.set(k.timeMs, copy(k));
  return [...byTime.values()].sort((a, b) => a.timeMs - b.timeMs);
};

export function createTrack({ durationMs = 0, keyframes = [] } = {}) {
  assertDuration(durationMs);
  if (!Array.isArray(keyframes)) throw new TypeError('keyframes must be an array');
  const normalized = keyframes.map((k) => {
    if (!k || typeof k !== 'object') throw new TypeError('keyframe must be an object');
    assertTime(k.timeMs, durationMs);
    const easing = k.easing ?? 'linear';
    assertEasing(easing);
    return { timeMs: k.timeMs, db: clampDb(k.db), easing };
  });
  return { durationMs, keyframes: normalize(normalized) };
}

export function addKeyframe(track, { timeMs, db, easing = 'linear' } = {}) {
  assertTime(timeMs, track.durationMs);
  assertEasing(easing);
  const next = [...track.keyframes.map(copy), { timeMs, db: clampDb(db), easing }];
  return { durationMs: track.durationMs, keyframes: normalize(next) };
}

export function removeKeyframe(track, timeMs) {
  assertTime(timeMs, track.durationMs);
  if (!track.keyframes.some((k) => k.timeMs === timeMs)) throw new RangeError(`no keyframe at ${timeMs}`);
  return { durationMs: track.durationMs, keyframes: track.keyframes.filter((k) => k.timeMs !== timeMs).map(copy) };
}

export function moveKeyframe(track, timeMs, toTimeMs, { db } = {}) {
  assertTime(timeMs, track.durationMs);
  assertTime(toTimeMs, track.durationMs, 'toTimeMs');
  const src = track.keyframes.find((k) => k.timeMs === timeMs);
  if (!src) throw new RangeError(`no keyframe at ${timeMs}`);
  if (db !== undefined) clampDb(db);
  const rest = track.keyframes.filter((k) => k.timeMs !== timeMs).map(copy);
  rest.push({ timeMs: toTimeMs, db: db === undefined ? src.db : clampDb(db), easing: src.easing });
  return { durationMs: track.durationMs, keyframes: normalize(rest) };
}

// 클립 길이 변경: 새 길이 이하(경계 포함) 키프레임 유지, 초과분은 잘라냄
export function resizeClip(track, newDurationMs) {
  assertDuration(newDurationMs);
  return {
    durationMs: newDurationMs,
    keyframes: track.keyframes.filter((k) => k.timeMs <= newDurationMs).map(copy),
  };
}

// 선형/부드러운(스무스스텝) 보간 샘플링. 첫/마지막 밖은 유지(hold), 빈 트랙은 0dB
export function sampleDb(track, timeMs) {
  assertFinite(timeMs, 'timeMs');
  const t = Math.min(track.durationMs, Math.max(0, timeMs));
  const ks = track.keyframes;
  if (ks.length === 0) return 0;
  if (t <= ks[0].timeMs) return ks[0].db;
  if (t >= ks[ks.length - 1].timeMs) return ks[ks.length - 1].db;
  for (let i = 0; i < ks.length - 1; i++) {
    const a = ks[i];
    const b = ks[i + 1];
    if (t < a.timeMs || t > b.timeMs) continue;
    if (t === a.timeMs) return a.db;
    if (t === b.timeMs) return b.db;
    let u = (t - a.timeMs) / (b.timeMs - a.timeMs);
    if (a.easing === 'smooth') u = u * u * (3 - 2 * u);
    return a.db + (b.db - a.db) * u;
  }
  return ks[ks.length - 1].db;
}

export function serialize(track) {
  return JSON.stringify({
    version: SCHEMA_VERSION,
    durationMs: track.durationMs,
    keyframes: track.keyframes.map((k) => [k.timeMs, k.db, k.easing]),
  });
}

export function deserialize(input) {
  const raw = typeof input === 'string' ? JSON.parse(input) : input;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('track must be an object');
  if (raw.version !== SCHEMA_VERSION) throw new RangeError(`unsupported version: ${raw.version}`);
  assertDuration(raw.durationMs);
  if (!Array.isArray(raw.keyframes)) throw new TypeError('keyframes must be an array');
  const keyframes = raw.keyframes.map((row) => {
    if (!Array.isArray(row) || row.length !== 3) throw new TypeError('keyframe row must be [timeMs, db, easing]');
    const [timeMs, db, easing] = row;
    assertTime(timeMs, raw.durationMs);
    assertFinite(db, 'db');
    if (db < DB_MIN || db > DB_MAX) throw new RangeError(`db out of range: ${db}`);
    assertEasing(easing);
    return { timeMs, db, easing };
  });
  return { durationMs: raw.durationMs, keyframes: normalize(keyframes) };
}

// AI API/레시피 공용 연산 지시 적용 (원본 불변, 새 트랙 반환)
export function applyOps(track, ops) {
  if (!Array.isArray(ops)) throw new TypeError('ops must be an array');
  return ops.reduce((acc, op) => {
    if (!op || typeof op !== 'object') throw new TypeError('op must be an object');
    switch (op.op) {
      case 'add': return addKeyframe(acc, op);
      case 'move': return moveKeyframe(acc, op.timeMs, op.toTimeMs, { db: op.db });
      case 'remove': return removeKeyframe(acc, op.timeMs);
      case 'resize': return resizeClip(acc, op.durationMs);
      default: throw new RangeError(`unknown op: ${op.op}`);
    }
  }, track);
}
