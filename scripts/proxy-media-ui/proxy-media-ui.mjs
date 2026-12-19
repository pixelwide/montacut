/**
 * proxy-media-ui.mjs
 * 몬타컷 프록시 미디어 생성·연결 UI용 순수 모듈 (DOM 의존 없음).
 * 화면, API, AI 레시피가 동일한 함수를 호출할 수 있도록 상태·큐·전환·화면 산출을 제공한다.
 */

// ---------------------------------------------------------------------------
// 상태 모델
// ---------------------------------------------------------------------------

export const PROXY_STATES = Object.freeze({
  NONE: 'none', // 없음
  PENDING: 'pending', // 대기
  GENERATING: 'generating', // 생성 중
  DONE: 'done', // 완료
  FAILED: 'failed', // 실패
  DISCONNECTED: 'disconnected', // 연결 끊김
});

export const STATE_LIST = Object.freeze([
  PROXY_STATES.NONE,
  PROXY_STATES.PENDING,
  PROXY_STATES.GENERATING,
  PROXY_STATES.DONE,
  PROXY_STATES.FAILED,
  PROXY_STATES.DISCONNECTED,
]);

/** 허용 전이 테이블 (from -> to[]) */
export const TRANSITIONS = Object.freeze({
  [PROXY_STATES.NONE]: Object.freeze([PROXY_STATES.PENDING]),
  [PROXY_STATES.PENDING]: Object.freeze([PROXY_STATES.GENERATING, PROXY_STATES.NONE]),
  [PROXY_STATES.GENERATING]: Object.freeze([
    PROXY_STATES.DONE,
    PROXY_STATES.FAILED,
    PROXY_STATES.NONE, // 취소
  ]),
  [PROXY_STATES.DONE]: Object.freeze([
    PROXY_STATES.DISCONNECTED,
    PROXY_STATES.NONE, // 프록시 제거
    PROXY_STATES.PENDING, // 재생성
  ]),
  [PROXY_STATES.FAILED]: Object.freeze([PROXY_STATES.PENDING, PROXY_STATES.NONE]),
  [PROXY_STATES.DISCONNECTED]: Object.freeze([
    PROXY_STATES.DONE, // 재연결
    PROXY_STATES.PENDING, // 재생성
    PROXY_STATES.NONE,
  ]),
});

export function isValidState(state) {
  return typeof state === 'string' && STATE_LIST.includes(state);
}

export function createProxyState(state = PROXY_STATES.NONE) {
  if (!isValidState(state)) {
    throw new RangeError(`알 수 없는 프록시 상태: ${String(state)}`);
  }
  return {
    state,
    progress: state === PROXY_STATES.DONE ? 1 : 0,
    error: null,
  };
}

export function canTransition(from, to) {
  if (!isValidState(from) || !isValidState(to)) {
    return { ok: false, reason: 'UNKNOWN_STATE', message: `알 수 없는 상태: ${from} -> ${to}` };
  }
  if (from === to) {
    return { ok: false, reason: 'SAME_STATE', message: `이미 ${from} 상태입니다.` };
  }
  const allowed = TRANSITIONS[from];
  if (!allowed || !allowed.includes(to)) {
    return {
      ok: false,
      reason: 'ILLEGAL_TRANSITION',
      message: `${from} -> ${to} 전이는 허용되지 않습니다.`,
    };
  }
  return { ok: true };
}

/**
 * 프록시 상태 전이. 허용되지 않으면 사유와 함께 원본을 그대로 반환한다.
 * @param {{state:string, progress?:number, error?:string|null}} proxy
 * @param {string} nextState
 * @returns {{ok:boolean, proxy:object, reason?:string, message?:string}}
 */
export function transitionProxy(proxy, nextState) {
  const current = proxy && typeof proxy === 'object' ? proxy : createProxyState();
  const check = canTransition(current.state, nextState);
  if (!check.ok) {
    return { ok: false, proxy: current, reason: check.reason, message: check.message };
  }
  const next = { ...current, state: nextState };
  // 새 사이클 진입 시 진행률/에러 초기화
  if (nextState === PROXY_STATES.PENDING || nextState === PROXY_STATES.NONE) {
    next.progress = 0;
    next.error = null;
  } else if (nextState === PROXY_STATES.GENERATING) {
    next.error = null;
  } else if (nextState === PROXY_STATES.DONE) {
    next.error = null;
    if (!(typeof next.progress === 'number' && next.progress >= 1)) next.progress = 1;
  } else if (nextState === PROXY_STATES.FAILED) {
    // 실패 시 진행률은 마지막 값 유지
  }
  return { ok: true, proxy: next };
}

