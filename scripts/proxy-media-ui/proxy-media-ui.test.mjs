import test from 'node:test';
import assert from 'node:assert/strict';
import * as mod from './proxy-media-ui.mjs';

const {
  PROXY_STATES: S,
  TRANSITIONS,
  RESOLUTION_PRESETS,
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
} = mod;

const clip = (id, extra = {}) => ({
  id,
  name: `${id}.mp4`,
  durationSec: 10,
  sizeBytes: 1000 * 1000 * 100,
  width: 1920,
  height: 1080,
  ...extra,
});

// ---------------------------------------------------------------------------
// 상태 모델
// ---------------------------------------------------------------------------

test('상태 목록과 유효성 검사', () => {
  assert.equal(isValidState('none'), true);
  assert.equal(isValidState('disconnected'), true);
  assert.equal(isValidState('cancelled'), false);
  assert.equal(isValidState(null), false);
});

test('createProxyState 기본값과 잘못된 상태 예외', () => {
  assert.deepEqual(createProxyState(), { state: 'none', progress: 0, error: null });
  assert.deepEqual(createProxyState('done'), { state: 'done', progress: 1, error: null });
  assert.throws(() => createProxyState('nope'), RangeError);
});

test('허용된 모든 상태 전이가 통과한다', () => {
  for (const [from, targets] of Object.entries(TRANSITIONS)) {
    for (const to of targets) {
      const res = canTransition(from, to);
      assert.equal(res.ok, true, `${from} -> ${to}`);
      assert.equal(transitionProxy(createProxyState(from), to).proxy.state, to);
    }
  }
});

test('불법 전이는 사유를 반환하고 원본을 유지한다', () => {
  const p = createProxyState('none');
  const res = transitionProxy(p, 'done');
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'ILLEGAL_TRANSITION');
  assert.match(res.message, /none -> done/);
  assert.equal(res.proxy, p);
});

test('같은 상태/알 수 없는 상태 전이는 거부된다', () => {
  assert.equal(canTransition('pending', 'pending').reason, 'SAME_STATE');
  assert.equal(canTransition('pending', 'weird').reason, 'UNKNOWN_STATE');
  assert.equal(canTransition('weird', 'pending').reason, 'UNKNOWN_STATE');
});

test('완료 전이는 진행률을 1로 만들고 실패 전이는 진행률을 보존한다', () => {
  let p = createProxyState('none');
  p = transitionProxy(p, 'pending').proxy;
  p = transitionProxy(p, 'generating').proxy;
  p = setProxyProgress(p, 0.4).proxy;
  const failed = transitionProxy(p, 'failed');
  assert.equal(failed.ok, true);
  assert.equal(failed.proxy.progress, 0.4);
  const done = transitionProxy(p, 'done');
  assert.equal(done.ok, true);
  assert.equal(done.proxy.progress, 1);
});

test('pending/none 전이 시 진행률과 에러가 초기화된다', () => {
  const failed = { state: 'failed', progress: 0.7, error: 'boom' };
  const pending = transitionProxy(failed, 'pending');
  assert.equal(pending.ok, true);
  assert.equal(pending.proxy.progress, 0);
  assert.equal(pending.proxy.error, null);
});

test('진행률 0~1 검증', () => {
  const p = createProxyState('generating');
  assert.equal(setProxyProgress(p, 0).ok, true);
  assert.equal(setProxyProgress(p, 0.5).ok, true);
  assert.equal(setProxyProgress(p, 1).ok, true);
  assert.equal(setProxyProgress(p, -0.01).reason, 'PROGRESS_OUT_OF_RANGE');
  assert.equal(setProxyProgress(p, 1.01).reason, 'PROGRESS_OUT_OF_RANGE');
  assert.equal(setProxyProgress(p, '0.5').reason, 'INVALID_PROGRESS');
  assert.equal(setProxyProgress(p, NaN).reason, 'INVALID_PROGRESS');
  assert.equal(setProxyProgress(p, Infinity).reason, 'INVALID_PROGRESS');
});

