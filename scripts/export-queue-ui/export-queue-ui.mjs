/**
 * 몬타컷 내보내기 큐·진행 상태 UI 준비용 순수 모듈.
 * DOM 의존 없음. 모든 연산은 입력 큐를 변경하지 않고 새 객체를 반환한다.
 */

export const ITEM_STATUSES = Object.freeze([
  'pending',
  'running',
  'paused',
  'completed',
  'failed',
  'canceled',
]);

export const STATUS_LABELS = Object.freeze({
  pending: '대기 중',
  running: '내보내는 중',
  paused: '일시정지',
  completed: '완료',
  failed: '실패',
  canceled: '취소됨',
});

export const ALLOWED_TRANSITIONS = Object.freeze({
  pending: Object.freeze(['running', 'canceled']),
  running: Object.freeze(['paused', 'completed', 'failed', 'canceled']),
  paused: Object.freeze(['running', 'canceled']),
  failed: Object.freeze(['pending', 'canceled']),
  canceled: Object.freeze(['pending']),
  completed: Object.freeze([]),
});

export const FAILURE_CODES = Object.freeze({
  DISK_FULL: Object.freeze({ retryable: true, requiresCleanup: true, label: '저장 공간 부족' }),
  PERMISSION_DENIED: Object.freeze({ retryable: true, requiresCleanup: true, label: '쓰기 권한 없음' }),
  FILE_IN_USE: Object.freeze({ retryable: true, requiresCleanup: true, label: '출력 파일 사용 중' }),
  OUTPUT_PATH_INVALID: Object.freeze({ retryable: false, requiresCleanup: false, label: '출력 경로 오류' }),
  SOURCE_MISSING: Object.freeze({ retryable: false, requiresCleanup: false, label: '원본 파일 없음' }),
  ENCODER_ERROR: Object.freeze({ retryable: true, requiresCleanup: true, label: '인코더 오류' }),
  UNKNOWN: Object.freeze({ retryable: true, requiresCleanup: true, label: '알 수 없는 오류' }),
});

const FAILURE_ALIASES = Object.freeze({
  ENOSPC: 'DISK_FULL',
  INSUFFICIENT_SPACE: 'DISK_FULL',
  NO_SPACE: 'DISK_FULL',
  EACCES: 'PERMISSION_DENIED',
  EPERM: 'PERMISSION_DENIED',
  EBUSY: 'FILE_IN_USE',
  ENOENT: 'SOURCE_MISSING',
  EINVAL: 'OUTPUT_PATH_INVALID',
  INVALID_PATH: 'OUTPUT_PATH_INVALID',
  ENCODER: 'ENCODER_ERROR',
});

const EMPTY_QUEUE_MESSAGE = '내보내기 큐가 비어 있습니다. 항목을 추가해 시작하세요.';

export class ExportQueueError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ExportQueueError';
    this.code = code;
    this.details = details;
  }
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function assertQueue(queue) {
  if (!queue || typeof queue !== 'object' || !Array.isArray(queue.items)) {
    throw new ExportQueueError('INVALID_QUEUE', '큐는 items 배열을 가진 객체여야 합니다.');
  }
}

function assertItemId(id) {
  if (!isNonEmptyString(id)) {
    throw new ExportQueueError('INVALID_ITEM_ID', '항목 id는 비어 있지 않은 문자열이어야 합니다.');
  }
}

function assertProgress(progress) {
  if (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 1) {
    throw new ExportQueueError('INVALID_PROGRESS', '진행률은 0 이상 1 이하의 유한한 숫자여야 합니다.', {
      progress,
    });
  }
}

function assertWeight(weight) {
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0) {
    throw new ExportQueueError('INVALID_WEIGHT', '가중치는 0보다 큰 유한한 숫자여야 합니다.', { weight });
  }
}

function assertStatus(status, code = 'INVALID_STATUS') {
  if (!ITEM_STATUSES.includes(status)) {
    throw new ExportQueueError(code, `알 수 없는 항목 상태입니다: ${String(status)}`, { status });
  }
}

