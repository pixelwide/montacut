import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ITEM_STATUSES,
  STATUS_LABELS,
  ALLOWED_TRANSITIONS,
  FAILURE_CODES,
  ExportQueueError,
  classifyFailure,
  createQueueItem,
  createQueue,
  findItem,
  getItem,
  addItem,
  removeItem,
  transitionItem,
  startItem,
  pauseItem,
  resumeItem,
  cancelItem,
  completeItem,
  failItem,
  setItemProgress,
  moveItem,
  moveItemUp,
  moveItemDown,
  getOverallProgress,
  estimateRemainingTime,
  getItemView,
  canRetryItem,
  getRetryPlan,
  prepareRetry,
  markCleanupComplete,
  summarizeQueue,
  deriveQueueView,
} from '../src/modules/export-queue-ui.mjs';

const baseItem = (overrides = {}) => ({
  id: 'item-1',
  presetName: '유튜브 1080p',
  outputFileName: 'output-1.mp4',
  ...overrides,
});

function expectErrorCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof ExportQueueError, `expected ExportQueueError, got ${error}`);
    assert.equal(error.code, code);
    return true;
  });
}

test('상태 상수와 라벨이 6개 상태를 모두 포함한다', () => {
  assert.deepEqual([...ITEM_STATUSES], [
    'pending',
    'running',
    'paused',
    'completed',
    'failed',
    'canceled',
  ]);
  for (const status of ITEM_STATUSES) {
    assert.equal(typeof STATUS_LABELS[status], 'string');
    assert.ok(STATUS_LABELS[status].length > 0);
    assert.ok(Array.isArray(ALLOWED_TRANSITIONS[status]));
  }
});

test('createQueueItem 기본값과 정규화', () => {
  const item = createQueueItem(baseItem({ id: '  a  ', presetName: '  p  ', outputFileName: '  f.mp4 ' }));
  assert.equal(item.id, 'a');
  assert.equal(item.presetName, 'p');
  assert.equal(item.outputFileName, 'f.mp4');
  assert.equal(item.status, 'pending');
  assert.equal(item.progress, 0);
  assert.equal(item.weight, 1);
  assert.equal(item.failure, null);
  assert.equal(item.lastFailureCode, null);
  assert.equal(item.needsCleanup, false);
  assert.equal(item.attempts, 0);
  assert.equal(item.startedAt, null);
  assert.equal(item.finishedAt, null);
});

test('createQueueItem 완료 상태 기본 진행률은 1', () => {
  const item = createQueueItem(baseItem({ status: 'completed' }));
  assert.equal(item.progress, 1);
});

test('createQueueItem 필수 필드 검증', () => {
  expectErrorCode(() => createQueueItem(null), 'INVALID_ITEM');
  expectErrorCode(() => createQueueItem(baseItem({ id: '   ' })), 'INVALID_ITEM_ID');
  expectErrorCode(() => createQueueItem(baseItem({ presetName: '' })), 'INVALID_PRESET_NAME');
  expectErrorCode(() => createQueueItem(baseItem({ outputFileName: '' })), 'INVALID_OUTPUT_FILE_NAME');
});

test('createQueueItem 상태/진행률/가중치 검증', () => {
  expectErrorCode(() => createQueueItem(baseItem({ status: 'unknown' })), 'INVALID_STATUS');
  expectErrorCode(() => createQueueItem(baseItem({ progress: -0.1 })), 'INVALID_PROGRESS');
  expectErrorCode(() => createQueueItem(baseItem({ progress: 1.1 })), 'INVALID_PROGRESS');
  expectErrorCode(() => createQueueItem(baseItem({ progress: Number.NaN })), 'INVALID_PROGRESS');
  expectErrorCode(() => createQueueItem(baseItem({ weight: 0 })), 'INVALID_WEIGHT');
  expectErrorCode(() => createQueueItem(baseItem({ weight: -2 })), 'INVALID_WEIGHT');
});