test('진행률 단조 증가 보장 (동일 값 허용, 감소 거부)', () => {
  let p = { state: 'generating', progress: 0.6, error: null };
  const same = setProxyProgress(p, 0.6);
  assert.equal(same.ok, true);
  const up = setProxyProgress(p, 0.8);
  assert.equal(up.ok, true);
  assert.equal(up.proxy.progress, 0.8);
  const down = setProxyProgress(up.proxy, 0.7);
  assert.equal(down.ok, false);
  assert.equal(down.reason, 'PROGRESS_REGRESSION');
  assert.equal(down.proxy.progress, 0.8);
});

// ---------------------------------------------------------------------------
// 프리셋
// ---------------------------------------------------------------------------

test('해상도 프리셋 1/2, 1/4, 1/8 만 허용', () => {
  assert.equal(validatePreset('1/2').ok, true);
  assert.equal(validatePreset('1/4').scale, 0.25);
  assert.equal(validatePreset('1/8').scale, 0.125);
  assert.equal(validatePreset('1/3').reason, 'INVALID_PRESET');
  assert.equal(validatePreset(2).reason, 'INVALID_PRESET');
  assert.equal(validatePreset(null).reason, 'INVALID_PRESET');
  assert.deepEqual(Object.keys(RESOLUTION_PRESETS), ['1/2', '1/4', '1/8']);
});

test('프록시 예상 용량은 면적 비율로 계산된다', () => {
  const size = 800 * 1000 * 1000;
  assert.equal(estimateProxySize(size, '1/2'), size / 4);
  assert.equal(estimateProxySize(size, '1/4'), size / 16);
  assert.equal(estimateProxySize(size, '1/8'), size / 64);
  assert.equal(estimateProxySize(0, '1/2'), 0);
  assert.equal(estimateProxySize(size, 'bad'), 0);
});

// ---------------------------------------------------------------------------
// 생성 큐
// ---------------------------------------------------------------------------

test('클립 일괄 등록 + 배치 내/기존 큐 중복 제거', () => {
  const res = registerClips(createQueue(), [clip('a'), clip('b'), clip('a')], { preset: '1/4' });
  assert.equal(res.ok, true);
  assert.equal(res.queue.items.length, 2);
  assert.deepEqual(res.added.map((i) => i.clipId), ['a', 'b']);
  assert.equal(res.skipped.length, 1);
  assert.equal(res.skipped[0].reason, 'DUPLICATE');
  assert.equal(res.added[0].preset, '1/4');
  assert.equal(res.added[0].scale, 0.25);
  assert.equal(res.added[0].status, S.PENDING);

  const again = registerClips(res.queue, [clip('b'), clip('c')], { preset: '1/2' });
  assert.equal(again.ok, true);
  assert.equal(again.queue.items.length, 3);
  assert.deepEqual(again.skipped.map((s) => s.clipId), ['b']);
});

test('잘못된 프리셋은 등록 전체를 거부한다', () => {
  const q = createQueue();
  const res = registerClips(q, [clip('a')], { preset: '1/3' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'INVALID_PRESET');
  assert.equal(res.queue.items.length, 0);
});

test('잘못된 클립은 rejected 로 분리된다', () => {
  const res = registerClips(createQueue(), [
    clip('a'),
    { id: '', name: 'x' },
    { id: 'badDur', durationSec: -1 },
    { id: 'badSize', sizeBytes: -5 },
    { id: 'badDim', width: 0 },
    null,
  ]);
  assert.equal(res.ok, true);
  assert.equal(res.added.length, 1);
  assert.equal(res.rejected.length, 5);
  assert.deepEqual(res.rejected.map((r) => r.reason), [
    'INVALID_CLIP_ID',
    'INVALID_DURATION',
    'INVALID_SIZE',
    'INVALID_DIMENSIONS',
    'INVALID_CLIP',
  ]);
});

test('clips 가 배열이 아니면 거부', () => {
  const res = registerClips(createQueue(), 'nope');
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'INVALID_CLIP_LIST');
});

test('우선순위 변경과 검증', () => {
  let { queue } = registerClips(createQueue(), [clip('a'), clip('b')]);
  const ok = setPriority(queue, 'a', 10);
  assert.equal(ok.ok, true);
  assert.equal(ok.queue.items.find((i) => i.clipId === 'a').priority, 10);
  assert.equal(setPriority(ok.queue, 'missing', 1).reason, 'NOT_FOUND');
  assert.equal(setPriority(ok.queue, 'a', NaN).reason, 'INVALID_PRIORITY');
  const started = setQueueItemState(ok.queue, 'a', S.GENERATING);
  assert.equal(setPriority(started.queue, 'a', 5).reason, 'NOT_PENDING');
});