function findItemIndex(queue, id) {
  assertQueue(queue);
  assertItemId(id);
  const index = queue.items.findIndex((item) => item.id === id);
  if (index === -1) {
    throw new ExportQueueError('ITEM_NOT_FOUND', `항목을 찾을 수 없습니다: ${id}`, { id });
  }
  return index;
}

function normalizeFailure(input) {
  let rawCode = null;
  let message = '';
  let originalCode = null;

  if (input == null) {
    rawCode = 'UNKNOWN';
  } else if (typeof input === 'string') {
    rawCode = input;
  } else if (typeof input === 'object') {
    rawCode = input.code ?? input.reason ?? input.message ?? null;
    message = typeof input.message === 'string' ? input.message : '';
    if (input.code != null) originalCode = String(input.code);
  } else {
    rawCode = String(input);
  }

  const trimmedRaw = typeof rawCode === 'string' ? rawCode.trim() : '';
  const normalized = trimmedRaw.toUpperCase().replace(/[\s-]+/g, '_');

  let code = null;
  if (FAILURE_CODES[normalized]) {
    code = normalized;
  } else if (FAILURE_ALIASES[normalized]) {
    code = FAILURE_ALIASES[normalized];
  }

  if (!code && message) {
    const lower = message.toLowerCase();
    if (/enospc|no space|disk full|공간/.test(lower)) code = 'DISK_FULL';
    else if (/eacces|eperm|permission|권한/.test(lower)) code = 'PERMISSION_DENIED';
    else if (/ebusy|in use|사용 중/.test(lower)) code = 'FILE_IN_USE';
    else if (/enoent|not found|missing|없음/.test(lower)) code = 'SOURCE_MISSING';
    else if (/einval|invalid.*(path|name)|경로/.test(lower)) code = 'OUTPUT_PATH_INVALID';
    else if (/encoder|ffmpeg|codec|인코딩/.test(lower)) code = 'ENCODER_ERROR';
  }

  let known = true;
  if (!code) {
    // 분류 규칙에 없는 코드는 임의로 덮지 않고 원문을 보존한다.
    if (trimmedRaw) {
      code = trimmedRaw;
      known = false;
    } else {
      code = 'UNKNOWN';
    }
  }

  const meta = FAILURE_CODES[code] ?? FAILURE_CODES.UNKNOWN;

  return {
    code,
    originalCode: originalCode ?? (typeof rawCode === 'string' && trimmedRaw ? trimmedRaw : null),
    message,
    retryable: meta.retryable,
    requiresCleanup: meta.requiresCleanup,
    label: meta.label,
    known,
  };
}

function storedFailure(classification) {
  return {
    code: classification.code,
    message: classification.message,
    retryable: classification.retryable,
    requiresCleanup: classification.requiresCleanup,
    label: classification.label,
  };
}

/**
 * 실패 사유를 분류한다. 알 수 없는 코드는 code 원문을 보존하고 known=false 로 표시한다.
 */
export function classifyFailure(input) {
  return normalizeFailure(input);
}

/**
 * 큐 항목 생성. 필수 필드와 상태/진행률/가중치를 검증한다.
 */