/**
 * 진행률(0~1) 검증 + 단조 증가 보장.
 * @returns {{ok:boolean, proxy:object, reason?:string, message?:string}}
 */
export function setProxyProgress(proxy, value) {
  const current = proxy && typeof proxy === 'object' ? proxy : createProxyState();
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return {
      ok: false,
      proxy: current,
      reason: 'INVALID_PROGRESS',
      message: '진행률은 유한한 숫자여야 합니다.',
    };
  }
  if (value < 0 || value > 1) {
    return {
      ok: false,
      proxy: current,
      reason: 'PROGRESS_OUT_OF_RANGE',
      message: '진행률은 0 이상 1 이하여야 합니다.',
    };
  }
  const prev = typeof current.progress === 'number' ? current.progress : 0;
  if (value < prev) {
    return {
      ok: false,
      proxy: current,
      reason: 'PROGRESS_REGRESSION',
      message: `진행률이 감소할 수 없습니다. (${prev} -> ${value})`,
    };
  }
  return { ok: true, proxy: { ...current, progress: value } };
}

// ---------------------------------------------------------------------------
// 해상도 프리셋
// ---------------------------------------------------------------------------

export const RESOLUTION_PRESETS = Object.freeze({
  '1/2': Object.freeze({ label: '1/2', scale: 1 / 2 }),
  '1/4': Object.freeze({ label: '1/4', scale: 1 / 4 }),
  '1/8': Object.freeze({ label: '1/8', scale: 1 / 8 }),
});

export const PRESET_LABELS = Object.freeze(Object.keys(RESOLUTION_PRESETS));

export function validatePreset(preset) {
  if (typeof preset !== 'string' || !Object.prototype.hasOwnProperty.call(RESOLUTION_PRESETS, preset)) {
    return {
      ok: false,
      reason: 'INVALID_PRESET',
      message: `해상도 프리셋은 ${PRESET_LABELS.join(', ')} 중 하나여야 합니다.`,
    };
  }
  return { ok: true, preset, scale: RESOLUTION_PRESETS[preset].scale };
}

/** 프록시 예상 용량(픽셀 면적 비율 scale^2 기준). */
export function estimateProxySize(sizeBytes, preset = '1/2') {
  const p = validatePreset(preset);
  if (!p.ok) return 0;
  if (typeof sizeBytes !== 'number' || !Number.isFinite(sizeBytes) || sizeBytes <= 0) return 0;
  return Math.round(sizeBytes * p.scale * p.scale);
}

function proxyWeight(item) {
  const base =
    typeof item.sizeBytes === 'number' && Number.isFinite(item.sizeBytes) && item.sizeBytes > 0
      ? item.sizeBytes
      : (typeof item.durationSec === 'number' && item.durationSec > 0 ? item.durationSec : 1) * 1_000_000;
  const scale = typeof item.scale === 'number' && item.scale > 0 ? item.scale : 1;
  return base * scale * scale;
}

// ---------------------------------------------------------------------------
// 생성 큐
// ---------------------------------------------------------------------------

export function createQueue(items = []) {
  return { items: items.map((it) => ({ ...it })), nextSeq: items.length + 1 };
}

function normalizeClipInput(clip) {
  if (!clip || typeof clip !== 'object') return { ok: false, reason: 'INVALID_CLIP' };
  const id = clip.id;
  if (typeof id !== 'string' || id.trim() === '') return { ok: false, reason: 'INVALID_CLIP_ID' };
  if (clip.durationSec !== undefined && (typeof clip.durationSec !== 'number' || !Number.isFinite(clip.durationSec) || clip.durationSec <= 0)) {
    return { ok: false, reason: 'INVALID_DURATION' };
  }
  if (clip.sizeBytes !== undefined && (typeof clip.sizeBytes !== 'number' || !Number.isFinite(clip.sizeBytes) || clip.sizeBytes < 0)) {
    return { ok: false, reason: 'INVALID_SIZE' };
  }
  if (clip.width !== undefined && (typeof clip.width !== 'number' || !Number.isFinite(clip.width) || clip.width <= 0)) {
    return { ok: false, reason: 'INVALID_DIMENSIONS' };
  }
  if (clip.height !== undefined && (typeof clip.height !== 'number' || !Number.isFinite(clip.height) || clip.height <= 0)) {
    return { ok: false, reason: 'INVALID_DIMENSIONS' };
  }
  return {
    ok: true,
    clip: {
      id,
      name: typeof clip.name === 'string' && clip.name ? clip.name : id,
      durationSec: clip.durationSec ?? 0,
      sizeBytes: clip.sizeBytes ?? 0,
      width: clip.width ?? null,
      height: clip.height ?? null,
    },
  };
}