test('createQueueItem 실패 상태는 실패 사유가 필요하다', () => {
  expectErrorCode(() => createQueueItem(baseItem({ status: 'failed' })), 'MISSING_FAILURE');
  const item = createQueueItem(baseItem({ status: 'failed', failure: { code: 'ENOSPC', message: 'full' } }));
  assert.equal(item.failure.code, 'DISK_FULL');
  assert.equal(item.failure.retryable, true);
  assert.equal(item.needsCleanup, true);
  assert.equal(item.lastFailureCode, 'DISK_FULL');
});

test('createQueue 중복 id를 거부한다', () => {
  const queue = createQueue([baseItem({ id: 'a' }), baseItem({ id: 'b' })]);
  assert.equal(queue.items.length, 2);
  expectErrorCode(
    () => createQueue([baseItem({ id: 'a' }), baseItem({ id: 'a' })]),
    'DUPLICATE_ITEM_ID',
  );
  expectErrorCode(() => createQueue({ items: 'nope' }), 'INVALID_QUEUE');
});

test('addItem은 끝에 추가하고 중복 id를 거부한다', () => {
  let queue = createQueue();
  queue = addItem(queue, baseItem({ id: 'a' }));
  queue = addItem(queue, baseItem({ id: 'b' }));
  assert.deepEqual(queue.items.map((i) => i.id), ['a', 'b']);
  expectErrorCode(() => addItem(queue, baseItem({ id: 'a' })), 'DUPLICATE_ITEM_ID');
});

test('removeItem과 findItem/getItem', () => {
  let queue = createQueue([baseItem({ id: 'a' }), baseItem({ id: 'b' })]);
  assert.equal(findItem(queue, 'a').id, 'a');
  assert.equal(findItem(queue, 'missing'), null);
  expectErrorCode(() => getItem(queue, 'missing'), 'ITEM_NOT_FOUND');
  queue = removeItem(queue, 'a');
  assert.deepEqual(queue.items.map((i) => i.id), ['b']);
  expectErrorCode(() => removeItem(queue, 'missing'), 'ITEM_NOT_FOUND');
});

test('정상 상태 전이 전체 흐름', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  queue = startItem(queue, 'a', { now: 1000 });
  assert.equal(getItem(queue, 'a').status, 'running');
  assert.equal(getItem(queue, 'a').attempts, 1);
  assert.equal(getItem(queue, 'a').startedAt, 1000);

  queue = pauseItem(queue, 'a', { now: 1100 });
  assert.equal(getItem(queue, 'a').status, 'paused');
  queue = resumeItem(queue, 'a', { now: 1200 });
  assert.equal(getItem(queue, 'a').status, 'running');
  assert.equal(getItem(queue, 'a').attempts, 1);

  queue = completeItem(queue, 'a', { now: 2000 });
  const item = getItem(queue, 'a');
  assert.equal(item.status, 'completed');
  assert.equal(item.progress, 1);
  assert.equal(item.finishedAt, 2000);
  assert.equal(item.failure, null);
});

test('대기 항목 취소와 취소 항목 재대기', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  queue = cancelItem(queue, 'a', { now: 500 });
  assert.equal(getItem(queue, 'a').status, 'canceled');
  assert.equal(getItem(queue, 'a').finishedAt, 500);
  queue = transitionItem(queue, 'a', 'pending');
  assert.equal(getItem(queue, 'a').status, 'pending');
  assert.equal(getItem(queue, 'a').finishedAt, null);
});

test('잘못된 상태 전이는 INVALID_TRANSITION을 던진다', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  expectErrorCode(() => completeItem(queue, 'a'), 'INVALID_TRANSITION');
  expectErrorCode(() => pauseItem(queue, 'a'), 'INVALID_TRANSITION');
  expectErrorCode(() => transitionItem(queue, 'a', 'bogus'), 'INVALID_STATUS');

  queue = completeItem(startItem(queue, 'a'), 'a');
  for (const next of ITEM_STATUSES) {
    expectErrorCode(() => transitionItem(queue, 'a', next), 'INVALID_TRANSITION');
  }
});

test('실행 중 항목은 일시정지 없이 완료/실패/취소 가능하다', () => {
  const queue = createQueue([baseItem({ id: 'a' })]);
  const running = startItem(queue, 'a', { now: 1 });
  assert.equal(completeItem(running, 'a', { now: 2 }).items[0].status, 'completed');
  assert.equal(cancelItem(running, 'a', { now: 2 }).items[0].status, 'canceled');
  const failed = failItem(running, 'a', 'ENOSPC', { now: 2 });
  assert.equal(failed.items[0].status, 'failed');
});