export function createQueueItem(input) {
  if (!input || typeof input !== 'object') {
    throw new ExportQueueError('INVALID_ITEM', '항목은 객체여야 합니다.');
  }
  if (!isNonEmptyString(input.id)) {
    throw new ExportQueueError('INVALID_ITEM_ID', '항목 id는 비어 있지 않은 문자열이어야 합니다.');
  }
  if (!isNonEmptyString(input.presetName)) {
    throw new ExportQueueError('INVALID_PRESET_NAME', '프리셋 이름은 비어 있지 않은 문자열이어야 합니다.', {
      id: input.id,
    });
  }
  if (!isNonEmptyString(input.outputFileName)) {
    throw new ExportQueueError('INVALID_OUTPUT_FILE_NAME', '출력 파일명은 비어 있지 않은 문자열이어야 합니다.', {
      id: input.id,
    });
  }

  const status = input.status ?? 'pending';
  assertStatus(status);

  const defaultProgress = status === 'completed' ? 1 : 0;
  const progress = input.progress ?? defaultProgress;
  assertProgress(progress);

  const weight = input.weight ?? 1;
  assertWeight(weight);

  let failure = null;
  if (input.failure != null) {
    failure = storedFailure(normalizeFailure(input.failure));
  }
  if (status === 'failed' && !failure) {
    throw new ExportQueueError('MISSING_FAILURE', '실패 상태 항목에는 실패 사유가 필요합니다.', {
      id: input.id,
    });
  }

  const attempts = input.attempts ?? 0;
  if (!Number.isInteger(attempts) || attempts < 0) {
    throw new ExportQueueError('INVALID_ATTEMPTS', 'attempts는 0 이상의 정수여야 합니다.', {
      id: input.id,
      attempts,
    });
  }

  const startedAt = input.startedAt ?? null;
  const finishedAt = input.finishedAt ?? null;
  if (startedAt !== null && (typeof startedAt !== 'number' || !Number.isFinite(startedAt))) {
    throw new ExportQueueError('INVALID_TIMESTAMP', 'startedAt은 유한한 숫자 또는 null이어야 합니다.');
  }
  if (finishedAt !== null && (typeof finishedAt !== 'number' || !Number.isFinite(finishedAt))) {
    throw new ExportQueueError('INVALID_TIMESTAMP', 'finishedAt은 유한한 숫자 또는 null이어야 합니다.');
  }

  const needsCleanup = input.needsCleanup ?? Boolean(failure?.requiresCleanup);
  const lastFailureCode = input.lastFailureCode ?? failure?.code ?? null;

  return {
    id: input.id.trim(),
    presetName: input.presetName.trim(),
    outputFileName: input.outputFileName.trim(),
    status,
    progress,
    weight,
    failure,
    lastFailureCode,
    needsCleanup: Boolean(needsCleanup),
    attempts,
    startedAt,
    finishedAt,
  };
}

/**
 * 새 큐 생성. 중복 id를 거부한다. 배열 또는 {items} 를 받는다.
 */
export function createQueue(input = []) {
  const rawItems = Array.isArray(input) ? input : input?.items;
  if (!Array.isArray(rawItems)) {
    throw new ExportQueueError('INVALID_QUEUE', '큐는 항목 배열 또는 items 배열을 가진 객체여야 합니다.');
  }
  const items = [];
  const seen = new Set();
  for (const raw of rawItems) {
    const item = createQueueItem(raw);
    if (seen.has(item.id)) {
      throw new ExportQueueError('DUPLICATE_ITEM_ID', `중복된 항목 id입니다: ${item.id}`, {
        id: item.id,
      });
    }
    seen.add(item.id);
    items.push(item);
  }
  return { items };
}

export function findItem(queue, id) {
  assertQueue(queue);
  assertItemId(id);
  return queue.items.find((item) => item.id === id) ?? null;
}

export function getItem(queue, id) {
  const index = findItemIndex(queue, id);
  return queue.items[index];
}

/**
 * 큐 끝에 항목을 추가한다. 중복 id는 거부한다.
 */
export function addItem(queue, itemInput) {
  assertQueue(queue);
  const item = createQueueItem(itemInput);
  if (queue.items.some((existing) => existing.id === item.id)) {
    throw new ExportQueueError('DUPLICATE_ITEM_ID', `중복된 항목 id입니다: ${item.id}`, {
      id: item.id,
    });
  }
  return { items: [...queue.items, item] };
}

export function removeItem(queue, id) {
  const index = findItemIndex(queue, id);
  return { items: queue.items.filter((_, i) => i !== index) };
}

/**
 * 상태 전이. 허용되지 않은 전이는 INVALID_TRANSITION 오류를 던진다.
 */