/**
 * 클립 일괄 등록. 프리셋 검증, 기존 큐/배치 내 중복 제거.
 * @returns {{ok:boolean, queue:object, added:object[], skipped:{clipId:string,reason:string}[], rejected:{clipId:string|null,reason:string}[], reason?:string, message?:string}}
 */
export function registerClips(queue, clips, options = {}) {
  const baseQueue = queue && Array.isArray(queue.items) ? queue : createQueue();
  const preset = options.preset === undefined ? '1/2' : options.preset;
  const p = validatePreset(preset);
  if (!p.ok) {
    return {
      ok: false,
      queue: baseQueue,
      added: [],
      skipped: [],
      rejected: [],
      reason: p.reason,
      message: p.message,
    };
  }
  if (!Array.isArray(clips)) {
    return {
      ok: false,
      queue: baseQueue,
      added: [],
      skipped: [],
      rejected: [],
      reason: 'INVALID_CLIP_LIST',
      message: 'clips는 배열이어야 합니다.',
    };
  }

  const items = baseQueue.items.map((it) => ({ ...it }));
  let seq = typeof baseQueue.nextSeq === 'number' ? baseQueue.nextSeq : items.length + 1;
  const knownIds = new Set(items.map((it) => it.clipId));
  const added = [];
  const skipped = [];
  const rejected = [];

  for (const raw of clips) {
    const norm = normalizeClipInput(raw);
    if (!norm.ok) {
      rejected.push({
        clipId: raw && raw.id !== undefined ? String(raw.id) : null,
        reason: norm.reason,
      });
      continue;
    }
    const clip = norm.clip;
    if (knownIds.has(clip.id)) {
      skipped.push({ clipId: clip.id, reason: 'DUPLICATE' });
      continue;
    }
    knownIds.add(clip.id);
    const item = {
      clipId: clip.id,
      name: clip.name,
      durationSec: clip.durationSec,
      sizeBytes: clip.sizeBytes,
      width: clip.width,
      height: clip.height,
      preset: p.preset,
      scale: p.scale,
      priority: 0,
      order: seq,
      status: PROXY_STATES.PENDING,
      progress: 0,
      attempts: 0,
      error: null,
    };
    seq += 1;
    items.push(item);
    added.push({ ...item });
  }

  return {
    ok: true,
    queue: { items, nextSeq: seq },
    added,
    skipped,
    rejected,
  };
}

function findQueueIndex(queue, clipId) {
  if (!queue || !Array.isArray(queue.items)) return -1;
  return queue.items.findIndex((it) => it.clipId === clipId);
}

function replaceItem(queue, index, nextItem) {
  const items = queue.items.map((it, i) => (i === index ? nextItem : it));
  return { items, nextSeq: queue.nextSeq };
}

/** 우선순위 변경 (대기 중 항목만). 높은 숫자 = 먼저 처리. */
export function setPriority(queue, clipId, priority) {
  const base = queue && Array.isArray(queue.items) ? queue : createQueue();
  const idx = findQueueIndex(base, clipId);
  if (idx < 0) return { ok: false, queue: base, reason: 'NOT_FOUND', message: '큐에 없는 클립입니다.' };
  if (typeof priority !== 'number' || !Number.isFinite(priority)) {
    return { ok: false, queue: base, reason: 'INVALID_PRIORITY', message: '우선순위는 유한한 숫자여야 합니다.' };
  }
  const item = base.items[idx];
  if (item.status !== PROXY_STATES.PENDING) {
    return { ok: false, queue: base, reason: 'NOT_PENDING', message: '대기 중인 항목만 우선순위를 변경할 수 있습니다.' };
  }
  const nextQueue = replaceItem(base, idx, { ...item, priority });
  return { ok: true, queue: nextQueue, item: { ...nextQueue.items[idx] } };
}

/** 대기/생성 중 항목 취소(큐에서 제거). */
export function cancelQueueItem(queue, clipId) {
  const base = queue && Array.isArray(queue.items) ? queue : createQueue();
  const idx = findQueueIndex(base, clipId);
  if (idx < 0) return { ok: false, queue: base, reason: 'NOT_FOUND', message: '큐에 없는 클립입니다.' };
  const item = base.items[idx];
  if (item.status !== PROXY_STATES.PENDING && item.status !== PROXY_STATES.GENERATING) {
    return { ok: false, queue: base, reason: 'NOT_CANCELLABLE', message: '대기/생성 중 항목만 취소할 수 있습니다.' };
  }
  const items = base.items.filter((_, i) => i !== idx);
  return { ok: true, queue: { items, nextSeq: base.nextSeq }, removed: { ...item } };
}