test('실패 전이는 분류 코드 보존, 부분 진행률 유지, 정리 필요 표시', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  queue = startItem(queue, 'a', { now: 10 });
  queue = setItemProgress(queue, 'a', 0.4);
  queue = failItem(queue, 'a', { code: 'CUSTOM_FAILURE', message: 'boom' }, { now: 20 });
  const item = getItem(queue, 'a');
  assert.equal(item.status, 'failed');
  assert.equal(item.progress, 0.4);
  assert.equal(item.failure.code, 'CUSTOM_FAILURE');
  assert.equal(item.lastFailureCode, 'CUSTOM_FAILURE');
  assert.equal(item.failure.retryable, true);
  assert.equal(item.needsCleanup, true);
  assert.equal(item.finishedAt, 20);
});

test('진행률 없는 비재시도 실패는 정리 필요 표시가 없다', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  queue = startItem(queue, 'a', { now: 10 });
  queue = failItem(queue, 'a', { code: 'SOURCE_MISSING' }, { now: 20 });
  const item = getItem(queue, 'a');
  assert.equal(item.failure.retryable, false);
  assert.equal(item.needsCleanup, false);
});

test('진행률이 있으면 실패 코드와 무관하게 부분 산출물 정리 표시', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  queue = startItem(queue, 'a', { now: 10 });
  queue = setItemProgress(queue, 'a', 0.5);
  queue = failItem(queue, 'a', { code: 'SOURCE_MISSING' }, { now: 20 });
  assert.equal(getItem(queue, 'a').needsCleanup, true);
});

test('취소 시 진행률이 있으면 정리 필요 표시', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  queue = startItem(queue, 'a', { now: 10 });
  queue = setItemProgress(queue, 'a', 0.3);
  queue = cancelItem(queue, 'a', { now: 20 });
  assert.equal(getItem(queue, 'a').needsCleanup, true);
});

test('setItemProgress 검증: 범위, 실행 상태, 감소 금지', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  expectErrorCode(() => setItemProgress(queue, 'a', 0.5), 'INVALID_PROGRESS_STATE');
  queue = startItem(queue, 'a', { now: 1 });
  expectErrorCode(() => setItemProgress(queue, 'a', -1), 'INVALID_PROGRESS');
  expectErrorCode(() => setItemProgress(queue, 'a', 2), 'INVALID_PROGRESS');
  queue = setItemProgress(queue, 'a', 0.5);
  assert.equal(getItem(queue, 'a').progress, 0.5);
  expectErrorCode(() => setItemProgress(queue, 'a', 0.4), 'PROGRESS_REGRESSION');
  queue = setItemProgress(queue, 'a', 0.5);
  assert.equal(getItem(queue, 'a').progress, 0.5);
});

test('우선순위 이동: moveItem, moveItemUp, moveItemDown', () => {
  const queue = createQueue([
    baseItem({ id: 'a' }),
    baseItem({ id: 'b' }),
    baseItem({ id: 'c' }),
  ]);

  const moved = moveItem(queue, 'c', 0);
  assert.deepEqual(moved.items.map((i) => i.id), ['c', 'a', 'b']);
  assert.deepEqual(queue.items.map((i) => i.id), ['a', 'b', 'c']);

  const up = moveItemUp(queue, 'b');
  assert.deepEqual(up.items.map((i) => i.id), ['b', 'a', 'c']);
  const upEdge = moveItemUp(queue, 'a');
  assert.deepEqual(upEdge.items.map((i) => i.id), ['a', 'b', 'c']);

  const down = moveItemDown(queue, 'a');
  assert.deepEqual(down.items.map((i) => i.id), ['b', 'a', 'c']);
  const downEdge = moveItemDown(queue, 'c');
  assert.deepEqual(downEdge.items.map((i) => i.id), ['a', 'b', 'c']);

  const same = moveItem(queue, 'a', 0);
  assert.deepEqual(same.items.map((i) => i.id), ['a', 'b', 'c']);
});