export function transitionItem(queue, id, nextStatus, options = {}) {
  assertQueue(queue);
  assertStatus(nextStatus);
  const index = findItemIndex(queue, id);
  const current = queue.items[index];
  const allowed = ALLOWED_TRANSITIONS[current.status] ?? [];
  if (!allowed.includes(nextStatus)) {
    throw new ExportQueueError(
      'INVALID_TRANSITION',
      `${current.status} 상태에서 ${nextStatus} 상태로 전이할 수 없습니다.`,
      { id, from: current.status, to: nextStatus },
    );
  }

  const now = options.now ?? Date.now();
  if (typeof now !== 'number' || !Number.isFinite(now)) {
    throw new ExportQueueError('INVALID_TIMESTAMP', 'now는 유한한 숫자여야 합니다.');
  }

  const next = { ...current, failure: current.failure ? { ...current.failure } : null };

  if (nextStatus === 'running') {
    const isFreshStart = current.status === 'pending' || current.status === 'canceled';
    next.status = 'running';
    if (isFreshStart) {
      next.attempts = current.attempts + 1;
    }
    if (next.startedAt === null) next.startedAt = now;
    next.finishedAt = null;
  } else if (nextStatus === 'paused') {
    next.status = 'paused';
  } else if (nextStatus === 'completed') {
    next.status = 'completed';
    next.progress = 1;
    next.finishedAt = now;
    next.failure = null;
    next.needsCleanup = false;
  } else if (nextStatus === 'failed') {
    const source = options.failure ?? options.error ?? options.reason ?? 'UNKNOWN';
    const classification = normalizeFailure(source);
    next.status = 'failed';
    next.failure = storedFailure(classification);
    next.lastFailureCode = classification.code;
    next.needsCleanup = Boolean(classification.requiresCleanup || next.progress > 0);
    next.finishedAt = now;
  } else if (nextStatus === 'canceled') {
    next.status = 'canceled';
    next.finishedAt = now;
    if (next.progress > 0) next.needsCleanup = true;
  } else if (nextStatus === 'pending') {
    next.status = 'pending';
    next.finishedAt = null;
  }

  const items = [...queue.items];
  items[index] = next;
  return { items };
}

export function startItem(queue, id, options = {}) {
  return transitionItem(queue, id, 'running', options);
}

export function pauseItem(queue, id, options = {}) {
  return transitionItem(queue, id, 'paused', options);
}

export function resumeItem(queue, id, options = {}) {
  return transitionItem(queue, id, 'running', options);
}

export function cancelItem(queue, id, options = {}) {
  return transitionItem(queue, id, 'canceled', options);
}

export function completeItem(queue, id, options = {}) {
  return transitionItem(queue, id, 'completed', options);
}

export function failItem(queue, id, failure, options = {}) {
  return transitionItem(queue, id, 'failed', { ...options, failure });
}

/**
 * 실행 중 항목의 진행률 갱신. 0~1 범위와 감소 불가를 검증한다.
 */
export function setItemProgress(queue, id, progress) {
  assertQueue(queue);
  assertProgress(progress);
  const index = findItemIndex(queue, id);
  const current = queue.items[index];
  if (current.status !== 'running') {
    throw new ExportQueueError('INVALID_PROGRESS_STATE', '실행 중 항목만 진행률을 갱신할 수 있습니다.', {
      id,
      status: current.status,
    });
  }
  if (progress < current.progress) {
    throw new ExportQueueError('PROGRESS_REGRESSION', '진행률은 이전 값보다 작을 수 없습니다.', {
      id,
      from: current.progress,
      to: progress,
    });
  }
  const items = [...queue.items];
  items[index] = { ...current, progress };
  return { items };
}

/**
 * 우선순위(배열 순서) 변경. toIndex 는 0 기반 최종 위치다.
 */
export function moveItem(queue, id, toIndex) {
  assertQueue(queue);
  const fromIndex = findItemIndex(queue, id);
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= queue.items.length) {
    throw new ExportQueueError('INVALID_INDEX', '이동할 위치가 큐 범위를 벗어났습니다.', {
      id,
      toIndex,
      length: queue.items.length,
    });
  }
  if (fromIndex === toIndex) {
    return { items: [...queue.items] };
  }
  const items = [...queue.items];
  const [moved] = items.splice(fromIndex, 1);
  items.splice(toIndex, 0, moved);
  return { items };
}

export function moveItemUp(queue, id) {
  assertQueue(queue);
  const fromIndex = findItemIndex(queue, id);
  return moveItem(queue, id, Math.max(0, fromIndex - 1));
}

export function moveItemDown(queue, id) {
  assertQueue(queue);
  const fromIndex = findItemIndex(queue, id);
  return moveItem(queue, id, Math.min(queue.items.length - 1, fromIndex + 1));
}

/**
 * 전체 진행률: 취소 항목을 제외한 가중 평균. 완료 항목은 1로 계산한다.
 */