/** 실패 항목 재시도: failed -> pending, 진행률 초기화, 시도 횟수 증가. */
export function retryFailed(queue, clipId) {
  const base = queue && Array.isArray(queue.items) ? queue : createQueue();
  const idx = findQueueIndex(base, clipId);
  if (idx < 0) return { ok: false, queue: base, reason: 'NOT_FOUND', message: '큐에 없는 클립입니다.' };
  const item = base.items[idx];
  if (item.status !== PROXY_STATES.FAILED) {
    return { ok: false, queue: base, reason: 'NOT_FAILED', message: '실패 상태 항목만 재시도할 수 있습니다.' };
  }
  const check = canTransition(PROXY_STATES.FAILED, PROXY_STATES.PENDING);
  if (!check.ok) return { ok: false, queue: base, reason: check.reason, message: check.message };
  const nextItem = {
    ...item,
    status: PROXY_STATES.PENDING,
    progress: 0,
    attempts: (item.attempts || 0) + 1,
    error: null,
  };
  const nextQueue = replaceItem(base, idx, nextItem);
  return { ok: true, queue: nextQueue, item: { ...nextItem } };
}

/** 큐 항목 상태 전이 (pending/generating/done/failed). 상태 모델 전이 규칙 사용. */
export function setQueueItemState(queue, clipId, nextState, patch = {}) {
  const base = queue && Array.isArray(queue.items) ? queue : createQueue();
  const idx = findQueueIndex(base, clipId);
  if (idx < 0) return { ok: false, queue: base, reason: 'NOT_FOUND', message: '큐에 없는 클립입니다.' };
  const item = base.items[idx];
  if (!isValidState(nextState) || nextState === PROXY_STATES.DISCONNECTED) {
    return { ok: false, queue: base, reason: 'INVALID_QUEUE_STATE', message: `큐에서 사용할 수 없는 상태: ${nextState}` };
  }
  const check = canTransition(item.status, nextState);
  if (!check.ok) return { ok: false, queue: base, reason: check.reason, message: check.message };
  const nextItem = { ...item, status: nextState };
  if (nextState === PROXY_STATES.PENDING) {
    nextItem.progress = 0;
    nextItem.error = null;
  } else if (nextState === PROXY_STATES.DONE) {
    nextItem.progress = 1;
    nextItem.error = null;
  } else if (nextState === PROXY_STATES.FAILED) {
    nextItem.error = patch.error ?? item.error ?? 'GENERATION_FAILED';
  } else if (nextState === PROXY_STATES.GENERATING) {
    nextItem.error = null;
  }
  const nextQueue = replaceItem(base, idx, nextItem);
  return { ok: true, queue: nextQueue, item: { ...nextItem } };
}

/** 큐 항목 진행률 갱신 (0~1, 단조 증가). */
export function setQueueItemProgress(queue, clipId, value) {
  const base = queue && Array.isArray(queue.items) ? queue : createQueue();
  const idx = findQueueIndex(base, clipId);
  if (idx < 0) return { ok: false, queue: base, reason: 'NOT_FOUND', message: '큐에 없는 클립입니다.' };
  const item = base.items[idx];
  const res = setProxyProgress(
    { state: item.status, progress: item.progress, error: item.error },
    value
  );
  if (!res.ok) return { ok: false, queue: base, reason: res.reason, message: res.message };
  const nextItem = { ...item, progress: res.proxy.progress };
  const nextQueue = replaceItem(base, idx, nextItem);
  return { ok: true, queue: nextQueue, item: { ...nextItem } };
}

/** 다음 처리 대상: 대기 중 우선순위 높은 순, 동률이면 등록 순. */
export function selectNext(queue) {
  if (!queue || !Array.isArray(queue.items)) return null;
  const pending = queue.items.filter((it) => it.status === PROXY_STATES.PENDING);
  if (pending.length === 0) return null;
  pending.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return (a.order ?? 0) - (b.order ?? 0);
  });
  return { ...pending[0] };
}

/** 다음 대기 항목을 생성 중으로 전환. */
export function startNext(queue) {
  const base = queue && Array.isArray(queue.items) ? queue : createQueue();
  const next = selectNext(base);
  if (!next) return { ok: false, queue: base, item: null, reason: 'NO_PENDING', message: '대기 중인 항목이 없습니다.' };
  return setQueueItemState(base, next.clipId, PROXY_STATES.GENERATING);
}