test('우선순위 이동 잘못된 인덱스/없는 id', () => {
  const queue = createQueue([baseItem({ id: 'a' }), baseItem({ id: 'b' })]);
  expectErrorCode(() => moveItem(queue, 'a', -1), 'INVALID_INDEX');
  expectErrorCode(() => moveItem(queue, 'a', 2), 'INVALID_INDEX');
  expectErrorCode(() => moveItem(queue, 'a', 1.5), 'INVALID_INDEX');
  expectErrorCode(() => moveItem(queue, 'missing', 0), 'ITEM_NOT_FOUND');
});

test('모든 연산은 입력 큐를 변경하지 않는다', () => {
  const original = createQueue([baseItem({ id: 'a' })]);
  const snapshot = JSON.stringify(original);
  let next = addItem(original, baseItem({ id: 'b' }));
  next = startItem(next, 'a', { now: 1 });
  next = setItemProgress(next, 'a', 0.2);
  next = failItem(next, 'a', 'ENOSPC', { now: 2 });
  next = prepareRetry(next, 'a', { now: 3 });
  next = moveItem(next, 'b', 0);
  assert.equal(JSON.stringify(original), snapshot);
});

test('전체 진행률: 가중 평균과 완료 항목 1 처리', () => {
  let queue = createQueue([
    baseItem({ id: 'a', weight: 3 }),
    baseItem({ id: 'b', weight: 1 }),
  ]);
  queue = startItem(queue, 'a', { now: 1 });
  queue = setItemProgress(queue, 'a', 0.5);
  queue = startItem(queue, 'b', { now: 1 });
  queue = completeItem(queue, 'b', { now: 2 });

  const overall = getOverallProgress(queue);
  assert.equal(overall.totalWeight, 4);
  assert.equal(overall.completedWeight, 3 * 0.5 + 1);
  assert.equal(overall.progress, 2.5 / 4);
  assert.equal(overall.percent, 63);
  assert.equal(overall.countedItems, 2);
  assert.equal(overall.totalItems, 2);
});

test('전체 진행률: 취소 항목 제외, 빈 큐/전체 취소는 0', () => {
  let queue = createQueue([
    baseItem({ id: 'a', weight: 2 }),
    baseItem({ id: 'b', weight: 8 }),
  ]);
  queue = startItem(queue, 'a', { now: 1 });
  queue = setItemProgress(queue, 'a', 0.5);
  queue = cancelItem(queue, 'b', { now: 2 });
  const overall = getOverallProgress(queue);
  assert.equal(overall.progress, 0.5);
  assert.equal(overall.totalWeight, 2);
  assert.equal(overall.countedItems, 1);

  assert.equal(getOverallProgress(createQueue()).progress, 0);
  const allCanceled = cancelItem(queue, 'a');
  assert.equal(getOverallProgress(allCanceled).progress, 0);
  assert.equal(getOverallProgress(allCanceled).totalWeight, 0);
});

test('남은 시간 추정: 정상 계산', () => {
  const result = estimateRemainingTime({ processedUnits: 25, totalUnits: 100, elapsedMs: 5000 });
  assert.equal(result.valid, true);
  assert.equal(result.remainingMs, 15000);
  assert.equal(result.remainingUnits, 75);
  assert.equal(result.ratePerMs, 25 / 5000);
  assert.equal(result.reason, null);
});

test('남은 시간 추정: 완료 상태와 데이터 부족', () => {
  const done = estimateRemainingTime({ processedUnits: 100, totalUnits: 100, elapsedMs: 5000 });
  assert.equal(done.valid, true);
  assert.equal(done.remainingMs, 0);
  assert.equal(done.remainingUnits, 0);

  const notStarted = estimateRemainingTime({ processedUnits: 0, totalUnits: 100, elapsedMs: 1000 });
  assert.equal(notStarted.valid, false);
  assert.equal(notStarted.remainingMs, null);
  assert.equal(notStarted.reason, 'INSUFFICIENT_DATA');

  const noElapsed = estimateRemainingTime({ processedUnits: 10, totalUnits: 100, elapsedMs: 0 });
  assert.equal(noElapsed.valid, false);
  assert.equal(noElapsed.reason, 'INSUFFICIENT_DATA');

  const zeroDoneNoElapsed = estimateRemainingTime({ processedUnits: 0, totalUnits: 0 + 1, elapsedMs: 0 });
  assert.equal(zeroDoneNoElapsed.valid, false);
});

