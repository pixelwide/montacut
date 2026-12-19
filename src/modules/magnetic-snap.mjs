/**
 * magnetic-snap.mjs
 *
 * DOM 의존 없는 자석 스냅 판정 모듈.
 * 좌표 단위: 시간은 초(sec), 줌은 px/sec, 화면 좌표는 px.
 * AI/API 호출자는 resolveSnap()을 직접 호출하거나 createMagneticSnap()으로
 * 드래그 상태 전이를 위임할 수 있다.
 */

export const DEFAULT_ZOOM = 100; // px/sec
export const DEFAULT_THRESHOLD_PX = 8;
export const DEFAULT_RELEASE_THRESHOLD_PX = 14;

export const SNAP_KINDS = Object.freeze([
  'playhead',
  'clip-start',
  'clip-end',
  'marker',
]);

/** 동률일 때 낮은 값이 우선. 알 수 없는 종류는 100. */
export const KIND_PRIORITY = Object.freeze({
  playhead: 0,
  'clip-start': 1,
  'clip-end': 2,
  marker: 3,
});

const UNKNOWN_PRIORITY = 100;
const EPS = 1e-9;

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function finiteOr(value, fallback) {
  return isFiniteNumber(value) ? value : fallback;
}

function sanitizeThreshold(value, fallback) {
  if (!isFiniteNumber(value) || value < 0) return fallback;
  return value;
}

/**
 * 줌(px/sec)을 유효값으로 정규화한다.
 * 음수·0·NaN·Infinity 등은 fallback(유효값)으로 대체한다.
 */
export function normalizeZoom(zoom, fallback = DEFAULT_ZOOM) {
  const fb = isFiniteNumber(fallback) && fallback > 0 ? fallback : DEFAULT_ZOOM;
  if (!isFiniteNumber(zoom) || zoom <= 0) return fb;
  return zoom;
}

export function timeToPx(time, zoom = DEFAULT_ZOOM) {
  const z = normalizeZoom(zoom);
  return finiteOr(time, 0) * z;
}

export function pxToTime(px, zoom = DEFAULT_ZOOM) {
  const z = normalizeZoom(zoom);
  return finiteOr(px, 0) / z;
}

function normalizePriority(priority) {
  const map = { ...KIND_PRIORITY };
  if (priority && typeof priority === 'object' && !Array.isArray(priority)) {
    for (const [kind, rank] of Object.entries(priority)) {
      if (isFiniteNumber(rank)) map[kind] = rank;
    }
  }
  return map;
}

function priorityOf(kind, map) {
  return Object.prototype.hasOwnProperty.call(map, kind)
    ? map[kind]
    : UNKNOWN_PRIORITY;
}

function candidateKey(candidate) {
  const kind = String(candidate.kind);
  if (candidate.id !== undefined && candidate.id !== null) {
    return `${kind}|id:${String(candidate.id)}`;
  }
  return `${kind}|t:${String(candidate.time)}`;
}

function normalizeCandidates(candidates) {
  if (!Array.isArray(candidates)) return [];
  const out = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const c = candidates[i];
    if (!c || typeof c !== 'object') continue;
    if (typeof c.kind !== 'string' || c.kind.length === 0) continue;
    if (!isFiniteNumber(c.time)) continue;
    const copy = { ...c, kind: c.kind, time: c.time };
    out.push({
      candidate: copy,
      key: candidateKey(copy),
      index: i,
    });
  }
  return out;
}

function normalizeActiveSnap(activeSnap) {
  if (!activeSnap || typeof activeSnap !== 'object') return null;
  if (typeof activeSnap.key === 'string' && activeSnap.key.length > 0) {
    return { ...activeSnap, key: activeSnap.key };
  }
  if (typeof activeSnap.kind === 'string' && isFiniteNumber(activeSnap.time)) {
    return {
      ...activeSnap,
      key: candidateKey({ kind: activeSnap.kind, id: activeSnap.id, time: activeSnap.time }),
    };
  }
  return null;
}

function compareCandidates(a, b, priorityMap) {
  const delta = a.distancePx - b.distancePx;
  if (Math.abs(delta) > EPS) return delta;
  const pa = priorityOf(a.entry.candidate.kind, priorityMap);
  const pb = priorityOf(b.entry.candidate.kind, priorityMap);
  if (pa !== pb) return pa - pb;
  const ia = String(a.entry.candidate.id ?? '');
  const ib = String(b.entry.candidate.id ?? '');
  if (ia !== ib) return ia < ib ? -1 : 1;
  return a.entry.index - b.entry.index;
}

/**
 * 한 시점의 스냅 판정을 수행한다. 상태를 변경하지 않는 순수 함수.
 *
 * @param {object} input
 * @param {number} input.time 현재 드래그 시간(초)
 * @param {number} [input.zoom] px/sec
 * @param {Array<{kind: string, time: number, id?: string|number}>} [input.candidates]
 * @param {boolean} [input.altKey] true면 스냅 일시 해제
 * @param {object|null} [input.activeSnap] 직전 결과의 activeSnap (히스테리시스용)
 * @param {number} [input.thresholdPx] 부착 임계(px)
 * @param {number} [input.releaseThresholdPx] 해제 임계(px, 부착 임계 이상)
 * @param {object} [input.priority] 종류별 우선순위 덮어쓰기
 */