test('selectNext 는 우선순위 내림차순, 동률은 등록 순', () => {
  let { queue } = registerClips(createQueue(), [clip('a'), clip('b'), clip('c')]);
  queue = setPriority(queue, 'c', 5).queue;
  queue = setPriority(queue, 'b', 5).queue;
  assert.equal(selectNext(queue).clipId, 'b');
  queue = setPriority(queue, 'a', 9).queue;
  assert.equal(selectNext(queue).clipId, 'a');
  assert.equal(selectNext(createQueue()), null);
});

test('startNext 는 최우선 대기 항목을 생성 중으로 전환', () => {
  let { queue } = registerClips(createQueue(), [clip('a'), clip('b')]);
  queue = setPriority(queue, 'b', 3).queue;
  const started = startNext(queue);
  assert.equal(started.ok, true);
  assert.equal(started.item.clipId, 'b');
  assert.equal(started.item.status, S.GENERATING);
  const next = startNext(started.queue);
  assert.equal(next.item.clipId, 'a');
  const none = startNext(createQueue());
  assert.equal(none.ok, false);
  assert.equal(none.reason, 'NO_PENDING');
});

test('취소는 대기/생성 중만 가능하고 큐에서 제거된다', () => {
  let { queue } = registerClips(createQueue(), [clip('a'), clip('b'), clip('c')]);
  queue = setQueueItemState(queue, 'b', S.GENERATING).queue;
  queue = setQueueItemState(queue, 'c', S.GENERATING).queue;
  queue = setQueueItemState(queue, 'c', S.DONE).queue;

  const cancelPending = cancelQueueItem(queue, 'a');
  assert.equal(cancelPending.ok, true);
  assert.equal(cancelPending.removed.clipId, 'a');
  assert.deepEqual(cancelPending.queue.items.map((i) => i.clipId), ['b', 'c']);

  const cancelGen = cancelQueueItem(cancelPending.queue, 'b');
  assert.equal(cancelGen.ok, true);
  assert.deepEqual(cancelGen.queue.items.map((i) => i.clipId), ['c']);

  assert.equal(cancelQueueItem(cancelGen.queue, 'c').reason, 'NOT_CANCELLABLE');
  assert.equal(cancelQueueItem(cancelGen.queue, 'zzz').reason, 'NOT_FOUND');
});

test('큐 상태 전이는 상태 모델 규칙을 따르고 불법 전이를 거부한다', () => {
  let { queue } = registerClips(createQueue(), [clip('a')]);
  assert.equal(setQueueItemState(queue, 'a', S.DONE).reason, 'ILLEGAL_TRANSITION');
  const gen = setQueueItemState(queue, 'a', S.GENERATING);
  assert.equal(gen.ok, true);
  const fail = setQueueItemState(gen.queue, 'a', S.FAILED, { error: 'ENOSPC' });
  assert.equal(fail.ok, true);
  assert.equal(fail.item.error, 'ENOSPC');
  assert.equal(setQueueItemState(fail.queue, 'a', S.DISCONNECTED).reason, 'INVALID_QUEUE_STATE');
  assert.equal(setQueueItemState(queue, 'missing', S.GENERATING).reason, 'NOT_FOUND');
});

test('큐 진행률은 0~1 검증과 단조 증가를 따른다', () => {
  let { queue } = registerClips(createQueue(), [clip('a')]);
  queue = setQueueItemState(queue, 'a', S.GENERATING).queue;
  const p1 = setQueueItemProgress(queue, 'a', 0.5);
  assert.equal(p1.ok, true);
  assert.equal(p1.item.progress, 0.5);
  assert.equal(setQueueItemProgress(p1.queue, 'a', 0.4).reason, 'PROGRESS_REGRESSION');
  assert.equal(setQueueItemProgress(p1.queue, 'a', 1.5).reason, 'PROGRESS_OUT_OF_RANGE');
  assert.equal(setQueueItemProgress(p1.queue, 'missing', 0.5).reason, 'NOT_FOUND');
});