test('남은 시간 추정: 잘못된 입력 검증', () => {
  expectErrorCode(() => estimateRemainingTime(null), 'INVALID_ETA_INPUT');
  expectErrorCode(
    () => estimateRemainingTime({ processedUnits: 10, totalUnits: 0, elapsedMs: 100 }),
    'INVALID_ETA_INPUT',
  );
  expectErrorCode(
    () => estimateRemainingTime({ processedUnits: 10, totalUnits: -5, elapsedMs: 100 }),
    'INVALID_ETA_INPUT',
  );
  expectErrorCode(
    () => estimateRemainingTime({ processedUnits: -1, totalUnits: 10, elapsedMs: 100 }),
    'INVALID_ETA_INPUT',
  );
  expectErrorCode(
    () => estimateRemainingTime({ processedUnits: 11, totalUnits: 10, elapsedMs: 100 }),
    'INVALID_ETA_INPUT',
  );
  expectErrorCode(
    () => estimateRemainingTime({ processedUnits: 5, totalUnits: 10, elapsedMs: -1 }),
    'INVALID_ETA_INPUT',
  );
  expectErrorCode(
    () => estimateRemainingTime({ processedUnits: Number.NaN, totalUnits: 10, elapsedMs: 100 }),
    'INVALID_ETA_INPUT',
  );
  expectErrorCode(
    () => estimateRemainingTime({ processedUnits: 5, totalUnits: 10, elapsedMs: Number.POSITIVE_INFINITY }),
    'INVALID_ETA_INPUT',
  );
});

test('항목 뷰: 상태 라벨과 진행률 퍼센트', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  queue = startItem(queue, 'a', { now: 1 });
  queue = setItemProgress(queue, 'a', 0.426);
  const view = getItemView(getItem(queue, 'a'));
  assert.equal(view.status, 'running');
  assert.equal(view.statusLabel, STATUS_LABELS.running);
  assert.equal(view.progressPercent, 43);
  assert.equal(view.isTerminal, false);
  assert.equal(view.attempts, 1);
});

test('항목 뷰 버튼 활성 조건: 대기/실행/일시정지', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  const pending = getItemView(getItem(queue, 'a'));
  assert.deepEqual(pending.buttons, {
    pause: false,
    resume: false,
    cancel: true,
    retry: false,
    openFolder: false,
  });

  queue = startItem(queue, 'a', { now: 1 });
  const running = getItemView(getItem(queue, 'a'));
  assert.deepEqual(running.buttons, {
    pause: true,
    resume: false,
    cancel: true,
    retry: false,
    openFolder: false,
  });

  queue = pauseItem(queue, 'a', { now: 2 });
  const paused = getItemView(getItem(queue, 'a'));
  assert.deepEqual(paused.buttons, {
    pause: false,
    resume: true,
    cancel: true,
    retry: false,
    openFolder: false,
  });
});

test('항목 뷰 버튼 활성 조건: 완료/실패/취소', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  queue = completeItem(startItem(queue, 'a', { now: 1 }), 'a', { now: 2 });
  const completed = getItemView(getItem(queue, 'a'));
  assert.deepEqual(completed.buttons, {
    pause: false,
    resume: false,
    cancel: false,
    retry: false,
    openFolder: true,
  });
  assert.equal(completed.isTerminal, true);

  let failedQueue = createQueue([baseItem({ id: 'b' })]);
  failedQueue = failItem(startItem(failedQueue, 'b', { now: 1 }), 'b', 'ENOSPC', { now: 2 });
  const retryable = getItemView(getItem(failedQueue, 'b'));
  assert.equal(retryable.buttons.retry, true);
  assert.equal(retryable.canRetry, true);
  assert.equal(retryable.buttons.cancel, false);
  assert.equal(retryable.needsCleanup, true);

  let nonRetryQueue = createQueue([baseItem({ id: 'c' })]);
  nonRetryQueue = failItem(startItem(nonRetryQueue, 'c', { now: 1 }), 'c', 'SOURCE_MISSING', {
    now: 2,
  });
  const nonRetry = getItemView(getItem(nonRetryQueue, 'c'));
  assert.equal(nonRetry.buttons.retry, false);
  assert.equal(nonRetry.canRetry, false);

  const canceled = getItemView(getItem(cancelItem(createQueue([baseItem({ id: 'd' })]), 'd'), 'd'));
  assert.equal(canceled.statusLabel, STATUS_LABELS.canceled);
  assert.equal(canceled.buttons.cancel, false);
  assert.equal(canceled.isTerminal, true);
});