/** 전체 진행률 가중 산출 (가중치: 원본 용량 또는 길이 x 프리셋 면적 비율). */
export function computeOverallProgress(queue) {
  const items = queue && Array.isArray(queue.items) ? queue.items : [];
  const counts = {
    pending: 0,
    generating: 0,
    done: 0,
    failed: 0,
  };
  let totalWeight = 0;
  let completedWeight = 0;
  for (const it of items) {
    if (Object.prototype.hasOwnProperty.call(counts, it.status)) counts[it.status] += 1;
    const weight = proxyWeight(it);
    totalWeight += weight;
    const progress =
      it.status === PROXY_STATES.DONE
        ? 1
        : typeof it.progress === 'number' && Number.isFinite(it.progress)
          ? Math.min(1, Math.max(0, it.progress))
          : 0;
    completedWeight += weight * progress;
  }
  const progress = totalWeight > 0 ? completedWeight / totalWeight : 0;
  return {
    progress,
    progressPercent: Math.round(progress * 100),
    totalWeight,
    completedWeight,
    total: items.length,
    counts,
  };
}

// ---------------------------------------------------------------------------
// 연결·전환 (원본 <-> 프록시)
// ---------------------------------------------------------------------------

function normalizePlayback(playback) {
  const p = playback && typeof playback === 'object' ? playback : {};
  const inSec = typeof p.inSec === 'number' && Number.isFinite(p.inSec) ? p.inSec : 0;
  const outSec = typeof p.outSec === 'number' && Number.isFinite(p.outSec) ? p.outSec : null;
  return {
    clipId: p.clipId ?? null,
    mode: p.mode === 'proxy' ? 'proxy' : 'original',
    positionSec: typeof p.positionSec === 'number' && Number.isFinite(p.positionSec) ? p.positionSec : 0,
    inSec,
    outSec,
  };
}

function proxyStateOf(proxy) {
  if (typeof proxy === 'string') return proxy;
  if (proxy && typeof proxy === 'object') return proxy.state;
  return PROXY_STATES.NONE;
}

/**
 * 원본 <-> 프록시 토글. 재생 위치/인아웃 지점은 그대로 보존한다.
 * 프록시로 전환할 때는 프록시가 완료(done) 상태여야 한다.
 * @returns {{ok:boolean, playback?:object, reason?:string, message?:string}}
 */
export function togglePlaybackSource(playback, proxy) {
  const base = normalizePlayback(playback);
  const state = proxyStateOf(proxy);
  if (!isValidState(state)) {
    return { ok: false, playback: base, reason: 'UNKNOWN_STATE', message: `알 수 없는 프록시 상태: ${String(state)}` };
  }
  if (base.mode === 'original') {
    if (state !== PROXY_STATES.DONE) {
      return {
        ok: false,
        playback: base,
        reason: 'PROXY_NOT_READY',
        message: '완료된 프록시만 재생할 수 있습니다.',
      };
    }
    return { ok: true, playback: { ...base, mode: 'proxy' } };
  }
  // proxy -> original 은 항상 허용
  return { ok: true, playback: { ...base, mode: 'original' } };
}

// ---------------------------------------------------------------------------
// 연결 끊긴 프록시 재연결 후보 매칭
// ---------------------------------------------------------------------------

export const RECONNECT_WEIGHTS = Object.freeze({
  name: 0.5,
  duration: 0.3,
  resolution: 0.2,
});

export const RECONNECT_THRESHOLD = 0.75;

function baseName(fileName) {
  if (typeof fileName !== 'string') return '';
  const noPath = fileName.replace(/^.*[\\/]/, '');
  const dot = noPath.lastIndexOf('.');
  return (dot > 0 ? noPath.slice(0, dot) : noPath).trim().toLowerCase();
}

function bigrams(str) {
  const out = new Map();
  for (let i = 0; i < str.length - 1; i += 1) {
    const g = str.slice(i, i + 2);
    out.set(g, (out.get(g) || 0) + 1);
  }
  return out;
}

export function nameSimilarity(a, b) {
  const na = baseName(a);
  const nb = baseName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.length < 2 || nb.length < 2) return 0;
  const ga = bigrams(na);
  const gb = bigrams(nb);
  let overlap = 0;
  let totalA = 0;
  let totalB = 0;
  for (const [g, count] of ga) {
    totalA += count;
    if (gb.has(g)) overlap += Math.min(count, gb.get(g));
  }
  for (const count of gb.values()) totalB += count;
  if (totalA + totalB === 0) return 0;
  return (2 * overlap) / (totalA + totalB);
}