test('실패 재시도는 진행률 초기화, 시도 횟수 증가, 실패가 아니면 거부', () => {
  let { queue } = registerClips(createQueue(), [clip('a')]);
  assert.equal(retryFailed(queue, 'a').reason, 'NOT_FAILED');
  queue = setQueueItemState(queue, 'a', S.GENERATING).queue;
  queue = setQueueItemProgress(queue, 'a', 0.6).queue;
  queue = setQueueItemState(queue, 'a', S.FAILED, { error: 'X' }).queue;
  const retried = retryFailed(queue, 'a');
  assert.equal(retried.ok, true);
  assert.equal(retried.item.status, S.PENDING);
  assert.equal(retried.item.progress, 0);
  assert.equal(retried.item.attempts, 1);
  assert.equal(retried.item.error, null);
  assert.equal(retryFailed(retried.queue, 'missing').reason, 'NOT_FOUND');
});

test('전체 진행률은 용량 기반 가중 평균으로 산출된다', () => {
  let { queue } = registerClips(createQueue(), [
    clip('big', { sizeBytes: 400 * 1000 * 1000 }),
    clip('small', { sizeBytes: 100 * 1000 * 1000 }),
  ], { preset: '1/2' });
  assert.equal(computeOverallProgress(queue).progress, 0);
  assert.equal(computeOverallProgress(createQueue()).progress, 0);

  queue = setQueueItemState(queue, 'big', S.GENERATING).queue;
  queue = setQueueItemProgress(queue, 'big', 0.5).queue;
  queue = setQueueItemState(queue, 'small', S.GENERATING).queue;
  queue = setQueueItemState(queue, 'small', S.DONE).queue;
  // big: 400*0.25*0.5 = 50, small: 100*0.25*1 = 25, total weight = 125 => 75/125 = 0.6
  const overall = computeOverallProgress(queue);
  assert.ok(Math.abs(overall.progress - 0.6) < 1e-9);
  assert.equal(overall.progressPercent, 60);
  assert.equal(overall.total, 2);
  assert.equal(overall.counts.generating, 1);
  assert.equal(overall.counts.done, 1);
});

test('전체 진행률에서 실패 항목은 0 기여로 분모에 포함된다', () => {
  let { queue } = registerClips(createQueue(), [
    clip('a', { sizeBytes: 1000 }),
    clip('b', { sizeBytes: 1000 }),
  ]);
  queue = setQueueItemState(queue, 'a', S.GENERATING).queue;
  queue = setQueueItemState(queue, 'a', S.DONE).queue;
  queue = setQueueItemState(queue, 'b', S.GENERATING).queue;
  queue = setQueueItemState(queue, 'b', S.FAILED).queue;
  const overall = computeOverallProgress(queue);
  assert.ok(Math.abs(overall.progress - 0.5) < 1e-9);
  assert.equal(overall.counts.failed, 1);
});

// ---------------------------------------------------------------------------
// 연결·전환
// ---------------------------------------------------------------------------

test('원본->프록시 전환은 완료 상태에서만 허용되고 위치/인아웃을 보존한다', () => {
  const playback = { clipId: 'a', mode: 'original', positionSec: 12.5, inSec: 3, outSec: 9 };
  const rejected = togglePlaybackSource(playback, { state: S.GENERATING, progress: 0.5 });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'PROXY_NOT_READY');

  const ok = togglePlaybackSource(playback, createProxyState('done'));
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.playback, { clipId: 'a', mode: 'proxy', positionSec: 12.5, inSec: 3, outSec: 9 });
});

test('프록시->원본 전환은 항상 허용되고 위치/인아웃을 보존한다', () => {
  const playback = { clipId: 'a', mode: 'proxy', positionSec: 7, inSec: 1, outSec: 8 };
  const res = togglePlaybackSource(playback, { state: S.DISCONNECTED });
  assert.equal(res.ok, true);
  assert.deepEqual(res.playback, { clipId: 'a', mode: 'original', positionSec: 7, inSec: 1, outSec: 8 });
});