test('classifyFailure: 정규 코드, 별칭, 메시지 키워드', () => {
  assert.equal(classifyFailure('ENOSPC').code, 'DISK_FULL');
  assert.equal(classifyFailure('disk full').code, 'DISK_FULL');
  assert.equal(classifyFailure('eacces').code, 'PERMISSION_DENIED');
  assert.equal(classifyFailure('ebusy').code, 'FILE_IN_USE');
  assert.equal(classifyFailure('enoent').code, 'SOURCE_MISSING');
  assert.equal(classifyFailure('einval').code, 'OUTPUT_PATH_INVALID');
  assert.equal(classifyFailure(new Error('ffmpeg encoder failed')).code, 'ENCODER_ERROR');
  assert.equal(classifyFailure({ message: 'no space left on device' }).code, 'DISK_FULL');
  assert.equal(classifyFailure({ code: 'SOURCE_MISSING' }).retryable, false);
});

test('classifyFailure: 알 수 없는 코드는 원문 보존, known=false', () => {
  const result = classifyFailure({ code: 'MY_CUSTOM_CODE', message: 'something odd' });
  assert.equal(result.code, 'MY_CUSTOM_CODE');
  assert.equal(result.originalCode, 'MY_CUSTOM_CODE');
  assert.equal(result.known, false);
  assert.equal(result.retryable, true);
  assert.equal(result.requiresCleanup, true);
  assert.equal(result.label, FAILURE_CODES.UNKNOWN.label);
});

test('classifyFailure: 입력 없음/빈 문자열은 UNKNOWN', () => {
  assert.equal(classifyFailure(null).code, 'UNKNOWN');
  assert.equal(classifyFailure(undefined).code, 'UNKNOWN');
  assert.equal(classifyFailure('').code, 'UNKNOWN');
  assert.equal(classifyFailure({ code: 'PERMISSION_DENIED' }).known, true);
});

test('canRetryItem과 getRetryPlan', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  assert.equal(canRetryItem(getItem(queue, 'a')), false);
  const pendingPlan = getRetryPlan(getItem(queue, 'a'));
  assert.equal(pendingPlan.retryable, false);
  assert.equal(pendingPlan.reason, 'NOT_FAILED');
  assert.deepEqual(pendingPlan.resetFields, []);

  queue = failItem(startItem(queue, 'a', { now: 1 }), 'a', 'ENOSPC', { now: 2 });
  const item = getItem(queue, 'a');
  assert.equal(canRetryItem(item), true);
  const plan = getRetryPlan(item);
  assert.equal(plan.retryable, true);
  assert.equal(plan.failureCode, 'DISK_FULL');
  assert.equal(plan.needsCleanup, true);
  assert.ok(plan.resetFields.includes('status'));
  assert.ok(plan.resetFields.includes('progress'));
  assert.ok(plan.resetFields.includes('failure'));
  assert.ok(plan.resetFields.includes('startedAt'));
  assert.ok(plan.resetFields.includes('finishedAt'));
  assert.ok(plan.preserveFields.includes('lastFailureCode'));
  assert.ok(plan.preserveFields.includes('needsCleanup'));
  assert.ok(plan.preserveFields.includes('attempts'));

  let nonRetry = createQueue([baseItem({ id: 'b' })]);
  nonRetry = failItem(startItem(nonRetry, 'b', { now: 1 }), 'b', 'SOURCE_MISSING', { now: 2 });
  assert.equal(canRetryItem(getItem(nonRetry, 'b')), false);
  const nonPlan = getRetryPlan(getItem(nonRetry, 'b'));
  assert.equal(nonPlan.reason, 'NOT_RETRYABLE');
});