export function getOverallProgress(queue) {
  assertQueue(queue);
  let totalWeight = 0;
  let completedWeight = 0;
  let countedItems = 0;

  for (const item of queue.items) {
    if (item.status === 'canceled') continue;
    assertWeight(item.weight ?? 1);
    assertProgress(item.progress);
    const weight = item.weight ?? 1;
    const value = item.status === 'completed' ? 1 : item.progress;
    totalWeight += weight;
    completedWeight += weight * value;
    countedItems += 1;
  }

  const progress = totalWeight > 0 ? Math.min(1, Math.max(0, completedWeight / totalWeight)) : 0;
  return {
    progress,
    percent: Math.round(progress * 100),
    totalWeight,
    completedWeight,
    countedItems,
    totalItems: queue.items.length,
  };
}

/**
 * 남은 시간 추정. 입력값을 검증하고, 데이터가 부족하면 valid=false 를 반환한다.
 * @param {{processedUnits:number,totalUnits:number,elapsedMs:number}} input
 */
export function estimateRemainingTime(input) {
  if (!input || typeof input !== 'object') {
    throw new ExportQueueError('INVALID_ETA_INPUT', '남은 시간 추정 입력은 객체여야 합니다.');
  }
  const { processedUnits, totalUnits, elapsedMs } = input;
  if (typeof totalUnits !== 'number' || !Number.isFinite(totalUnits) || totalUnits <= 0) {
    throw new ExportQueueError('INVALID_ETA_INPUT', 'totalUnits는 0보다 큰 유한한 숫자여야 합니다.', {
      totalUnits,
    });
  }
  if (
    typeof processedUnits !== 'number' ||
    !Number.isFinite(processedUnits) ||
    processedUnits < 0 ||
    processedUnits > totalUnits
  ) {
    throw new ExportQueueError(
      'INVALID_ETA_INPUT',
      'processedUnits는 0 이상 totalUnits 이하의 유한한 숫자여야 합니다.',
      { processedUnits, totalUnits },
    );
  }
  if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0) {
    throw new ExportQueueError('INVALID_ETA_INPUT', 'elapsedMs는 0 이상의 유한한 숫자여야 합니다.', {
      elapsedMs,
    });
  }

  const remainingUnits = totalUnits - processedUnits;
  if (remainingUnits === 0) {
    return {
      valid: true,
      remainingMs: 0,
      remainingUnits: 0,
      ratePerMs: elapsedMs > 0 ? processedUnits / elapsedMs : null,
      reason: null,
    };
  }
  if (processedUnits === 0 || elapsedMs === 0) {
    return {
      valid: false,
      remainingMs: null,
      remainingUnits,
      ratePerMs: null,
      reason: 'INSUFFICIENT_DATA',
    };
  }

  const ratePerMs = processedUnits / elapsedMs;
  const remainingMs = Math.round(remainingUnits / ratePerMs);
  return {
    valid: true,
    remainingMs,
    remainingUnits,
    ratePerMs,
    reason: null,
  };
}

/**
 * 항목별 UI 표시값과 버튼 활성 조건을 산출한다.
 */
export function getItemView(item) {
  if (!item || typeof item !== 'object') {
    throw new ExportQueueError('INVALID_ITEM', '항목은 객체여야 합니다.');
  }
  assertStatus(item.status);
  const retryable = item.status === 'failed' && Boolean(item.failure?.retryable);
  return {
    id: item.id,
    presetName: item.presetName,
    outputFileName: item.outputFileName,
    status: item.status,
    statusLabel: STATUS_LABELS[item.status],
    progress: item.progress,
    progressPercent: Math.round(item.progress * 100),
    isTerminal: item.status === 'completed' || item.status === 'canceled',
    canRetry: retryable,
    needsCleanup: Boolean(item.needsCleanup),
    lastFailureCode: item.lastFailureCode ?? null,
    failure: item.failure ? { ...item.failure } : null,
    attempts: item.attempts ?? 0,
    buttons: {
      pause: item.status === 'running',
      resume: item.status === 'paused',
      cancel: item.status === 'pending' || item.status === 'running' || item.status === 'paused',
      retry: retryable,
      openFolder: item.status === 'completed',
    },
  };
}