test('토글 시 누락된 재생 값은 기본값으로 정규화되고 잘못된 상태는 거부된다', () => {
  const res = togglePlaybackSource({ clipId: 'a', mode: 'original' }, { state: S.DONE });
  assert.equal(res.ok, true);
  assert.equal(res.playback.positionSec, 0);
  assert.equal(res.playback.inSec, 0);
  assert.equal(res.playback.outSec, null);
  const bad = togglePlaybackSource({ mode: 'original' }, { state: 'weird' });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'UNKNOWN_STATE');
  assert.equal(togglePlaybackSource({ mode: 'original' }, undefined).reason, 'PROXY_NOT_READY');
});

// ---------------------------------------------------------------------------
// 재연결 후보 매칭
// ---------------------------------------------------------------------------

test('파일명 유사도: 확장자/대소문자 무시, 부분 일치, 빈 값', () => {
  assert.equal(nameSimilarity('Clip_A.MP4', 'clip_a.mov'), 1);
  assert.equal(nameSimilarity('/videos/clip_a.mp4', 'clip_a.mp4'), 1);
  const partial = nameSimilarity('interview_scene_01.mp4', 'interview_scene_02.mp4');
  assert.ok(partial > 0.7 && partial < 1);
  assert.equal(nameSimilarity('', 'a.mp4'), 0);
  assert.equal(nameSimilarity('a.mp4', 'b.mp4'), 0);
});

test('길이/해상도 비율 유사도', () => {
  assert.equal(durationSimilarity(10, 10), 1);
  assert.ok(Math.abs(durationSimilarity(10, 9) - 0.9) < 1e-9);
  assert.equal(durationSimilarity(0, 10), 0);
  assert.equal(durationSimilarity(NaN, 10), 0);

  assert.equal(resolutionRatioSimilarity({ width: 1920, height: 1080 }, { width: 960, height: 540 }), 1);
  assert.equal(resolutionRatioSimilarity({ width: 1920, height: 1080 }, { width: 1080, height: 1920 }) < 0.5, true);
  assert.equal(resolutionRatioSimilarity({ width: 1920 }, { width: 1920, height: 1080 }), 0);
});

test('후보 점수는 가중 합이며 완전 일치 시 1점', () => {
  const target = { id: 'a', fileName: 'clip_a.mp4', durationSec: 10, width: 1920, height: 1080 };
  const candidate = { id: 'b', fileName: 'clip_a.mov', durationSec: 10, width: 960, height: 540 };
  const res = scoreReconnectCandidate(target, candidate);
  assert.ok(Math.abs(res.score - 1) < 1e-9);
  assert.equal(res.breakdown.name, 1);
  assert.equal(res.breakdown.duration, 1);
  assert.equal(res.breakdown.resolution, 1);
});

test('재연결 후보 매칭: 임계값 이상 수락, 미달 거부, 점수 내림차순', () => {
  const target = { id: 'a', fileName: 'scene_01.mp4', durationSec: 100, width: 1920, height: 1080 };
  const good = { id: 'good', fileName: 'scene_01.mov', durationSec: 100.2, width: 1920, height: 1080 };
  const partial = { id: 'partial', fileName: 'scene_01_alt.mp4', durationSec: 98, width: 1920, height: 1080 };
  const bad = { id: 'bad', fileName: 'totally_other.mp4', durationSec: 20, width: 1080, height: 1920 };
  const res = findReconnectCandidates(target, [bad, partial, good]);
  assert.equal(res.ok, true);
  assert.equal(res.best.candidate.id, 'good');
  assert.equal(res.accepted[0].candidate.id, 'good');
  assert.equal(res.accepted.length, 2);
  assert.equal(res.rejected.length, 1);
  assert.equal(res.rejected[0].candidate.id, 'bad');
  assert.equal(res.rejected[0].reason, 'BELOW_THRESHOLD');
  assert.ok(res.accepted[0].score >= res.accepted[1].score);
  assert.equal(res.threshold, RECONNECT_THRESHOLD);
});

test('파일명만 같고 길이/해상도가 다르면 임계값 미달로 거부된다', () => {
  const target = { id: 'a', fileName: 'scene_01.mp4', durationSec: 100, width: 1920, height: 1080 };
  const candidate = { id: 'b', fileName: 'scene_01.mp4', durationSec: 30, width: 1080, height: 1920 };
  const res = findReconnectCandidates(target, [candidate]);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'BELOW_THRESHOLD');
  assert.equal(res.best.candidate.id, 'b');
  assert.equal(res.rejected[0].reason, 'BELOW_THRESHOLD');
});