export function durationSimilarity(a, b) {
  if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b)) return 0;
  if (a <= 0 || b <= 0) return 0;
  const max = Math.max(a, b);
  const diff = Math.abs(a - b);
  return Math.max(0, Math.min(1, 1 - diff / max));
}

export function resolutionRatioSimilarity(a, b) {
  const wa = a && typeof a.width === 'number' ? a.width : NaN;
  const ha = a && typeof a.height === 'number' ? a.height : NaN;
  const wb = b && typeof b.width === 'number' ? b.width : NaN;
  const hb = b && typeof b.height === 'number' ? b.height : NaN;
  if (!Number.isFinite(wa) || !Number.isFinite(ha) || !Number.isFinite(wb) || !Number.isFinite(hb)) return 0;
  if (wa <= 0 || ha <= 0 || wb <= 0 || hb <= 0) return 0;
  const arA = wa / ha;
  const arB = wb / hb;
  const max = Math.max(arA, arB);
  if (max <= 0) return 0;
  return Math.max(0, Math.min(1, 1 - Math.abs(arA - arB) / max));
}

function normalizeWeights(weights) {
  const merged = { ...RECONNECT_WEIGHTS, ...(weights && typeof weights === 'object' ? weights : {}) };
  const w = {};
  let sum = 0;
  for (const key of ['name', 'duration', 'resolution']) {
    const v = typeof merged[key] === 'number' && Number.isFinite(merged[key]) && merged[key] >= 0 ? merged[key] : 0;
    w[key] = v;
    sum += v;
  }
  if (sum <= 0) return { ...RECONNECT_WEIGHTS };
  return { name: w.name / sum, duration: w.duration / sum, resolution: w.resolution / sum };
}

/**
 * 재연결 후보 점수 산출 (파일명 0.5, 길이 0.3, 해상도 비율 0.2).
 * @returns {{score:number, breakdown:{name:number, duration:number, resolution:number}}}
 */
export function scoreReconnectCandidate(target, candidate, weights) {
  const w = normalizeWeights(weights);
  const breakdown = {
    name: nameSimilarity(target?.fileName ?? target?.name, candidate?.fileName ?? candidate?.name),
    duration: durationSimilarity(target?.durationSec, candidate?.durationSec),
    resolution: resolutionRatioSimilarity(target, candidate),
  };
  const score = w.name * breakdown.name + w.duration * breakdown.duration + w.resolution * breakdown.resolution;
  return { score, breakdown };
}

/**
 * 후보 매칭. 임계값 이상만 accepted, 미달은 사유와 함께 rejected.
 */
export function findReconnectCandidates(target, candidates, options = {}) {
  const threshold = options.threshold === undefined ? RECONNECT_THRESHOLD : options.threshold;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    return {
      ok: false,
      threshold,
      accepted: [],
      rejected: [],
      best: null,
      reason: 'INVALID_THRESHOLD',
      message: '임계값은 0 이상 1 이하여야 합니다.',
    };
  }
  if (!Array.isArray(candidates)) {
    return {
      ok: false,
      threshold,
      accepted: [],
      rejected: [],
      best: null,
      reason: 'INVALID_CANDIDATES',
      message: 'candidates는 배열이어야 합니다.',
    };
  }
  const scored = candidates.map((candidate) => {
    const { score, breakdown } = scoreReconnectCandidate(target, candidate, options.weights);
    return { candidate, score, breakdown };
  });
  const byScore = (a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const an = String(a.candidate?.fileName ?? a.candidate?.name ?? '');
    const bn = String(b.candidate?.fileName ?? b.candidate?.name ?? '');
    return an.localeCompare(bn);
  };
  scored.sort(byScore);
  const accepted = scored.filter((s) => s.score >= threshold);
  const rejected = scored
    .filter((s) => s.score < threshold)
    .map((s) => ({ ...s, reason: 'BELOW_THRESHOLD' }));
  return {
    ok: accepted.length > 0,
    threshold,
    accepted,
    rejected,
    best: accepted[0] ?? scored[0] ?? null,
    reason: accepted.length > 0 ? null : 'BELOW_THRESHOLD',
  };
}

// ---------------------------------------------------------------------------
// 화면 상태 산출
// ---------------------------------------------------------------------------