test('prepareRetry: 상태 초기화 범위와 실패 코드/정리 표시 보존', () => {
  let queue = createQueue([baseItem({ id: 'a', weight: 2 })]);
  queue = startItem(queue, 'a', { now: 10 });
  queue = setItemProgress(queue, 'a', 0.6);
  queue = failItem(queue, 'a', { code: 'ENOSPC', message: 'disk full' }, { now: 20 });

  const retried = prepareRetry(queue, 'a', { now: 30 });
  const item = getItem(retried, 'a');
  assert.equal(item.status, 'pending');
  assert.equal(item.progress, 0);
  assert.equal(item.failure, null);
  assert.equal(item.lastFailureCode, 'DISK_FULL');
  assert.equal(item.needsCleanup, true);
  assert.equal(item.startedAt, null);
  assert.equal(item.finishedAt, null);
  assert.equal(item.attempts, 1);
  assert.equal(item.weight, 2);
  assert.equal(item.presetName, '유튜브 1080p');
  assert.equal(item.outputFileName, 'output-1.mp4');

  const retriedClean = prepareRetry(queue, 'a', { cleanupDone: true });
  assert.equal(getItem(retriedClean, 'a').needsCleanup, false);
});

test('prepareRetry: 잘못된 상태/비재시도 실패 거부', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  expectErrorCode(() => prepareRetry(queue, 'a'), 'RETRY_NOT_ALLOWED');
  queue = failItem(startItem(queue, 'a', { now: 1 }), 'a', 'SOURCE_MISSING', { now: 2 });
  expectErrorCode(() => prepareRetry(queue, 'a'), 'RETRY_NOT_ALLOWED');
  expectErrorCode(() => prepareRetry(createQueue(), 'missing'), 'ITEM_NOT_FOUND');
});

test('prepareRetry 후 재실행 시 attempts 증가와 완료', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  queue = failItem(startItem(queue, 'a', { now: 1 }), 'a', 'ENCODER_ERROR', { now: 2 });
  queue = prepareRetry(queue, 'a', { cleanupDone: true });
  queue = startItem(queue, 'a', { now: 3 });
  assert.equal(getItem(queue, 'a').attempts, 2);
  assert.equal(getItem(queue, 'a').startedAt, 3);
  queue = completeItem(queue, 'a', { now: 4 });
  assert.equal(getItem(queue, 'a').status, 'completed');
  assert.equal(getItem(queue, 'a').progress, 1);
});

test('markCleanupComplete는 정리 필요 표시만 해제한다', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  queue = startItem(queue, 'a', { now: 1 });
  queue = setItemProgress(queue, 'a', 0.2);
  queue = failItem(queue, 'a', 'ENOSPC', { now: 2 });
  const cleaned = markCleanupComplete(queue, 'a');
  const item = getItem(cleaned, 'a');
  assert.equal(item.needsCleanup, false);
  assert.equal(item.status, 'failed');
  assert.equal(item.failure.code, 'DISK_FULL');
  assert.equal(getItem(queue, 'a').needsCleanup, true);
});