export function resolveSnap(input = {}) {
  const opts = input && typeof input === 'object' ? input : {};

  const rawTime = finiteOr(opts.time, 0);
  const zoom = normalizeZoom(opts.zoom, DEFAULT_ZOOM);
  const thresholdPx = sanitizeThreshold(opts.thresholdPx, DEFAULT_THRESHOLD_PX);
  const requestedRelease = sanitizeThreshold(
    opts.releaseThresholdPx,
    Math.max(thresholdPx, DEFAULT_RELEASE_THRESHOLD_PX),
  );
  const releaseThresholdPx = Math.max(thresholdPx, requestedRelease);
  const priorityMap = normalizePriority(opts.priority);
  const disabled = Boolean(opts.altKey);
  const entries = normalizeCandidates(opts.candidates);

  const thresholdSec = thresholdPx / zoom;
  const releaseThresholdSec = releaseThresholdPx / zoom;

  const base = {
    rawTime,
    time: rawTime,
    snapped: false,
    kind: null,
    candidate: null,
    guide: null,
    distancePx: null,
    distanceSec: null,
    zoom,
    thresholdPx,
    thresholdSec,
    releaseThresholdPx,
    releaseThresholdSec,
    disabled,
    reason: 'none',
    activeSnap: null,
  };

  if (disabled) {
    return { ...base, reason: 'disabled' };
  }

  const scored = entries.map((entry) => {
    const distanceSec = Math.abs(entry.candidate.time - rawTime);
    return {
      entry,
      distanceSec,
      distancePx: distanceSec * zoom,
    };
  });

  const build = (match, reason, active) => {
    const candidate = { ...match.entry.candidate };
    const guide = {
      x: candidate.time * zoom,
      time: candidate.time,
      kind: candidate.kind,
      id: candidate.id ?? null,
      offsetPx: (candidate.time - rawTime) * zoom,
      distancePx: match.distancePx,
      distanceSec: match.distanceSec,
      candidate,
    };
    return {
      ...base,
      time: candidate.time,
      snapped: true,
      kind: candidate.kind,
      candidate,
      guide,
      distancePx: match.distancePx,
      distanceSec: match.distanceSec,
      reason,
      activeSnap: active,
    };
  };

  // 1) 히스테리시스: 직전에 붙은 후보가 해제 임계 안이면 유지.
  const prev = normalizeActiveSnap(opts.activeSnap);
  if (prev) {
    const sticky = scored.find((s) => s.entry.key === prev.key);
    if (sticky && sticky.distancePx <= releaseThresholdPx + EPS) {
      const candidate = sticky.entry.candidate;
      return build(
        sticky,
        'sticky',
        { key: sticky.entry.key, kind: candidate.kind, id: candidate.id ?? null, time: candidate.time },
      );
    }
  }

  // 2) 새 부착: 부착 임계 안에서 가장 가까운 후보, 동률 시 결정적 우선순위.
  const within = scored.filter((s) => s.distancePx <= thresholdPx + EPS);
  if (within.length === 0) {
    return base;
  }
  within.sort((a, b) => compareCandidates(a, b, priorityMap));
  const best = within[0];
  const candidate = best.entry.candidate;
  return build(
    best,
    'attached',
    { key: best.entry.key, kind: candidate.kind, id: candidate.id ?? null, time: candidate.time },
  );
}

/**
 * 드래그 시작/이동/종료 상태를 관리하는 스냅 컨트롤러.
 * 내부 activeSnap을 유지해 히스테리시스를 자동 적용한다.
 */
export function createMagneticSnap(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const config = {
    thresholdPx: sanitizeThreshold(opts.thresholdPx, DEFAULT_THRESHOLD_PX),
    releaseThresholdPx: sanitizeThreshold(opts.releaseThresholdPx, DEFAULT_RELEASE_THRESHOLD_PX),
    zoom: normalizeZoom(opts.zoom, DEFAULT_ZOOM),
    priority: opts.priority,
  };
  if (config.releaseThresholdPx < config.thresholdPx) {
    config.releaseThresholdPx = config.thresholdPx;
  }

  let dragging = false;
  let activeSnap = null;
  let lastResult = null;

  function run(input, phase) {
    const call = input && typeof input === 'object' ? input : {};
    const result = resolveSnap({
      ...call,
      zoom: call.zoom ?? config.zoom,
      thresholdPx: call.thresholdPx ?? config.thresholdPx,
      releaseThresholdPx: call.releaseThresholdPx ?? config.releaseThresholdPx,
      priority: call.priority ?? config.priority,
      activeSnap,
    });
    activeSnap = result.activeSnap;
    const out = { ...result, phase, dragging };
    lastResult = out;
    return out;
  }

  return {
    start(input = {}) {
      dragging = true;
      activeSnap = null;
      return run(input, 'start');
    },

    move(input = {}) {
      if (!dragging) {
        dragging = true;
        activeSnap = null;
      }
      return run(input, 'move');
    },

    end(input) {
      let result;
      const hasInput = input && typeof input === 'object' && Object.keys(input).length > 0;
      if (hasInput) {
        result = run(input, 'end');
      } else if (lastResult) {
        result = { ...lastResult, phase: 'end' };
      } else {
        result = run({}, 'end');
      }
      dragging = false;
      activeSnap = null;
      const out = { ...result, phase: 'end', dragging: false };
      lastResult = out;
      return out;
    },

    cancel() {
      dragging = false;
      activeSnap = null;
      lastResult = null;
      return this.getState();
    },

    getState() {
      return {
        dragging,
        activeSnap: activeSnap ? { ...activeSnap } : null,
        lastResult,
      };
    },

    isDragging() {
      return dragging;
    },
  };
}