export const STATUS_META = Object.freeze({
  [PROXY_STATES.NONE]: Object.freeze({
    label: '프록시 없음',
    token: 'neutral',
    color: '#6b7280',
    stage: 0,
  }),
  [PROXY_STATES.PENDING]: Object.freeze({
    label: '대기',
    token: 'info',
    color: '#2563eb',
    stage: 1,
  }),
  [PROXY_STATES.GENERATING]: Object.freeze({
    label: '생성 중',
    token: 'warning',
    color: '#d97706',
    stage: 2,
  }),
  [PROXY_STATES.FAILED]: Object.freeze({
    label: '생성 실패',
    token: 'danger',
    color: '#dc2626',
    stage: 2,
  }),
  [PROXY_STATES.DONE]: Object.freeze({
    label: '프록시 완료',
    token: 'success',
    color: '#16a34a',
    stage: 3,
  }),
  [PROXY_STATES.DISCONNECTED]: Object.freeze({
    label: '연결 끊김',
    token: 'alert',
    color: '#ea580c',
    stage: 3,
  }),
});

/** 클립별 배지/상태 색상 단계. */
export function getProxyBadge(proxy) {
  const state = proxyStateOf(proxy);
  const meta = STATUS_META[state] || STATUS_META[PROXY_STATES.NONE];
  const progress =
    proxy && typeof proxy === 'object' && typeof proxy.progress === 'number' && Number.isFinite(proxy.progress)
      ? Math.min(1, Math.max(0, proxy.progress))
      : state === PROXY_STATES.DONE
        ? 1
        : 0;
  return {
    state,
    label: meta.label,
    token: meta.token,
    color: meta.color,
    stage: meta.stage,
    progress,
    progressPercent: Math.round(progress * 100),
    showProgress: state === PROXY_STATES.GENERATING,
    canToggle: state === PROXY_STATES.DONE,
    canRetry: state === PROXY_STATES.FAILED,
    canReconnect: state === PROXY_STATES.DISCONNECTED,
  };
}

function proxyMapLookup(proxies, clipId) {
  if (!proxies) return undefined;
  if (proxies instanceof Map) return proxies.get(clipId);
  return proxies[clipId];
}

/** 선택 클립 일괄 액션 가능 여부. */
export function deriveBulkActions(selectedIds, proxies) {
  const ids = Array.isArray(selectedIds) ? [...new Set(selectedIds)] : [];
  const counts = {
    none: 0,
    pending: 0,
    generating: 0,
    done: 0,
    failed: 0,
    disconnected: 0,
  };
  for (const id of ids) {
    const state = proxyStateOf(proxyMapLookup(proxies, id));
    if (Object.prototype.hasOwnProperty.call(counts, state)) counts[state] += 1;
    else counts.none += 1;
  }
  const selectionCount = ids.length;
  const actions = {
    generate: selectionCount > 0 && counts.none > 0,
    cancel: selectionCount > 0 && counts.pending + counts.generating > 0,
    retry: selectionCount > 0 && counts.failed > 0,
    reconnect: selectionCount > 0 && counts.disconnected > 0,
    toggleProxy: selectionCount > 0 && counts.done === selectionCount,
  };
  return {
    selectionCount,
    counts,
    actions,
    canGenerate: actions.generate,
    canCancel: actions.cancel,
    canRetry: actions.retry,
    canReconnect: actions.reconnect,
    canToggleProxy: actions.toggleProxy,
  };
}