test('큐 요약: 상태별 개수와 빈 큐 안내', () => {
  const empty = summarizeQueue(createQueue());
  assert.equal(empty.total, 0);
  assert.equal(empty.isEmpty, true);
  assert.equal(empty.isFinished, false);
  assert.equal(empty.allCompleted, false);
  assert.equal(empty.activeCount, 0);
  assert.equal(empty.notifications.needed, false);
  assert.equal(empty.emptyState.isEmpty, true);
  assert.equal(empty.emptyState.code, 'EMPTY_QUEUE');
  assert.ok(empty.emptyState.message.length > 0);
  for (const status of ITEM_STATUSES) {
    assert.equal(empty.counts[status], 0);
  }

  let queue = createQueue([
    baseItem({ id: 'a' }),
    baseItem({ id: 'b' }),
    baseItem({ id: 'c' }),
    baseItem({ id: 'd' }),
  ]);
  queue = startItem(queue, 'a', { now: 1 });
  queue = pauseItem(startItem(queue, 'b', { now: 1 }), 'b', { now: 2 });
  queue = completeItem(startItem(queue, 'c', { now: 1 }), 'c', { now: 2 });
  queue = failItem(startItem(queue, 'd', { now: 1 }), 'd', 'ENOSPC', { now: 2 });

  const summary = summarizeQueue(queue);
  assert.equal(summary.total, 4);
  assert.equal(summary.isEmpty, false);
  assert.deepEqual(summary.counts, {
    pending: 0,
    running: 1,
    paused: 1,
    completed: 1,
    failed: 1,
    canceled: 0,
  });
  assert.equal(summary.activeCount, 2);
  assert.equal(summary.isFinished, false);
  assert.equal(summary.allCompleted, false);
  assert.equal(summary.notifications.completion, true);
  assert.equal(summary.notifications.failure, true);
  assert.equal(summary.notifications.needed, true);
  assert.equal(summary.emptyState.isEmpty, false);
  assert.equal(summary.emptyState.code, null);
});

test('큐 요약: 완료만 있을 때 allCompleted와 알림', () => {
  let queue = createQueue([baseItem({ id: 'a' })]);
  queue = completeItem(startItem(queue, 'a', { now: 1 }), 'a', { now: 2 });
  const summary = summarizeQueue(queue);
  assert.equal(summary.isFinished, true);
  assert.equal(summary.allCompleted, true);
  assert.equal(summary.notifications.completion, true);
  assert.equal(summary.notifications.failure, false);
  assert.equal(summary.notifications.needed, true);
});

test('deriveQueueView는 요약/전체 진행률/항목 뷰를 함께 반환', () => {
  let queue = createQueue([baseItem({ id: 'a' }), baseItem({ id: 'b' })]);
  queue = startItem(queue, 'a', { now: 1 });
  queue = setItemProgress(queue, 'a', 0.5);
  const view = deriveQueueView(queue);
  assert.equal(view.items.length, 2);
  assert.equal(view.items[0].statusLabel, STATUS_LABELS.running);
  assert.equal(view.items[0].progressPercent, 50);
  assert.equal(view.overall.progress, 0.25);
  assert.equal(view.summary.counts.running, 1);
  assert.equal(view.summary.counts.pending, 1);
});

test('전체 흐름: 추가→시작→실패→재시도→완료', () => {
  let queue = createQueue();
  queue = addItem(queue, baseItem({ id: 'x', weight: 2 }));
  queue = startItem(queue, 'x', { now: 100 });
  queue = setItemProgress(queue, 'x', 0.5);
  queue = failItem(queue, 'x', { code: 'EBUSY', message: 'file in use' }, { now: 200 });

  let view = deriveQueueView(queue);
  assert.equal(view.items[0].buttons.retry, true);
  assert.equal(view.items[0].needsCleanup, true);
  assert.equal(view.summary.notifications.failure, true);

  queue = prepareRetry(queue, 'x', { now: 300 });
  view = deriveQueueView(queue);
  assert.equal(view.items[0].status, 'pending');
  assert.equal(view.items[0].progressPercent, 0);
  assert.equal(view.items[0].buttons.cancel, true);
  assert.equal(view.items[0].lastFailureCode, 'FILE_IN_USE');
  assert.equal(view.items[0].needsCleanup, true);

  queue = startItem(queue, 'x', { now: 400 });
  queue = setItemProgress(queue, 'x', 1);
  queue = completeItem(queue, 'x', { now: 500 });
  queue = markCleanupComplete(queue, 'x');
  view = deriveQueueView(queue);
  assert.equal(view.items[0].statusLabel, STATUS_LABELS.completed);
  assert.equal(view.items[0].buttons.openFolder, true);
  assert.equal(view.items[0].needsCleanup, false);
  assert.equal(view.overall.progress, 1);
  assert.equal(view.summary.allCompleted, true);
  assert.equal(view.summary.notifications.failure, false);
  assert.equal(view.summary.notifications.completion, true);
});