test('재연결 옵션: 커스텀 임계값/가중치, 잘못된 입력', () => {
  const target = { id: 'a', fileName: 'scene_01.mp4', durationSec: 100, width: 1920, height: 1080 };
  const cand = { id: 'b', fileName: 'scene_01.mp4', durationSec: 30, width: 1920, height: 1080 };
  assert.equal(findReconnectCandidates(target, [cand], { threshold: 0.4 }).ok, true);
  const nameOnly = findReconnectCandidates(target, [cand], { weights: { name: 1, duration: 0, resolution: 0 } });
  assert.equal(nameOnly.accepted[0].score, 1);
  assert.equal(findReconnectCandidates(target, [cand], { threshold: 2 }).reason, 'INVALID_THRESHOLD');
  assert.equal(findReconnectCandidates(target, null).reason, 'INVALID_CANDIDATES');
  assert.deepEqual(findReconnectCandidates(target, []).accepted, []);
});

// ---------------------------------------------------------------------------
// 화면 상태 산출
// ---------------------------------------------------------------------------

test('배지: 상태별 라벨/색상/단계/진행률', () => {
  const none = getProxyBadge(createProxyState('none'));
  assert.equal(none.label, '프록시 없음');
  assert.equal(none.stage, 0);
  assert.equal(none.canToggle, false);

  const gen = getProxyBadge({ state: 'generating', progress: 0.42 });
  assert.equal(gen.token, 'warning');
  assert.equal(gen.stage, 2);
  assert.equal(gen.progressPercent, 42);
  assert.equal(gen.showProgress, true);

  const done = getProxyBadge({ state: 'done' });
  assert.equal(done.canToggle, true);
  assert.equal(done.progress, 1);
  assert.equal(done.stage, 3);

  const failed = getProxyBadge({ state: 'failed', progress: 0.2 });
  assert.equal(failed.canRetry, true);
  assert.equal(failed.token, 'danger');

  const disc = getProxyBadge({ state: 'disconnected' });
  assert.equal(disc.canReconnect, true);
  assert.equal(disc.token, 'alert');
});

test('선택 클립 일괄 액션 가능 여부', () => {
  const proxies = {
    a: { state: 'done' },
    b: { state: 'failed' },
    c: { state: 'generating', progress: 0.1 },
    d: { state: 'none' },
    e: { state: 'disconnected' },
  };
  assert.equal(deriveBulkActions([], proxies).canGenerate, false);

  const mixed = deriveBulkActions(['a', 'b', 'c', 'd', 'e'], proxies);
  assert.equal(mixed.selectionCount, 5);
  assert.deepEqual(mixed.counts, { none: 1, pending: 0, generating: 1, done: 1, failed: 1, disconnected: 1 });
  assert.equal(mixed.canGenerate, true);
  assert.equal(mixed.canCancel, true);
  assert.equal(mixed.canRetry, true);
  assert.equal(mixed.canReconnect, true);
  assert.equal(mixed.canToggleProxy, false);

  const doneOnly = deriveBulkActions(['a'], proxies);
  assert.equal(doneOnly.canToggleProxy, true);
  assert.equal(doneOnly.canGenerate, false);
  assert.equal(doneOnly.canCancel, false);

  // 중복 선택 제거 + 알 수 없는 클립은 none 으로 취급
  const unknown = deriveBulkActions(['a', 'a', 'zzz'], proxies);
  assert.equal(unknown.selectionCount, 2);
  assert.equal(unknown.counts.none, 1);
  assert.equal(unknown.canGenerate, true);
});

test('용량 포맷', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(-1), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(1024 * 1024 * 1024), '1.0 GB');
});