export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${Math.round(value)} B`;
  return `${value.toFixed(1)} ${units[unit]}`;
}

/** 용량 합계·예상 절감 표시값. */
export function deriveStorageSummary(clips, options = {}) {
  const preset = options.preset === undefined ? '1/2' : options.preset;
  const p = validatePreset(preset);
  if (!p.ok) {
    return {
      ok: false,
      reason: p.reason,
      message: p.message,
      preset,
      clipCount: 0,
      totalOriginalBytes: 0,
      estimatedProxyBytes: 0,
      estimatedSavingsBytes: 0,
      estimatedSavingsRatio: 0,
      doneProxyBytes: 0,
      doneSavingsBytes: 0,
      display: { totalOriginal: '0 B', estimatedProxy: '0 B', estimatedSavings: '0 B', savingsPercent: '0%' },
    };
  }
  const list = Array.isArray(clips) ? clips : [];
  const proxies = options.proxies;
  let totalOriginalBytes = 0;
  let estimatedProxyBytes = 0;
  let doneProxyBytes = 0;
  let doneOriginalBytes = 0;

  for (const clip of list) {
    if (!clip || typeof clip !== 'object') continue;
    const size = typeof clip.sizeBytes === 'number' && Number.isFinite(clip.sizeBytes) && clip.sizeBytes > 0 ? clip.sizeBytes : 0;
    if (size === 0) continue;
    const estimate = estimateProxySize(size, p.preset);
    totalOriginalBytes += size;
    estimatedProxyBytes += estimate;
    const proxy = clip.proxy !== undefined ? clip.proxy : proxyMapLookup(proxies, clip.id);
    const state = proxyStateOf(proxy);
    if (state === PROXY_STATES.DONE) {
      doneOriginalBytes += size;
      const actual =
        proxy && typeof proxy === 'object' && typeof proxy.sizeBytes === 'number' && Number.isFinite(proxy.sizeBytes) && proxy.sizeBytes >= 0
          ? proxy.sizeBytes
          : estimate;
      doneProxyBytes += actual;
    }
  }
  const estimatedSavingsBytes = totalOriginalBytes - estimatedProxyBytes;
  const estimatedSavingsRatio = totalOriginalBytes > 0 ? estimatedSavingsBytes / totalOriginalBytes : 0;
  const doneSavingsBytes = doneOriginalBytes - doneProxyBytes;
  return {
    ok: true,
    preset: p.preset,
    scale: p.scale,
    clipCount: list.length,
    totalOriginalBytes,
    estimatedProxyBytes,
    estimatedSavingsBytes,
    estimatedSavingsRatio,
    doneProxyBytes,
    doneSavingsBytes,
    display: {
      totalOriginal: formatBytes(totalOriginalBytes),
      estimatedProxy: formatBytes(estimatedProxyBytes),
      estimatedSavings: formatBytes(estimatedSavingsBytes),
      savingsPercent: `${Math.round(estimatedSavingsRatio * 100)}%`,
    },
  };
}

/**
 * 화면 전체 상태 산출: 클립별 뷰(배지) + 선택 일괄 액션 + 용량 요약.
 */
export function deriveScreenState(input = {}) {
  const clips = Array.isArray(input.clips) ? input.clips : [];
  const proxies = input.proxies ?? {};
  const selectedIds = Array.isArray(input.selectedIds) ? input.selectedIds : [];
  const preset = input.preset === undefined ? '1/2' : input.preset;
  const playback = input.playback ? normalizePlayback(input.playback) : null;

  const clipViews = clips.map((clip) => {
    const proxy = clip && clip.proxy !== undefined ? clip.proxy : proxyMapLookup(proxies, clip?.id);
    const badge = getProxyBadge(proxy);
    const isPlayingThis = playback && playback.clipId === clip?.id;
    return {
      id: clip?.id ?? null,
      name: clip?.name ?? clip?.id ?? '',
      sizeBytes: typeof clip?.sizeBytes === 'number' ? clip.sizeBytes : 0,
      durationSec: typeof clip?.durationSec === 'number' ? clip.durationSec : 0,
      selected: selectedIds.includes(clip?.id),
      badge,
      playbackMode: isPlayingThis ? playback.mode : 'original',
      playback: isPlayingThis ? playback : null,
    };
  });

  const effectiveProxies = { ...(proxies && typeof proxies === 'object' && !(proxies instanceof Map) ? proxies : {}) };
  if (proxies instanceof Map) {
    for (const [k, v] of proxies) effectiveProxies[k] = v;
  }
  for (const clip of clips) {
    if (clip && clip.proxy !== undefined) effectiveProxies[clip.id] = clip.proxy;
  }

  return {
    preset,
    clips: clipViews,
    selection: deriveBulkActions(selectedIds, effectiveProxies),
    storage: deriveStorageSummary(clips, { preset, proxies: effectiveProxies }),
    playback,
  };
}

export default {
  PROXY_STATES,
  STATE_LIST,
  TRANSITIONS,
  RESOLUTION_PRESETS,
  PRESET_LABELS,
  STATUS_META,
  RECONNECT_WEIGHTS,
  RECONNECT_THRESHOLD,
  isValidState,
  createProxyState,
  canTransition,
  transitionProxy,
  setProxyProgress,
  validatePreset,
  estimateProxySize,
  createQueue,
  registerClips,
  setPriority,
  cancelQueueItem,
  retryFailed,
  setQueueItemState,
  setQueueItemProgress,
  selectNext,
  startNext,
  computeOverallProgress,
  togglePlaybackSource,
  nameSimilarity,
  durationSimilarity,
  resolutionRatioSimilarity,
  scoreReconnectCandidate,
  findReconnectCandidates,
  getProxyBadge,
  deriveBulkActions,
  formatBytes,
  deriveStorageSummary,
  deriveScreenState,
};
