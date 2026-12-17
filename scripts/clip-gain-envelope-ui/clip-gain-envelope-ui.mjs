// clip-gain-envelope-ui.mjs — 클립 내부 게인 엔벨로프 포인트 순수 모듈 (DOM 의존 없음)
export const SCHEMA_VERSION = 1;

export const LIMITS = {
  gainDb: [-60, 24],
  maxPoints: 512,
};

export const CURVES = ['linear', 'smooth'];
export const RESIZE_MODES = ['clamp', 'scale'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (name, v) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${name} must be a finite number`);
  return v;
};
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
const round = (v) => Math.round(v * 1e6) / 1e6;

function checkCurve(curve) {
  if (!CURVES.includes(curve)) throw new RangeError(`unknown curve: ${curve}`);
  return curve;
}

function checkDuration(v) {
  const n = num('clipDuration', v);
  if (n < 0) throw new RangeError('clipDuration must be >= 0');
  return round(n);
}

function normalizePoint(point, clipDuration) {
  if (!isObj(point)) throw new TypeError('point must be an object');
  const time = round(clamp(num('time', point.time), [0, clipDuration]));
  const gainDb = round(clamp(num('gainDb', point.gainDb), LIMITS.gainDb));
  const out = { time, gainDb };
  if (point.curve !== undefined && point.curve !== null) out.curve = checkCurve(point.curve);
  return out;
}

function normalizePoints(points, clipDuration) {
  if (!Array.isArray(points)) throw new TypeError('points must be an array');
  if (points.length > LIMITS.maxPoints) throw new RangeError(`too many points (max ${LIMITS.maxPoints})`);
  const sorted = points.map((p) => normalizePoint(p, clipDuration)).sort((a, b) => a.time - b.time);
  const merged = [];
  for (const p of sorted) {
    if (merged.length && merged[merged.length - 1].time === p.time) merged[merged.length - 1] = p;
    else merged.push(p);
  }
  return merged;
}

export function normalizeEnvelope(envelope) {
  if (!isObj(envelope)) throw new TypeError('envelope must be an object');
  const clipDuration = checkDuration(envelope.clipDuration ?? 0);
  const curve = envelope.curve === undefined ? 'linear' : checkCurve(envelope.curve);
  const points = normalizePoints(envelope.points ?? [], clipDuration);
  return { version: SCHEMA_VERSION, clipDuration, curve, points };
}

export function createEnvelope({ clipDuration = 0, curve = 'linear', points = [] } = {}) {
  return normalizeEnvelope({ clipDuration, curve, points });
}

export function dbToLinear(db) {
  num('db', db);
  const linear = 10 ** (db / 20);
  if (!Number.isFinite(linear)) throw new RangeError('db out of convertible range');
  return linear;
}

export function linearToDb(linear) {
  num('linear', linear);
  if (linear < 0) throw new RangeError('linear gain must be >= 0');
  if (linear === 0) return -Infinity;
  return 20 * Math.log10(linear);
}

export function sampleGainDb(envelope, timeSec) {
  const env = normalizeEnvelope(envelope);
  const t = clamp(num('timeSec', timeSec), [0, env.clipDuration]);
  const pts = env.points;
  if (!pts.length) return 0;
  if (t <= pts[0].time) return pts[0].gainDb;
  const last = pts[pts.length - 1];
  if (t >= last.time) return last.gainDb;
  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].time <= t) lo = mid;
    else hi = mid;
  }
  const a = pts[lo];
  const b = pts[hi];
  const span = b.time - a.time;
  let u = span === 0 ? 0 : (t - a.time) / span;
  if ((a.curve ?? env.curve) === 'smooth') u = u * u * (3 - 2 * u);
  return round(a.gainDb + (b.gainDb - a.gainDb) * u);
}

export function sampleLinearGain(envelope, timeSec) {
  return dbToLinear(sampleGainDb(envelope, timeSec));
}

export function addPoint(envelope, point) {
  const env = normalizeEnvelope(envelope);
  return normalizeEnvelope({ ...env, points: [...env.points, normalizePoint(point, env.clipDuration)] });
}

function checkIndex(env, index) {
  if (!Number.isInteger(index) || index < 0 || index >= env.points.length) {
    throw new RangeError(`point index out of range: ${index}`);
  }
  return index;
}

export function movePoint(envelope, index, patch = {}) {
  const env = normalizeEnvelope(envelope);
  checkIndex(env, index);
  if (!isObj(patch)) throw new TypeError('patch must be an object');
  const current = env.points[index];
  const next = normalizePoint({
    time: patch.time ?? current.time,
    gainDb: patch.gainDb ?? current.gainDb,
    curve: patch.curve !== undefined ? patch.curve : current.curve,
  }, env.clipDuration);
  const points = env.points.filter((_, i) => i !== index);
  points.push(next); // 이동한 포인트가 같은 시간의 기존 포인트를 덮어쓴다
  return normalizeEnvelope({ ...env, points });
}

export function removePoint(envelope, index) {
  const env = normalizeEnvelope(envelope);
  checkIndex(env, index);
  return normalizeEnvelope({ ...env, points: env.points.filter((_, i) => i !== index) });
}

export function setCurve(envelope, curve) {
  const env = normalizeEnvelope(envelope);
  return normalizeEnvelope({ ...env, curve: checkCurve(curve) });
}

function selectedIndices(env, indices) {
  if (indices === undefined) return env.points.map((_, i) => i);
  if (!Array.isArray(indices)) throw new TypeError('indices must be an array');
  const set = new Set(indices.map((i) => checkIndex(env, i)));
  return env.points.map((_, i) => i).filter((i) => set.has(i));
}

export function shiftPoints(envelope, deltaSec, { indices } = {}) {
  const env = normalizeEnvelope(envelope);
  const delta = num('deltaSec', deltaSec);
  const selected = new Set(selectedIndices(env, indices));
  const points = env.points.map((p, i) => (
    selected.has(i) ? { ...p, time: clamp(p.time + delta, [0, env.clipDuration]) } : p
  ));
  return normalizeEnvelope({ ...env, points });
}

export function applyGainOffset(envelope, deltaDb, { indices } = {}) {
  const env = normalizeEnvelope(envelope);
  const delta = num('deltaDb', deltaDb);
  const selected = new Set(selectedIndices(env, indices));
  const points = env.points.map((p, i) => (
    selected.has(i) ? { ...p, gainDb: clamp(p.gainDb + delta, LIMITS.gainDb) } : p
  ));
  return normalizeEnvelope({ ...env, points });
}

export function resizeClip(envelope, newDuration, { mode = 'clamp' } = {}) {
  const env = normalizeEnvelope(envelope);
  if (!RESIZE_MODES.includes(mode)) throw new RangeError(`unknown resize mode: ${mode}`);
  const duration = checkDuration(newDuration);
  const old = env.clipDuration;
  let action = 'keep';
  let movedCount = 0;
  let points = env.points;
  if (mode === 'scale' && old > 0 && duration !== old) {
    const ratio = duration / old;
    points = env.points.map((p) => {
      const time = clamp(p.time * ratio, [0, duration]);
      if (time !== p.time) movedCount += 1;
      return { ...p, time };
    });
    action = 'scale';
  } else if (env.points.some((p) => p.time > duration)) {
    points = env.points.map((p) => {
      if (p.time <= duration) return p;
      movedCount += 1;
      return { ...p, time: duration };
    });
    action = 'clamp';
  }
  const next = normalizeEnvelope({ ...env, clipDuration: duration, points });
  return {
    action,
    changed: action !== 'keep',
    movedCount,
    mergedCount: env.points.length - next.points.length,
    envelope: next,
  };
}

export function serializeEnvelope(envelope) {
  return JSON.stringify(normalizeEnvelope(envelope));
}

export function deserializeEnvelope(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      throw new TypeError('invalid envelope JSON');
    }
  }
  if (!isObj(raw)) throw new TypeError('envelope data must be an object');
  if (raw.version !== undefined && raw.version !== SCHEMA_VERSION) {
    throw new RangeError(`unsupported envelope version: ${raw.version}`);
  }
  return normalizeEnvelope({
    clipDuration: raw.clipDuration ?? 0,
    curve: raw.curve,
    points: raw.points ?? [],
  });
}

export function runCommand(envelope, command) {
  const env = normalizeEnvelope(envelope);
  if (!isObj(command)) throw new TypeError('command must be an object');
  switch (command.type) {
    case 'setCurve': return setCurve(env, command.curve);
    case 'addPoint': return addPoint(env, command.point ?? command);
    case 'movePoint': return movePoint(env, command.index, command.patch ?? command);
    case 'removePoint': return removePoint(env, command.index);
    case 'shiftPoints': return shiftPoints(env, command.deltaSec, { indices: command.indices });
    case 'gainOffset': return applyGainOffset(env, command.deltaDb, { indices: command.indices });
    case 'resizeClip': return resizeClip(env, command.clipDuration, { mode: command.mode }).envelope;
    case 'clear': return normalizeEnvelope({ ...env, points: [] });
    default: throw new RangeError(`unknown command type: ${command.type}`);
  }
}

export function runRecipe(envelope, commands) {
  if (!Array.isArray(commands)) throw new TypeError('commands must be an array');
  return commands.reduce((env, command) => runCommand(env, command), normalizeEnvelope(envelope));
}