test('용량 합계와 예상 절감 표시값', () => {
  const clips = [
    clip('a', { sizeBytes: 4 * 1024 * 1024 * 1024 }),
    clip('b', { sizeBytes: 2 * 1024 * 1024 * 1024 }),
  ];
  const summary = deriveStorageSummary(clips, { preset: '1/2' });
  assert.equal(summary.ok, true);
  assert.equal(summary.totalOriginalBytes, 6 * 1024 ** 3);
  assert.equal(summary.estimatedProxyBytes, 1.5 * 1024 ** 3);
  assert.equal(summary.estimatedSavingsBytes, 4.5 * 1024 ** 3);
  assert.equal(summary.display.totalOriginal, '6.0 GB');
  assert.equal(summary.display.estimatedProxy, '1.5 GB');
  assert.equal(summary.display.estimatedSavings, '4.5 GB');
  assert.equal(summary.display.savingsPercent, '75%');

  const done = deriveStorageSummary(
    [{ ...clips[0], proxy: { state: 'done', sizeBytes: 1024 ** 3 } }],
    { preset: '1/2' }
  );
  assert.equal(done.doneProxyBytes, 1024 ** 3);
  assert.equal(done.doneSavingsBytes, 3 * 1024 ** 3);
});

test('용량 요약: 잘못된 프리셋/용량 없는 클립 처리', () => {
  const bad = deriveStorageSummary([clip('a')], { preset: '1/3' });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'INVALID_PRESET');
  const zero = deriveStorageSummary([{ id: 'a', sizeBytes: 0 }, null], { preset: '1/8' });
  assert.equal(zero.totalOriginalBytes, 0);
  assert.equal(zero.display.savingsPercent, '0%');
});

test('화면 전체 상태 산출: 클립 뷰 + 선택 + 저장소 + 재생', () => {
  const clips = [
    clip('a', { sizeBytes: 1024 ** 3 }),
    clip('b', { sizeBytes: 1024 ** 3 }),
    clip('c', { sizeBytes: 1024 ** 3 }),
  ];
  const proxies = {
    a: { state: 'done', progress: 1 },
    b: { state: 'generating', progress: 0.25 },
    c: { state: 'disconnected', progress: 1 },
  };
  const playback = { clipId: 'a', mode: 'proxy', positionSec: 4, inSec: 1, outSec: 5 };
  const screen = deriveScreenState({
    clips,
    proxies,
    selectedIds: ['a', 'c'],
    preset: '1/4',
    playback,
  });

  assert.equal(screen.clips.length, 3);
  assert.equal(screen.clips[0].badge.state, 'done');
  assert.equal(screen.clips[0].playbackMode, 'proxy');
  assert.equal(screen.clips[0].playback.positionSec, 4);
  assert.equal(screen.clips[1].badge.state, 'generating');
  assert.equal(screen.clips[1].badge.progressPercent, 25);
  assert.equal(screen.clips[1].playbackMode, 'original');
  assert.equal(screen.clips[2].selected, true);

  assert.equal(screen.selection.selectionCount, 2);
  assert.equal(screen.selection.canReconnect, true);
  assert.equal(screen.selection.canGenerate, false);

  assert.equal(screen.storage.preset, '1/4');
  assert.equal(screen.storage.totalOriginalBytes, 3 * 1024 ** 3);
  assert.equal(screen.storage.estimatedProxyBytes, (3 * 1024 ** 3) / 16);
  assert.equal(screen.storage.display.savingsPercent, '94%');
});

test('화면 상태: 클립 내장 proxy 가 맵보다 우선하고 빈 입력도 안전하다', () => {
  const screen = deriveScreenState({});
  assert.deepEqual(screen.clips, []);
  assert.equal(screen.selection.selectionCount, 0);
  assert.equal(screen.storage.totalOriginalBytes, 0);
  assert.equal(screen.playback, null);

  const withEmbedded = deriveScreenState({
    clips: [{ id: 'x', name: 'x.mp4', sizeBytes: 1024, proxy: { state: 'failed' } }],
    proxies: { x: { state: 'done' } },
  });
  assert.equal(withEmbedded.clips[0].badge.state, 'failed');
  assert.equal(withEmbedded.selection.canRetry, false);
});

test('기본 export 객체가 주요 API 를 모두 노출한다', () => {
  const keys = [
    'createProxyState',
    'transitionProxy',
    'setProxyProgress',
    'registerClips',
    'setPriority',
    'cancelQueueItem',
    'retryFailed',
    'computeOverallProgress',
    'togglePlaybackSource',
    'findReconnectCandidates',
    'getProxyBadge',
    'deriveBulkActions',
    'deriveStorageSummary',
    'deriveScreenState',
  ];
  for (const key of keys) {
    assert.equal(typeof mod.default[key], 'function', key);
  }
});