export function canRetryItem(item) {
  return Boolean(item && item.status === 'failed' && item.failure?.retryable === true);
}

/**
 * 재시도 가능 여부와 초기화/보존 필드 범위를 반환한다.
 */
export function getRetryPlan(item) {
  if (!item || typeof item !== 'object') {
    throw new ExportQueueError('INVALID_ITEM', '항목은 객체여야 합니다.');
  }
  assertStatus(item.status);
  if (!canRetryItem(item)) {
    let reason = 'NOT_FAILED';
    if (item.status === 'failed') reason = 'NOT_RETRYABLE';
    return {
      retryable: false,
      reason,
      failureCode: item.failure?.code ?? item.lastFailureCode ?? null,
      needsCleanup: Boolean(item.needsCleanup),
      resetFields: [],
      preserveFields: [],
    };
  }
  return {
    retryable: true,
    reason: null,
    failureCode: item.failure.code,
    needsCleanup: Boolean(item.needsCleanup),
    resetFields: ['status', 'progress', 'failure', 'startedAt', 'finishedAt'],
    preserveFields: [
      'id',
      'presetName',
      'outputFileName',
      'weight',
      'attempts',
      'lastFailureCode',
      'needsCleanup',
    ],
  };
}

/**
 * 실패 항목을 재시도 대기 상태로 초기화한다.
 * 실패 코드는 lastFailureCode 에 보존하고, 부분 산출물 정리 필요 표시는 cleanupDone=true 전까지 유지한다.
 */
export function prepareRetry(queue, id, options = {}) {
  assertQueue(queue);
  const index = findItemIndex(queue, id);
  const current = queue.items[index];
  if (current.status !== 'failed') {
    throw new ExportQueueError('RETRY_NOT_ALLOWED', '실패 상태 항목만 재시도할 수 있습니다.', {
      id,
      status: current.status,
    });
  }
  if (!current.failure?.retryable) {
    throw new ExportQueueError('RETRY_NOT_ALLOWED', '재시도할 수 없는 실패 사유입니다.', {
      id,
      failureCode: current.failure?.code ?? null,
    });
  }

  const next = {
    ...current,
    status: 'pending',
    progress: 0,
    failure: null,
    lastFailureCode: current.failure.code,
    startedAt: null,
    finishedAt: null,
    needsCleanup: options.cleanupDone === true ? false : Boolean(current.needsCleanup),
  };

  const items = [...queue.items];
  items[index] = next;
  return { items };
}

export function markCleanupComplete(queue, id) {
  assertQueue(queue);
  const index = findItemIndex(queue, id);
  const items = [...queue.items];
  items[index] = { ...queue.items[index], needsCleanup: false };
  return { items };
}

/**
 * 상태별 개수, 알림 필요 여부, 빈 큐 안내 상태를 산출한다.
 */
export function summarizeQueue(queue) {
  assertQueue(queue);
  const counts = Object.fromEntries(ITEM_STATUSES.map((status) => [status, 0]));
  for (const item of queue.items) {
    assertStatus(item.status);
    counts[item.status] += 1;
  }

  const total = queue.items.length;
  const isEmpty = total === 0;
  const activeCount = counts.pending + counts.running + counts.paused;
  const isFinished = !isEmpty && activeCount === 0;
  const allCompleted = !isEmpty && counts.completed === total;

  return {
    total,
    counts,
    isEmpty,
    activeCount,
    isFinished,
    allCompleted,
    notifications: {
      completion: counts.completed > 0,
      failure: counts.failed > 0,
      needed: counts.completed > 0 || counts.failed > 0,
    },
    emptyState: isEmpty
      ? { isEmpty: true, code: 'EMPTY_QUEUE', message: EMPTY_QUEUE_MESSAGE }
      : { isEmpty: false, code: null, message: null },
  };
}

/**
 * 큐 전체 UI 파생값을 한 번에 산출한다.
 */
export function deriveQueueView(queue) {
  assertQueue(queue);
  return {
    summary: summarizeQueue(queue),
    overall: getOverallProgress(queue),
    items: queue.items.map((item) => getItemView(item)),
  };
}
